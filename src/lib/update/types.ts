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
  createdAt?: string;
  updatedAt?: string;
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

/** Runtime messages for Options ↔ SW and BookOrbit ↔ extension. */
export type FanficRuntimeMessage =
  | { type: "FANFIC_PING" }
  | { type: "FANFIC_CHECK_NOW"; bookId?: number }
  | { type: "FANFIC_DRAIN_PENDING_PULLS" }
  | { type: "FANFIC_PULL_UPDATE"; bookId: number; linkUrl: string; libraryId: number }
  | { type: "FANFIC_GET_POLL_STATUS" }
  | { type: "FANFIC_SET_POLL_INTERVAL"; pollInterval: PollInterval };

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

export interface FanficPollStatus {
  lastRunAt?: string;
  lastSummary?: PollRunSummary;
  lastError?: string;
  running?: boolean;
}
