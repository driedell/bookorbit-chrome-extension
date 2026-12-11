import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import {
  extractRoyalRoadChapterParts,
  isCloudflareChallengeHtml,
  isRoyalRoadAntiScrapeText,
  parseRoyalRoadChaptersJson,
  royalRoadAntiScrapeScore,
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

  it("strips known anti-scrape watermark paragraphs from chapter body", () => {
    const variations = [
      "Readers can find the author publishing this chapter on their official page; this version was copied without consent, and the source supports their work.",
      "The author's RoyalRoad chapter was copied without consent, while readers support their work by reading that publication.",
      "Royal Road contains the author's published version; this page received a copy without consent, and reading it there supports their work.",
      "Unauthorized content usage: if you discover this narrative on Amazon, report the violation.",
      "A case of content theft: this narrative is not rightfully on Amazon; if you spot it, report the violation.",
      "This story originates from a different website. Ensure the author gets the support they deserve by reading it there.",
      "The genuine version of this novel can be found on another site. Support the author by reading it there.",
    ];
    for (const watermark of variations) {
      const doc = docFromHtml(`<!doctype html><html><body>
        <div class="chapter-inner chapter-content">
          <p>Harry stepped into the Great Hall.</p>
          <p>${watermark}</p>
          <p>Hermione already had her books open.</p>
        </div>
      </body></html>`);
      const parts = extractRoyalRoadChapterParts(doc);
      expect(parts.bodyHtml).toContain("Harry stepped into the Great Hall");
      expect(parts.bodyHtml).toContain("Hermione already had her books open");
      expect(parts.bodyHtml).not.toContain(watermark.slice(0, 40));
    }
  });

  it("strips CSS-hidden anti-scrape class nodes", () => {
    const doc = docFromHtml(`<!doctype html><html><head>
      <style>.rrHide9x {display:none;speak:never;}</style>
    </head><body>
      <div class="chapter-inner chapter-content">
        <p>Visible story line.</p>
        <p class="rrHide9x">Hidden watermark about stolen content.</p>
      </div>
    </body></html>`);
    const parts = extractRoyalRoadChapterParts(doc);
    expect(parts.bodyHtml).toContain("Visible story line");
    expect(parts.bodyHtml).not.toContain("rrHide9x");
    expect(parts.bodyHtml).not.toContain("Hidden watermark");
  });

  it("keeps normal story paragraphs that share isolated near-match words", () => {
    const story = [
      "Harry walked toward the official page of the library catalog and checked out a book.",
      "She had once copied a charm without consent from a classmate, and regretted it.",
      "They talked about building a royal road through the mountains to support their work crews.",
    ];
    const doc = docFromHtml(`<!doctype html><html><body>
      <div class="chapter-inner chapter-content">
        ${story.map((p) => `<p>${p}</p>`).join("\n")}
      </div>
    </body></html>`);
    const parts = extractRoyalRoadChapterParts(doc);
    for (const p of story) {
      expect(parts.bodyHtml).toContain(p);
    }
  });
});

describe("isRoyalRoadAntiScrapeText", () => {
  it("scores David screenshot and near-matches as watermarks", () => {
    expect(
      isRoyalRoadAntiScrapeText(
        "Readers can find the author publishing this chapter on their official page; this version was copied without consent, and the source supports their work.",
      ),
    ).toBe(true);
    expect(
      royalRoadAntiScrapeScore(
        "Readers can find the author publishing this chapter on their official page; this version was copied without consent, and the source supports their work.",
      ),
    ).toBeGreaterThanOrEqual(3);
  });

  it("does not flag ordinary story prose (false-negative guard)", () => {
    expect(
      isRoyalRoadAntiScrapeText(
        "Harry walked toward the official page of the library catalog.",
      ),
    ).toBe(false);
    expect(
      isRoyalRoadAntiScrapeText(
        "They built a royal road to support their work crews through winter.",
      ),
    ).toBe(false);
  });
});
