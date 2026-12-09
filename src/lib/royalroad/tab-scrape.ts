import { sleep } from "../sites/dom";
import type { WorkChapter } from "../sites/types";
import {
  isCloudflareChallengeHtml,
  isSubstantialChapterHtml,
} from "../../content/royalroad/parse";

const CHAPTER_LOAD_TIMEOUT_MS = 90_000;
const CF_POLL_MS = 500;

function sleepMs(ms: number): Promise<void> {
  return sleep(ms);
}

async function waitTabComplete(
  tabId: number,
  timeoutMs = 60_000,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Timed out loading Royal Road chapter tab"));
    }, timeoutMs);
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
}

async function waitForChapterBody(
  tabId: number,
  timeoutMs = CHAPTER_LOAD_TIMEOUT_MS,
): Promise<{ title: string; html: string }> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "Chapter body not ready";
  while (Date.now() < deadline) {
    try {
      const res = (await chrome.tabs.sendMessage(tabId, {
        type: "GET_CHAPTER_BODY",
      })) as
        | { ok: true; chapter: { title: string; html: string } }
        | { ok: false; error: string };
      if (
        res?.ok &&
        res.chapter?.html &&
        isSubstantialChapterHtml(res.chapter.html)
      ) {
        return res.chapter;
      }
      lastError =
        !res?.ok && "error" in (res || {})
          ? (res as { error: string }).error
          : lastError;
      if (/cloudflare/i.test(lastError)) {
        await sleepMs(CF_POLL_MS);
        continue;
      }
    } catch {
      // content script not injected yet
    }

    try {
      const [{ result } = { result: null }] =
        await chrome.scripting.executeScript({
          target: { tabId },
          func: () => {
            const html = document.documentElement?.outerHTML || "";
            if (/Just a moment/i.test(html.slice(0, 2000))) {
              return { cf: true as const };
            }
            const el = document.querySelector(
              ".chapter-content, .chapter-inner.chapter-content",
            );
            const body = el?.innerHTML?.trim() || "";
            const title =
              document
                .querySelector("h1")
                ?.textContent?.replace(/\s+/g, " ")
                .trim() || "Chapter";
            return { cf: false as const, title, html: body };
          },
        });
      if (result && "cf" in result && result.cf) {
        await sleepMs(CF_POLL_MS);
        continue;
      }
      if (
        result &&
        "html" in result &&
        result.html &&
        isSubstantialChapterHtml(result.html)
      ) {
        return { title: result.title || "Chapter", html: result.html };
      }
    } catch {
      // scripting may lack permission mid-load
    }
    await sleepMs(CF_POLL_MS);
  }
  throw new Error(
    `Royal Road chapter timed out (${lastError}). Complete any Cloudflare check in a Royal Road tab, then retry.`,
  );
}

/**
 * Navigate one background tab through chapter URLs and collect HTML.
 * Used when credentialed fetch is Cloudflare-blocked.
 */
export async function scrapeRoyalRoadChaptersViaTabs(
  chapters: Array<{ index: number; title: string; url: string }>,
  onProgress?: (detail: string, current: number, total: number) => void,
): Promise<WorkChapter[]> {
  if (!chapters.length) return [];

  const tab = await chrome.tabs.create({
    url: chapters[0]!.url,
    active: false,
  });
  if (tab.id == null)
    throw new Error("Could not open a background tab for Royal Road chapters");
  const tabId = tab.id;
  const out: WorkChapter[] = [];

  try {
    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i]!;
      onProgress?.(
        `Royal Road chapter ${ch.index}/${chapters.length}: ${ch.title}`,
        i,
        chapters.length,
      );
      if (i > 0) {
        await chrome.tabs.update(tabId, { url: ch.url });
      }
      await waitTabComplete(tabId);
      // Brief settle for CF interstitial → real page.
      await sleepMs(300);
      const body = await waitForChapterBody(tabId);
      if (isCloudflareChallengeHtml(body.html)) {
        throw new Error("Cloudflare challenge on chapter page");
      }
      out.push({
        index: ch.index,
        title: ch.title || body.title,
        url: ch.url,
        html: body.html,
      });
      onProgress?.(
        `Royal Road chapter ${ch.index}/${chapters.length} ready`,
        i + 1,
        chapters.length,
      );
      if (i + 1 < chapters.length) await sleepMs(250);
    }
    return out;
  } finally {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // already closed
    }
  }
}
