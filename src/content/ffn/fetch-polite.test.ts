import { describe, expect, it } from "vitest";
import {
  ffnIncompleteExportMessage,
  ffnRetryBackoffMs,
  ffnRetryLimit,
  isFfnRateLimited,
  parseRetryAfterMs,
  FfnFetchError,
  FFN_CHAPTER_429_RETRIES,
  FFN_CHAPTER_RETRIES,
} from "./fetch-polite";

describe("parseRetryAfterMs", () => {
  it("parses delta-seconds", () => {
    expect(parseRetryAfterMs("5")).toBe(5000);
    expect(parseRetryAfterMs("0")).toBe(0);
  });

  it("caps large delta-seconds", () => {
    expect(parseRetryAfterMs("120")).toBe(30_000);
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
  it("uses longer exponential backoff for 429", () => {
    expect(ffnRetryBackoffMs(1, { status: 429 })).toBe(2000);
    expect(ffnRetryBackoffMs(2, { status: 429 })).toBe(4000);
    expect(ffnRetryBackoffMs(3, { status: 429 })).toBe(8000);
    expect(ffnRetryBackoffMs(5, { status: 429 })).toBe(30_000); // capped
  });

  it("honors Retry-After when larger than exponential", () => {
    expect(ffnRetryBackoffMs(1, { status: 429, retryAfterMs: 12_000 })).toBe(12_000);
    expect(ffnRetryBackoffMs(3, { status: 429, retryAfterMs: 5_000 })).toBe(8000);
  });

  it("uses shorter backoff for non-429", () => {
    expect(ffnRetryBackoffMs(1)).toBe(600);
    expect(ffnRetryBackoffMs(2, { status: 503 })).toBe(1200);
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
