import { BookOrbitClient } from "../bookorbit/client";
import { ensureHostPermission, loadSettings } from "../bookorbit/settings";
import { isUpdateAvailable, toBookOrbitUpdatedAt } from "./compare";
import { sourceFromLinkUrl } from "./light-meta";
import { offscreenLightMeta } from "./offscreen-client";
import { gapBeforeNextFetch, sourcePollOrder } from "./politeness";
import {
  FANFIC_POLL_STATUS_KEY,
  type FanficPollStatus,
  type FanficSite,
  type FanficWatch,
  type PollRunSummary,
} from "./types";

const CLAIM_BATCH_LIMIT = 50;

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

function filterWatches(
  items: FanficWatch[],
  opts?: { libraryId?: number; bookId?: number },
): FanficWatch[] {
  let watches = sortWatches(items.filter((w) => w.enabled !== false && w.sourceUrl));
  if (opts?.bookId != null) {
    watches = watches.filter((w) => w.bookId === opts.bookId);
  }
  if (opts?.libraryId != null) {
    watches = watches.filter((w) => w.libraryId == null || w.libraryId === opts.libraryId);
  }
  return watches;
}

type LoadedBatch = {
  watches: FanficWatch[];
  available: boolean;
  leaseId?: string;
  claimId?: string;
  source: "claim" | "watches";
};

async function claimNextBatch(
  client: BookOrbitClient,
  opts?: { libraryId?: number; bookId?: number },
): Promise<LoadedBatch | null> {
  const claimed = await client.claimFanficDetect({
    libraryId: opts?.libraryId,
    bookId: opts?.bookId,
    limit: opts?.bookId != null ? 1 : CLAIM_BATCH_LIMIT,
  });
  if (!claimed.available || !claimed.result) return null;
  return {
    watches: filterWatches(claimed.result.items ?? [], opts),
    available: true,
    leaseId: claimed.result.leaseId,
    claimId: claimed.result.claimId,
    source: "claim",
  };
}

async function loadWatchesFallback(
  client: BookOrbitClient,
  opts?: { libraryId?: number; bookId?: number },
): Promise<LoadedBatch> {
  const { items, available } = await client.listFanficWatches({
    enabled: true,
    libraryId: opts?.libraryId,
  });
  return {
    watches: filterWatches(items, opts),
    available,
    source: "watches",
  };
}

async function processWatchBatch(
  client: BookOrbitClient,
  watches: FanficWatch[],
  opts: {
    libraryId?: number;
    leaseId?: string;
    claimId?: string;
    summary: PollRunSummary;
    checkedOffset: number;
    grandTotalHint: number;
  },
): Promise<void> {
  let first = true;
  const pending = new Set(watches.map((w) => w.bookId));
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
      void client
        .completeFanficDetect({
          bookId: watch.bookId,
          leaseId: opts.leaseId,
          claimId: opts.claimId,
          ok: true,
        })
        .catch(() => undefined);
      opts.summary.checked += 1;
      if (advanced) opts.summary.updates += 1;
    } catch (err) {
      opts.summary.errors += 1;
      const message = err instanceof Error ? err.message : String(err);
      console.warn("[Send to BookOrbit] light check failed", watch.bookId, message);
      void client
        .completeFanficDetect({
          bookId: watch.bookId,
          leaseId: opts.leaseId,
          claimId: opts.claimId,
          ok: false,
          error: message,
        })
        .catch(() => undefined);
    }

    pending.delete(watch.bookId);
    void client
      .reportFanficDetectProgress({
        libraryId: opts.libraryId,
        running: true,
        checked: opts.summary.checked,
        total: Math.max(opts.grandTotalHint, opts.checkedOffset + watches.length),
        pendingBookIds: [...pending],
      })
      .catch(() => undefined);
  }
}

/**
 * Light-meta Scan / detect across BookOrbit watches.
 * Hybrid: extension owns detect (cookies) and Pull EPUB; Nest owns watches / report-update enqueue.
 * Flow: claim batches until empty → light-meta → report-update (+ optional complete / progress).
 * Falls back to watches list once when claim API is unavailable.
 * Callers that may auto-queue Pull (FANFIC_SCAN / FANFIC_CHECK_NOW) should drain pending pulls after.
 */
export async function runLightPoll(opts?: {
  bookId?: number;
  libraryId?: number;
  /** When true (default for Scan), try POST /fanfic-detect/claim first. */
  preferClaim?: boolean;
}): Promise<
  PollRunSummary & {
    watchesAvailable: boolean;
    source: "claim" | "watches";
  }
