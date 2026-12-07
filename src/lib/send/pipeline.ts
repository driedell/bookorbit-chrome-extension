import { BookOrbitApiError, BookOrbitClient } from "../bookorbit/client";
import { ensureHostPermission, loadSettings, saveSettings } from "../bookorbit/settings";
import { canonicalWorkUrl } from "../sites/canonical-url";
import { detectWorkPage } from "../sites/detect";
import type { WorkSnapshot } from "../sites/types";

export type ProgressFn = (stage: string, detail?: string, percent?: number) => void;

export interface SendFromLinkOptions {
  libraryId: number;
  folderId?: number | null;
  /** Canonical or page URL for a supported fanfic work. Nest scrapes + builds EPUB. */
  url: string;
  onProgress?: ProgressFn;
  enableFanficWatch?: boolean;
  autoPull?: boolean;
  /**
   * When Nest returns FANFIC_SOURCE_CLOUDFLARE for FFN, call this to scrape chapter HTML
   * from an already-cleared browser tab. Nest still builds the EPUB.
   */
  scrapeAssistedWork?: () => Promise<WorkSnapshot>;
}

export interface SendSuccess {
  bookId: number;
  filename: string;
  metadataWarnings: string[];
  overwritten: boolean;
  watchEnabled?: boolean;
  autoPull?: boolean;
  sourceUrl?: string;
  assisted?: boolean;
}

function normalizeSendUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const detected = detectWorkPage(trimmed);
  if (!detected || detected.kind === "series") return trimmed;
  return canonicalWorkUrl(detected.source, trimmed);
}

function apiErrorCode(err: BookOrbitApiError): string | undefined {
  if (typeof err.body === "object" && err.body && "errorCode" in err.body) {
    const code = (err.body as { errorCode?: unknown }).errorCode;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function apiErrorMessage(err: BookOrbitApiError): string {
  if (typeof err.body === "object" && err.body && "message" in err.body) {
    const message = (err.body as { message: unknown }).message;
    if (Array.isArray(message)) return message.join("; ");
    if (typeof message === "string" && message.trim()) return message;
  }
  return err.message;
}

function workToAssistedPayload(work: WorkSnapshot) {
  return {
    source: "ffn" as const,
    externalId: work.externalId,
    sourceUrl: work.sourceUrl,
    title: work.title,
    authors: work.authors.length ? work.authors : ["Anonymous"],
    summary: work.summary || "",
    language: work.language,
    tags: work.tags,
    fandoms: work.fandoms,
    warnings: work.warnings,
    characters: work.characters,
    categories: work.categories,
    rating: work.rating,
    publishedAt: work.publishedAt,
    updatedAt: work.updatedAt,
    wordCount: work.wordCount,
    complete: work.complete,
    scrapeWarnings: work.scrapeWarnings,
    chapters: work.chapters.map((ch) => ({
      index: ch.index,
      title: ch.title,
      url: ch.url,
      html: ch.html || "",
    })),
  };
}

/**
 * 1-click Send: Nest Import from Link first.
 * On FFN Cloudflare block, optionally browser-assist with chapter HTML → Nest EPUB.
 */
export async function sendLinkToBookOrbit(options: SendFromLinkOptions): Promise<SendSuccess> {
  const { libraryId, folderId, onProgress } = options;
  const url = normalizeSendUrl(options.url);
  if (!url) {
    throw new Error("No work URL to send.");
  }

  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("No API key configured. Open Options and paste a BookOrbit write API key.");
  }

  const enableWatch = options.enableFanficWatch ?? settings.defaultWatchForUpdates ?? true;
  const autoPull = enableWatch && (options.autoPull ?? settings.defaultAutoPullUpdates ?? false);
  const detected = detectWorkPage(url);

  onProgress?.("permissions", "Checking host access…", 5);
  await ensureHostPermission(settings.baseUrl);

  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());

  onProgress?.("auth", "Validating API key…", 10);
  const { missing } = await client.validateKey();
  if (missing.length) {
    throw new Error(
      `API key is missing required permissions: ${missing.join(", ")}. ` +
        `Create a write key with Upload books and Edit metadata.`,
    );
  }

  const importBody = {
    url,
    folderId: folderId ?? undefined,
    enableWatch,
    autoPull,
  };

  onProgress?.("import", "BookOrbit is scraping and building the EPUB…", 30);
  try {
    const result = await client.importFanficFromLink(libraryId, importBody);
    await saveSettings({ lastLibraryId: libraryId, lastFolderId: folderId ?? null });
    onProgress?.(
      "done",
      result.overwritten ? `Book ${result.bookId} overwritten` : `Book ${result.bookId} created`,
      100,
    );
    return {
      bookId: result.bookId,
      filename: result.filename,
      metadataWarnings: result.warnings ?? [],
      overwritten: result.overwritten === true,
      watchEnabled: enableWatch,
      autoPull: enableWatch && autoPull,
      sourceUrl: result.sourceUrl,
    };
  } catch (err) {
    if (!(err instanceof BookOrbitApiError)) throw err;

    const code = apiErrorCode(err);
    const canAssist =
      code === "FANFIC_SOURCE_CLOUDFLARE" &&
      detected?.source === "ffn" &&
      typeof options.scrapeAssistedWork === "function";

    if (!canAssist) {
      throw new Error(apiErrorMessage(err) || err.message);
    }

    onProgress?.(
      "assist",
      "Nest hit Cloudflare on FanFiction.net — reading chapters from this tab…",
      40,
    );
    const work = await options.scrapeAssistedWork!();
    if (work.source !== "ffn") {
      throw new Error("Browser-assisted import only supports FanFiction.net.");
    }
    const missingHtml = work.chapters.filter((c) => !c.html?.trim());
    if (!work.chapters.length || missingHtml.length) {
      throw new Error(
        missingHtml.length
          ? `Browser scrape missing HTML for ${missingHtml.length} chapter(s). Refresh the FFN tab and try again.`
          : "Browser scrape returned no chapters. Refresh the FFN tab and try again.",
      );
    }

    onProgress?.("import", "Sending chapter HTML to BookOrbit for EPUB…", 70);
    const assisted = await client.importFanficAssisted(libraryId, {
      ...importBody,
      work: workToAssistedPayload(work),
    });

    await saveSettings({ lastLibraryId: libraryId, lastFolderId: folderId ?? null });
    onProgress?.(
      "done",
      assisted.overwritten
        ? `Book ${assisted.bookId} overwritten (browser-assisted)`
        : `Book ${assisted.bookId} created (browser-assisted)`,
      100,
    );
    return {
      bookId: assisted.bookId,
      filename: assisted.filename,
      metadataWarnings: assisted.warnings ?? [],
      overwritten: assisted.overwritten === true,
      watchEnabled: enableWatch,
      autoPull: enableWatch && autoPull,
      sourceUrl: assisted.sourceUrl,
      assisted: true,
    };
  }
}
