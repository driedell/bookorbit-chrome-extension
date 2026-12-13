import { collapsePervasiveAo3DoubleSpacing } from "./collapse-double-spacing";

/**
 * AO3 full-work DOM helpers.
 *
 * Full-work markup nests a `.chapter.preface` inside each `div.chapter[id^=chapter-]`.
 * Selecting `#chapters .chapter` therefore doubles every chapter, and
 * `block.querySelector(".userstuff")` often returns the summary/notes blockquote
 * instead of the article body (`div.userstuff[role=article]`).
 *
 * Chapter 1 often has no per-chapter `.summary` in full-work view; AO3 shows the
 * work-level preface summary instead. Fall back to that for the first chapter.
 */

export function textContent(el: Element | null | undefined): string {
  return (el?.textContent || "").replace(/\s+/g, " ").trim();
}

/** Top-level chapter wrappers only (excludes nested `.chapter.preface`). */
export function selectChapterBlocks(doc: ParentNode): Element[] {
  return Array.from(doc.querySelectorAll("#chapters > div.chapter[id^='chapter-']"));
}

function isWorkPrefaceSummary(el: Element): boolean {
  const preface = el.closest(".preface");
  if (!preface) return false;
  // Chapter prefaces are `div.chapter.preface`; work preface is `div.preface.group` without `.chapter`.
  return !preface.classList.contains("chapter") && !el.closest("div.chapter[id^='chapter-']");
}

/** Work-level summary shown above chapter 1 on multi-chapter works. */
export function extractWorkPrefaceSummaryHtml(doc: Document): string {
  for (const el of Array.from(doc.querySelectorAll(".preface .summary .userstuff, .summary.module .userstuff"))) {
    if (!isWorkPrefaceSummary(el)) continue;
    if (el.innerHTML?.trim()) return el.innerHTML.trim();
  }
  return "";
}

/** Plain-text work synopsis (never chapter-preface summaries). */
export function extractWorkPrefaceSummaryText(doc: Document): string {
  for (const el of Array.from(doc.querySelectorAll(".preface .summary .userstuff, .summary.module .userstuff"))) {
    if (!isWorkPrefaceSummary(el)) continue;
    const text = textContent(el);
    if (text) return text;
  }
  return "";
}

/** Prefer the article body; never use summary/notes/end-notes userstuff. */
export function extractChapterBodyHtml(chapterBlock: Element): string {
  const article = chapterBlock.querySelector(
    ":scope > div.userstuff[role='article'], :scope > .userstuff[role='article'], div.userstuff.module[role='article']",
  );
  let html = "";
  if (article?.innerHTML?.trim()) {
    html = article.innerHTML;
  } else {
    for (const el of Array.from(chapterBlock.querySelectorAll(".userstuff"))) {
      if (el.closest(".summary, .notes, .end.notes, .chapter.preface, .preface, .afterword")) continue;
      if (el.innerHTML?.trim()) {
        html = el.innerHTML;
        break;
      }
    }
  }
  return collapsePervasiveAo3DoubleSpacing(stripLandmarkHeadings(html));
}

/** Drop AO3 "Chapter Text" landmarks that full-work view injects into each article. */
export function stripLandmarkHeadings(html: string): string {
  return html
    .replace(/<h[1-6][^>]*class="[^"]*landmark[^"]*"[^>]*>[\s\S]*?<\/h[1-6]>/gi, "")
    .replace(/<h[1-6][^>]*id="work"[^>]*>[\s\S]*?<\/h[1-6]>/gi, "")
    .trim();
}

/**
 * Chapter preface summary HTML only (not notes, not article body).
 * For chapter-1 with an empty chapter summary, falls back to the work preface summary.
 */
export function extractChapterSummaryHtml(chapterBlock: Element, doc?: Document): string {
  const summary = chapterBlock.querySelector(
    ".chapter.preface .summary .userstuff, :scope > .preface .summary .userstuff, .summary.module .userstuff",
  );
  // Prefer a summary that lives inside this chapter (not a stray work summary nested oddly)
  if (summary?.innerHTML?.trim() && summary.closest("div.chapter[id^='chapter-']") === chapterBlock) {
    return summary.innerHTML.trim();
  }
  // Broader in-chapter match
  for (const el of Array.from(chapterBlock.querySelectorAll(".summary .userstuff"))) {
    if (el.closest(".notes, .end.notes")) continue;
    if (el.innerHTML?.trim()) return el.innerHTML.trim();
  }

  const id = chapterBlock.getAttribute("id") || "";
  const isFirst = /^chapter-1$/i.test(id);
  if (isFirst && doc) {
    return extractWorkPrefaceSummaryHtml(doc);
  }
  return "";
}

