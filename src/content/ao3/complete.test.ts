import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { mapWorkToMetadata } from "../../lib/bookorbit/metadata";
import type { CustomMetadataFieldSummary } from "../../lib/bookorbit/types";
import type { WorkSnapshot } from "../../lib/sites/types";
import { parseComplete, parseWordCount } from "./scrape";

function docFrom(html: string): Document {
  const win = new Window();
  win.document.write(html);
  return win.document as unknown as Document;
}

/** Realistic AO3 stats: dt.chapters precedes dd.chapters; Completed uses a date dd. */
const AO3_FINISHED_STATS = `
<dl class="work meta group">
  <dt class="stats">Stats:</dt>
  <dd class="stats">
    <dl class="stats">
      <dt class="published">Published:</dt>
      <dd class="published">2020-01-01</dd>
      <dt class="status">Completed:</dt>
      <dd class="status">2020-06-15</dd>
      <dt class="words">Words:</dt>
      <dd class="words">12,345</dd>
      <dt class="chapters">Chapters:</dt>
      <dd class="chapters">10/10</dd>
    </dl>
  </dd>
</dl>
`;

describe("parseComplete", () => {
  it("returns true when chapter counts match", () => {
    const doc = docFrom(`<dl class="stats"><dt>Chapters:</dt><dd class="chapters">5/5</dd></dl>`);
    expect(parseComplete(doc)).toBe(true);
  });

  it("reads dd.chapters even when dt.chapters comes first (AO3 finished work)", () => {
    const doc = docFrom(AO3_FINISHED_STATS);
    expect(parseComplete(doc)).toBe(true);
  });

  it("treats Completed: status label as finished when chapters missing", () => {
    const doc = docFrom(`
      <dl class="stats">
        <dt class="status">Completed:</dt>
        <dd class="status">2021-03-04</dd>
      </dl>
    `);
    expect(parseComplete(doc)).toBe(true);
  });

  it("handles linked chapter numbers", () => {
    const doc = docFrom(
      `<dl class="stats"><dd class="chapters"><a href="/works/1/chapters/9">1</a>/1</dd></dl>`,
    );
    expect(parseComplete(doc)).toBe(true);
  });

  it("returns false for WIP unknown total (?)", () => {
    const doc = docFrom(`
      <dl class="stats">
        <dt class="chapters">Chapters:</dt>
        <dd class="chapters">3/?</dd>
        <dt class="status">Updated:</dt>
        <dd class="status">2024-01-01</dd>
      </dl>
    `);
    expect(parseComplete(doc)).toBe(false);
  });

  it("returns false when current < total", () => {
    const doc = docFrom(`<dl class="stats"><dd class="chapters">2/10</dd></dl>`);
    expect(parseComplete(doc)).toBe(false);
  });

  it("falls back to Status dd text Completed", () => {
    const doc = docFrom(`<dl class="stats"><dd class="status">Completed</dd></dl>`);
    expect(parseComplete(doc)).toBe(true);
  });

  it("returns undefined when no completion signal", () => {
    const doc = docFrom(`<dl class="stats"><dd class="words">100</dd></dl>`);
    expect(parseComplete(doc)).toBeUndefined();
  });
});

describe("parseWordCount", () => {
  it("parses comma thousands separators (AO3 Words: 343,720)", () => {
    const doc = docFrom(`
      <dl class="stats">
        <dt class="words">Words:</dt>
        <dd class="words">343,720</dd>
      </dl>
    `);
    expect(parseWordCount(doc)).toBe(343720);
  });

  it("reads dd.words even when dt.words comes first (AO3 finished work stats)", () => {
    const doc = docFrom(AO3_FINISHED_STATS);
    expect(parseWordCount(doc)).toBe(12345);
  });

  it("returns undefined when words row is missing", () => {
    const doc = docFrom(`<dl class="stats"><dd class="chapters">1/1</dd></dl>`);
    expect(parseWordCount(doc)).toBeUndefined();
  });
});

describe("Complete boolean PATCH mapping", () => {
  it("emits JSON boolean true (not string) for finished works", () => {
    const work: WorkSnapshot = {
      source: "ao3",
      sourceUrl: "https://archiveofourown.org/works/1",
      externalId: "1",
      title: "Done",
      authors: ["A"],
      summary: "",
      tags: [],
      fandoms: [],
      warnings: [],
      complete: true,
      chapters: [],
    };
    const fields: CustomMetadataFieldSummary[] = [
      {
        id: 42,
        label: "Complete",
        type: "boolean",
        displayOrder: 0,
        archivedAt: null,
        enabledLibraryIds: [7],
      },
    ];
    const { dto, warnings } = mapWorkToMetadata(work, 7, fields);
    expect(warnings.some((w) => /Complete/i.test(w))).toBe(false);
    const entry = dto.customMetadata?.find((c) => c.fieldId === 42);
    expect(entry).toEqual({ fieldId: 42, value: true });
    expect(typeof entry?.value).toBe("boolean");
    // Ensure JSON serialization keeps a boolean (BookOrbit rejects non-booleans except 'true'/'false' strings).
    expect(JSON.parse(JSON.stringify(entry)).value).toBe(true);
  });
});
