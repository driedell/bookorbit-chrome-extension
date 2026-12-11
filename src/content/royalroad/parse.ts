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
  return extractRoyalRoadChapterParts(doc).bodyHtml;
}

export type RoyalRoadChapterParts = {
  /** Story body only (author-note portlets removed). */
  bodyHtml: string;
  /** Author notes that appear before the chapter body. */
  notesBeforeHtml: string;
  /** Author notes that appear after the chapter body (typical for end-of-chapter images). */
  notesAfterHtml: string;
};

function isAuthorNotePortlet(el: Element): boolean {
  return (
    el.classList.contains("author-note-portlet") ||
    (el.classList.contains("portlet") &&
      el.classList.contains("author-note-portlet"))
  );
}

/** Prefer the note body; fall back to the whole portlet when markup differs. */
function authorNoteBodyHtml(portlet: Element): string {
  const body =
    portlet.querySelector(".portlet-body.author-note") ||
    portlet.querySelector(".author-note") ||
    portlet.querySelector(".portlet-body");
  return (body?.innerHTML || portlet.innerHTML || "").trim();
}

/**
 * Nested note is "before" when only other author-note portlets precede it
 * among the chapter-content element's children.
 */
function isNestedNoteBeforeStory(content: Element, portlet: Element): boolean {
  for (const child of Array.from(content.children)) {
    if (child === portlet || child.contains(portlet)) return true;
    if (isAuthorNotePortlet(child)) continue;
    return false;
  }
  return false;
}

/**
 * CSS class names RR uses to hide anti-scrape watermark nodes
 * (typically `display:none; speak:never` in a chapter `<style>`).
 */
export function royalRoadHiddenAntiScrapeClassNames(
  doc: Document,
): Set<string> {
  const names = new Set<string>();
  const cssChunks: string[] = [];
  for (const style of Array.from(doc.querySelectorAll("style"))) {
    cssChunks.push(style.textContent || "");
  }
  // Fallback: whole HTML (some mirrors / happy-dom edge cases).
  if (!cssChunks.some((c) => c.trim())) {
    cssChunks.push(doc.documentElement?.outerHTML || "");
  }
  const css = cssChunks.join("\n");
  const re =
    /\.([A-Za-z0-9_-]+)\s*\{[^}]*display\s*:\s*none[^}]*(?:speak\s*:\s*never)?[^}]*\}/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    if (m[1]) names.add(m[1]);
  }
  return names;
}

/**
 * Score how strongly a block looks like an RR anti-scrape / attribution watermark.
 * Used so near-match phrasing is caught without eating normal story prose.
 */
