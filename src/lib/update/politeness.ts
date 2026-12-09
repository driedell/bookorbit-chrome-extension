/**
 * Shared multi-fetch politeness for update light-checks and Pull chapter fetches.
 * Reuses FFN schedule: 250ms gap; on failure 1s → 5s → 10s×5 then hard-fail.
 */
import {
  FFN_CHAPTER_ATTEMPTS,
  FFN_CHAPTER_GAP_MS,
  FFN_RETRY_WAIT_MS,
  ffnRetryBackoffMs,
  parseRetryAfterMs,
} from "../../content/ffn/fetch-polite";
import { sleep } from "../sites/dom";

export {
  FFN_CHAPTER_ATTEMPTS as UPDATE_FETCH_ATTEMPTS,
  FFN_CHAPTER_GAP_MS as UPDATE_FETCH_GAP_MS,
  FFN_RETRY_WAIT_MS as UPDATE_RETRY_WAIT_MS,
  ffnRetryBackoffMs as updateRetryBackoffMs,
  parseRetryAfterMs,
};

export async function gapBeforeNextFetch(
  ms: number = FFN_CHAPTER_GAP_MS,
): Promise<void> {
  if (ms > 0) await sleep(ms);
}

export type FetchAttemptFn<T> = () => Promise<T>;

/**
 * Run a fetch with the shared retry schedule. Serializes naturally when awaited
 * in a loop with {@link gapBeforeNextFetch} between successes.
 */
export async function fetchWithUpdatePoliteness<T>(
  attempt: FetchAttemptFn<T>,
  opts?: {
    onWait?: (
      waitMs: number,
      failedAttempt: number,
      rateLimited: boolean,
    ) => void;
    isRateLimited?: (err: unknown) => boolean;
    retryAfterMsFromError?: (err: unknown) => number | undefined;
  },
): Promise<T> {
  let lastError: unknown;
  for (let n = 1; n <= FFN_CHAPTER_ATTEMPTS; n++) {
    try {
      return await attempt();
    } catch (err) {
      lastError = err;
      if (n >= FFN_CHAPTER_ATTEMPTS) break;
      const retryAfterMs = opts?.retryAfterMsFromError?.(err);
      const waitMs = ffnRetryBackoffMs(n, { retryAfterMs });
      const rateLimited =
        opts?.isRateLimited?.(err) ??
        (err instanceof Error &&
          (/\(429\)/.test(err.message) || /rate.?limit/i.test(err.message)));
      opts?.onWait?.(waitMs, n, rateLimited);
      await sleep(waitMs);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Stable sort key: AO3 first, then FFN, then Wattpad, then Royal Road, then unknown. */
export function sourcePollOrder(source: string | undefined): number {
  switch (source) {
    case "ao3":
      return 0;
    case "ffn":
      return 1;
    case "wattpad":
      return 2;
    case "royalroad":
      return 3;
    default:
      return 9;
  }
}
