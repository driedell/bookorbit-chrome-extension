import { installContentListener } from "../../lib/sites/content-listener";
import type { ContentResponse, ExtensionMessage } from "../../lib/sites/types";
import {
  scrapeCurrentChapterBody,
  scrapeWorkMetadataAsync,
  scrapeWorkWithChapters,
} from "./scrape";

installContentListener({
  scrapeMetadata: () => scrapeWorkMetadataAsync(),
  scrapeWithChapters: (onProgress) => scrapeWorkWithChapters(onProgress),
});

/** Extra message for background-tab chapter body extraction. */
chrome.runtime.onMessage.addListener(
  (
    message: ExtensionMessage | { type: "GET_CHAPTER_BODY" },
    _sender,
    sendResponse,
  ) => {
    if (
      !message ||
      typeof message !== "object" ||
      message.type !== "GET_CHAPTER_BODY"
    ) {
      return false;
    }
    void (async () => {
      try {
        const body = scrapeCurrentChapterBody();
        sendResponse({ ok: true, chapter: body } satisfies
          | ContentResponse
          | {
              ok: true;
              chapter: {
                title: string;
                html: string;
                notesBeforeHtml?: string;
                notesAfterHtml?: string;
              };
            });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return true;
  },
);
