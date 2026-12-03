import { BookOrbitClient } from "../bookorbit/client";
import { ensureHostPermission, loadSettings } from "../bookorbit/settings";
import { isUpdateAvailable } from "./compare";
import { sourceFromLinkUrl } from "./light-meta";
import { offscreenLightMeta } from "./offscreen-client";
import { gapBeforeNextFetch, sourcePollOrder } from "./politeness";
import {
  FANFIC_POLL_STATUS_KEY,
  type FanficPollStatus,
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

function sortWatches(items: FanficWatch[]): FanficWatch[] {
  return [...items].sort((a, b) => {
    const sa = a.source ?? sourceFromLinkUrl(a.linkUrl) ?? undefined;
    const sb = b.source ?? sourceFromLinkUrl(b.linkUrl) ?? undefined;
    const ord = sourcePollOrder(sa) - sourcePollOrder(sb);
    if (ord !== 0) return ord;
    return a.bookId - b.bookId;
  });
}

/**
 * Light meta poll across BookOrbit watches (includeChapterHtml: false equivalent).
 * Reports update-available; never full-scrapes or pushes EPUB.
 */
export async function runLightPoll(opts?: {
  bookId?: number;
}): Promise<PollRunSummary & { watchesAvailable: boolean }> {
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("No API key configured. Open Options and paste a BookOrbit write API key.");
  }

  await setPollStatus({ running: true, lastError: undefined });
  await ensureHostPermission(settings.baseUrl);
  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());

  const { items, available } = await client.listFanficWatches();
  let watches = sortWatches(items.filter((w) => w.watched !== false && w.linkUrl));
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
          ? `No watched book ${opts.bookId}.`
          : "No watched books returned by BookOrbit."
      : "BookOrbit fanfic watches API not available yet (404/501).",
  };

  let first = true;
  for (const watch of watches) {
    if (!first) await gapBeforeNextFetch();
    first = false;

    const checkedAt = new Date().toISOString();
    try {
      const meta = await offscreenLightMeta(watch.linkUrl);
      const updateAvailable = isUpdateAvailable(meta, watch.baseline);
      await client.reportFanficCheckResult(watch.bookId, {
        checkedAt,
        updateAvailable,
        remote: {
          chapterCount: meta.chapterCount,
          updatedAt: meta.updatedAt,
          wordCount: meta.wordCount,
          complete: meta.complete,
          title: meta.title,
        },
        error: null,
      });
      summary.checked += 1;
      if (updateAvailable) summary.updates += 1;
    } catch (err) {
      summary.errors += 1;
      const message = err instanceof Error ? err.message : String(err);
      try {
        await client.reportFanficCheckResult(watch.bookId, {
          checkedAt,
          updateAvailable: false,
          remote: null,
          error: message,
        });
      } catch {
        // ignore secondary report failure
      }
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
