import { BookOrbitClient } from "../bookorbit/client";
import { loadSettings } from "../bookorbit/settings";
import {
  FANFIC_PULL_PROGRESS_KEY,
  type FanficPullProgressBody,
  type FanficPullProgressState,
  type PullFetchMode,
  type PullProgressStage,
} from "./types";

const MIN_POST_INTERVAL_MS = 400;

let lastPostAt = 0;
let lastStage: PullProgressStage | null = null;
let lastPostedCurrent: number | undefined;
let inFlightBookId: number | null = null;
let inFlightMode: PullFetchMode | undefined;

function clampPercent(n: number | null | undefined): number | null | undefined {
  if (n == null || Number.isNaN(n)) return n;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/** Map pipeline stage → coarse overall percent when chapter % is unavailable. */
export function stageBaselinePercent(stage: PullProgressStage): number | null {
  switch (stage) {
    case "queued":
    case "opening":
      return null;
    case "scrape":
      return 10;
    case "epub":
      return 75;
    case "upload":
      return 88;
    case "metadata":
      return 96;
    case "done":
      return 100;
    case "error":
      return null;
    default:
      return null;
  }
}

/**
 * Map chapter scrape percent (0–100) into the scrape band of overall progress (~5–74).
 */
export function mapScrapePercent(chapterPercent: number | null | undefined): number | null {
  if (chapterPercent == null || Number.isNaN(chapterPercent)) return null;
  const p = Math.max(0, Math.min(100, chapterPercent));
  return Math.round(5 + (p / 100) * 69);
}

export async function readPullProgress(
  bookId?: number,
): Promise<FanficPullProgressState | null> {
  const stored = await chrome.storage.local.get(FANFIC_PULL_PROGRESS_KEY);
  const raw = stored[FANFIC_PULL_PROGRESS_KEY];
  if (!raw || typeof raw !== "object") return null;
  const state = raw as FanficPullProgressState;
  if (bookId != null && state.bookId !== bookId) return null;
  return state;
}

export async function clearPullProgress(bookId?: number): Promise<void> {
  if (bookId != null) {
    const cur = await readPullProgress();
    if (cur && cur.bookId !== bookId) return;
  }
  inFlightBookId = null;
  inFlightMode = undefined;
  lastStage = null;
  lastPostedCurrent = undefined;
  await chrome.storage.local.remove(FANFIC_PULL_PROGRESS_KEY);
}

export function beginPullProgress(bookId: number, mode?: PullFetchMode): void {
  inFlightBookId = bookId;
  inFlightMode = mode;
  lastStage = null;
  lastPostedCurrent = undefined;
  lastPostAt = 0;
}

export function setPullFetchMode(mode: PullFetchMode): void {
  inFlightMode = mode;
}

export function activePullBookId(): number | null {
  return inFlightBookId;
}

/**
 * Persist locally and POST to BookOrbit (404/501 = endpoint not shipped yet → no-op).
 * Throttles same-stage percent updates; stage changes and chapter `current` ticks always flush.
 */
export async function reportPullProgress(
  bookId: number,
  body: FanficPullProgressBody,
  opts?: { force?: boolean },
): Promise<FanficPullProgressState> {
  const stage = body.stage;
  const percent =
    body.percent === undefined
      ? stageBaselinePercent(stage)
      : clampPercent(body.percent);
  const updatedAt = new Date().toISOString();
  const state: FanficPullProgressState = {
    bookId,
    stage,
    detail: body.detail,
    percent: percent ?? null,
    current: body.current,
    total: body.total,
    mode: body.mode ?? inFlightMode,
    updatedAt,
  };

  await chrome.storage.local.set({ [FANFIC_PULL_PROGRESS_KEY]: state });

  const stageChanged = stage !== lastStage;
  const currentTick =
    body.current != null &&
    Number.isFinite(body.current) &&
    body.current !== lastPostedCurrent;
  const now = Date.now();
  const due =
    opts?.force || stageChanged || currentTick || now - lastPostAt >= MIN_POST_INTERVAL_MS;
  if (!due) return state;

  lastStage = stage;
  lastPostedCurrent = body.current;
  lastPostAt = now;

  try {
    const settings = await loadSettings();
    if (!settings.apiKey.trim()) return state;
    const client = new BookOrbitClient(settings.baseUrl, settings.apiKey.trim());
    await client.reportFanficPullProgress(bookId, {
      stage: state.stage,
      detail: state.detail,
      percent: state.percent,
      current: state.current,
      total: state.total,
      mode: state.mode,
    });
  } catch (err) {
    console.warn("[Send to BookOrbit] pull-progress POST failed", err);
  }
  return state;
}
