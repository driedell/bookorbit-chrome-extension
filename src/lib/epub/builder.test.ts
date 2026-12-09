/** @vitest-environment happy-dom */
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import type { WorkSnapshot } from "../sites/types";
import { buildEpub } from "./builder";
import { escapeXml, sanitizeFilename } from "./sanitize";

const sampleWork: WorkSnapshot = {
  source: "ao3",
  sourceUrl: "https://archiveofourown.org/works/123",
  externalId: "123",
  title: "Example Work",
  authors: ["Author One"],
  summary: "A short summary.",
  language: "English",
  tags: ["fluff"],
  fandoms: ["Test Fandom"],
  warnings: ["No Archive Warnings Apply"],
  rating: "General Audiences",
  chapters: [
    {
      index: 1,
      title: "Beginning",
      url: "https://archiveofourown.org/works/123/chapters/1",
      summaryHtml: "<p>Chapter summary blurb.</p>",
      notesBeforeHtml: "<p>Start note.</p>",
      notesAfterHtml: "<p>End note.</p>",
      html: "<p>Hello <em>world</em>.</p><script>alert(1)</script>",
    },
    {
      index: 2,
      title: "Middle",
      url: "https://archiveofourown.org/works/123/chapters/2",
      html: "<p>Chapter two.</p>",
    },
  ],
};

describe("sanitize helpers", () => {
  it("escapes xml", () => {
    expect(escapeXml(`A & B <C>`)).toBe("A &amp; B &lt;C&gt;");
  });

  it("sanitizes filenames", () => {
    expect(sanitizeFilename(`Foo/Bar:Baz`)).toBe("FooBarBaz");
  });
});

