import type { ContentResponse, ExtensionMessage, WorkSnapshot } from "./types";

export interface SiteScraperHandlers {
  scrapeMetadata: () => WorkSnapshot | Promise<WorkSnapshot>;
  scrapeWithChapters: () => Promise<WorkSnapshot>;
}

/** Shared MV3 content-script message bridge for all site adapters. */
export function installContentListener(handlers: SiteScraperHandlers): void {
  chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
    void (async () => {
      try {
        if (message.type === "PING") {
          sendResponse({ ok: true, pong: true } satisfies ContentResponse);
          return;
        }
        if (message.type === "GET_WORK_SNAPSHOT") {
          const snapshot = message.includeChapterHtml
            ? await handlers.scrapeWithChapters()
            : await handlers.scrapeMetadata();
          sendResponse({ ok: true, snapshot } satisfies ContentResponse);
          return;
        }
        if (message.type === "FETCH_CHAPTERS") {
          const snapshot = await handlers.scrapeWithChapters();
          sendResponse({ ok: true, chapters: snapshot.chapters } satisfies ContentResponse);
          return;
        }
        sendResponse({ ok: false, error: "Unknown message" } satisfies ContentResponse);
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        } satisfies ContentResponse);
      }
    })();
    return true;
  });
}
