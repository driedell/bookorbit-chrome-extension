import type { WorkSource } from "../sites/types";

export type PollInterval = "daily" | "weekly";

/** BookOrbit site enum (includes unknown). */
export type FanficSite = WorkSource | "unknown";

/** Watch row from GET /fanfic-watches (BookOrbit contract). */
export interface FanficWatch {
  id: number;
  bookId: number;
  libraryId: number;
  enabled: boolean;
  sourceUrl: string;
  site: FanficSite;
  bookTitle?: string | null;
  organizationMode?: "book_per_file" | "book_per_folder";
  pullUnsupported?: boolean;
  /**
   * When true, BookOrbit queues Pull (`pullRequestedAt`) on newly available
   * report-update. Optional until BookOrbit ships `auto_pull` (tolerate missing).
   */
  autoPull?: boolean;
  baselineChapterCount?: number | null;
  baselineUpdatedAt?: string | null;
  baselineWordCount?: number | null;
  remoteChapterCount?: number | null;
  remoteUpdatedAt?: string | null;
  remoteWordCount?: number | null;
  updateAvailable?: boolean;
  updateAvailableAt?: string | null;
  lastCheckedAt?: string | null;
  pullRequestedAt?: string | null;
  lastPulledAt?: string | null;
  /** Present while Pull is in flight (BookOrbit echoes extension pull-progress POSTs). */
  pullProgress?: FanficPullProgressView | null;
  createdAt?: string;
  updatedAt?: string;
}

/** Body for PUT /books/:bookId/fanfic-watch */
export interface UpsertFanficWatchBody {
  enabled: boolean;
  /** Optional until BookOrbit ships auto_pull — extension retries without it on 400. */
  autoPull?: boolean;
  baselineChapterCount?: number | null;
  baselineUpdatedAt?: string | null;
  baselineWordCount?: number | null;
  site?: FanficSite;
}

/** Body for POST /books/:bookId/fanfic-watch/report-update */
export interface FanficReportUpdateBody {
  chapterCount?: number;
  updatedAt?: string;
  wordCount?: number;
  site?: FanficSite;
  /** When true, BookOrbit must not mark update-available. */
  unchanged?: boolean;
}

/** Pull scrape fetch mode (offscreen preferred; tab fallback). */
export type PullFetchMode = "offscreen" | "tab";

/**
 * Stages for POST /books/:bookId/fanfic-watch/pull-progress.
 * BookOrbit UI: indeterminate bar when percent is null/omitted; determinate when 0–100.
 */
export type PullProgressStage =
  | "queued"
  | "opening"
  | "scrape"
  | "epub"
  | "upload"
  | "metadata"
  | "done"
  | "error";

/** Body for POST /books/:bookId/fanfic-watch/pull-progress (extension → BookOrbit). */
export interface FanficPullProgressBody {
  stage: PullProgressStage;
  /** Human-readable status for the Details control. */
  detail?: string;
  /**
   * Overall 0–100 when known. Omit or null for indeterminate
   * (UI should show an indeterminate bar while pullRequestedAt is set).
   */
  percent?: number | null;
  /** Optional chapter/part counters while scraping. */
  current?: number;
  total?: number;
  /** How the extension is fetching the work (optional). */
  mode?: PullFetchMode;
}

/**
 * Echo shape BookOrbit should expose on FanficWatch / GET fanfic-watch
 * while a pull is pending (cleared when replace succeeds or pullRequestedAt clears).
 */
export interface FanficPullProgressView extends FanficPullProgressBody {
  updatedAt: string;
}

/** Local + FANFIC_GET_PULL_PROGRESS snapshot (includes bookId). */
export interface FanficPullProgressState extends FanficPullProgressView {
  bookId: number;
}

/** Query meta for POST /books/:bookId/fanfic-watch/replace */
export interface FanficReplaceMeta {
  chapterCount: number;
  wordCount?: number;
  updatedAt?: string;
  site?: FanficSite;
}

