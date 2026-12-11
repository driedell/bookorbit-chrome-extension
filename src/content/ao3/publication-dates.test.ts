import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { parseAo3PublicationDates } from "./scrape";

function docFrom(html: string): Document {
  const win = new Window();
  win.document.write(html);
  return win.document as unknown as Document;
}

describe("parseAo3PublicationDates", () => {
  it("uses Completed status date as latest chapter date", () => {
    const doc = docFrom(`
      <dl class="stats">
        <dt class="published">Published:</dt>
        <dd class="published">2020-01-01</dd>
        <dt class="status">Completed:</dt>
        <dd class="status">2024-06-15</dd>
      </dl>
    `);
    expect(parseAo3PublicationDates(doc)).toEqual({
      publishedAt: "2020-01-01",
      updatedAt: "2024-06-15",
    });
  });

  it("uses Updated status date for WIPs", () => {
    const doc = docFrom(`
      <dl class="stats">
        <dt class="published">Published:</dt>
        <dd class="published">2021-02-02</dd>
        <dt class="status">Updated:</dt>
        <dd class="status">2023-11-09</dd>
      </dl>
    `);
    expect(parseAo3PublicationDates(doc)).toEqual({
      publishedAt: "2021-02-02",
      updatedAt: "2023-11-09",
    });
  });

  it("reads Updated via label walk matching AO3 live stats HTML", () => {
    const doc = docFrom(`
      <dl class="stats"><dt class="published">Published:</dt><dd class="published">2026-10-11</dd><dt class="status">Updated:</dt><dd class="status">2026-12-08</dd><dt class="words">Words:</dt><dd class="words">96,230</dd></dl>
    `);
    expect(parseAo3PublicationDates(doc)).toEqual({
      publishedAt: "2026-10-11",
      updatedAt: "2026-12-08",
    });
  });
});
