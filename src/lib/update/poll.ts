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

async function loadWatchesForScan(
  client: BookOrbitClient,
  opts?: { libraryId?: number; bookId?: number; preferClaim?: boolean },
): Promise<{
  watches: FanficWatch[];
  available: boolean;
  leaseId?: string;
  claimId?: string;
  source: "claim" | "watches";
}> {
  // Prefer Nest deferred claim queue when present (scheduled + Scan coordination).
  if (opts?.preferClaim !== false) {
    const claimed = await client.claimFanficDetect({
      libraryId: opts?.libraryId,
      limit: 50,
    });
    if (claimed.available && claimed.result) {
      let watches = sortWatches(
        (claimed.result.items ?? []).filter((w) => w.enabled !== false && w.sourceUrl),
      );
      if (opts?.bookId != null) {
        watches = watches.filter((w) => w.bookId === opts.bookId);
      }
      if (opts?.libraryId != null) {
        watches = watches.filter(
          (w) => w.libraryId == null || w.libraryId === opts.libraryId,
        );
      }
      return {
        watches,
        available: true,
        leaseId: claimed.result.leaseId,
        claimId: claimed.result.claimId,
        source: "claim",
      };
    }
  }

  // Fallback / primary when claim API not shipped yet: enabled watches list.
  const { items, available } = await client.listFanficWatches({
    enabled: true,
    libraryId: opts?.libraryId,
  });
  let watches = sortWatches(items.filter((w) => w.enabled !== false && w.sourceUrl));
  if (opts?.bookId != null) {
    watches = watches.filter((w) => w.bookId === opts.bookId);
  }
  return { watches, available, source: "watches" };
}

/**
 * Light-meta Scan / detect across BookOrbit watches.
 * Hybrid: extension owns detect (cookies); Nest owns Pull/EPUB — never drains Pulls.
 * Flow: optional claim → light-meta → report-update (+ optional complete / progress).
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

  const loaded = await loadWatchesForScan(client, opts);
  const { watches, available, leaseId, claimId, source } = loaded;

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
          : opts?.libraryId
            ? `No enabled watches for library ${opts.libraryId}.`
            : source === "claim"
              ? "No claimable detect work from Nest."
              : "No enabled watches returned by BookOrbit."
      : "BookOrbit fanfic-watches API not available yet (404/501).",
  };

  void client
    .reportFanficDetectProgress({
      libraryId: opts?.libraryId,
      running: true,
      checked: 0,
      total: watches.length,
      pendingBookIds: watches.map((w) => w.bookId),
      detail: "Extension light-meta Scan started",
    })
    .catch(() => undefined);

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
      // Optional Nest claim ack (report-update also acks on Nest).
      void client
        .completeFanficDetect({
          bookId: watch.bookId,
          leaseId,
          claimId,
          ok: true,
        })
        .catch(() => undefined);
      summary.checked += 1;
      if (advanced) summary.updates += 1;
      // Nest owns Pull / auto-pull after report-update — do not drain here.
    } catch (err) {
      summary.errors += 1;
      const message = err instanceof Error ? err.message : String(err);
      console.warn("[Send to BookOrbit] light check failed", watch.bookId, message);
      void client
        .completeFanficDetect({
          bookId: watch.bookId,
          leaseId,
          claimId,
          ok: false,
          error: message,
        })
        .catch(() => undefined);
    }

    pending.delete(watch.bookId);
    void client
      .reportFanficDetectProgress({
        libraryId: opts?.libraryId,
        running: true,
        checked: summary.checked,
        total: watches.length,
        pendingBookIds: [...pending],
      })
      .catch(() => undefined);
  }

  void client
    .reportFanficDetectProgress({
      libraryId: opts?.libraryId,
      running: false,
      checked: summary.checked,
      total: watches.length,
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

/** Alarm backup: claim Nest detect queue (or fall back to watches list). */
export async function runClaimPollBackup(): Promise<
  PollRunSummary & { watchesAvailable: boolean; source: "claim" | "watches" }
> {
  return runLightPoll({ preferClaim: true });
}
