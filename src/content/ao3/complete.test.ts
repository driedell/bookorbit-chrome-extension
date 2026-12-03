import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { parseComplete } from "./scrape";

function docFrom(html: string): Document {
  const win = new Window();
  win.document.write(html);
  return win.document as unknown as Document;
}

describe("parseComplete", () => {
  it("returns true when chapter counts match", () => {
    const doc = docFrom(`<dl class="stats"><dt>Chapters:</dt><dd class="chapters">5/5</dd></dl>`);
    expect(parseComplete(doc)).toBe(true);
  });

  it("handles linked chapter numbers", () => {
    const doc = docFrom(
      `<dl class="stats"><dd class="chapters"><a href="/works/1/chapters/9">1</a>/1</dd></dl>`,
    );
    expect(parseComplete(doc)).toBe(true);
  });

  it("returns false for WIP unknown total (?)", () => {
    const doc = docFrom(`<dl class="stats"><dd class="chapters">3/?</dd></dl>`);
    expect(parseComplete(doc)).toBe(false);
  });

  it("returns false when current < total", () => {
    const doc = docFrom(`<dl class="stats"><dd class="chapters">2/10</dd></dl>`);
    expect(parseComplete(doc)).toBe(false);
  });

  it("falls back to Status: Completed", () => {
    const doc = docFrom(`<dl class="stats"><dd class="status">Completed</dd></dl>`);
    expect(parseComplete(doc)).toBe(true);
  });

  it("returns undefined when no completion signal", () => {
    const doc = docFrom(`<dl class="stats"><dd class="words">100</dd></dl>`);
    expect(parseComplete(doc)).toBeUndefined();
  });
});
