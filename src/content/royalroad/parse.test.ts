import { describe, expect, it } from "vitest";
import {
  isCloudflareChallengeHtml,
  parseRoyalRoadChaptersJson,
  royalRoadCanonicalUrl,
  royalRoadFictionId,
} from "./parse";

describe("royalRoadFictionId", () => {
  it("reads fiction id from fiction and chapter URLs", () => {
    expect(
      royalRoadFictionId(
        "https://www.royalroad.com/fiction/196770/dancing-with-malfoy",
      ),
    ).toBe("196770");
    expect(
      royalRoadFictionId(
        "https://www.royalroad.com/fiction/196770/dancing-with-malfoy/chapter/4076716/chapter-1",
      ),
    ).toBe("196770");
  });
});

describe("royalRoadCanonicalUrl", () => {
  it("stores bare /fiction/{id}", () => {
    expect(royalRoadCanonicalUrl("196770")).toBe(
      "https://www.royalroad.com/fiction/196770",
    );
  });
});

describe("parseRoyalRoadChaptersJson", () => {
  it("parses window.chapters assignment", () => {
    const html = `
      <script>
        window.fictionId = 196770;
        window.chapters = [{"id":1,"title":"One","date":"2026-10-01T00:00:00Z","order":0,"url":"/fiction/196770/x/chapter/1/one"},{"id":2,"title":"Two","date":"2026-10-02T00:00:00Z","order":1,"url":"/fiction/196770/x/chapter/2/two"}];
      </script>
    `;
    const chapters = parseRoyalRoadChaptersJson(html);
    expect(chapters).toHaveLength(2);
    expect(chapters[0]?.title).toBe("One");
    expect(chapters[1]?.id).toBe(2);
  });
});

describe("isCloudflareChallengeHtml", () => {
  it("detects challenge interstitial", () => {
    expect(
      isCloudflareChallengeHtml("<html><title>Just a moment...</title></html>"),
    ).toBe(true);
    expect(
      isCloudflareChallengeHtml(
        "<html><h1>Chapter 1</h1><div class='chapter-content'>hi</div></html>",
      ),
    ).toBe(false);
  });
});
