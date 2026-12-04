import { BookOrbitApiError, BookOrbitClient } from "../bookorbit/client";
import { ensureFanficCustomFields } from "../bookorbit/fanfic-fields";
import { LINK_FIELD_LABEL, mapWorkToMetadata } from "../bookorbit/metadata";
import { ensureHostPermission, loadSettings, saveSettings } from "../bookorbit/settings";
import { REQUIRED_DELETE_PERMISSION } from "../bookorbit/types";
import { buildEpub } from "../epub/builder";
import { withCanonicalSourceUrl } from "../sites/canonical-url";
import type { WorkSnapshot } from "../sites/types";

export type ProgressFn = (stage: string, detail?: string, percent?: number) => void;

export interface SendOptions {
  libraryId: number;
  folderId?: number | null;
  work: WorkSnapshot;
  onProgress?: ProgressFn;
  /**
   * Enable Fanfic Watch after Send when Link is present.
   * Defaults to Options `defaultWatchForUpdates` (true).
   */
  enableFanficWatch?: boolean;
  /**
   * Set autoPull on the watch (requires enableFanficWatch).
   * Defaults to Options `defaultAutoPullUpdates` (false).
   */
  autoPull?: boolean;
}

export interface SendSuccess {
  bookId: number;
  filename: string;
  metadataWarnings: string[];
  overwritten: boolean;
  /** True when EPUB landed but metadata PATCH failed. */
  metadataFailed?: boolean;
  /** Watch preference applied on this Send (after Link + Options/popup). */
  watchEnabled?: boolean;
  /** autoPull preference applied (false when Watch off or API missing field). */
  autoPull?: boolean;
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
      const page = await client.findBooksByCustomUrl(libraryId, linkFieldId, work.sourceUrl);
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
  const byLink = await resolveExistingBookId(client, libraryId, work, linkFieldId, warnings);
  if (byLink != null) return byLink;

  // After a prior upload whose metadata PATCH failed, Link may be empty — try exact title.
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

export async function sendWorkToBookOrbit(options: SendOptions): Promise<SendSuccess> {
  const { libraryId, folderId, work: rawWork, onProgress } = options;
  const work = withCanonicalSourceUrl({ ...rawWork });
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("No API key configured. Open Options and paste a BookOrbit write API key.");
  }

  const watchEnabled =
    options.enableFanficWatch ?? settings.defaultWatchForUpdates ?? true;
  const autoPull =
    watchEnabled && (options.autoPull ?? settings.defaultAutoPullUpdates ?? false);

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

  const chaptersReady = work.chapters.every((c) => Boolean(c.html?.trim()));
  if (!chaptersReady) {
    throw new Error("Chapter HTML is missing. Refresh the work tab and open the popup again.");
  }

  onProgress?.("fields", "Ensuring fanfic metadata fields…", 12);
  const ensured = await ensureFanficCustomFields(
    client,
    libraryId,
    me.permissions,
    me.isSuperuser,
  ).catch(async (err) => {
    const msg = err instanceof Error ? err.message : String(err);
    const fields = await client.listActiveCustomMetadataFields().catch(() => []);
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
    mapped.warnings.push(`Created custom fields: ${ensured.created.join(", ")}.`);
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

  onProgress?.("epub", "Building EPUB…", 40);
  const epub = await buildEpub(work);

  const caps = await client.getUploadCapabilities();
  const lib = caps.libraries.find((l) => l.id === libraryId);
  const organizationMode = lib?.organizationMode ?? "book_per_folder";

  let bookId: number;
  let overwritten = false;

  if (existingBookId != null) {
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
      // Destination/hash conflict when Link lookup missed (e.g. prior metadata PATCH failed).
      if (err instanceof BookOrbitApiError && err.status === 409) {
        onProgress?.("lookup", "Upload conflict — looking up existing book…", 65);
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
        mapped.warnings.push("Recovered from upload 409 by overwriting the matched existing book.");
      } else {
        throw err;
      }
    }
  }

  onProgress?.("metadata", "Applying metadata…", 85);
  let metadataFailed = false;
  const enableWatchOnSend = hasLinkUrl && watchEnabled;
  try {
    await client.patchMetadata(bookId, {
      ...mapped.dto,
      // Create/enable Watch from Send when Link + Watch toggle; Pull omits this flag.
      ...(enableWatchOnSend ? { enableFanficWatch: true } : {}),
    });
  } catch (err) {
    metadataFailed = true;
    const msg = err instanceof Error ? err.message : String(err);
    mapped.warnings.push(
      `Book uploaded (bookId ${bookId}) but metadata update failed: ${msg}`,
    );
  }

  // Apply Watch / autoPull via PUT so we can disable or set autoPull after Send.
  // Tolerates missing autoPull field until BookOrbit ships the migration.
  if (!metadataFailed && hasLinkUrl) {
    onProgress?.("watch", watchEnabled ? "Updating Watch preferences…" : "Updating Watch…", 92);
    try {
      if (watchEnabled) {
        const upserted = await client.upsertFanficWatch(bookId, {
          enabled: true,
          autoPull,
          site: work.source === "ao3" || work.source === "ffn" || work.source === "wattpad"
            ? work.source
            : undefined,
        });
        // autoPull may be stripped until BookOrbit ships the field — tolerate silently.
        if (!upserted) {
          mapped.warnings.push(
            "Watch preferences could not be saved (BookOrbit fanfic-watch API unavailable).",
          );
        }
      } else {
        // Only disable when a watch already exists (BookOrbit rejects create-disabled).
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

  await saveSettings({ lastLibraryId: libraryId, lastFolderId: folderId ?? null });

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
  };
}
