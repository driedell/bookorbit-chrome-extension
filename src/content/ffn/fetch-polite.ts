/** Spacing between successful chapter requests (serialized fill loop). */
export const FFN_CHAPTER_GAP_MS = 250;

/** Default attempts for ordinary chapter failures (empty body, 5xx, etc.). */
export const FFN_CHAPTER_RETRIES = 6;

/** Extra attempts when FFN returns HTTP 429. */
export const FFN_CHAPTER_429_RETRIES = 8;

/** Per-chapter retry backoff window (esp. 429). */
export const FFN_RETRY_BACKOFF_MIN_MS = 1_000;
export const FFN_RETRY_BACKOFF_MAX_MS = 5_000;

const BACKOFF_429_BASE_MS = 1_000;
const BACKOFF_OTHER_BASE_MS = 1_000;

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

function clampRetryBackoffMs(ms: number): number {
  return Math.min(
    FFN_RETRY_BACKOFF_MAX_MS,
    Math.max(FFN_RETRY_BACKOFF_MIN_MS, ms),
  );
}

/** Parse Retry-After as delta-seconds or HTTP-date → wait ms (clamped to retry window). */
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
    return clampRetryBackoffMs(sec * 1000);
  }
  const when = Date.parse(trimmed);
  if (!Number.isFinite(when)) return undefined;
  const delta = when - nowMs;
  if (delta <= 0) return undefined;
  return clampRetryBackoffMs(delta);
}

/**
 * Backoff before retry attempt `attempt` (1-based, after a failure).
 * Always clamped to 1000–5000ms. 429 honors Retry-After within that window.
 */
export function ffnRetryBackoffMs(
  attempt: number,
  opts?: { status?: number; retryAfterMs?: number },
): number {
  const n = Math.max(1, attempt);
  const is429 = opts?.status === 429;
  const base = is429 ? BACKOFF_429_BASE_MS : BACKOFF_OTHER_BASE_MS;
  const exp = clampRetryBackoffMs(base * 2 ** (n - 1));
  const fromHeader = opts?.retryAfterMs;
  if (typeof fromHeader === "number" && fromHeader > 0) {
    return clampRetryBackoffMs(Math.max(exp, fromHeader));
  }
  return exp;
}

export function ffnRetryLimit(status?: number): number {
  return status === 429 ? FFN_CHAPTER_429_RETRIES : FFN_CHAPTER_RETRIES;
}

export function isFfnRateLimited(err: unknown): boolean {
  if (err instanceof FfnFetchError) return err.status === 429;
  const msg = err instanceof Error ? err.message : String(err);
  return /\(429\)/.test(msg) || /rate.?limit/i.test(msg);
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
