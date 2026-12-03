/** Format like FFN's chapter select: `1. Chapter 1`, `2. Title`. */
export function formatFfnChapterTitle(rawOptionText: string, num: number): string {
  const raw = rawOptionText.replace(/\s+/g, " ").trim();
  if (/^\d+\.\s+\S/.test(raw)) return raw;
  const body = raw.replace(/^\d+\.\s*/, "").trim() || `Chapter ${num}`;
  return `${num}. ${body}`;
}

export interface FfnSelectOption {
  value: number;
  title: string;
}

/** Parse options from one or more chapter `<select>` elements. */
export function parseFfnSelectOptions(
  selects: Array<{ options: ArrayLike<{ value: string; text: string }> }>,
): Map<number, string> {
  const byNum = new Map<number, string>();
  for (const select of selects) {
    const opts = Array.from(select.options);
    for (let i = 0; i < opts.length; i++) {
      const opt = opts[i];
      const num = Number(opt.value) || i + 1;
      if (!num) continue;
      const title = formatFfnChapterTitle(opt.text || "", num);
      const prev = byNum.get(num);
      const prevGeneric = !!prev && /^\d+\.\s*Chapter\s+\d+$/i.test(prev);
      const nextGeneric = /^\d+\.\s*Chapter\s+\d+$/i.test(title);
      if (!prev || (prevGeneric && !nextGeneric) || title.length > prev.length) {
        byNum.set(num, title);
      }
    }
  }
  return byNum;
}

/**
 * Build the full chapter range.
 * FFN chapter-1 selects are often stale (list shorter than `Chapters: N` in meta);
 * take max(select options, max option value, metaChapters) and fill gaps.
 */
export function buildFfnChapterList(
  optionTitles: Map<number, string>,
  metaChapters: number | undefined,
  makeUrl: (chapterNum: number) => string,
): Array<{ index: number; title: string; url: string }> {
  const fromSelect = optionTitles.size
    ? Math.max(...optionTitles.keys(), optionTitles.size)
    : 0;
  const total = Math.max(fromSelect, metaChapters || 0, 1);

  const chapters: Array<{ index: number; title: string; url: string }> = [];
  for (let n = 1; n <= total; n++) {
    const title = optionTitles.get(n) || formatFfnChapterTitle(`Chapter ${n}`, n);
    chapters.push({ index: n, title, url: makeUrl(n) });
  }
  return chapters;
}

/** Merge newly seen select options into an existing chapter list (expand if needed). */
export function mergeFfnChapterOptions(
  chapters: Array<{ index: number; title: string; url: string }>,
  optionTitles: Map<number, string>,
  makeUrl: (chapterNum: number) => string,
): Array<{ index: number; title: string; url: string }> {
  if (!optionTitles.size) return chapters;
  const byIndex = new Map(chapters.map((c) => [c.index, c]));
  for (const [num, title] of optionTitles) {
    const existing = byIndex.get(num);
    if (existing) {
      if (title && title !== existing.title) existing.title = title;
    } else {
      byIndex.set(num, { index: num, title, url: makeUrl(num) });
    }
  }
  const max = Math.max(...byIndex.keys());
  const out: Array<{ index: number; title: string; url: string }> = [];
  for (let n = 1; n <= max; n++) {
    out.push(byIndex.get(n) || { index: n, title: formatFfnChapterTitle(`Chapter ${n}`, n), url: makeUrl(n) });
  }
  return out;
}

export function isFfnMissingChapterPage(html: string): boolean {
  const lower = html.toLowerCase();
  return (
    lower.includes("chapter not found") ||
    lower.includes("chapter text not found") ||
    lower.includes("story does not have any chapters") ||
    lower.includes("please check to see you are not using an outdated url")
  );
}

/** True when filled chapters are exactly 1..expected with no gaps. */
export function ffnChapterCoverageComplete(
  filled: Array<{ index: number }>,
  expected: number,
): boolean {
  if (expected < 1) return filled.length > 0;
  if (filled.length !== expected) return false;
  const indexes = filled.map((c) => c.index).sort((a, b) => a - b);
  for (let n = 1; n <= expected; n++) {
    if (indexes[n - 1] !== n) return false;
  }
  return true;
}
