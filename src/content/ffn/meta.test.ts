import { describe, expect, it } from "vitest";
import { parseFfnMetaLine } from "./meta";

describe("parseFfnMetaLine", () => {
  it("parses a typical FFN meta line", () => {
    const meta = parseFfnMetaLine(
      "Rated: T - English - Adventure/Romance - Chapters: 12 - Words: 45,678 - Published: Jan 1 - Updated: Feb 2 - Status: Complete",
    );
    expect(meta.rating).toBe("T");
    expect(meta.language).toBe("English");
    expect(meta.genres).toEqual(["Adventure", "Romance"]);
    expect(meta.chapters).toBe(12);
    expect(meta.wordCount).toBe(45678);
    expect(meta.complete).toBe(true);
    expect(meta.publishedAt).toBe("Jan 1");
    expect(meta.updatedAt).toBe("Feb 2");
  });
});
