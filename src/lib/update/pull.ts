import { BookOrbitClient } from "../bookorbit/client";
import { ensureFanficCustomFields } from "../bookorbit/fanfic-fields";
import { mapWorkToMetadata } from "../bookorbit/metadata";
import { ensureHostPermission, loadSettings } from "../bookorbit/settings";
import { buildEpub } from "../epub/builder";
import { fetchFichubFfnEpub, FichubError } from "../fichub/client";
import { withCanonicalSourceUrl } from "../sites/canonical-url";
import type { ContentResponse, ExtensionMessage, WorkSnapshot } from "../sites/types";
import { toBookOrbitUpdatedAt } from "./compare";
import { sourceFromLinkUrl } from "./light-meta";
import { OffscreenUnsupportedError, offscreenFullScrape } from "./offscreen-client";
import { gapBeforeNextFetch, sourcePollOrder } from "./politeness";
import {
  beginPullProgress,
  clearPullProgress,
  mapScrapePercent,
  reportPullProgress,
  setPullFetchMode,
} from "./pull-progress";
import type { FanficSite, PullFetchMode } from "./types";

export type PullProgressFn = (stage: string, detail?: string) => void;

export interface PullResult {
  bookId: number;
  fileId?: number;
  replacedInPlace: true;
  filename: string;
  resume?: { chapterIndex?: number; percentage?: number };
  fetchMode: PullFetchMode;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForContentScript(tabId: number, attempts = 40): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = (await chrome.tabs.sendMessage(tabId, {
        type: "PING",
      } satisfies ExtensionMessage)) as ContentResponse;
      if (res?.ok) return;
    } catch {
      // content script not ready
    }
    await sleep(250);
  }
  throw new Error("Timed out waiting for the site content script. Is the Link URL supported?");
}

async function scrapeFullWorkFromTab(
  tabId: number,
  onChapterProgress?: (detail: string, percent?: number, current?: number, total?: number) => void,
): Promise<WorkSnapshot> {
  await waitForContentScript(tabId);

  const listener = (message: unknown) => {
    if (!message || typeof message !== "object") return;
    const msg = message as Record<string, unknown>;
    if (msg.type !== "SEND_PROGRESS") return;
    onChapterProgress?.(
      typeof msg.detail === "string" ? msg.detail : "Fetching…",
      typeof msg.percent === "number" ? msg.percent : undefined,
      typeof msg.current === "number" ? msg.current : undefined,
      typeof msg.total === "number" ? msg.total : undefined,
    );
  };
  chrome.runtime.onMessage.addListener(listener);
  try {
    const res = (await chrome.tabs.sendMessage(tabId, {
      type: "GET_WORK_SNAPSHOT",
      includeChapterHtml: true,
    } satisfies ExtensionMessage)) as ContentResponse;
    if (!res?.ok || !("snapshot" in res) || !res.snapshot) {
      throw new Error(!res?.ok && "error" in res ? res.error : "Full scrape failed");
    }
    return res.snapshot;
  } finally {
    chrome.runtime.onMessage.removeListener(listener);
  }
}

function resolveSite(linkUrl: string, hinted?: FanficSite): FanficSite {
  if (hinted && hinted !== "unknown") return hinted;
  return sourceFromLinkUrl(linkUrl) ?? "unknown";
}

async function scrapeViaBackgroundTab(
  linkUrl: string,
  bookId: number,
  onProgress?: PullProgressFn,
): Promise<WorkSnapshot> {
  setPullFetchMode("tab");
  await reportPullProgress(bookId, {
    stage: "opening",
    detail: "Opening background tab for full scrape…",
    percent: null,
    mode: "tab",
  });
  onProgress?.("tab", "Opening background tab for full scrape…");

  const tab = await chrome.tabs.create({ url: linkUrl, active: false });
  if (tab.id == null) {
    throw new Error("Could not open a tab for Pull update");
  }
  const tabId = tab.id;

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        chrome.tabs.onUpdated.removeListener(listener);
        reject(new Error("Timed out loading the work page"));
      }, 60_000);
      const listener = (id: number, info: chrome.tabs.TabChangeInfo) => {
        if (id === tabId && info.status === "complete") {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      };
      chrome.tabs.onUpdated.addListener(listener);
      chrome.tabs
        .get(tabId)
        .then((t) => {
          if (t.status === "complete") {
            clearTimeout(timer);
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
          }
        })
        .catch(() => undefined);
    });

    await reportPullProgress(bookId, {
      stage: "scrape",
      detail: "Fetching chapters…",
      percent: 10,
      mode: "tab",
    });
    onProgress?.("scrape", "Fetching chapters…");

    return await scrapeFullWorkFromTab(tabId, (detail, percent, current, total) => {
      onProgress?.("scrape", detail);
      void reportPullProgress(bookId, {
        stage: "scrape",
        detail,
        percent: mapScrapePercent(percent),
        current,
        total,
        mode: "tab",
      });
    });
  } finally {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // tab may already be closed
    }
  }
}

