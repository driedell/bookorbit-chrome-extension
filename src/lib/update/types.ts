import type { WorkSource } from "../sites/types";

export type PollInterval = "daily" | "weekly";

export interface FanficBaseline {
  chapterCount: number;
  updatedAt?: string;
  wordCount?: number;
  complete?: boolean;
}

export interface FanficWatch {
  bookId: number;
  libraryId: number;
  linkUrl: string;
  source?: WorkSource;
  watched?: boolean;
  updateAvailable?: boolean;
  baseline?: FanficBaseline | null;
}

export interface FanficPendingPull {
  bookId: number;
  libraryId: number;
  linkUrl: string;
  requestedAt?: string;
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

export interface CheckResultRemote {
  chapterCount: number;
  updatedAt?: string;
  wordCount?: number;
  complete?: boolean;
  title?: string;
}

export interface FanficCheckResultBody {
  checkedAt: string;
  updateAvailable: boolean;
  remote?: CheckResultRemote | null;
  error?: string | null;
}

export interface FanficPullCompleteBody {
  chapterCount: number;
  updatedAt?: string;
  wordCount?: number;
  complete?: boolean;
  bookFileId?: number;
  replacedInPlace: boolean;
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
  | { type: "FANFIC_PULL_UPDATE"; bookId: number; linkUrl: string; libraryId: number }
  | { type: "FANFIC_GET_POLL_STATUS" }
  | { type: "FANFIC_SET_POLL_INTERVAL"; pollInterval: PollInterval };

export const FANFIC_POLL_ALARM = "fanfic-update-poll";
export const FANFIC_POLL_STATUS_KEY = "fanficPollStatus";

export interface FanficPollStatus {
  lastRunAt?: string;
  lastSummary?: PollRunSummary;
  lastError?: string;
  running?: boolean;
}
