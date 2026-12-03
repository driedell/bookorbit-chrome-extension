import { describe, expect, it } from "vitest";
import { isUpdateAvailable, normalizeUpdatedAt } from "./compare";

describe("normalizeUpdatedAt", () => {
  it("keeps ISO dates", () => {
    expect(normalizeUpdatedAt("2026-03-02")).toBe("2026-03-02");
    expect(normalizeUpdatedAt("2026-03-02T12:00:00Z")?.startsWith("2026-03-02")).toBe(true);
  });
});

describe("isUpdateAvailable", () => {
  it("is false without baseline (seed only)", () => {
    expect(
      isUpdateAvailable({ chapterCount: 5, updatedAt: "2026-01-01", wordCount: 1000 }, null),
    ).toBe(false);
  });

  it("detects chapter count advance", () => {
    expect(
      isUpdateAvailable(
        { chapterCount: 11, updatedAt: "2026-01-01", wordCount: 1000 },
        { chapterCount: 10, updatedAt: "2026-01-01", wordCount: 1000 },
      ),
    ).toBe(true);
  });

  it("detects word count advance", () => {
    expect(
      isUpdateAvailable(
        { chapterCount: 10, wordCount: 2000 },
        { chapterCount: 10, wordCount: 1000 },
      ),
    ).toBe(true);
  });

  it("detects newer updatedAt", () => {
    expect(
      isUpdateAvailable(
        { chapterCount: 10, updatedAt: "2026-03-02" },
        { chapterCount: 10, updatedAt: "2026-02-01" },
      ),
    ).toBe(true);
  });

  it("is false when unchanged", () => {
    expect(
      isUpdateAvailable(
        { chapterCount: 10, updatedAt: "2026-02-01", wordCount: 1000 },
        { chapterCount: 10, updatedAt: "2026-02-01", wordCount: 1000 },
      ),
    ).toBe(false);
  });
});