async function scrapeQuietly(
  linkUrl: string,
  bookId: number,
  onProgress?: PullProgressFn,
): Promise<{ work: WorkSnapshot; mode: PullFetchMode }> {
  const source = sourceFromLinkUrl(linkUrl);

  // Prefer offscreen (no tab strip flash). AO3 is supported; others fall through.
  if (source === "ao3") {
    try {
      setPullFetchMode("offscreen");
      await reportPullProgress(bookId, {
        stage: "opening",
        detail: "Fetching quietly (no tab)…",
        percent: null,
        mode: "offscreen",
      });
      onProgress?.("opening", "Fetching quietly (no tab)…");

      const work = await offscreenFullScrape(linkUrl, (p) => {
        onProgress?.("scrape", p.detail || "Fetching chapters…");
        void reportPullProgress(bookId, {
          stage: "scrape",
          detail: p.detail || "Fetching chapters…",
          percent: mapScrapePercent(p.percent),
          current: p.current,
          total: p.total,
          mode: "offscreen",
        });
      });
      return { work, mode: "offscreen" };
    } catch (err) {
      if (err instanceof OffscreenUnsupportedError) {
        // fall through
      } else {
        console.warn(
          "[Send to BookOrbit] offscreen Pull scrape failed; falling back to background tab",
          err,
        );
      }
    }
  }

  const work = await scrapeViaBackgroundTab(linkUrl, bookId, onProgress);
  return { work, mode: "tab" };
}

/**
 * Gather EPUB in the extension (AO3/Wattpad scrape + local builder; FFN FicHub first),
 * then in-place replace via POST /books/:bookId/fanfic-watch/replace.
 * Chapter `N. ` prefixes come from the extension EPUB builder (not Nest).
 */
