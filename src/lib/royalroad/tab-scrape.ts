import { sleep } from "../sites/dom";
import type { WorkChapter } from "../sites/types";
import {
  isCloudflareChallengeHtml,
  isSubstantialChapterHtml,
} from "../../content/royalroad/parse";

const CHAPTER_LOAD_TIMEOUT_MS = 90_000;
const CF_POLL_MS = 500;

type ChapterBodyResult = {
  title: string;
  html: string;
  notesBeforeHtml?: string;
  notesAfterHtml?: string;
};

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

/** Inline DOM extract for scripting.executeScript fallback (no module imports). */
function extractChapterPartsInPage(): {
  cf: boolean;
  title?: string;
  html?: string;
  notesBeforeHtml?: string;
  notesAfterHtml?: string;
} {
  const pageHtml = document.documentElement?.outerHTML || "";
  if (/Just a moment/i.test(pageHtml.slice(0, 2000))) {
    return { cf: true };
  }

  const content = document.querySelector(
    ".chapter-content, .chapter-inner.chapter-content",
  );
  if (!content) {
    return { cf: false, title: "Chapter", html: "" };
  }

  const noteBody = (portlet: Element): string => {
    const body =
      portlet.querySelector(".portlet-body.author-note") ||
      portlet.querySelector(".author-note") ||
      portlet.querySelector(".portlet-body");
    return (body?.innerHTML || portlet.innerHTML || "").trim();
  };

  const isNote = (el: Element) => el.classList.contains("author-note-portlet");

  const parent = content.parentElement;
  const portlets = Array.from(
    document.querySelectorAll(".author-note-portlet"),
  ).filter((el) => {
    if (content.contains(el)) return true;
    return parent != null && parent.contains(el) && !content.contains(el);
  });

  const before: string[] = [];
  const after: string[] = [];
  for (const portlet of portlets) {
    const html = noteBody(portlet);
    if (!html) continue;
    if (content.contains(portlet)) {
      let leading = true;
      for (const child of Array.from(content.children)) {
        if (child === portlet || child.contains(portlet)) break;
        if (!isNote(child)) {
          leading = false;
          break;
        }
      }
      if (leading) before.push(html);
      else after.push(html);
      continue;
    }
    const FOLLOWING = 4;
    const PRECEDING = 2;
    const pos = content.compareDocumentPosition(portlet);
    if (pos & FOLLOWING) after.push(html);
    else if (pos & PRECEDING) before.push(html);
    else after.push(html);
  }

  const clone = content.cloneNode(true) as Element;
  clone.querySelectorAll(".author-note-portlet").forEach((n) => n.remove());
  const title =
    document
      .querySelector("h1")
      ?.textContent?.replace(/\s+/g, " ")
      .trim() || "Chapter";
  return {
    cf: false,
    title,
    html: clone.innerHTML.trim(),
    notesBeforeHtml: before.join("\n").trim() || undefined,
    notesAfterHtml: after.join("\n").trim() || undefined,
  };
}

async function waitForChapterBody(
  tabId: number,
  timeoutMs = CHAPTER_LOAD_TIMEOUT_MS,
): Promise<ChapterBodyResult> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "Chapter body not ready";
  while (Date.now() < deadline) {
    try {
      const res = (await chrome.tabs.sendMessage(tabId, {
        type: "GET_CHAPTER_BODY",
      })) as
        | { ok: true; chapter: ChapterBodyResult }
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
          func: extractChapterPartsInPage,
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
        return {
          title: result.title || "Chapter",
          html: result.html,
          notesBeforeHtml: result.notesBeforeHtml,
          notesAfterHtml: result.notesAfterHtml,
        };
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
        notesBeforeHtml: body.notesBeforeHtml,
        notesAfterHtml: body.notesAfterHtml,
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