export interface FanficReplaceResult {
  bookId: number;
  fileId: number;
  watch?: FanficWatch;
  resume?: { chapterIndex?: number; percentage?: number };
}

export interface LightMetaSnapshot {
  source: WorkSource;
  sourceUrl: string;
  externalId: string;
  title?: string;
  chapterCount: number;
  updatedAt?: string;
  wordCount?: number;
  complete?: boolean;
}

export interface PollRunSummary {
  checked: number;
  updates: number;
  errors: number;
  pulls: number;
  detail?: string;
}

/**
 * Body for POST /fanfic-detect/claim (Nest deferred detect queue).
 * Nest may lag; client treats 404/501 as unavailable and falls back to watches list.
 */
export interface FanficDetectClaimBody {
  libraryId?: number;
  limit?: number;
}

/** Response for POST /fanfic-detect/claim */
export interface FanficDetectClaimResult {
  items: FanficWatch[];
  /** Lease / claim batch id when Nest queues detect work. */
  leaseId?: string;
  claimId?: string;
}

/** Body for POST /fanfic-detect/complete (optional; report-update also acks). */
export interface FanficDetectCompleteBody {
  bookId: number;
  leaseId?: string;
  claimId?: string;
  ok: boolean;
  error?: string;
}

/**
 * Optional progress while Scan runs (Nest library Checking badges).
 * Soft-fails when Nest has not shipped the endpoint.
 */
export interface FanficDetectProgressBody {
  libraryId?: number;
  running: boolean;
  checked?: number;
  total?: number;
  pendingBookIds?: number[];
  detail?: string;
}

/** Runtime messages for Options ↔ SW and BookOrbit ↔ extension. */
export type FanficRuntimeMessage =
  | { type: "FANFIC_PING" }
  | { type: "FANFIC_CHECK_NOW"; bookId?: number }
  /**
   * Library Scan FanFics wake (externally_connectable).
   * Nest / BookOrbit client send this; extension owns light-meta.
   */
  | { type: "FANFIC_SCAN"; libraryId?: number }
  /** Optional bookId = book-scoped drain (legacy; hybrid no-ops Pull). */
  | { type: "FANFIC_DRAIN_PENDING_PULLS"; bookId?: number }
  /**
   * Wake quiet Pull for one book. Hybrid tip: nestOwnsPull — no-op.
   */
  | { type: "FANFIC_PULL_UPDATE"; bookId: number; linkUrl?: string; libraryId?: number }
  | { type: "FANFIC_GET_POLL_STATUS" }
  | { type: "FANFIC_GET_PULL_PROGRESS"; bookId?: number }
  | { type: "FANFIC_SET_POLL_INTERVAL"; pollInterval: PollInterval }
  /** Legacy Nest-first AO3 assist (optional; hybrid Scan uses FANFIC_SCAN). */
  | {
      type: "FANFIC_ASSIST_LIGHT_META";
      libraryId?: number;
      items: Array<{ bookId: number; sourceUrl: string; site: "ao3" }>;
    };

/** Light meta poll cadence (Daily / Weekly). */
export const FANFIC_POLL_ALARM = "fanfic-update-poll";
/**
 * Short-interval drain of GET /fanfic-watches?pendingPull=true while Chrome runs.
 * Chrome alarms periodInMinutes minimum is 1.
 */
export const FANFIC_PENDING_PULL_ALARM = "fanfic-pending-pull";
/** Minutes between pending-pull queue polls (contract: short interval while Chrome runs). */
export const PENDING_PULL_PERIOD_MINUTES = 1;
export const FANFIC_POLL_STATUS_KEY = "fanficPollStatus";
/** chrome.storage.local key for the in-flight Pull progress snapshot. */
export const FANFIC_PULL_PROGRESS_KEY = "fanficPullProgress";

export interface FanficPollStatus {
  lastRunAt?: string;
  lastSummary?: PollRunSummary;
  lastError?: string;
  running?: boolean;
}
