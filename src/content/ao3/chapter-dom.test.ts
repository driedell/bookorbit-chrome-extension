import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import {
  extractChapterBodyHtml,
  parseFullWorkChapters,
  selectChapterBlocks,
} from "./chapter-dom";

const fixturePath = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "full-work.html");

function loadFixtureDoc(): Document {
  const html = readFileSync(fixturePath, "utf8");
  const window = new Window({ url: "https://archiveofourown.org/works/1?view_full_work=true" });
  window.document.write(html);
  return window.document as unknown as Document;
}

describe("AO3 chapter DOM parsing", () => {
  it("selects one top-level chapter block per chapter (not preface)", () => {
    const doc = loadFixtureDoc();
    const naive = doc.querySelectorAll("#chapters .chapter");
    expect(naive.length).toBe(7); // 3 chapters + 3 nested prefaces + 1 afterword.chapter
    const blocks = selectChapterBlocks(doc);
    expect(blocks.map((b) => b.id)).toEqual(["chapter-1", "chapter-2", "chapter-3"]);
  });

  it("extracts article bodies, not chapter summaries or notes", () => {
    const doc = loadFixtureDoc();
    const chapters = parseFullWorkChapters(doc);
    expect(chapters).toHaveLength(3);

    expect(chapters[0].html).toContain("REAL_BODY_CHAPTER_ONE");
    expect(chapters[0].html).not.toContain("WORK_LEVEL_SUMMARY");
    expect(chapters[0].html).not.toContain("CH1_START_NOTES");
    expect(chapters[0].html).not.toContain("CH1_END_NOTES");
    expect(chapters[0].html).not.toContain("Chapter Text");
    expect(chapters[0].title).toMatch(/Chapter 1/i);

    expect(chapters[1].html).toContain("REAL_BODY_CHAPTER_TWO");
    expect(chapters[1].html).not.toContain("Chapter the next");

    expect(chapters[2].html).toContain("REAL_BODY_CHAPTER_THREE");
  });

  it("uses work-level summary for chapter 1 when chapter preface has none", () => {
    const doc = loadFixtureDoc();
    const chapters = parseFullWorkChapters(doc);

    expect(chapters[0].summaryHtml).toContain("WORK_LEVEL_SUMMARY");
    expect(chapters[0].summaryHtml).not.toContain("REAL_BODY_CHAPTER_ONE");

    expect(chapters[1].summaryHtml).toContain("Chapter the next");
    expect(chapters[1].summaryHtml).not.toContain("REAL_BODY_CHAPTER_TWO");
    expect(chapters[1].summaryHtml).not.toContain("WORK_LEVEL_SUMMARY");

    expect(chapters[2].summaryHtml).toBe("");
  });

  it("extracts start notes before body and end notes after", () => {
    const doc = loadFixtureDoc();
    const chapters = parseFullWorkChapters(doc);

    expect(chapters[0].notesBeforeHtml).toContain("CH1_START_NOTES");
    expect(chapters[0].notesBeforeHtml).not.toContain("WORK_LEVEL_NOTES");
    expect(chapters[0].notesAfterHtml).toContain("CH1_END_NOTES");
    expect(chapters[1].notesBeforeHtml).toBe("");
    expect(chapters[1].notesAfterHtml).toBe("");
  });

  it("does not use preface innerHTML as the body", () => {
    const doc = loadFixtureDoc();
    const preface = doc.querySelector("#chapter-1 .chapter.preface")!;
    const wrong = extractChapterBodyHtml(preface);
    expect(wrong).toBe("");
  });
});
