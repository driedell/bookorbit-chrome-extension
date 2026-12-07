import { BookOrbitApiError, BookOrbitClient } from "../bookorbit/client";
import { ensureHostPermission, loadSettings, saveSettings } from "../bookorbit/settings";
import { canonicalWorkUrl } from "../sites/canonical-url";
import { detectWorkPage } from "../sites/detect";

export type ProgressFn = (stage: string, detail?: string, percent?: number) => void;

export interface SendFromLinkOptions {
  libraryId: number;
  folderId?: number | null;
  /** Canonical or page URL for a supported fanfic work. Nest scrapes + builds EPUB. */
  url: string;
  onProgress?: ProgressFn;
  enableFanficWatch?: boolean;
  autoPull?: boolean;
}

export interface SendSuccess {
  bookId: number;
  filename: string;
  metadataWarnings: string[];
  overwritten: boolean;
  watchEnabled?: boolean;
  autoPull?: boolean;
  sourceUrl?: string;
}

function normalizeSendUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const detected = detectWorkPage(trimmed);
  if (!detected || detected.kind === "series") return trimmed;
  return canonicalWorkUrl(detected.source, trimmed);
}

/**
 * 1-click Send: Nest Import from Link (scrape + EPUB + create/overwrite + Watch prefs).
 * Extension never builds or uploads an EPUB.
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

  onProgress?.("import", "BookOrbit is scraping and building the EPUB…", 30);
  try {
    const result = await client.importFanficFromLink(libraryId, {
      url,
      folderId: folderId ?? undefined,
      enableWatch,
      autoPull,
    });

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
    if (err instanceof BookOrbitApiError) {
      const detail =
        typeof err.body === "object" &&
        err.body &&
        "message" in err.body &&
        (typeof (err.body as { message: unknown }).message === "string" ||
          Array.isArray((err.body as { message: unknown }).message))
          ? Array.isArray((err.body as { message: unknown }).message)
            ? ((err.body as { message: string[] }).message).join("; ")
            : String((err.body as { message: string }).message)
          : err.message;
      throw new Error(detail || err.message);
    }
    throw err;
  }
}
