import {
  lightMetaFromAo3Document,
  lightMetaFromFfnDocument,
  lightMetaFromWattpadStory,
  sourceFromLinkUrl,
  wattpadStoryId,
} from "../lib/update/light-meta";
import type { LightMetaSnapshot } from "../lib/update/types";

type OffscreenRequest =
  | { type: "OFFSCREEN_PING" }
  | { type: "OFFSCREEN_LIGHT_META"; url: string };

type OffscreenResponse =
  | { ok: true; pong: true }
  | { ok: true; meta: LightMetaSnapshot }
  | { ok: false; error: string };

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
      parts?: Array<{ wordCount?: number; createDate?: string; modifyDate?: string }>;
    }>(`https://www.wattpad.com/api/v3/stories/${id}?fields=${encodeURIComponent(fields)}`);
    return lightMetaFromWattpadStory(story);
  }

  const html = await fetchHtml(url);
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (source === "ao3") {
    return lightMetaFromAo3Document(doc, url);
  }
  return lightMetaFromFfnDocument(doc, url);
}

chrome.runtime.onMessage.addListener((message: OffscreenRequest, _sender, sendResponse) => {
  if (message?.type !== "OFFSCREEN_PING" && message?.type !== "OFFSCREEN_LIGHT_META") {
    return false;
  }
  void (async () => {
    try {
      if (message.type === "OFFSCREEN_PING") {
        sendResponse({ ok: true, pong: true } satisfies OffscreenResponse);
        return;
      }
      const meta = await lightMetaForUrl(message.url);
      sendResponse({ ok: true, meta } satisfies OffscreenResponse);
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      } satisfies OffscreenResponse);
    }
  })();
  return true;
});
