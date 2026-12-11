import { BookOrbitApiError, BookOrbitClient } from "../bookorbit/client";
import { ensureFanficCustomFields } from "../bookorbit/fanfic-fields";
import { LINK_FIELD_LABEL, mapWorkToMetadata } from "../bookorbit/metadata";
import {
  ensureHostPermission,
  loadSettings,
  saveSettings,
} from "../bookorbit/settings";
import { REQUIRED_DELETE_PERMISSION } from "../bookorbit/types";
import { buildEpub } from "../epub/builder";
import { fetchFichubFfnEpub, FichubError } from "../fichub/client";
import {
  canonicalWorkUrl,
  withCanonicalSourceUrl,
} from "../sites/canonical-url";
import { detectWorkPage } from "../sites/detect";
import type { WorkSnapshot } from "../sites/types";

export type ProgressFn = (
  stage: string,
  detail?: string,
  percent?: number,
) => void;

/** Clarify bare TypeError "Failed to fetch" with which Send step failed. */
function annotateFetchError(err: unknown, step: string): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (/failed to fetch/i.test(msg) && !msg.includes(step)) {
    return new Error(`${step}: ${msg}`);
  }
  return err instanceof Error ? err : new Error(msg);
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export interface SendOptions {
  libraryId: number;
  folderId?: number | null;
  work: WorkSnapshot;
  onProgress?: ProgressFn;
  enableFanficWatch?: boolean;
  autoPull?: boolean;
  /**
   * When set (FFN FicHub), skip local jszip build and upload this EPUB blob.
   * `work` still supplies Link / metadata / Watch fields.
   */
  prebuiltEpub?: { blob: Blob; filename: string };
}

export interface SendFromLinkOptions {
  libraryId: number;
  folderId?: number | null;
  url: string;
  onProgress?: ProgressFn;
  enableFanficWatch?: boolean;
  autoPull?: boolean;
  /**
   * Browser scrape with chapter HTML (AO3 / Wattpad / FFN FicHub fallback).
   */
  scrapeWork?: () => Promise<WorkSnapshot>;
  /** @deprecated Use scrapeWork. */
  scrapeAssistedWork?: () => Promise<WorkSnapshot>;
}

export interface SendSuccess {
  bookId: number;
  filename: string;
  metadataWarnings: string[];
  overwritten: boolean;
  metadataFailed?: boolean;
  watchEnabled?: boolean;
  autoPull?: boolean;
  sourceUrl?: string;
  /** Extension gathered EPUB in the browser (local build or FicHub download). */
  browserEpub?: boolean;
  /** FFN body came from FicHub. */
  fichub?: boolean;
}

async function resolveExistingBookId(
  client: BookOrbitClient,
  libraryId: number,
  work: WorkSnapshot,
  linkFieldId: number | undefined,
  warnings: string[],
): Promise<number | null> {
  if (linkFieldId) {
    try {
      const page = await client.findBooksByCustomUrl(
        libraryId,
        linkFieldId,
        work.sourceUrl,
      );
      if (page.items[0]?.id != null) return page.items[0].id;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`Could not search by Link URL (${msg}).`);
    }
  } else {
    warnings.push(
      `No "${LINK_FIELD_LABEL}" field — cannot detect duplicates by Link.`,
    );
  }
  return null;
}