export async function pullFanficUpdate(opts: {
  bookId: number;
  linkUrl: string;
  libraryId: number;
  site?: FanficSite;
  onProgress?: PullProgressFn;
}): Promise<PullResult> {
  const { bookId, linkUrl, libraryId, onProgress } = opts;
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("No API key configured. Open Options and paste a BookOrbit write API key.");
  }

  await ensureHostPermission(settings.baseUrl);
  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());

  beginPullProgress(bookId);
  await reportPullProgress(
    bookId,
    { stage: "queued", detail: "Pull started…", percent: null },
    { force: true },
  );

  try {
    const hintedSite = resolveSite(linkUrl, opts.site);
    let work: WorkSnapshot;
    let mode: PullFetchMode;
    let epubBlob: Blob;
    let epubFilename: string;

    if (hintedSite === "ffn") {
      try {
        setPullFetchMode("offscreen");
        await reportPullProgress(bookId, {
          stage: "scrape",
          detail: "Fetching FFN EPUB from FicHub…",
          percent: 20,
          mode: "offscreen",
        });
        onProgress?.("fichub", "Fetching FFN EPUB from FicHub…");
        const fichub = await fetchFichubFfnEpub(linkUrl);
        work = withCanonicalSourceUrl({ ...fichub.work });
        mode = "offscreen";
        epubBlob = fichub.blob;
        epubFilename = fichub.filename;
        await reportPullProgress(bookId, {
          stage: "epub",
          detail: "Using FicHub EPUB…",
          percent: 75,
          mode,
        });
        onProgress?.("epub", "Using FicHub EPUB…");
      } catch (err) {
        const msg = err instanceof FichubError || err instanceof Error ? err.message : String(err);
        console.warn(
          "[Send to BookOrbit] FicHub Pull failed; falling back to browser scrape",
          msg,
        );
        await reportPullProgress(bookId, {
          stage: "scrape",
          detail: `FicHub unavailable; scraping FFN…`,
          percent: 25,
        });
        onProgress?.("fallback", `FicHub unavailable; scraping FFN…`);
        const scraped = await scrapeQuietly(linkUrl, bookId, onProgress);
        work = withCanonicalSourceUrl({ ...scraped.work });
        mode = scraped.mode;
        const chaptersReady = work.chapters.every((c) => Boolean(c.html?.trim()));
        if (!chaptersReady) {
          throw new Error("Chapter HTML incomplete after Pull scrape");
        }
        await reportPullProgress(bookId, {
          stage: "epub",
          detail: "Building EPUB…",
          percent: 75,
          mode,
        });
        onProgress?.("epub", "Building EPUB…");
        const built = await buildEpub(work, {
          onProgress: (_stage, detail) => onProgress?.("epub", detail),
        });
        epubBlob = built.blob;
        epubFilename = built.filename;
      }
    } else {
      const scraped = await scrapeQuietly(linkUrl, bookId, onProgress);
      work = withCanonicalSourceUrl({ ...scraped.work });
      mode = scraped.mode;
      const chaptersReady = work.chapters.every((c) => Boolean(c.html?.trim()));
      if (!chaptersReady) {
        throw new Error("Chapter HTML incomplete after Pull scrape");
      }

      await reportPullProgress(bookId, {
        stage: "epub",
        detail: "Building EPUB…",
        percent: 75,
        mode,
      });
      onProgress?.("epub", "Building EPUB…");
      const built = await buildEpub(work, {
        onProgress: (_stage, detail) => onProgress?.("epub", detail),
      });
      epubBlob = built.blob;
      epubFilename = built.filename;
    }

    const site = resolveSite(linkUrl, opts.site ?? work.source);
    await reportPullProgress(bookId, {
      stage: "upload",
      detail: "In-place fanfic replace…",
      percent: 88,
      mode,
    });
    onProgress?.("upload", "In-place fanfic replace…");
    const replaced = await client.replaceFanficWatchEpub(
      bookId,
      epubBlob,
      epubFilename,
      {
        chapterCount: work.chapters.length,
        wordCount: work.wordCount,
        updatedAt: toBookOrbitUpdatedAt(work.updatedAt),
        site,
      },
      (d) => onProgress?.("upload", d),
    );

    await reportPullProgress(bookId, {
      stage: "metadata",
      detail: "Refreshing metadata…",
      percent: 96,
      mode,
    });
    onProgress?.("metadata", "Refreshing metadata…");
    try {
      const { me } = await client.validateKey();
      const ensured = await ensureFanficCustomFields(
        client,
        libraryId,
        me.permissions,
        me.isSuperuser,
      ).catch(async () => ({
        fields: await client.listActiveCustomMetadataFields().catch(() => []),
        created: [] as string[],
        enabled: [] as string[],
        warnings: [] as string[],
        canManageLibraries: false,
      }));
      const mapped = mapWorkToMetadata(work, libraryId, ensured.fields);
      await client.patchMetadata(bookId, mapped.dto);
    } catch (err) {
      console.warn("[Send to BookOrbit] Pull metadata patch failed", err);
    }

    await reportPullProgress(
      bookId,
      { stage: "done", detail: "Pulled (in-place replace)", percent: 100, mode },
      { force: true },
    );
    onProgress?.("done", "Pulled (in-place replace)");
    await clearPullProgress(bookId);

    return {
      bookId: replaced.bookId ?? bookId,
      fileId: replaced.fileId,
      replacedInPlace: true,
      filename: epubFilename,
      resume: replaced.resume,
      fetchMode: mode,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    await reportPullProgress(
      bookId,
      { stage: "error", detail, percent: null },
      { force: true },
    ).catch(() => undefined);
    throw err;
  }
}

export interface DrainPendingPullsOpts {
  /** When set, only pull this book from the pending queue (wake-on-click). */
  bookId?: number;
  onProgress?: PullProgressFn;
}

/**
 * Resolve linkUrl/libraryId for a book-scoped Pull wake.
 * Prefers GET /books/:bookId/fanfic-watch; falls back to pendingPull list with
 * short retries (requestPull → sendMessage race).
 */
