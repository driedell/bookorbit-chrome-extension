import { describe, expect, it } from "vitest";
import { isUpdateAvailable, normalizeUpdatedAt, toBookOrbitUpdatedAt } from "./compare";

describe("normalizeUpdatedAt", () => {
  it("keeps ISO dates", () => {
    expect(normalizeUpdatedAt("2026-03-02")).toBe("2026-03-02");
    expect(normalizeUpdatedAt("2026-03-02T12:00:00Z")?.startsWith("2026-03-02")).toBe(true);
  });
});

describe("toBookOrbitUpdatedAt", () => {
  it("expands date-only to ISO", () => {
    expect(toBookOrbitUpdatedAt("2026-03-02")).toBe("2026-03-02T00:00:00.000Z");
  });
});

describe("isUpdateAvailable", () => {
  it("is false without baseline (seed only)", () => {
    expect(
      isUpdateAvailable({ chapterCount: 5, updatedAt: "2026-01-01", wordCount: 1000 }, null),
    ).toBe(false);
    expect(
      isUpdateAvailable(
        { chapterCount: 5, updatedAt: "2026-01-01", wordCount: 1000 },
        { baselineChapterCount: null, baselineUpdatedAt: null, baselineWordCount: null },
      ),
    ).toBe(false);
  });

  it("detects chapter count advance", () => {
    expect(
      isUpdateAvailable(
        { chapterCount: 11, updatedAt: "2026-01-01", wordCount: 1000 },
        {
          baselineChapterCount: 10,
          baselineUpdatedAt: "2026-01-01T00:00:00.000Z",
          baselineWordCount: 1000,
        },
      ),
    ).toBe(true);
  });

  it("detects word count advance", () => {
    expect(
      isUpdateAvailable(
        { chapterCount: 10, wordCount: 2000 },
        { baselineChapterCount: 10, baselineWordCount: 1000 },
      ),
    ).toBe(true);
  });

  it("detects newer updatedAt", () => {
    expect(
      isUpdateAvailable(
        { chapterCount: 10, updatedAt: "2026-03-02" },
        { baselineChapterCount: 10, baselineUpdatedAt: "2026-02-01T00:00:00.000Z" },
      ),
    ).toBe(true);
  });

  it("is false when unchanged", () => {
    expect(
      isUpdateAvailable(
        { chapterCount: 10, updatedAt: "2026-02-01", wordCount: 1000 },
        {
          baselineChapterCount: 10,
          baselineUpdatedAt: "2026-02-01T00:00:00.000Z",
          baselineWordCount: 1000,
        },
      ),
    ).toBe(false);
  });
});
