import { BookOrbitClient } from "../bookorbit/client";
import { ensureHostPermission, loadSettings } from "../bookorbit/settings";
import { isUpdateAvailable, toBookOrbitUpdatedAt } from "./compare";
import { sourceFromLinkUrl } from "./light-meta";
import { offscreenLightMeta } from "./offscreen-client";
import { gapBeforeNextFetch, sourcePollOrder } from "./politeness";
import { drainPendingPulls } from "./pull";
import {
  FANFIC_POLL_STATUS_KEY,
  type FanficPollStatus,
  type FanficSite,
  type FanficWatch,
  type PollRunSummary,
} from "./types";

async function setPollStatus(partial: Partial<FanficPollStatus>): Promise<FanficPollStatus> {
  const cur = await getPollStatus();
  const next = { ...cur, ...partial };
  await chrome.storage.local.set({ [FANFIC_POLL_STATUS_KEY]: next });
  return next;
}

export async function getPollStatus(): Promise<FanficPollStatus> {
  const stored = await chrome.storage.local.get(FANFIC_POLL_STATUS_KEY);
  const raw = stored[FANFIC_POLL_STATUS_KEY];
  return raw && typeof raw === "object" ? (raw as FanficPollStatus) : {};
}

function watchSite(watch: FanficWatch): FanficSite {
  if (watch.site && watch.site !== "unknown") return watch.site;
  return sourceFromLinkUrl(watch.sourceUrl) ?? "unknown";
}

function sortWatches(items: FanficWatch[]): FanficWatch[] {
  return [...items].sort((a, b) => {
    const ord = sourcePollOrder(watchSite(a)) - sourcePollOrder(watchSite(b));
    if (ord !== 0) return ord;
    return a.bookId - b.bookId;
  });
}

/**
 * Light meta poll across BookOrbit watches (includeChapterHtml: false equivalent).
 * Reports via report-update; never full-scrapes or pushes EPUB.
 */
export async function runLightPoll(opts?: {
  bookId?: number;
}): Promise<PollRunSummary & { watchesAvailable: boolean }> {
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("No API key configured. Open Options and paste a BookOrbit write API key.");
  }

  await setPollStatus({ running: true, lastError: undefined });
  // Alarm path has no user gesture — require Options "Test connection" first.
  await ensureHostPermission(settings.baseUrl, { requestIfMissing: false });
  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());

  const { items, available } = await client.listFanficWatches({ enabled: true });
  let watches = sortWatches(items.filter((w) => w.enabled !== false && w.sourceUrl));
  if (opts?.bookId != null) {
    watches = watches.filter((w) => w.bookId === opts.bookId);
  }

  const summary: PollRunSummary = {
    checked: 0,
    updates: 0,
    errors: 0,
    pulls: 0,
    detail: available
      ? watches.length
        ? undefined
        : opts?.bookId
          ? `No enabled watch for book ${opts.bookId}.`
          : "No enabled watches returned by BookOrbit."
      : "BookOrbit fanfic-watches API not available yet (404/501).",
  };

  let first = true;
  for (const watch of watches) {
    if (!first) await gapBeforeNextFetch();
    first = false;

    try {
      const meta = await offscreenLightMeta(watch.sourceUrl);
      const advanced = isUpdateAvailable(meta, watch);
      const site = watchSite(watch) === "unknown" ? meta.source : watchSite(watch);
      await client.reportFanficWatchUpdate(watch.bookId, {
        chapterCount: meta.chapterCount,
        updatedAt: toBookOrbitUpdatedAt(meta.updatedAt),
        wordCount: meta.wordCount,
        site,
        unchanged: !advanced,
      });
      summary.checked += 1;
      if (advanced) {
        summary.updates += 1;
        // BookOrbit queues Pull on report-update when autoPull is on — drain promptly
        // (also covered by the post-poll drain; this starts the pull without waiting
        // for the rest of the watch list).
        if (watch.autoPull === true) {
          try {
            const drained = await drainPendingPulls({ bookId: watch.bookId });
            summary.pulls += drained.pulls;
            summary.errors += drained.errors;
          } catch (drainErr) {
            summary.errors += 1;
            console.warn(
              "[Send to BookOrbit] auto-pull drain failed",
              watch.bookId,
              drainErr instanceof Error ? drainErr.message : drainErr,
            );
          }
        }
      }
    } catch (err) {
      summary.errors += 1;
      console.warn(
        "[Send to BookOrbit] light check failed",
        watch.bookId,
        err instanceof Error ? err.message : err,
      );
    }
  }

  await setPollStatus({
    running: false,
    lastRunAt: new Date().toISOString(),
    lastSummary: summary,
    lastError: summary.errors && !summary.checked ? summary.detail : undefined,
  });
  return { ...summary, watchesAvailable: available };
}