export async function resolvePullTarget(bookId: number): Promise<{
  bookId: number;
  linkUrl: string;
  libraryId: number;
  site?: FanficSite;
}> {
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("No API key configured. Open Options and paste a BookOrbit write API key.");
  }
  // External wake has no user gesture — never call permissions.request here.
  await ensureHostPermission(settings.baseUrl, { requestIfMissing: false });
  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());

  const fromWatch = await client.getFanficWatch(bookId);
  if (fromWatch?.sourceUrl && !fromWatch.pullUnsupported) {
    return {
      bookId,
      linkUrl: fromWatch.sourceUrl,
      libraryId: fromWatch.libraryId,
      site: fromWatch.site,
    };
  }
  if (fromWatch?.pullUnsupported) {
    throw new Error(`Pull is unsupported for book ${bookId}`);
  }

  // Brief retries: BookOrbit may sendMessage right after requestPull commits.
  const delaysMs = [0, 250, 500, 1000];
  for (const delay of delaysMs) {
    if (delay > 0) await sleep(delay);
    const { items, available } = await client.listFanficWatches({ pendingPull: true });
    if (!available) {
      throw new Error("BookOrbit fanfic-watches API not available yet (404/501).");
    }
    const match = items.find((w) => w.bookId === bookId && w.sourceUrl && !w.pullUnsupported);
    if (match?.sourceUrl) {
      return {
        bookId,
        linkUrl: match.sourceUrl,
        libraryId: match.libraryId,
        site: match.site,
      };
    }
  }

  throw new Error(
    `No pullable fanfic watch found for book ${bookId}. Is Watch enabled with a Link URL?`,
  );
}

/**
 * Book-scoped wake: resolve watch (if needed) and run quiet/offscreen Pull.
 * Used by FANFIC_PULL_UPDATE from BookOrbit Details (`bookId` only).
 */
export async function wakeFanficPull(opts: {
  bookId: number;
  linkUrl?: string;
  libraryId?: number;
  onProgress?: PullProgressFn;
}): Promise<PullResult> {
  const { bookId, onProgress } = opts;
  if (opts.linkUrl && opts.libraryId != null) {
    return pullFanficUpdate({
      bookId,
      linkUrl: opts.linkUrl,
      libraryId: opts.libraryId,
      onProgress,
    });
  }
  const target = await resolvePullTarget(bookId);
  return pullFanficUpdate({
    bookId: target.bookId,
    linkUrl: target.linkUrl,
    libraryId: target.libraryId,
    site: target.site,
    onProgress,
  });
}

/** Drain BookOrbit pending-pull queue (GET /fanfic-watches?pendingPull=true). */
export async function drainPendingPulls(
  onProgressOrOpts?: PullProgressFn | DrainPendingPullsOpts,
): Promise<{
  pulls: number;
  errors: number;
  available: boolean;
}> {
  const opts: DrainPendingPullsOpts =
    typeof onProgressOrOpts === "function"
      ? { onProgress: onProgressOrOpts }
      : (onProgressOrOpts ?? {});
  const { bookId, onProgress } = opts;

  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    return { pulls: 0, errors: 0, available: false };
  }
  // Alarm / SW wake has no user gesture — never call permissions.request here.
  await ensureHostPermission(settings.baseUrl, { requestIfMissing: false });
  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());
  const { items, available } = await client.listFanficWatches({ pendingPull: true });
  if (!available || !items.length) {
    return { pulls: 0, errors: 0, available };
  }

  const sorted = [...items]
    .filter((w) => w.sourceUrl && !w.pullUnsupported)
    .filter((w) => (bookId != null ? w.bookId === bookId : true))
    .sort((a, b) => {
      const sa = resolveSite(a.sourceUrl, a.site);
      const sb = resolveSite(b.sourceUrl, b.site);
      const o = sourcePollOrder(sa) - sourcePollOrder(sb);
      return o !== 0 ? o : a.bookId - b.bookId;
    });

  if (bookId != null && !sorted.length) {
    // Book-scoped wake with empty pending queue: try direct resolve (race / already listed).
    try {
      onProgress?.("pull", `Pulling book ${bookId}…`);
      await wakeFanficPull({ bookId, onProgress });
      return { pulls: 1, errors: 0, available };
    } catch (err) {
      console.warn("[Send to BookOrbit] book-scoped pending pull failed", bookId, err);
      return { pulls: 0, errors: 1, available };
    }
  }

  let pulls = 0;
  let errors = 0;
  let first = true;
  for (const item of sorted) {
    if (!first) await gapBeforeNextFetch();
    first = false;
    try {
      onProgress?.("pull", `Pulling book ${item.bookId}…`);
      await pullFanficUpdate({
        bookId: item.bookId,
        linkUrl: item.sourceUrl,
        libraryId: item.libraryId,
        site: item.site,
        onProgress,
      });
      pulls += 1;
    } catch (err) {
      errors += 1;
      console.warn("[Send to BookOrbit] pending pull failed", item.bookId, err);
    }
  }
  return { pulls, errors, available };
}