async function resolveExistingBookIdFallback(
  client: BookOrbitClient,
  libraryId: number,
  work: WorkSnapshot,
  linkFieldId: number | undefined,
  warnings: string[],
): Promise<number | null> {
  const byLink = await resolveExistingBookId(
    client,
    libraryId,
    work,
    linkFieldId,
    warnings,
  );
  if (byLink != null) return byLink;

  try {
    const page = await client.findBooksByTitle(libraryId, work.title);
    if (page.items.length === 1) return page.items[0].id;
    if (page.items.length > 1) {
      warnings.push(
        `Upload conflict: ${page.items.length} books share title "${work.title}"; could not pick one to overwrite.`,
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    warnings.push(`Title lookup after conflict failed (${msg}).`);
  }
  return null;
}

async function overwriteExisting(
  client: BookOrbitClient,
  existingBookId: number,
  libraryId: number,
  folderId: number | null | undefined,
  epub: { blob: Blob; filename: string },
  organizationMode: "book_per_file" | "book_per_folder",
  hasDelete: boolean,
  warnings: string[],
  onProgress?: ProgressFn,
): Promise<{ bookId: number; overwritten: boolean }> {
  if (!hasDelete) {
    throw new Error(
      `A book with this Link already exists (bookId ${existingBookId}). ` +
        `Overwrite needs API key permission ${REQUIRED_DELETE_PERMISSION} to replace the EPUB. ` +
        `Add that permission, or delete the existing book manually.`,
    );
  }

  onProgress?.("upload", "Overwriting existing book…", 60);
  if (organizationMode === "book_per_file") {
    onProgress?.("upload", "Removing previous book (book_per_file)…", 62);
    try {
      await client.deleteBooks([existingBookId]);
    } catch (err) {
      if (err instanceof BookOrbitApiError && err.status === 403) {
        throw new Error(
          `Cannot overwrite: API key needs ${REQUIRED_DELETE_PERMISSION} (book_per_file library).`,
        );
      }
      throw err;
    }
    const upload = await client.uploadToLibrary(
      libraryId,
      epub.blob,
      epub.filename,
      folderId,
      (detail) => onProgress?.("upload", detail, 70),
    );
    warnings.push(
      "book_per_file library: previous book was deleted and re-created (reading progress for that bookId was not preserved).",
    );
    return { bookId: upload.bookId, overwritten: true };
  }

  const replaced = await client.replaceBookEpub(
    existingBookId,
    epub.blob,
    epub.filename,
    (detail) => onProgress?.("upload", detail, 70),
  );
  return { bookId: replaced.bookId, overwritten: true };
}

/**
 * Browser→upload Send: local EPUB build (or prebuilt FicHub blob) + BookOrbit upload + Watch.
 */
export async function sendWorkToBookOrbit(
  options: SendOptions,
): Promise<SendSuccess> {
  const {
    libraryId,
    folderId,
    work: rawWork,
    onProgress,
    prebuiltEpub,
  } = options;
  const work = withCanonicalSourceUrl({ ...rawWork });
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error(
      "No API key configured. Open Options and paste a BookOrbit write API key.",
    );
  }

  // Complete wins over Options default Watch-on-with-Link (and popup override).
  const watchEnabled =
    work.complete === true
      ? false
      : (options.enableFanficWatch ?? settings.defaultWatchForUpdates ?? true);
  const autoPull =
    watchEnabled &&
    (options.autoPull ?? settings.defaultAutoPullUpdates ?? false);

  onProgress?.("permissions", "Checking host access…");
  await ensureHostPermission(settings.baseUrl);

  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());

  onProgress?.("auth", "Validating API key…", 5);
  const { me, missing, hasDelete } = await client.validateKey();
  if (missing.length) {
    throw new Error(
      `API key is missing required permissions: ${missing.join(", ")}. ` +
        `Create a write key with Upload books and Edit metadata (and Delete books for overwrite).`,
    );
  }

  if (!prebuiltEpub) {
    const chaptersReady = work.chapters.every((c) => Boolean(c.html?.trim()));
    if (!chaptersReady) {
      throw new Error(
        "Chapter HTML is missing. Refresh the work tab and open the popup again.",
      );
    }
  }

  onProgress?.("fields", "Ensuring fanfic metadata fields…", 12);
  const ensured = await ensureFanficCustomFields(
    client,
    libraryId,
    me.permissions,
    me.isSuperuser,
  ).catch(async (err) => {
    const msg = err instanceof Error ? err.message : String(err);
    const fields = await client
      .listActiveCustomMetadataFields()
      .catch(() => []);
    return {
      fields,
      created: [] as string[],
      enabled: [] as string[],
      warnings: [`Could not ensure fanfic fields (${msg}).`],
      canManageLibraries: false,
    };
  });

  onProgress?.("fields", "Loading custom metadata fields…", 15);
  const mapped = mapWorkToMetadata(work, libraryId, ensured.fields);
  mapped.warnings.push(...ensured.warnings);
  if (ensured.created.length) {
    mapped.warnings.push(
      `Created custom fields: ${ensured.created.join(", ")}.`,
    );
  }
  if (ensured.enabled.length) {
    mapped.warnings.push(`Enabled on library: ${ensured.enabled.join(", ")}.`);
  }
  const linkFieldId = mapped.linkFieldId;
  const hasLinkUrl = Boolean(work.sourceUrl?.trim() && linkFieldId);

  onProgress?.("lookup", "Checking for existing book with this Link…", 25);
  let existingBookId = await resolveExistingBookId(
    client,
    libraryId,
    work,
    linkFieldId,
    mapped.warnings,
  );

  let epub: { blob: Blob; filename: string };
  let fromFichub = false;
  if (prebuiltEpub) {
    onProgress?.("epub", "Using FicHub EPUB…", 40);
    epub = prebuiltEpub;
    fromFichub = work.source === "ffn";
  } else {
    onProgress?.("epub", "Building EPUB…", 40);
    try {
      epub = await buildEpub(work, {
        onProgress: (_stage, detail, percent) => {
          onProgress?.("epub", detail, percent);
        },
      });
    } catch (err) {
      throw annotateFetchError(err, "Building EPUB");
    }
  }

  onProgress?.(
    "upload",
    `EPUB ready (${formatBytes(epub.blob.size)}) — contacting BookOrbit…`,
    58,
  );

  let caps;
  try {
    caps = await client.getUploadCapabilities();
  } catch (err) {
    throw annotateFetchError(
      err,
      "BookOrbit upload prep (getUploadCapabilities)",
    );
  }
  const lib = caps.libraries.find((l) => l.id === libraryId);
  const organizationMode = lib?.organizationMode ?? "book_per_folder";

  let bookId: number;
  let overwritten = false;

  if (existingBookId != null) {
    try {
      const result = await overwriteExisting(
        client,
        existingBookId,
        libraryId,
        folderId,
        epub,
        organizationMode,
        hasDelete,
        mapped.warnings,
        onProgress,
      );
      bookId = result.bookId;
      overwritten = result.overwritten;
    } catch (err) {
      throw annotateFetchError(err, "BookOrbit overwrite/upload");
    }
  } else {
    onProgress?.("upload", "Uploading to BookOrbit…", 60);
    try {
      const upload = await client.uploadToLibrary(
        libraryId,
        epub.blob,
        epub.filename,
        folderId,
        (detail) => onProgress?.("upload", detail, 70),
      );
      bookId = upload.bookId;
    } catch (err) {
      if (err instanceof BookOrbitApiError && err.status === 409) {
        onProgress?.(
          "lookup",
          "Upload conflict — looking up existing book…",
          65,
        );
        existingBookId = await resolveExistingBookIdFallback(
          client,
          libraryId,
          work,
          linkFieldId,
          mapped.warnings,
        );
        if (existingBookId == null) {
          throw new Error(
            `Upload conflict (409): a file/book already exists but could not be matched by Link or title. ` +
              `${err.message}`,
          );
        }
        try {
          const result = await overwriteExisting(
            client,
            existingBookId,
            libraryId,
            folderId,
            epub,
            organizationMode,
            hasDelete,
            mapped.warnings,
            onProgress,
          );
          bookId = result.bookId;
          overwritten = result.overwritten;
          mapped.warnings.push(
            "Recovered from upload 409 by overwriting the matched existing book.",
          );
        } catch (overwriteErr) {
          throw annotateFetchError(
            overwriteErr,
            "BookOrbit overwrite after 409",
          );
        }
      } else {
        throw annotateFetchError(err, "BookOrbit upload");
      }
    }
  }

  onProgress?.("metadata", "Applying metadata…", 85);
  let metadataFailed = false;
  const enableWatchOnSend = hasLinkUrl && watchEnabled;
  try {
    await client.patchMetadata(bookId, {
      ...mapped.dto,
      ...(enableWatchOnSend ? { enableFanficWatch: true } : {}),
    });
  } catch (err) {
    metadataFailed = true;
    const msg = err instanceof Error ? err.message : String(err);
    mapped.warnings.push(
      `Book uploaded (bookId ${bookId}) but metadata update failed: ${msg}`,
    );
  }

  if (!metadataFailed && hasLinkUrl) {
    onProgress?.(
      "watch",
      watchEnabled ? "Updating Watch preferences…" : "Updating Watch…",
      92,
    );
    try {
      if (watchEnabled) {
        const upserted = await client.upsertFanficWatch(bookId, {
          enabled: true,
          autoPull,
          site:
            work.source === "ao3" ||
            work.source === "ffn" ||
            work.source === "wattpad" ||
            work.source === "royalroad"
              ? work.source
              : undefined,
        });
        if (!upserted) {
          mapped.warnings.push(
            "Watch preferences could not be saved (BookOrbit fanfic-watch API unavailable).",
          );
        }
      } else {
        const existing = await client.getFanficWatch(bookId);
        if (existing) {
          const upserted = await client.upsertFanficWatch(bookId, {
            enabled: false,
            autoPull: false,
          });
          if (!upserted) {
            mapped.warnings.push(
              "Could not disable Watch (BookOrbit fanfic-watch API unavailable).",
            );
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      mapped.warnings.push(`Could not update Watch preferences (${msg}).`);
    }
  }

  await saveSettings({
    lastLibraryId: libraryId,
    lastFolderId: folderId ?? null,
  });

  onProgress?.(
    "done",
    metadataFailed
      ? `Book ${bookId} uploaded; metadata incomplete`
      : overwritten
        ? `Book ${bookId} overwritten`
        : `Book ${bookId} created`,
    100,
  );
  return {
    bookId,
    filename: epub.filename,
    metadataWarnings: mapped.warnings,
    overwritten,
    metadataFailed,
    watchEnabled: enableWatchOnSend,
    autoPull: enableWatchOnSend && autoPull,
    sourceUrl: work.sourceUrl,
    browserEpub: true,
    fichub: fromFichub,
  };
}

async function requireScrapedWork(
  scrape: (() => Promise<WorkSnapshot>) | undefined,
  expectedSource: "ao3" | "ffn" | "wattpad" | "royalroad",
  reason: string,
): Promise<WorkSnapshot> {
  if (typeof scrape !== "function") {
    throw new Error(reason);
  }
  const work = await scrape();
  if (work.source !== expectedSource) {
    throw new Error(`Expected ${expectedSource} scrape, got ${work.source}.`);
  }
  const missingHtml = work.chapters.filter((c) => !c.html?.trim());
  if (!work.chapters.length || missingHtml.length) {
    throw new Error(
      missingHtml.length
        ? `Browser scrape missing HTML for ${missingHtml.length} chapter(s). Refresh the tab and try again.`
        : "Browser scrape returned no chapters. Refresh the tab and try again.",
    );
  }
  return work;
}

function normalizeSendUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const detected = detectWorkPage(trimmed);
  if (!detected || detected.kind === "series") return trimmed;
  return canonicalWorkUrl(detected.source, trimmed);
}

/**
 * 1-click Send for a work URL — browser gathers EPUB, then uploads to BookOrbit.
 * - AO3 / Wattpad / Royal Road: extension scrape + local EPUB
 * - FFN: FicHub EPUB first; on failure, browser scrape + local EPUB
 * Nest Import-from-Link is not used on this path.
 */
export async function sendLinkToBookOrbit(
  options: SendFromLinkOptions,
): Promise<SendSuccess> {
  const url = normalizeSendUrl(options.url);
  if (!url) throw new Error("No work URL to send.");

  const detected = detectWorkPage(url);
  if (!detected || detected.kind === "series") {
    throw new Error("Send expects a single work URL (not a series listing).");
  }

  const scrape = options.scrapeWork ?? options.scrapeAssistedWork;
  const { libraryId, folderId, onProgress } = options;

  if (detected.source === "ffn") {
    onProgress?.("fichub", "Fetching EPUB from FicHub…", 20);
    try {
      const fichub = await fetchFichubFfnEpub(url);
      onProgress?.("fichub", "FicHub EPUB ready — uploading…", 45);
      return sendWorkToBookOrbit({
        libraryId,
        folderId,
        work: fichub.work,
        prebuiltEpub: { blob: fichub.blob, filename: fichub.filename },
        onProgress,
        enableFanficWatch: options.enableFanficWatch,
        autoPull: options.autoPull,
      });
    } catch (err) {
      const msg =
        err instanceof FichubError || err instanceof Error
          ? err.message
          : String(err);
      onProgress?.(
        "fallback",
        `FicHub unavailable (${msg}). Scraping FanFiction.net in the browser…`,
        30,
      );
      const work = await requireScrapedWork(
        scrape,
        "ffn",
        "FFN Send needs a browser scrape when FicHub fails (open the story page and use the popup).",
      );
      return sendWorkToBookOrbit({
        libraryId,
        folderId,
        work,
        onProgress,
        enableFanficWatch: options.enableFanficWatch,
        autoPull: options.autoPull,
      });
    }
  }

  if (detected.source === "ao3") {
    onProgress?.("scrape", "Reading AO3 chapters in the browser…", 15);
    const work = await requireScrapedWork(
      scrape,
      "ao3",
      "AO3 Send needs a browser scrape (open the work page and use the popup).",
    );
    return sendWorkToBookOrbit({
      libraryId,
      folderId,
      work,
      onProgress,
      enableFanficWatch: options.enableFanficWatch,
      autoPull: options.autoPull,
    });
  }

  if (detected.source === "wattpad") {
    onProgress?.("scrape", "Reading Wattpad parts in the browser…", 15);
    const work = await requireScrapedWork(
      scrape,
      "wattpad",
      "Wattpad Send needs a browser scrape (open the story page and use the popup).",
    );
    return sendWorkToBookOrbit({
      libraryId,
      folderId,
      work,
      onProgress,
      enableFanficWatch: options.enableFanficWatch,
      autoPull: options.autoPull,
    });
  }

  if (detected.source === "royalroad") {
    onProgress?.("scrape", "Reading Royal Road chapters in the browser…", 15);
    const work = await requireScrapedWork(
      scrape,
      "royalroad",
      "Royal Road Send needs a browser scrape (open the fiction page /fiction/{id} and use the popup).",
    );
    return sendWorkToBookOrbit({
      libraryId,
      folderId,
      work,
      onProgress,
      enableFanficWatch: options.enableFanficWatch,
      autoPull: options.autoPull,
    });
  }

  throw new Error(`Unsupported Send source for ${url}`);
}
