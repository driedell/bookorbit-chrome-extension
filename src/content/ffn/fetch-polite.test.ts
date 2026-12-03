import { describe, expect, it } from "vitest";
import {
  ffnIncompleteExportMessage,
  ffnRetryBackoffMs,
  ffnRetryLimit,
  ffnRetryWaitMessage,
  isFfnRateLimited,
  parseRetryAfterMs,
  FfnFetchError,
  FFN_CHAPTER_ATTEMPTS,
  FFN_CHAPTER_GAP_MS,
  FFN_RETRY_WAIT_MS,
} from "./fetch-polite";

describe("FFN pacing schedule", () => {
  it("uses 250ms gap and 1s→5s→10s×5 retry waits", () => {
    expect(FFN_CHAPTER_GAP_MS).toBe(250);
    expect([...FFN_RETRY_WAIT_MS]).toEqual([1000, 5000, 10000, 10000, 10000, 10000, 10000]);
    expect(FFN_CHAPTER_ATTEMPTS).toBe(8);
    expect(ffnRetryLimit()).toBe(8);
  });
});

describe("parseRetryAfterMs", () => {
  it("parses delta-seconds", () => {
    expect(parseRetryAfterMs("5")).toBe(5000);
    expect(parseRetryAfterMs("0")).toBe(0);
  });

  it("parses HTTP-date relative to now", () => {
    const now = Date.parse("Wed, 21 Oct 2015 07:28:00 GMT");
    const header = "Wed, 21 Oct 2015 07:28:10 GMT";
    expect(parseRetryAfterMs(header, now)).toBe(10_000);
  });

  it("returns undefined for missing/invalid", () => {
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs("")).toBeUndefined();
    expect(parseRetryAfterMs("not-a-date")).toBeUndefined();
  });
});

describe("ffnRetryBackoffMs", () => {
  it("follows 1s, 5s, then 10s×5", () => {
    expect(ffnRetryBackoffMs(1)).toBe(1000);
    expect(ffnRetryBackoffMs(2)).toBe(5000);
    expect(ffnRetryBackoffMs(3)).toBe(10000);
    expect(ffnRetryBackoffMs(4)).toBe(10000);
    expect(ffnRetryBackoffMs(5)).toBe(10000);
    expect(ffnRetryBackoffMs(6)).toBe(10000);
    expect(ffnRetryBackoffMs(7)).toBe(10000);
  });

  it("uses Retry-After when larger than the scheduled step", () => {
    expect(ffnRetryBackoffMs(1, { retryAfterMs: 3_000 })).toBe(3_000);
    expect(ffnRetryBackoffMs(1, { retryAfterMs: 500 })).toBe(1000);
    expect(ffnRetryBackoffMs(3, { retryAfterMs: 15_000 })).toBe(15_000);
  });
});

describe("ffnRetryWaitMessage", () => {
  it("names the chapter and wait during 429 cooldown", () => {
    expect(ffnRetryWaitMessage(5000, 23, true)).toBe(
      "Rate-limited by FanFiction.net — waiting 5s before retrying Chapter 23...",
    );
  });

  it("names the chapter on non-429 retry cooldown", () => {
    expect(ffnRetryWaitMessage(1000, 7, false)).toBe(
      "Chapter 7 fetch failed — waiting 1s before retry...",
    );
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
