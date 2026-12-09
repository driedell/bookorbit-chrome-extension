import { describe, expect, it } from "vitest";
import { ensureNumberedChapterTitle } from "./chapter-title";

describe("ensureNumberedChapterTitle", () => {
  it("prefixes bare titles with N.", () => {
    expect(ensureNumberedChapterTitle("Beginning", 1)).toBe("1. Beginning");
    expect(ensureNumberedChapterTitle("Middle", 2)).toBe("2. Middle");
  });

  it("keeps existing N. prefix", () => {
    expect(ensureNumberedChapterTitle("1. Chapter 1", 1)).toBe("1. Chapter 1");
    expect(ensureNumberedChapterTitle("18. Later", 18)).toBe("18. Later");
  });

  it("prefixes Chapter N titles with N. (FFN convention)", () => {
    expect(ensureNumberedChapterTitle("Chapter 3", 3)).toBe("3. Chapter 3");
    expect(ensureNumberedChapterTitle("Chapter 1: The Empty Seat", 1)).toBe(
      "1. Chapter 1: The Empty Seat",
    );
  });

  it("fills empty titles", () => {
    expect(ensureNumberedChapterTitle("", 4)).toBe("4. Chapter 4");
    expect(ensureNumberedChapterTitle("   ", 5)).toBe("5. Chapter 5");
  });
});
