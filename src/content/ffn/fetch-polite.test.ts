import { describe, expect, it } from "vitest";
import {
  ffnIncompleteExportMessage,
  ffnRetryBackoffMs,
  ffnRetryLimit,
  isFfnRateLimited,
  parseRetryAfterMs,
  FfnFetchError,
  FFN_CHAPTER_429_RETRIES,
  FFN_CHAPTER_GAP_MS,
  FFN_CHAPTER_RETRIES,
  FFN_RETRY_BACKOFF_MAX_MS,
  FFN_RETRY_BACKOFF_MIN_MS,
} from "./fetch-polite";

describe("FFN pacing constants", () => {
  it("uses 250ms inter-chapter gap and 1–5s retry window", () => {
    expect(FFN_CHAPTER_GAP_MS).toBe(250);
    expect(FFN_RETRY_BACKOFF_MIN_MS).toBe(1_000);
    expect(FFN_RETRY_BACKOFF_MAX_MS).toBe(5_000);
  });
});

describe("parseRetryAfterMs", () => {
  it("parses delta-seconds within retry window", () => {
    expect(parseRetryAfterMs("2")).toBe(2000);
    expect(parseRetryAfterMs("1")).toBe(1000);
  });

  it("clamps large delta-seconds to 5s max", () => {
    expect(parseRetryAfterMs("120")).toBe(5_000);
  });

  it("clamps sub-second Retry-After up to 1s min", () => {
    expect(parseRetryAfterMs("0")).toBe(1_000);
  });

  it("parses HTTP-date relative to now (clamped)", () => {
    const now = Date.parse("Wed, 21 Oct 2015 07:28:00 GMT");
    const header = "Wed, 21 Oct 2015 07:28:10 GMT";
    expect(parseRetryAfterMs(header, now)).toBe(5_000); // 10s → capped
  });

  it("returns undefined for missing/invalid", () => {
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs("")).toBeUndefined();
    expect(parseRetryAfterMs("not-a-date")).toBeUndefined();
  });
});

describe("ffnRetryBackoffMs", () => {
  it("stays in 1000–5000ms for 429 exponential growth", () => {
    expect(ffnRetryBackoffMs(1, { status: 429 })).toBe(1000);
    expect(ffnRetryBackoffMs(2, { status: 429 })).toBe(2000);
    expect(ffnRetryBackoffMs(3, { status: 429 })).toBe(4000);
    expect(ffnRetryBackoffMs(4, { status: 429 })).toBe(5000);
    expect(ffnRetryBackoffMs(8, { status: 429 })).toBe(5000);
  });

  it("honors Retry-After within the 1–5s window", () => {
    expect(ffnRetryBackoffMs(1, { status: 429, retryAfterMs: 3_500 })).toBe(3_500);
    expect(ffnRetryBackoffMs(1, { status: 429, retryAfterMs: 12_000 })).toBe(5_000);
    expect(ffnRetryBackoffMs(3, { status: 429, retryAfterMs: 2_000 })).toBe(4_000);
  });

  it("uses the same 1–5s window for non-429 retries", () => {
    expect(ffnRetryBackoffMs(1)).toBe(1000);
    expect(ffnRetryBackoffMs(2, { status: 503 })).toBe(2000);
    expect(ffnRetryBackoffMs(5)).toBe(5000);
  });
});

describe("ffnRetryLimit", () => {
  it("gives more attempts on 429", () => {
    expect(ffnRetryLimit(429)).toBe(FFN_CHAPTER_429_RETRIES);
    expect(ffnRetryLimit(500)).toBe(FFN_CHAPTER_RETRIES);
    expect(ffnRetryLimit(undefined)).toBe(FFN_CHAPTER_RETRIES);
  });
});

describe("ffnIncompleteExportMessage", () => {
  it("mentions rate limit and wait/refresh/retry", () => {
    const msg = ffnIncompleteExportMessage(51, 57, {
      rateLimited: true,
      indexes: "1-50, 57",
    });
    expect(msg).toContain("51 of 57");
    expect(msg).toContain("429");
    expect(msg).toMatch(/Wait 1–2 minutes/i);
    expect(msg).toMatch(/refresh/i);
    expect(msg).toMatch(/Send again/i);
  });
});

describe("isFfnRateLimited", () => {
  it("detects FfnFetchError 429 and message patterns", () => {
    expect(isFfnRateLimited(new FfnFetchError("x", { status: 429 }))).toBe(true);
    expect(isFfnRateLimited(new Error("Failed to fetch (429): url"))).toBe(true);
    expect(isFfnRateLimited(new Error("empty chapter HTML"))).toBe(false);
  });
});
