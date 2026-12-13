/** @vitest-environment happy-dom */
import { describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import {
  collapsePervasiveAo3DoubleSpacing,
  isBlankSpacingElement,
  isSceneBreakElement,
} from "./collapse-double-spacing";
import { extractChapterBodyHtml } from "./chapter-dom";

const NBSP = "\u00a0";

function paraTexts(html: string): string[] {
  const doc = new DOMParser().parseFromString(`<div id="r">${html}</div>`, "text/html");
  const root = doc.getElementById("r");
  if (!root) return [];
  return Array.from(root.querySelectorAll("p")).map((p) =>
    (p.textContent || "").replace(/\u00a0/g, " ").trim(),
  );
}

function nonemptyParaTexts(html: string): string[] {
  return paraTexts(html).filter(Boolean);
}

function spaced(paras: string[], blank: string = `<p>${NBSP}</p>`): string {
  return paras
    .map((t, i) => (i < paras.length - 1 ? `<p>${t}</p>${blank}` : `<p>${t}</p>`))
    .join("");
}

function docFromHtml(html: string): Document {
  const window = new Window({
    url: "https://archiveofourown.org/works/65301529/chapters/168007546",
  });
  window.document.write(html);
  return window.document as unknown as Document;
}

describe("AO3 blank/scene classifiers", () => {
  it("treats empty, nbsp, and br-only paragraphs as blanks", () => {
    const doc = new DOMParser().parseFromString(
      `<div><p></p><p>${NBSP}</p><p>&nbsp;</p><p><br></p><p>Hi</p></div>`,
      "text/html",
    );
    const ps = Array.from(doc.querySelectorAll("p"));
    expect(ps.slice(0, 4).every(isBlankSpacingElement)).toBe(true);
    expect(isBlankSpacingElement(ps[4])).toBe(false);
  });

  it("treats xxxxx, ***, #, and hr as scene breaks", () => {
    const doc = new DOMParser().parseFromString(
      `<div><p>xxxxx</p><p>***</p><p>#</p><p>* * *</p><hr></div>`,
      "text/html",
    );
    const root = doc.querySelector("div")!;
    expect(isSceneBreakElement(root.children[0])).toBe(true);
    expect(isSceneBreakElement(root.children[1])).toBe(true);
    expect(isSceneBreakElement(root.children[2])).toBe(true);
    expect(isSceneBreakElement(root.children[3])).toBe(true);
    expect(isSceneBreakElement(root.children[4])).toBe(true);
  });
});

describe("collapsePervasiveAo3DoubleSpacing", () => {
  it("collapses the live AO3 work pattern (nbsp para between every para, keeps xxxxx)", () => {
    // Snapshot of https://archiveofourown.org/works/65301529/chapters/168007546
    // (truncated; unicode nbsp empty paragraphs as served by AO3).
    const html = [
      `<p>It started with the troll.</p><p>${NBSP}</p>`,
      `<p>Hermione Granger knew that pride was one of her flaws at an early age.</p><p>${NBSP}</p>`,
      `<p>What kind of child doesn't have a single friend to name even before they hit ten years old?</p><p>${NBSP}</p>`,
      `<p>She had always been a bit of a know-it-all, and even as a little girl, she liked things neat.</p><p>${NBSP}</p>`,
      `<p>She wasn’t malicious. She never meant to hurt anyone.</p><p>${NBSP}</p>`,
      `<p>Still, she had hope. She told herself it didn’t matter.</p><p>${NBSP}</p>`,
      `<p>She just needed to work hard.</p><p>${NBSP}</p>`,
      `<p>And then all of that went down the drain the moment she found out she was a witch.</p><p>${NBSP}</p>`,
      `<p>xxxxx</p><p>${NBSP}</p>`,
      `<p>It was after dinner, and the warm glow of the Gryffindor common room flickered.</p><p>${NBSP}</p>`,
      `<p>In one quiet corner of the room Harry, Ron, and Neville had made themselves comfortable.</p>`,
    ].join("");

    const out = collapsePervasiveAo3DoubleSpacing(html);
    const texts = nonemptyParaTexts(out);
    expect(texts[0]).toContain("It started with the troll");
    expect(texts).toContain("xxxxx");
    expect(texts.some((t) => t.includes("Gryffindor common room"))).toBe(true);
    const all = paraTexts(out);
    const blanks = all.filter((t) => !t).length;
    expect(blanks).toBeLessThanOrEqual(1);
    const x = all.findIndex((t) => t === "xxxxx");
    expect(x).toBeGreaterThan(0);
    expect(all[x - 1] === "" || all[x + 1] === "" || blanks === 0).toBe(true);
    expect(nonemptyParaTexts(out).filter((t) => t !== "xxxxx")).toHaveLength(10);
  });

  it("leaves a normal AO3 chapter (no empty paras) unchanged", () => {
    const html = spaced(
      [
        "First real paragraph of a typical work.",
        "Second paragraph follows immediately.",
        "Third paragraph is also story prose.",
        "Fourth paragraph continues the scene.",
        "Fifth paragraph still has no blank between.",
        "Sixth paragraph keeps standard AO3 spacing.",
        "Seventh paragraph should survive untouched.",
        "Eighth paragraph ends the sample.",
      ],
      "",
    );
    const out = collapsePervasiveAo3DoubleSpacing(html);
    expect(nonemptyParaTexts(out)).toEqual(nonemptyParaTexts(html));
    expect(paraTexts(out).filter((t) => !t)).toHaveLength(0);
  });

  it("keeps a real *** scene break in a normal chapter", () => {
    const html = [
      "<p>Alpha scene paragraph one with enough words to count.</p>",
      "<p>Alpha scene paragraph two with enough words to count.</p>",
      "<p>Alpha scene paragraph three with enough words to count.</p>",
      "<p>Alpha scene paragraph four with enough words to count.</p>",
      "<p>***</p>",
      "<p>Beta scene paragraph one with enough words to count.</p>",
      "<p>Beta scene paragraph two with enough words to count.</p>",
      "<p>Beta scene paragraph three with enough words to count.</p>",
    ].join("");
    const out = collapsePervasiveAo3DoubleSpacing(html);
    expect(out).toContain("***");
    expect(nonemptyParaTexts(out)).toEqual(nonemptyParaTexts(html));
  });

  it("keeps one extra gap for a run of blank lines amid pervasive doubles", () => {
    const paras = [
      "One long enough paragraph of story prose for the spacing heuristic.",
      "Two long enough paragraph of story prose for the spacing heuristic.",
      "Three long enough paragraph of story prose for the spacing heuristic.",
      "Four long enough paragraph of story prose for the spacing heuristic.",
    ];
    const more = [
      "Five long enough paragraph of story prose for the spacing heuristic.",
      "Six long enough paragraph of story prose for the spacing heuristic.",
      "Seven long enough paragraph of story prose for the spacing heuristic.",
      "Eight long enough paragraph of story prose for the spacing heuristic.",
    ];
    const html =
      spaced(paras) +
      `<p>${NBSP}</p><p>${NBSP}</p>` +
      spaced(more);
    const out = collapsePervasiveAo3DoubleSpacing(html);
    const texts = paraTexts(out);
    const emptyIdx = texts.findIndex((t) => !t);
    expect(emptyIdx).toBeGreaterThan(0);
    expect(texts.filter((t) => !t).length).toBe(1);
    expect(texts[emptyIdx - 1]).toContain("Four");
    expect(texts[emptyIdx + 1]).toContain("Five");
  });

  it("does not flatten blockquote or preformatted poetry", () => {
    const lines = Array.from({ length: 8 }, (_, i) => `Line ${i + 1} of the poem`);
    const inner = spaced(lines);
    const quote = `<blockquote>${inner}</blockquote>`;
    const pre = `<pre>${inner}</pre>`;
    expect(collapsePervasiveAo3DoubleSpacing(quote)).toContain("<blockquote>");
    expect(paraTexts(collapsePervasiveAo3DoubleSpacing(quote)).filter((t) => !t).length).toBeGreaterThan(
      3,
    );
    expect(collapsePervasiveAo3DoubleSpacing(pre)).toContain("<pre>");
  });

  it("collapses extra br-br between lines when pervasive", () => {
    const html = Array.from(
      { length: 8 },
      (_, i) => `Sentence number ${i + 1} is long enough here.`,
    ).join("<br><br>");
    const out = collapsePervasiveAo3DoubleSpacing(html);
    expect((out.match(/<br/gi) || []).length).toBe(7);
  });
});

describe("extractChapterBodyHtml applies collapse", () => {
  it("collapses double spacing on an AO3 chapter article", () => {
    const body = spaced([
      "It started with the troll in the bathroom scene.",
      "Hermione Granger knew that pride was one of her flaws.",
      "She had always been a bit of a know-it-all at Hogwarts.",
      "She wasn’t malicious and never meant to hurt anyone.",
      "Still she had hope folded into her chest like a promise.",
      "She just needed to work hard at her studies.",
      "And then she found out she was a witch from a letter.",
      "Things changed after that for the Granger family.",
    ]);
    const doc = docFromHtml(`
      <div id="chapters">
        <div id="chapter-1" class="chapter">
          <h3 class="landmark heading" id="work">Chapter Text</h3>
          <div class="userstuff module" role="article">${body}</div>
        </div>
      </div>`);
    const html = extractChapterBodyHtml(doc.querySelector("#chapter-1")!);
    expect(html).not.toContain("Chapter Text");
    expect(paraTexts(html).filter((t) => !t)).toHaveLength(0);
    expect(nonemptyParaTexts(html).length).toBe(8);
  });
});