/** Start-of-chapter author notes (preface notes, not end notes). */
export function extractChapterNotesBeforeHtml(chapterBlock: Element): string {
  for (const el of Array.from(
    chapterBlock.querySelectorAll(
      ".chapter.preface .notes.module .userstuff, .preface .notes.module .userstuff, .notes.module .userstuff",
    ),
  )) {
    if (el.closest(".end.notes, .afterword")) continue;
    if (!el.closest(".chapter.preface, .preface") && el.closest(".afterword")) continue;
    // Must be in preface / before article
    const inPreface = Boolean(el.closest(".chapter.preface, :scope > .preface, .preface.group"));
    const inEnd = Boolean(el.closest(".end.notes, .afterword"));
    if (inEnd) continue;
    if (inPreface || el.closest(".notes.module:not(.end)")) {
      if (el.innerHTML?.trim()) return el.innerHTML.trim();
    }
  }
  // Explicit preface-only pass
  const prefaceNotes = chapterBlock.querySelector(
    ".chapter.preface .notes.module:not(.end) .userstuff, .chapter.preface .notes:not(.end) .userstuff",
  );
  return prefaceNotes?.innerHTML?.trim() || "";
}

/** End-of-chapter author notes. */
export function extractChapterNotesAfterHtml(chapterBlock: Element): string {
  const endNotes = chapterBlock.querySelector(
    ".end.notes .userstuff, .chapter.afterword .notes .userstuff, .afterword .userstuff, [id$='_endnotes'] .userstuff",
  );
  return endNotes?.innerHTML?.trim() || "";
}

export function extractChapterTitle(chapterBlock: Element, fallback: string): string {
  const titleEl =
    chapterBlock.querySelector(".chapter.preface h3.title, .preface h3.title, h3.title") ||
    chapterBlock.querySelector(".title");
  let title = textContent(titleEl) || fallback;
  title = title.replace(/^Chapter\s+\d+:\s*/i, "").trim() || fallback;
  return title;
}

function primaryChapterBlock(doc: Document): Element | null {
  const blocks = selectChapterBlocks(doc);
  if (blocks.length === 1) return blocks[0];
  if (blocks.length > 1) return null;
  return null;
}

/** Body for a single-chapter (or current-chapter) document. */
export function extractDocumentChapterBody(doc: Document): string {
  const blocks = selectChapterBlocks(doc);
  if (blocks.length === 1) {
    const html = extractChapterBodyHtml(blocks[0]);
    if (html.trim()) return html;
  }
  if (blocks.length > 1) {
    return "";
  }

  const article = doc.querySelector(
    "#chapters > div.userstuff[role='article'], #chapters .userstuff[role='article'], #workskin .userstuff[role='article']",
  );
  if (article?.innerHTML?.trim() && !article.closest(".summary, .notes")) {
    return collapsePervasiveAo3DoubleSpacing(stripLandmarkHeadings(article.innerHTML));
  }

  for (const el of Array.from(doc.querySelectorAll("#chapters .userstuff, #workskin .userstuff"))) {
    if (el.closest(".summary, .notes, .end.notes, .chapter.preface, .preface, .work.meta, .afterword")) continue;
    if (el.innerHTML?.trim()) {
      return collapsePervasiveAo3DoubleSpacing(stripLandmarkHeadings(el.innerHTML));
    }
  }
  return "";
}

export function extractDocumentChapterSummary(doc: Document): string {
  const block = primaryChapterBlock(doc);
  if (block) return extractChapterSummaryHtml(block, doc);

  // Single-chapter page without chapter-N wrapper: try chapter preface then work preface
  for (const el of Array.from(doc.querySelectorAll("#chapters .summary .userstuff, .chapter.preface .summary .userstuff"))) {
    if (el.innerHTML?.trim()) return el.innerHTML.trim();
  }
  return extractWorkPrefaceSummaryHtml(doc);
}

export function extractDocumentChapterNotesBefore(doc: Document): string {
  const block = primaryChapterBlock(doc);
  if (block) return extractChapterNotesBeforeHtml(block);
  const notes = doc.querySelector(
    "#chapters .chapter.preface .notes.module:not(.end) .userstuff, .chapter.preface .notes:not(.end) .userstuff",
  );
  return notes?.innerHTML?.trim() || "";
}

export function extractDocumentChapterNotesAfter(doc: Document): string {
  const block = primaryChapterBlock(doc);
  if (block) return extractChapterNotesAfterHtml(block);
  const notes = doc.querySelector(
    "#chapters .end.notes .userstuff, .chapter.afterword .userstuff, [id$='_endnotes'] .userstuff",
  );
  return notes?.innerHTML?.trim() || "";
}

export interface ParsedFullWorkChapter {
  index: number;
  title: string;
  html: string;
  summaryHtml: string;
  notesBeforeHtml: string;
  notesAfterHtml: string;
  chapterDomId: string;
}

export function parseFullWorkChapters(doc: Document): ParsedFullWorkChapter[] {
  return selectChapterBlocks(doc).map((block, i) => {
    const id = block.getAttribute("id") || "";
    const numMatch = id.match(/chapter-(\d+)/i);
    const index = numMatch ? Number(numMatch[1]) : i + 1;
    return {
      index,
      title: extractChapterTitle(block, `Chapter ${index}`),
      html: extractChapterBodyHtml(block),
      summaryHtml: extractChapterSummaryHtml(block, doc),
      notesBeforeHtml: extractChapterNotesBeforeHtml(block),
      notesAfterHtml: extractChapterNotesAfterHtml(block),
      chapterDomId: id,
    };
  });
}
