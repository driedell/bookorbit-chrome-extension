/**
 * FFN chapter fetch pacing.
 *
 * Normal spacing: 250ms between successful chapter requests (serialized).
 *
 * Per-chapter retry schedule after a failure (including HTTP 429):
 *   wait 1s  → retry #1
 *   wait 5s  → retry #2
 *   wait 10s → retry #3
 *   wait 10s → retry #4
 *   wait 10s → retry #5
 *   wait 10s → retry #6
 *   wait 10s → retry #7
 * Then hard-fail that chapter (Send fails if contiguous 1..N is incomplete).
 *
 * Total attempts = 1 initial + 7 retries = 8.
 * Waits before retries = FFN_RETRY_WAIT_MS (length 7).
 */

/** Spacing between normal (successful-path) chapter requests. */
export const FFN_CHAPTER_GAP_MS = 250;

/**
 * Backoff waits before each retry of the same chapter, in order.
 * Index 0 = wait after 1st failure, … index 6 = wait after 7th failure.
 */
export const FFN_RETRY_WAIT_MS = [1_000, 5_000, 10_000, 10_000, 10_000, 10_000, 10_000] as const;

/** Total fetch attempts per chapter (1 initial + FFN_RETRY_WAIT_MS.length retries). */
export const FFN_CHAPTER_ATTEMPTS = 1 + FFN_RETRY_WAIT_MS.length;

export class FfnFetchError extends Error {
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(message: string, opts?: { status?: number; retryAfterMs?: number }) {
    super(message);
    this.name = "FfnFetchError";
    this.status = opts?.status;
    this.retryAfterMs = opts?.retryAfterMs;
  }
}

/** Parse Retry-After as delta-seconds or HTTP-date → raw wait ms (uncapped). */
export function parseRetryAfterMs(
  header: string | null | undefined,
  nowMs: number = Date.now(),
): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const sec = Number(trimmed);
    if (!Number.isFinite(sec) || sec < 0) return undefined;
    return sec * 1000;
  }
  const when = Date.parse(trimmed);
  if (!Number.isFinite(when)) return undefined;
  const delta = when - nowMs;
  if (delta <= 0) return undefined;
  return delta;
}

/**
 * Wait before retry after failed attempt `failedAttempt` (1-based: 1 = first failure).
 * Uses the fixed schedule; if Retry-After is present and larger, take the max
 * so we do not retry sooner than the server asked.
 */
export function ffnRetryBackoffMs(
  failedAttempt: number,
  opts?: { retryAfterMs?: number },
): number {
  const idx = Math.max(0, Math.min(FFN_RETRY_WAIT_MS.length - 1, failedAttempt - 1));
  const scheduled = FFN_RETRY_WAIT_MS[idx];
  const fromHeader = opts?.retryAfterMs;
  if (typeof fromHeader === "number" && fromHeader > scheduled) {
    return fromHeader;
  }
  return scheduled;
}

/** @deprecated Prefer FFN_CHAPTER_ATTEMPTS — kept for call-site clarity. */
export function ffnRetryLimit(_status?: number): number {
  return FFN_CHAPTER_ATTEMPTS;
}

export function isFfnRateLimited(err: unknown): boolean {
  if (err instanceof FfnFetchError) return err.status === 429;
  const msg = err instanceof Error ? err.message : String(err);
  return /\(429\)/.test(msg) || /rate.?limit/i.test(msg);
}

/** Progress line during a cooldown before retrying a specific chapter. */
export function ffnRetryWaitMessage(waitMs: number, chapterNum: number, rateLimited: boolean): string {
  const secs = Math.max(1, Math.ceil(waitMs / 1000));
  if (rateLimited) {
    return `Rate-limited by FanFiction.net — waiting ${secs}s before retrying Chapter ${chapterNum}...`;
  }
  return `Chapter ${chapterNum} fetch failed — waiting ${secs}s before retry...`;
}

/** User-facing incomplete-export copy after retries are exhausted. */
export function ffnIncompleteExportMessage(
  loaded: number,
  expected: number,
  opts?: { rateLimited?: boolean; indexes?: string },
): string {
  const indexBit = opts?.indexes ? ` (got indexes ${opts.indexes})` : "";
  const rateBit = opts?.rateLimited
    ? " FanFiction.net rate-limited the request (HTTP 429)."
    : "";
  return (
    `FanFiction.net export incomplete: loaded ${loaded} of ${expected} chapters${indexBit}.` +
    rateBit +
    " Wait 1–2 minutes, refresh the story page, then try Send again."
  );
}
