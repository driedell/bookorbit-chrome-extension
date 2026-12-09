import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import {
  lightMetaFromAo3Document,
  lightMetaFromRoyalRoadDocument,
  lightMetaFromWattpadStory,
  sourceFromLinkUrl,
} from "./light-meta";

const here = dirname(fileURLToPath(import.meta.url));
const ao3Fixture = join(here, "../../content/ao3/fixtures/full-work.html");

describe("sourceFromLinkUrl", () => {
  it("detects AO3 / FFN / Wattpad / Royal Road", () => {
    expect(sourceFromLinkUrl("https://archiveofourown.org/works/123")).toBe("ao3");
    expect(sourceFromLinkUrl("https://www.fanfiction.net/s/99/1/")).toBe("ffn");
    expect(sourceFromLinkUrl("https://www.wattpad.com/story/55")).toBe("wattpad");
    expect(sourceFromLinkUrl("https://www.royalroad.com/fiction/196770")).toBe("royalroad");
    expect(sourceFromLinkUrl("https://example.com")).toBeNull();
  });
});

describe("lightMetaFromAo3Document", () => {
  it("reads chapter count and dates from fixture", () => {
    const html = readFileSync(ao3Fixture, "utf8");
    const window = new Window({ url: "https://archiveofourown.org/works/123" });
    window.document.write(html);
    const meta = lightMetaFromAo3Document(
      window.document as unknown as Document,
      "https://archiveofourown.org/works/123",
    );
    expect(meta.source).toBe("ao3");
    expect(meta.chapterCount).toBeGreaterThanOrEqual(1);
    expect(meta.externalId).toBe("123");
  });
});

describe("lightMetaFromWattpadStory", () => {
  it("uses parts and length", () => {
    const meta = lightMetaFromWattpadStory({
      id: 42,
      title: "Demo",
      numParts: 3,
      length: 12000,
      parts: [
        { wordCount: 4000, modifyDate: "2024-01-01" },
        { wordCount: 4000, modifyDate: "2024-02-01" },
        { wordCount: 4000, modifyDate: "2024-03-01" },
      ],
      completed: false,
    });
    expect(meta.chapterCount).toBe(3);
    expect(meta.wordCount).toBe(12000);
    expect(meta.updatedAt).toBe("2024-03-01");
    expect(meta.sourceUrl).toContain("/story/42");
  });
});

describe("lightMetaFromRoyalRoadDocument", () => {
  it("reads chapter count from window.chapters script", () => {
    const html = `<!doctype html><html><head><title>Demo | Royal Road</title></head>
      <body>
        <h1 class="font-white">Demo Fiction</h1>
        <span class="label">ONGOING</span>
        <script>
          window.chapters = [
            {"id":1,"title":"One","date":"2026-10-01T00:00:00Z","order":0,"url":"/fiction/9/x/chapter/1/one"},
            {"id":2,"title":"Two","date":"2026-11-01T00:00:00Z","order":1,"url":"/fiction/9/x/chapter/2/two"}
          ];
        </script>
      </body></html>`;
    const window = new Window({ url: "https://www.royalroad.com/fiction/9" });
    window.document.write(html);
    const meta = lightMetaFromRoyalRoadDocument(
      window.document as unknown as Document,
      "https://www.royalroad.com/fiction/9/slug",
    );
    expect(meta.source).toBe("royalroad");
    expect(meta.externalId).toBe("9");
    expect(meta.chapterCount).toBe(2);
    expect(meta.updatedAt).toBe("2026-11-01T00:00:00Z");
    expect(meta.complete).toBe(false);
    expect(meta.sourceUrl).toBe("https://www.royalroad.com/fiction/9");
  });
});
