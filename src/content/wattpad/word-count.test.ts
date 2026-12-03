import { describe, expect, it } from "vitest";
import { wattpadWordCount } from "./scrape";

describe("wattpadWordCount", () => {
  it("prefers story.length when positive", () => {
    expect(
      wattpadWordCount({
        id: 1,
        title: "T",
        length: 10000,
        parts: [{ id: 2, title: "P", wordCount: 50 }],
      }),
    ).toBe(10000);
  });

  it("sums part wordCounts when length is missing", () => {
    expect(
      wattpadWordCount({
        id: 1,
        title: "T",
        parts: [
          { id: 2, title: "A", wordCount: 100 },
          { id: 3, title: "B", wordCount: 250 },
        ],
      }),
    ).toBe(350);
  });

  it("returns undefined when no positive counts", () => {
    expect(wattpadWordCount({ id: 1, title: "T" })).toBeUndefined();
    expect(wattpadWordCount({ id: 1, title: "T", length: 0, parts: [] })).toBeUndefined();
  });
});
