/**
 * AO3 full-work DOM helpers.
 *
 * Full-work markup nests a `.chapter.preface` inside each `div.chapter[id^=chapter-]`.
 * Selecting `#chapters .chapter` therefore doubles every chapter, and
 * `block.querySelector(".userstuff")` often returns the summary/notes blockquote
 * instead of the article body (`div.userstuff[role=article]`).
 */

export function textContent(el: Element | null | undefined): string {
  return (el?.textContent || "").replace(/\s+/g, " ").trim();
}

/** Top-level chapter wrappers only (excludes nested `.chapter.preface`). */
export function selectChapterBlocks(doc: ParentNode): Element[] {
  return Array.from(doc.querySelectorAll("#chapters > div.chapter[id^='chapter-']"));
}

/** Prefer the article body; never use summary/notes/end-notes userstuff. */
export function extractChapterBodyHtml(chapterBlock: Element): string {
  const article = chapterBlock.querySelector(
    ":scope > div.userstuff[role='article'], :scope > .userstuff[role='article'], div.userstuff.module[role='article']",
  );
  if (article?.innerHTML?.trim()) return article.innerHTML;

  // Single-chapter / older markup: direct child userstuff that is not inside preface modules
  for (const el of Array.from(chapterBlock.querySelectorAll(".userstuff"))) {
    if (el.closest(".summary, .notes, .end.notes, .chapter.preface, .preface")) continue;
    if (el.innerHTML?.trim()) return el.innerHTML;
  }
  return "";
}

/** Chapter preface summary HTML only (not notes, not article body). */
export function extractChapterSummaryHtml(chapterBlock: Element): string {
  const summary = chapterBlock.querySelector(
    ".chapter.preface .summary .userstuff, .preface .summary .userstuff, .summary.module .userstuff, .summary .userstuff",
  );
  return summary?.innerHTML?.trim() || "";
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
  return doc.querySelector("#chapters, #workskin");
}

/** Body for a single-chapter (or current-chapter) document. */
export function extractDocumentChapterBody(doc: Document): string {
  const blocks = selectChapterBlocks(doc);
  if (blocks.length === 1) {
    const html = extractChapterBodyHtml(blocks[0]);
    if (html.trim()) return html;
  }
  if (blocks.length > 1) {
    // Should not be used for multi-chapter single extraction; caller should map blocks.
    return "";
  }

  const article = doc.querySelector(
    "#chapters > div.userstuff[role='article'], #chapters .userstuff[role='article'], #workskin .userstuff[role='article']",
  );
  if (article?.innerHTML?.trim()) {
    // Avoid grabbing a preface summary that also has role issues — skip if inside summary
    if (!article.closest(".summary, .notes")) return article.innerHTML;
  }

  for (const el of Array.from(doc.querySelectorAll("#chapters .userstuff, #workskin .userstuff"))) {
    if (el.closest(".summary, .notes, .end.notes, .chapter.preface, .preface, .work.meta")) continue;
    if (el.innerHTML?.trim()) return el.innerHTML;
  }
  return "";
}

export function extractDocumentChapterSummary(doc: Document): string {
  const block = primaryChapterBlock(doc);
  if (!block) return "";
  if (block.id?.startsWith("chapter-") || block.matches?.("div.chapter")) {
    return extractChapterSummaryHtml(block);
  }
  const summary = doc.querySelector(
    "#chapters .chapter.preface .summary .userstuff, #chapters .summary.module .userstuff, .chapter.preface .summary .userstuff",
  );
  return summary?.innerHTML?.trim() || "";
}

export interface ParsedFullWorkChapter {
  index: number;
  title: string;
  html: string;
  summaryHtml: string;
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
      summaryHtml: extractChapterSummaryHtml(block),
      chapterDomId: id,
    };
  });
}
