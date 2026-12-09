/**
 * Ensure chapter titles carry a leading number for EPUB TOC / headings.
 * Matches FFN / full-tip convention (`formatFfnChapterTitle`): `1. Title`, `2. Chapter 2`.
 *
 * Leaves titles alone only when they already start with `N. ` (e.g. `18. Later`).
 */
export function ensureNumberedChapterTitle(rawTitle: string | undefined, index: number): string {
  const num = Number.isFinite(index) && index > 0 ? Math.floor(index) : 1;
  const raw = (rawTitle || "").replace(/\s+/g, " ").trim();
  if (/^\d+\.\s+\S/.test(raw)) return raw;
  const body = raw.replace(/^\d+\.\s*/, "").trim() || `Chapter ${num}`;
  return `${num}. ${body}`;
}
