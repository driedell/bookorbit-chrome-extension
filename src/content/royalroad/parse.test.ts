import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import {
  extractRoyalRoadChapterParts,
  isCloudflareChallengeHtml,
  parseRoyalRoadChaptersJson,
  royalRoadCanonicalUrl,
  royalRoadFictionId,
} from "./parse";

function docFromHtml(html: string): Document {
  const window = new Window({
    url: "https://www.royalroad.com/fiction/1/x/chapter/1/one",
  });
  window.document.write(html);
  return window.document as unknown as Document;
}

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

describe("extractRoyalRoadChapterParts", () => {
  it("keeps sibling end author-note (with images) out of body and in notesAfter", () => {
    const doc = docFromHtml(`<!doctype html><html><body>
      <div class="chapter-container">
        <div class="chapter-inner chapter-content"><p>Story paragraph.</p></div>
        <div class="portlet solid author-note-portlet">
          <div class="portlet-title"><span>A note from Author</span></div>
          <div class="portlet-body author-note">
            <p>Thanks for reading.</p>
            <img src="https://cdn.example.com/end-note.png" alt="art"/>
          </div>
        </div>
      </div>
    </body></html>`);
    const parts = extractRoyalRoadChapterParts(doc);
    expect(parts.bodyHtml).toContain("Story paragraph");
    expect(parts.bodyHtml).not.toContain("author-note");
    expect(parts.bodyHtml).not.toContain("end-note.png");
    expect(parts.notesBeforeHtml).toBe("");
    expect(parts.notesAfterHtml).toContain("Thanks for reading");
    expect(parts.notesAfterHtml).toContain("end-note.png");
    expect(parts.notesAfterHtml).not.toContain("portlet-title");
  });

  it("splits nested before/after notes inside chapter-content", () => {
    const doc = docFromHtml(`<!doctype html><html><body>
      <div class="chapter-inner chapter-content">
        <div class="portlet solid author-note-portlet">
          <div class="portlet-body author-note"><p>Start note</p></div>
        </div>
        <p>Middle story.</p>
        <div class="portlet solid author-note-portlet">
          <div class="portlet-body author-note">
            <img data-src="https://i.imgur.com/abc.jpg" alt=""/>
          </div>
        </div>
      </div>
    </body></html>`);
    const parts = extractRoyalRoadChapterParts(doc);
    expect(parts.bodyHtml).toContain("Middle story");
    expect(parts.bodyHtml).not.toContain("Start note");
    expect(parts.bodyHtml).not.toContain("imgur");
    expect(parts.notesBeforeHtml).toContain("Start note");
    expect(parts.notesAfterHtml).toContain("imgur.com/abc.jpg");
  });
});
