import { BookOrbitApiError, BookOrbitClient } from "../bookorbit/client";
import { ensureFanficCustomFields } from "../bookorbit/fanfic-fields";
import { mapWorkToMetadata } from "../bookorbit/metadata";
import { ensureHostPermission, loadSettings } from "../bookorbit/settings";
import { buildEpub } from "../epub/builder";
import { withCanonicalSourceUrl } from "../sites/canonical-url";
import type { ContentResponse, ExtensionMessage, WorkSnapshot } from "../sites/types";
import { sourceFromLinkUrl } from "./light-meta";
import { gapBeforeNextFetch, sourcePollOrder } from "./politeness";

export type PullProgressFn = (stage: string, detail?: string) => void;

export interface PullResult {
  bookId: number;
  replacedInPlace: boolean;
  filename: string;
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

/**
 * Open (or reuse) a tab on the Link URL, full-scrape via content script, build EPUB,
 * prefer in-place replace, fall back to delete+add until BookOrbit ships in-place.
 */
export async function pullFanficUpdate(opts: {
  bookId: number;
  linkUrl: string;
  libraryId: number;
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
  let openedByUs = true;

  try {
    // Wait for load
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
      chrome.tabs.get(tabId).then((t) => {
        if (t.status === "complete") {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      }).catch(() => undefined);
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

    const detail = await client.getBookDetail(bookId);
    const epubFiles = (detail.files || []).filter((f) => {
      const fmt = (f.format || "").toLowerCase();
      return fmt === "epub" || fmt === "kepub";
    });
    const primaryFile = epubFiles[0];

    let replacedInPlace = false;
    if (primaryFile) {
      try {
        onProgress?.("upload", "In-place EPUB replace…");
        await client.replaceBookEpubInPlace(
          bookId,
          primaryFile.id,
          epub.blob,
          epub.filename,
          (d) => onProgress?.("upload", d),
        );
        replacedInPlace = true;
      } catch (err) {
        if (
          err instanceof BookOrbitApiError &&
          (err.status === 404 || err.status === 501 || err.status === 405)
        ) {
          onProgress?.("upload", "In-place API missing — falling back to delete+add…");
          await client.replaceBookEpub(bookId, epub.blob, epub.filename, (d) =>
            onProgress?.("upload", d),
          );
          replacedInPlace = false;
        } else {
          throw err;
        }
      }
    } else {
      onProgress?.("upload", "No existing EPUB file — attaching…");
      await client.replaceBookEpub(bookId, epub.blob, epub.filename, (d) =>
        onProgress?.("upload", d),
      );
      replacedInPlace = false;
    }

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

    const after = await client.getBookDetail(bookId).catch(() => detail);
    const fileId = (after.files || []).find((f) => (f.format || "").toLowerCase() === "epub")?.id;

    await client.reportFanficPullComplete(bookId, {
      chapterCount: work.chapters.length,
      updatedAt: work.updatedAt,
      wordCount: work.wordCount,
      complete: work.complete,
      bookFileId: fileId,
      replacedInPlace,
    });

    onProgress?.("done", replacedInPlace ? "Pulled (in-place)" : "Pulled (delete+add fallback)");
    return { bookId, replacedInPlace, filename: epub.filename };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await client.reportFanficPullFailed(bookId, message);
    throw err;
  } finally {
    if (openedByUs) {
      try {
        await chrome.tabs.remove(tabId);
      } catch {
        // tab may already be closed
      }
    }
  }
}

/** Drain BookOrbit pending-pull queue (AO3 → FFN → Wattpad order). */
export async function drainPendingPulls(onProgress?: PullProgressFn): Promise<{
  pulls: number;
  errors: number;
  available: boolean;
}> {
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    return { pulls: 0, errors: 0, available: false };
  }
  await ensureHostPermission(settings.baseUrl);
  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());
  const { items, available } = await client.listFanficPendingPulls();
  if (!available || !items.length) {
    return { pulls: 0, errors: 0, available };
  }

  const sorted = [...items].sort((a, b) => {
    const sa = sourceFromLinkUrl(a.linkUrl) ?? undefined;
    const sb = sourceFromLinkUrl(b.linkUrl) ?? undefined;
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
        linkUrl: item.linkUrl,
        libraryId: item.libraryId,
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
