import { BookOrbitClient } from "../bookorbit/client";
import { ensureFanficCustomFields } from "../bookorbit/fanfic-fields";
import { mapWorkToMetadata } from "../bookorbit/metadata";
import { ensureHostPermission, loadSettings } from "../bookorbit/settings";
import { buildEpub } from "../epub/builder";
import { withCanonicalSourceUrl } from "../sites/canonical-url";
import type { ContentResponse, ExtensionMessage, WorkSnapshot } from "../sites/types";
import { toBookOrbitUpdatedAt } from "./compare";
import { sourceFromLinkUrl } from "./light-meta";
import { gapBeforeNextFetch, sourcePollOrder } from "./politeness";
import type { FanficSite, FanficWatch } from "./types";

export type PullProgressFn = (stage: string, detail?: string) => void;

export interface PullResult {
  bookId: number;
  fileId?: number;
  replacedInPlace: true;
  filename: string;
  resume?: { chapterIndex?: number; percentage?: number };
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

async function scrapeFullWorkFromTab(tabId: number): Promise<WorkSnapshot> {
  await waitForContentScript(tabId);
  const res = (await chrome.tabs.sendMessage(tabId, {
    type: "GET_WORK_SNAPSHOT",
    includeChapterHtml: true,
  } satisfies ExtensionMessage)) as ContentResponse;
  if (!res?.ok || !("snapshot" in res) || !res.snapshot) {
    throw new Error(!res?.ok && "error" in res ? res.error : "Full scrape failed");
  }
  return res.snapshot;
}

function resolveSite(linkUrl: string, hinted?: FanficSite): FanficSite {
  if (hinted && hinted !== "unknown") return hinted;
  return sourceFromLinkUrl(linkUrl) ?? "unknown";
}

/**
 * Full-scrape via content script tab, build EPUB, in-place replace via
 * POST /books/:bookId/fanfic-watch/replace. No delete+add fallback (contract).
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

  onProgress?.("tab", "Opening work page for full scrape…");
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

    onProgress?.("scrape", "Fetching chapters…");
    const raw = await scrapeFullWorkFromTab(tabId);
    const work = withCanonicalSourceUrl({ ...raw });
    const chaptersReady = work.chapters.every((c) => Boolean(c.html?.trim()));
    if (!chaptersReady) {
      throw new Error("Chapter HTML incomplete after Pull scrape");
    }

    onProgress?.("epub", "Building EPUB…");
    const epub = await buildEpub(work);

    const site = resolveSite(linkUrl, opts.site ?? work.source);
    onProgress?.("upload", "In-place fanfic replace…");
    const replaced = await client.replaceFanficWatchEpub(
      bookId,
      epub.blob,
      epub.filename,
      {
        chapterCount: work.chapters.length,
        wordCount: work.wordCount,
        updatedAt: toBookOrbitUpdatedAt(work.updatedAt),
        site,
      },
      (d) => onProgress?.("upload", d),
    );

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

    onProgress?.("done", "Pulled (in-place replace)");
    return {
      bookId: replaced.bookId ?? bookId,
      fileId: replaced.fileId,
      replacedInPlace: true,
      filename: epub.filename,
      resume: replaced.resume,
    };
  } finally {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // tab may already be closed
    }
  }
}

/** Drain BookOrbit pending-pull queue (GET /fanfic-watches?pendingPull=true). */
export async function drainPendingPulls(onProgress?: PullProgressFn): Promise<{
  pulls: number;
  errors: number;
  available: boolean;
}> {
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
    .filter((w: FanficWatch) => w.sourceUrl && !w.pullUnsupported)
    .sort((a, b) => {
      const sa = resolveSite(a.sourceUrl, a.site);
      const sb = resolveSite(b.sourceUrl, b.site);
      const o = sourcePollOrder(sa) - sourcePollOrder(sb);
      return o !== 0 ? o : a.bookId - b.bookId;
    });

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