describe("buildEpub", () => {
  it("produces a zip with mimetype, opf, nav, and chapters", async () => {
    const result = await buildEpub(sampleWork);
    expect(result.filename).toContain("Example Work");
    expect(result.filename.endsWith(".epub")).toBe(true);
    expect(result.sizeBytes).toBeGreaterThan(100);

    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    expect(zip.file("mimetype")).toBeTruthy();
    expect(await zip.file("mimetype")!.async("string")).toBe("application/epub+zip");
    expect(zip.file("META-INF/container.xml")).toBeTruthy();
    expect(zip.file("OEBPS/content.opf")).toBeTruthy();
    expect(zip.file("OEBPS/nav.xhtml")).toBeTruthy();
    expect(zip.file("OEBPS/toc.ncx")).toBeTruthy();
    expect(zip.file("OEBPS/chapters/chapter-0001.xhtml")).toBeTruthy();
    expect(zip.file("OEBPS/chapters/chapter-0002.xhtml")).toBeTruthy();

    const nav = await zip.file("OEBPS/nav.xhtml")!.async("string");
    expect(nav).toContain("1. Beginning");
    expect(nav).toContain("2. Middle");

    const ch1 = await zip.file("OEBPS/chapters/chapter-0001.xhtml")!.async("string");
    expect(ch1).toContain("<h1>1. Beginning</h1>");
    expect(ch1).toContain("Hello");
    expect(ch1.toLowerCase()).not.toContain("<script");
    expect(ch1).toContain('class="chapter-summary"');
    expect(ch1).toContain("<strong>Summary:</strong>");
    expect(ch1).toContain("Chapter summary blurb");
    expect(ch1).toContain("<strong>Notes:</strong>");
    expect(ch1).toContain("Start note.");
    expect(ch1).toContain("End note.");
    expect(ch1.indexOf("Summary:")).toBeLessThan(ch1.indexOf("Start note."));
    expect(ch1.indexOf("Start note.")).toBeLessThan(ch1.indexOf("Hello"));
    expect(ch1.indexOf("Hello")).toBeLessThan(ch1.indexOf("End note."));

    const ch2 = await zip.file("OEBPS/chapters/chapter-0002.xhtml")!.async("string");
    expect(ch2).toContain("<h1>2. Middle</h1>");
    expect(ch2).toContain("Chapter two");
    expect(ch2).not.toContain("chapter-summary");

    const opf = await zip.file("OEBPS/content.opf")!.async("string");
    expect(opf).not.toContain("calibre:series");
    expect(opf).not.toContain("belongs-to-collection");
  });

  it("does not double-prefix titles that already start with N.", async () => {
    const result = await buildEpub({
      ...sampleWork,
      chapters: [
        {
          index: 1,
          title: "1. Already Numbered",
          url: sampleWork.chapters[0]!.url,
          html: "<p>One.</p>",
        },
        {
          index: 2,
          title: "Chapter 2: Named",
          url: sampleWork.chapters[1]!.url,
          html: "<p>Two.</p>",
        },
      ],
    });
    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    const nav = await zip.file("OEBPS/nav.xhtml")!.async("string");
    expect(nav).toContain("1. Already Numbered");
    expect(nav).toContain("2. Chapter 2: Named");
    expect(nav).not.toContain("1. 1. Already Numbered");
  });

  it("embeds Calibre + EPUB3 series meta when seriesName and seriesIndex are set", async () => {
    const result = await buildEpub({
      ...sampleWork,
      seriesName: "Green and Silver",
      seriesIndex: "3",
    });
    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    const opf = await zip.file("OEBPS/content.opf")!.async("string");
    expect(opf).toContain('<meta name="calibre:series" content="Green and Silver"/>');
    expect(opf).toContain('<meta name="calibre:series_index" content="3"/>');
    expect(opf).toContain('property="belongs-to-collection">Green and Silver</meta>');
    expect(opf).toContain('property="group-position">3</meta>');
  });

  it("omits series meta when seriesIndex is not a numeric label", async () => {
    const result = await buildEpub({
      ...sampleWork,
      seriesName: "Green and Silver",
      seriesIndex: "Part 3",
    });
    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    const opf = await zip.file("OEBPS/content.opf")!.async("string");
    expect(opf).not.toContain("calibre:series");
  });

  it("embeds chapter/author-note images into the package (not hotlinked)", async () => {
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("cdn.example.com/art.png")) {
        return new Response(png, {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      return new Response("", { status: 404 });
    }) as typeof fetch;

    try {
      const result = await buildEpub({
        ...sampleWork,
        chapters: [
          {
            index: 1,
            title: "One",
            url: "https://www.royalroad.com/fiction/1/x/chapter/1/one",
            html: "<p>Body text.</p>",
            notesAfterHtml:
              '<p>Note</p><img src="https://cdn.example.com/art.png" alt="art"/>',
          },
        ],
      });
      const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
      const ch1 = await zip.file("OEBPS/chapters/chapter-0001.xhtml")!.async("string");
      expect(ch1).toContain('src="../images/img-0001.png"');
      expect(ch1).not.toContain("cdn.example.com");
      expect(zip.file("OEBPS/images/img-0001.png")).toBeTruthy();
      const opf = await zip.file("OEBPS/content.opf")!.async("string");
      expect(opf).toContain('href="images/img-0001.png"');
      expect(opf).toContain('media-type="image/png"');
      expect(result.embeddedImageCount).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("still builds when every image CDN fails", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    try {
      const result = await buildEpub({
        ...sampleWork,
        chapters: [
          {
            index: 1,
            title: "One",
            url: "https://www.royalroad.com/fiction/1/x/chapter/1/one",
            html: "<p>Body.</p>",
            notesAfterHtml:
              '<img src="https://cdn.example.com/missing.png" alt="x"/>',
          },
        ],
      });
      expect(result.sizeBytes).toBeGreaterThan(100);
      expect(result.embeddedImageCount).toBe(0);
      const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
      const ch1 = await zip.file("OEBPS/chapters/chapter-0001.xhtml")!.async("string");
      expect(ch1).toContain("cdn.example.com/missing.png");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