> {
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) {
    throw new Error("No API key configured. Open Options and paste a BookOrbit write API key.");
  }

  await setPollStatus({ running: true, lastError: undefined });
  // Alarm / external wake has no user gesture — require Options "Test connection" first.
  await ensureHostPermission(settings.baseUrl, { requestIfMissing: false });
  const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());

  const summary: PollRunSummary = {
    checked: 0,
    updates: 0,
    errors: 0,
    pulls: 0,
  };

  let available = false;
  let source: "claim" | "watches" = "claim";
  let processedAny = false;

  const preferClaim = opts?.preferClaim !== false;

  if (preferClaim) {
    // Re-claim until Nest returns an empty batch so leftovers do not wait for the alarm.
    for (;;) {
      const batch = await claimNextBatch(client, opts);
      if (!batch) {
        if (!processedAny) {
          const fallback = await loadWatchesFallback(client, opts);
          available = fallback.available;
          source = "watches";
          if (fallback.watches.length > 0) {
            processedAny = true;
            void client
              .reportFanficDetectProgress({
                libraryId: opts?.libraryId,
                running: true,
                checked: 0,
                total: fallback.watches.length,
                pendingBookIds: fallback.watches.map((w) => w.bookId),
                detail: "Extension light-meta Scan started (watches fallback)",
              })
              .catch(() => undefined);
            await processWatchBatch(client, fallback.watches, {
              libraryId: opts?.libraryId,
              summary,
              checkedOffset: 0,
              grandTotalHint: fallback.watches.length,
            });
          }
        }
        break;
      }

      available = true;
      source = "claim";
      if (batch.watches.length === 0) {
        if (!processedAny) {
          summary.detail = opts?.bookId
            ? `No enabled watch for book ${opts.bookId}.`
            : opts?.libraryId
              ? `No enabled watches for library ${opts.libraryId}.`
              : "No claimable detect work from Nest.";
        }
        break;
      }

      if (!processedAny) {
        void client
          .reportFanficDetectProgress({
            libraryId: opts?.libraryId,
            running: true,
            checked: 0,
            total: batch.watches.length,
            pendingBookIds: batch.watches.map((w) => w.bookId),
            detail: "Extension light-meta Scan started",
          })
          .catch(() => undefined);
      }

      const checkedBefore = summary.checked;
      await processWatchBatch(client, batch.watches, {
        libraryId: opts?.libraryId,
        leaseId: batch.leaseId,
        claimId: batch.claimId,
        summary,
        checkedOffset: checkedBefore,
        grandTotalHint: checkedBefore + batch.watches.length,
      });
      processedAny = true;
    }
  } else {
    const fallback = await loadWatchesFallback(client, opts);
    available = fallback.available;
    source = "watches";
    if (fallback.watches.length > 0) {
      processedAny = true;
      void client
        .reportFanficDetectProgress({
          libraryId: opts?.libraryId,
          running: true,
          checked: 0,
          total: fallback.watches.length,
          pendingBookIds: fallback.watches.map((w) => w.bookId),
          detail: "Extension light-meta Scan started",
        })
        .catch(() => undefined);
      await processWatchBatch(client, fallback.watches, {
        libraryId: opts?.libraryId,
        summary,
        checkedOffset: 0,
        grandTotalHint: fallback.watches.length,
      });
    } else {
      summary.detail = available
        ? opts?.bookId
          ? `No enabled watch for book ${opts.bookId}.`
          : opts?.libraryId
            ? `No enabled watches for library ${opts.libraryId}.`
            : "No enabled watches returned by BookOrbit."
        : "BookOrbit fanfic-watches API not available yet (404/501).";
    }
  }

  if (!processedAny && !summary.detail) {
    summary.detail = available
      ? source === "claim"
        ? "No claimable detect work from Nest."
        : "No enabled watches returned by BookOrbit."
      : "BookOrbit fanfic-watches API not available yet (404/501).";
  }

  void client
    .reportFanficDetectProgress({
      libraryId: opts?.libraryId,
      running: false,
      checked: summary.checked,
      total: summary.checked + summary.errors,
      pendingBookIds: [],
      detail: summary.detail,
    })
    .catch(() => undefined);

  await setPollStatus({
    running: false,
    lastRunAt: new Date().toISOString(),
    lastSummary: summary,
    lastError: summary.errors && !summary.checked ? summary.detail : undefined,
  });
  return { ...summary, watchesAvailable: available, source };
}

/** Alarm backup: claim Nest detect queue until empty (or fall back to watches list). */
export async function runClaimPollBackup(): Promise<
  PollRunSummary & { watchesAvailable: boolean; source: "claim" | "watches" }
> {
  return runLightPoll({ preferClaim: true });
}
