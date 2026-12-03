import { describe, expect, it } from "vitest";
import { chapterProgressDetail } from "./scrape-progress";

describe("chapterProgressDetail", () => {
  it("formats N/M chapter and part labels", () => {
    expect(chapterProgressDetail(3, 42)).toBe("Fetching chapter 3/42…");
    expect(chapterProgressDetail(1, 10, "part")).toBe("Fetching part 1/10…");
  });
});
