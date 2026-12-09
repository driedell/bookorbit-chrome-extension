import { describe, expect, it } from "vitest";
import { canonicalWorkUrl, withCanonicalSourceUrl } from "./canonical-url";

describe("canonicalWorkUrl", () => {
  it("normalizes AO3 chapter URLs to the work URL", () => {
    expect(
      canonicalWorkUrl("ao3", "https://archiveofourown.org/works/94638931/chapters/252649561"),
    ).toBe("https://archiveofourown.org/works/94638931");
    expect(canonicalWorkUrl("ao3", "https://archiveofourown.org/works/1?view_full_work=true")).toBe(
      "https://archiveofourown.org/works/1",
    );
  });

  it("normalizes FFN chapter and mobile URLs to www chapter 1", () => {
    expect(canonicalWorkUrl("ffn", "https://www.fanfiction.net/s/123/5/Some-Title")).toBe(
      "https://www.fanfiction.net/s/123/1/",
    );
    expect(canonicalWorkUrl("ffn", "https://m.fanfiction.net/s/123/2/")).toBe(
      "https://www.fanfiction.net/s/123/1/",
    );
  });

  it("normalizes Wattpad part pages when story id is provided", () => {
    expect(canonicalWorkUrl("wattpad", "https://www.wattpad.com/987-chapter-two", "555")).toBe(
      "https://www.wattpad.com/story/555",
    );
    expect(canonicalWorkUrl("wattpad", "https://www.wattpad.com/story/555-hello")).toBe(
      "https://www.wattpad.com/story/555",
    );
    // Part URL alone cannot invent story id — externalId (from scraper resolve) is required.
    expect(
      canonicalWorkUrl(
        "wattpad",
        "https://www.wattpad.com/1667688095-my-father-must-never-hear-about-this-salutations",
        "418462564",
      ),
    ).toBe("https://www.wattpad.com/story/418462564");
  });

  it("normalizes Royal Road chapter URLs to /fiction/{id}", () => {
    expect(
      canonicalWorkUrl(
        "royalroad",
        "https://www.royalroad.com/fiction/196770/dancing-with-malfoy/chapter/4076716/chapter-1",
      ),
    ).toBe("https://www.royalroad.com/fiction/196770");
    expect(
      canonicalWorkUrl("royalroad", "https://www.royalroad.com/fiction/196770/dancing-with-malfoy"),
    ).toBe("https://www.royalroad.com/fiction/196770");
  });
});

describe("withCanonicalSourceUrl", () => {
  it("rewrites snapshot.sourceUrl in place", () => {
    const snap = {
      source: "ao3" as const,
      sourceUrl: "https://archiveofourown.org/works/9/chapters/1",
      externalId: "9",
    };
    withCanonicalSourceUrl(snap);
    expect(snap.sourceUrl).toBe("https://archiveofourown.org/works/9");
  });
});