export function royalRoadAntiScrapeScore(text: string): number {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return 0;
  let score = 0;

  // Strong, distinctive watermark phrases (David screenshot + known variants).
  if (/copied without consent/i.test(t)) score += 3;
  if (/supports their work/i.test(t)) score += 3;
  if (/unauthorized (?:content|tale|use|usage|duplication)/i.test(t))
    score += 3;
  if (/not rightfully on/i.test(t)) score += 3;
  if (/report(?: the)? violation/i.test(t)) score += 2;
  if (/this story originates from a different website/i.test(t)) score += 3;
  if (/unlawfully (?:taken|obtained|lifted)/i.test(t)) score += 3;
  if (/content theft/i.test(t)) score += 2;
  if (/stolen (?:copy|content|from)/i.test(t)) score += 2;
  if (/genuine version of this novel/i.test(t)) score += 2;
  if (/readers can find the author publishing/i.test(t)) score += 3;

  // Weaker near-match cues — need several together.
  if (/official (?:page|source|platform)/i.test(t)) score += 1;
  if (/royal\s*road/i.test(t)) score += 1;
  if (/without (?:the author's )?consent/i.test(t)) score += 1;
  if (/support(?:s|ing)? (?:their|the author)/i.test(t)) score += 1;
  if (/original (?:website|source|version|publication)/i.test(t)) score += 1;
  if (/reading it there/i.test(t)) score += 1;
  if (/this (?:version|page|narrative|tale|story|content|novel|book|text)/i.test(
    t,
  ) && /(?:copied|stolen|taken|obtained|lifted|misappropriated)/i.test(t)) {
    score += 1;
  }

  return score;
}

/** Short watermark blocks only — long story paragraphs stay even if they share a phrase. */
const ANTI_SCRAPE_MAX_CHARS = 420;
const ANTI_SCRAPE_SCORE_THRESHOLD = 3;

export function isRoyalRoadAntiScrapeText(text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t || t.length > ANTI_SCRAPE_MAX_CHARS) return false;
  return royalRoadAntiScrapeScore(t) >= ANTI_SCRAPE_SCORE_THRESHOLD;
}

/**
 * Remove RR-injected anti-scrape / attribution nodes from a chapter-content root.
 * Strips (1) CSS-hidden watermark classes and (2) short blocks matching known phrasing.
 */
export function stripRoyalRoadAntiScrapeNodes(
  root: Element,
  hiddenClassNames?: Set<string>,
): void {
  const hidden = hiddenClassNames ?? new Set<string>();

  const toRemove: Element[] = [];

  if (hidden.size) {
    for (const el of Array.from(root.querySelectorAll("p, div, span"))) {
      const classes = (el.getAttribute("class") || "")
        .split(/\s+/)
        .filter(Boolean);
      if (classes.some((c) => hidden.has(c))) {
        toRemove.push(el);
      }
    }
  }

  for (const el of Array.from(root.querySelectorAll("p, div, span"))) {
    // Only leaf-ish blocks: skip containers that still hold other block children.
    if (el.querySelector("p, div")) continue;
    const text = (el.textContent || "").replace(/\s+/g, " ").trim();
    if (isRoyalRoadAntiScrapeText(text)) {
      toRemove.push(el);
    }
  }

  for (const el of toRemove) {
    el.remove();
  }
}

/**
 * Split Royal Road chapter page into story body + author notes.
 * Live pages keep `.author-note-portlet` as siblings of `.chapter-content`;
 * some mirrors nest notes inside the content div — both are handled.
 * Also strips RR anti-scrape watermark paragraphs (CSS-hidden + known phrasing).
 */
export function extractRoyalRoadChapterParts(
  doc: Document,
): RoyalRoadChapterParts {
  const content = doc.querySelector(
    ".chapter-content, .chapter-inner.chapter-content",
  );
  if (!content) {
    return { bodyHtml: "", notesBeforeHtml: "", notesAfterHtml: "" };
  }

  const parent = content.parentElement;
  const portlets = Array.from(
    doc.querySelectorAll(".author-note-portlet"),
  ).filter((el) => {
    if (content.contains(el)) return true;
    return parent != null && parent.contains(el) && !content.contains(el);
  });

  const before: string[] = [];
  const after: string[] = [];

  for (const portlet of portlets) {
    const html = authorNoteBodyHtml(portlet);
    if (!html) continue;

    if (content.contains(portlet)) {
      if (isNestedNoteBeforeStory(content, portlet)) before.push(html);
      else after.push(html);
      continue;
    }

    // DOM Node constants (avoid Node global — missing in some test envs).
    const FOLLOWING = 4;
    const PRECEDING = 2;
    const pos = content.compareDocumentPosition(portlet);
    if (pos & FOLLOWING) {
      // portlet is after chapter-content in document order
      after.push(html);
    } else if (pos & PRECEDING) {
      before.push(html);
    } else {
      after.push(html);
    }
  }

  const hiddenClasses = royalRoadHiddenAntiScrapeClassNames(doc);
  const clone = content.cloneNode(true) as Element;
  clone
    .querySelectorAll(".author-note-portlet")
    .forEach((n) => n.remove());
  stripRoyalRoadAntiScrapeNodes(clone, hiddenClasses);
  const bodyHtml = clone.innerHTML.trim();

  return {
    bodyHtml,
    notesBeforeHtml: before.join("\n").trim(),
    notesAfterHtml: after.join("\n").trim(),
  };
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
