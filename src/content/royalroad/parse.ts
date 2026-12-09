/** Pure Royal Road HTML/JSON helpers (happy-dom / offscreen safe). */

export type RoyalRoadChapterJson = {
  id: number;
  title: string;
  slug?: string;
  date?: string;
  order?: number;
  url?: string;
  visible?: number;
  isUnlocked?: boolean;
};

export function royalRoadFictionId(url: string): string {
  const m = url.match(/\/fiction\/(\d+)/);
  if (!m) throw new Error("Not a Royal Road fiction URL");
  return m[1];
}

/** Canonical Link URL: /fiction/{id} (no slug, no chapter). */
export function royalRoadCanonicalUrl(fictionId: string): string {
  return `https://www.royalroad.com/fiction/${fictionId}`;
}

export function absoluteRoyalRoadUrl(pathOrUrl: string): string {
  if (pathOrUrl.startsWith("http")) return pathOrUrl;
  if (pathOrUrl.startsWith("/")) return `https://www.royalroad.com${pathOrUrl}`;
  return `https://www.royalroad.com/${pathOrUrl}`;
}

/**
 * Extract `window.chapters = [...]` from fiction-page HTML/scripts.
 * Prefer this over the paginated #chapters table (often 20 rows only).
 */
export function parseRoyalRoadChaptersJson(
  htmlOrScripts: string,
): RoyalRoadChapterJson[] {
  const m = htmlOrScripts.match(/window\.chapters\s*=\s*(\[[\s\S]*?\]);/);
  if (!m) return [];
  try {
    const parsed = JSON.parse(m[1]) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is RoyalRoadChapterJson =>
        !!c &&
        typeof c === "object" &&
        typeof (c as RoyalRoadChapterJson).id === "number" &&
        typeof (c as RoyalRoadChapterJson).title === "string",
    );
  } catch {
    return [];
  }
}

export function isCloudflareChallengeHtml(html: string): boolean {
  const head = html.slice(0, 2500);
  return (
    /Just a moment/i.test(head) ||
    /cf-browser-verification|challenge-platform|cf-challenge/i.test(head) ||
    /Enable JavaScript and cookies to continue/i.test(head)
  );
}

export function chapterBodyFromDocument(doc: Document): string {
  const el = doc.querySelector(
    ".chapter-content, .chapter-inner.chapter-content",
  );
  return el?.innerHTML?.trim() || "";
}

export function isSubstantialChapterHtml(html: string): boolean {
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length >= 80;
}

export function descriptionTextFromDocument(doc: Document): string {
  const root = doc.querySelector(".description");
  if (!root) return "";
  const hidden = root.querySelector(".hidden-content");
  const el = hidden || root;
  const clone = el.cloneNode(true) as Element;
  clone
    .querySelectorAll("input, label, script, style")
    .forEach((n) => n.remove());
  return (clone.textContent || "").replace(/\s+/g, " ").trim();
}

export function fictionTagsFromDocument(doc: Document): string[] {
  return Array.from(
    doc.querySelectorAll("a.fiction-tag, .tags a.fiction-tag, span.tags a"),
  )
    .map((a) => (a.textContent || "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export function fictionStatusComplete(doc: Document): boolean | undefined {
  const labels = Array.from(doc.querySelectorAll(".label")).map((l) =>
    (l.textContent || "").replace(/\s+/g, " ").trim().toUpperCase(),
  );
  if (labels.some((t) => t === "COMPLETED" || t === "COMPLETE")) return true;
  if (labels.some((t) => t === "ONGOING" || t === "HIATUS" || t === "STUB"))
    return false;
  return undefined;
}

export function latestChapterDate(
  chapters: RoyalRoadChapterJson[],
): string | undefined {
  const dates = chapters
    .map((c) => c.date)
    .filter((d): d is string => Boolean(d && d.trim()));
  if (!dates.length) return undefined;
  return dates.reduce((a, b) => (a > b ? a : b));
}

export function firstChapterDate(
  chapters: RoyalRoadChapterJson[],
): string | undefined {
  const dates = chapters
    .map((c) => c.date)
    .filter((d): d is string => Boolean(d && d.trim()));
  if (!dates.length) return undefined;
  return dates.reduce((a, b) => (a < b ? a : b));
}
