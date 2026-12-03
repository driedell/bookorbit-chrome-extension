import { emitScrapeProgress, type ScrapeProgressFn } from "./scrape-progress";
import type {
  ContentResponse,
  ExtensionMessage,
  SeriesSnapshot,
  WorkSnapshot,
} from "./types";

export interface SiteScraperHandlers {
  scrapeMetadata: () => WorkSnapshot | Promise<WorkSnapshot>;
  scrapeWithChapters: (onProgress?: ScrapeProgressFn) => Promise<WorkSnapshot>;
  scrapeSeriesMetadata?: () => SeriesSnapshot | Promise<SeriesSnapshot>;
  scrapeSeriesWithWorks?: (
    onProgress?: ScrapeProgressFn,
  ) => Promise<{ series: SeriesSnapshot; works: WorkSnapshot[] }>;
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
          if (message.includeChapterHtml) {
            emitScrapeProgress("Fetching chapters…", { percent: 0 });
            const snapshot = await handlers.scrapeWithChapters(
              (detail, percent, current, total) => {
                emitScrapeProgress(detail, { percent, current, total });
              },
            );
            emitScrapeProgress("Chapters ready", { percent: 100 });
            sendResponse({ ok: true, snapshot } satisfies ContentResponse);
            return;
          }
          const snapshot = await handlers.scrapeMetadata();
          sendResponse({ ok: true, snapshot } satisfies ContentResponse);
          return;
        }
        if (message.type === "GET_SERIES_SNAPSHOT") {
          if (!handlers.scrapeSeriesMetadata || !handlers.scrapeSeriesWithWorks) {
            sendResponse({
              ok: false,
              error: "Series send is not supported on this page.",
            } satisfies ContentResponse);
            return;
          }
          if (message.includeChapterHtml) {
            emitScrapeProgress("Fetching series works…", { percent: 0 });
            const { series, works } = await handlers.scrapeSeriesWithWorks(
              (detail, percent, current, total) => {
                emitScrapeProgress(detail, { percent, current, total });
              },
            );
            emitScrapeProgress("Series works ready", { percent: 100 });
            sendResponse({ ok: true, series, works } satisfies ContentResponse);
            return;
          }
          const series = await handlers.scrapeSeriesMetadata();
          sendResponse({ ok: true, series } satisfies ContentResponse);
          return;
        }
        if (message.type === "FETCH_CHAPTERS") {
          const snapshot = await handlers.scrapeWithChapters(
            (detail, percent, current, total) => {
              emitScrapeProgress(detail, { percent, current, total });
            },
          );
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
