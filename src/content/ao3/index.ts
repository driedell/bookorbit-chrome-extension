import type { ContentResponse, ExtensionMessage } from "../../lib/sites/types";
import { scrapeWorkMetadata, scrapeWorkWithChapters } from "./scrape";

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  void (async () => {
    try {
      if (message.type === "PING") {
        sendResponse({ ok: true, pong: true } satisfies ContentResponse);
        return;
      }
      if (message.type === "GET_WORK_SNAPSHOT") {
        if (message.includeChapterHtml) {
          const snapshot = await scrapeWorkWithChapters(true);
          sendResponse({ ok: true, snapshot } satisfies ContentResponse);
        } else {
          const snapshot = scrapeWorkMetadata();
          sendResponse({ ok: true, snapshot } satisfies ContentResponse);
        }
        return;
      }
      if (message.type === "FETCH_CHAPTERS") {
        const snapshot = await scrapeWorkWithChapters(true);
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
