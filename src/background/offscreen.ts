import { scrapeWorkWithChaptersFromDocument } from "../content/ao3/scrape";
import {
  lightMetaFromAo3Document,
  lightMetaFromFfnDocument,
  lightMetaFromRoyalRoadDocument,
  lightMetaFromWattpadStory,
  sourceFromLinkUrl,
  wattpadStoryId,
} from "../lib/update/light-meta";
import type { LightMetaSnapshot } from "../lib/update/types";
import type { WorkSnapshot } from "../lib/sites/types";

type OffscreenRequest =
  | { type: "OFFSCREEN_PING" }
  | { type: "OFFSCREEN_LIGHT_META"; url: string }
  | { type: "OFFSCREEN_FULL_SCRAPE"; url: string };

type OffscreenResponse =
  | { ok: true; pong: true }
  | { ok: true; meta: LightMetaSnapshot }
  | { ok: true; snapshot: WorkSnapshot; mode: "offscreen" }
  | { ok: false; error: string; code?: "UNSUPPORTED_OFFSCREEN" };

function emitScrapeProgress(
  detail: string,
  percent?: number,
  current?: number,
  total?: number,
): void {
  try {
    void chrome.runtime
      .sendMessage({
        type: "OFFSCREEN_FULL_SCRAPE_PROGRESS",
        stage: "scrape",
        detail,
        percent,
        current,
        total,
      })
      .catch(() => undefined);
  } catch {
    /* SW may ignore */
  }
}

async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) {
    throw new Error(`Failed to fetch (${res.status}): ${url}`);
  }
  return res.text();
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch JSON (${res.status}): ${url}`);
  }
  return res.json() as Promise<T>;
}

async function lightMetaForUrl(url: string): Promise<LightMetaSnapshot> {
  const source = sourceFromLinkUrl(url);
  if (!source) {
    throw new Error(`Unsupported fanfic Link URL: ${url}`);
  }

  if (source === "wattpad") {
    const id = wattpadStoryId(url);
    const fields = [
      "id",
      "title",
      "completed",
      "createDate",
      "modifyDate",
      "numParts",
      "length",
      "parts(id,createDate,modifyDate,wordCount)",
    ].join(",");
    const story = await fetchJson<{
      id: number;
      title?: string;
      completed?: boolean;
      modifyDate?: string;
      createDate?: string;
      length?: number;
      numParts?: number;
      parts?: Array<{
        wordCount?: number;
        createDate?: string;
        modifyDate?: string;
      }>;
    }>(
      `https://www.wattpad.com/api/v3/stories/${id}?fields=${encodeURIComponent(fields)}`,
    );
    return lightMetaFromWattpadStory(story);
  }

  const html = await fetchHtml(url);
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (source === "ao3") {
    return lightMetaFromAo3Document(doc, url);
  }
  if (source === "royalroad") {
    return lightMetaFromRoyalRoadDocument(doc, url);
  }
  return lightMetaFromFfnDocument(doc, url);
}

/**
 * Quiet full scrape without a browser tab.
 * AO3 is supported (credentials:include fetch + DOMParser).
 * FFN/Wattpad still need a content-script tab (cookie + DOM quirks) → UNSUPPORTED_OFFSCREEN.
 */
async function fullScrapeForUrl(url: string): Promise<WorkSnapshot> {
  const source = sourceFromLinkUrl(url);
  if (!source) {
    throw new Error(`Unsupported fanfic Link URL: ${url}`);
  }
  if (source !== "ao3") {
    const err = new Error(
      `Offscreen full scrape not supported for ${source}; use background tab`,
    ) as Error & { code?: string };
    err.code = "UNSUPPORTED_OFFSCREEN";
    throw err;
  }

  emitScrapeProgress("Fetching work page…", 2);
  const html = await fetchHtml(url);
  const doc = new DOMParser().parseFromString(html, "text/html");
  return scrapeWorkWithChaptersFromDocument(
    doc,
    url,
    (detail, percent, current, total) => {
      emitScrapeProgress(detail, percent, current, total);
    },
    null,
  );
}

chrome.runtime.onMessage.addListener(
  (message: OffscreenRequest, _sender, sendResponse) => {
    if (
      message?.type !== "OFFSCREEN_PING" &&
      message?.type !== "OFFSCREEN_LIGHT_META" &&
      message?.type !== "OFFSCREEN_FULL_SCRAPE"
    ) {
      return false;
    }
    void (async () => {
      try {
        if (message.type === "OFFSCREEN_PING") {
          sendResponse({ ok: true, pong: true } satisfies OffscreenResponse);
          return;
        }
        if (message.type === "OFFSCREEN_LIGHT_META") {
          const meta = await lightMetaForUrl(message.url);
          sendResponse({ ok: true, meta } satisfies OffscreenResponse);
          return;
        }
        const snapshot = await fullScrapeForUrl(message.url);
        sendResponse({
          ok: true,
          snapshot,
          mode: "offscreen",
        } satisfies OffscreenResponse);
      } catch (err) {
        const code =
          err && typeof err === "object" && "code" in err
            ? String((err as { code?: string }).code)
            : undefined;
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          code:
            code === "UNSUPPORTED_OFFSCREEN"
              ? "UNSUPPORTED_OFFSCREEN"
              : undefined,
        } satisfies OffscreenResponse);
      }
    })();
    return true;
  },
);
