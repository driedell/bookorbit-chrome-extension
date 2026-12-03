import { textContent } from "./chapter-dom";

export interface Ao3SeriesWorkRef {
  workId: string;
  title: string;
  authors: string[];
  url: string;
  /** 1-based position in the series list as a numeric label string. */
  seriesIndex: string;
}

export interface Ao3SeriesSnapshot {
  source: "ao3";
  seriesId: string;
  seriesName: string;
  seriesUrl: string;
  summary: string;
  works: Ao3SeriesWorkRef[];
  scrapeWarnings?: string[];
}

export function seriesIdFromPath(pathname: string): string | null {
  const m = pathname.match(/^\/series\/(\d+)/);
  return m?.[1] ?? null;
}

/**
 * Parse an AO3 series index page (or a series listing fragment).
 * Works are ordered as listed; seriesIndex is 1..N.
 */
export function parseAo3SeriesDocument(
  doc: Document,
  seriesUrl: string,
  seriesId: string,
): Ao3SeriesSnapshot {
  const seriesName =
    textContent(doc.querySelector("h2.heading")) ||
    textContent(doc.querySelector("h2")) ||
    "Untitled Series";

  const summary =
    textContent(doc.querySelector(".series.meta .userstuff, .series .summary .userstuff, dd.userstuff")) ||
    "";

  const blurbs = Array.from(doc.querySelectorAll("li.work.blurb.group, li.work.blurb, li.blurb.group"));
  const works: Ao3SeriesWorkRef[] = [];
  const seen = new Set<string>();

  for (const blurb of blurbs) {
    const link =
      blurb.querySelector<HTMLAnchorElement>("h4.heading a[href*='/works/']") ||
      blurb.querySelector<HTMLAnchorElement>("a[href*='/works/']");
    if (!link) continue;
    const href = link.getAttribute("href") || link.href;
    const idMatch = href.match(/\/works\/(\d+)/);
    if (!idMatch) continue;
    const workId = idMatch[1];
    if (seen.has(workId)) continue;
    seen.add(workId);

    const authors = Array.from(blurb.querySelectorAll('a[rel="author"]'))
      .map((a) => textContent(a))
      .filter(Boolean);

    const index = works.length + 1;
    works.push({
      workId,
      title: textContent(link) || `Work ${workId}`,
      authors: authors.length ? authors : ["Anonymous"],
      url: `https://archiveofourown.org/works/${workId}`,
      seriesIndex: String(index),
    });
  }

  // Pagination: collect further pages when present
  const warnings: string[] = [];
  const next = doc.querySelector<HTMLAnchorElement>("a[rel='next'], li.next a, ol.pagination a[rel='next']");
  if (next?.href) {
    warnings.push(
      "This series has multiple pages. Open later pages or ensure the full series list is visible; only works on this page were included.",
    );
  }

  if (!works.length) {
    throw new Error(
      "No works found on this AO3 series page. Make sure you are on /series/{id} and the works list is visible.",
    );
  }

  return {
    source: "ao3",
    seriesId,
    seriesName,
    seriesUrl: seriesUrl.replace(/\?.*$/, "").replace(/\/$/, "") || `https://archiveofourown.org/series/${seriesId}`,
    summary,
    works,
    scrapeWarnings: warnings.length ? warnings : undefined,
  };
}

/** Follow series pagination and merge work lists (same-origin fetch with credentials). */
export async function scrapeAo3SeriesFull(
  doc: Document,
  seriesUrl: string,
  seriesId: string,
  fetchHtml: (url: string) => Promise<string>,
): Promise<Ao3SeriesSnapshot> {
  const first = parseAo3SeriesDocument(doc, seriesUrl, seriesId);
  const works = [...first.works];
  const seen = new Set(works.map((w) => w.workId));
  const warnings = [...(first.scrapeWarnings || [])].filter((w) => !/multiple pages/i.test(w));

  let nextHref =
    doc.querySelector<HTMLAnchorElement>("a[rel='next'], li.next a, ol.pagination a[rel='next']")?.href ||
    null;
  let pages = 1;
  const maxPages = 50;

  while (nextHref && pages < maxPages) {
    pages += 1;
    const html = await fetchHtml(nextHref);
    const pageDoc = new DOMParser().parseFromString(html, "text/html");
    const parsed = parseAo3SeriesDocument(pageDoc, seriesUrl, seriesId);
    for (const w of parsed.works) {
      if (seen.has(w.workId)) continue;
      seen.add(w.workId);
      works.push({
        ...w,
        seriesIndex: String(works.length + 1),
      });
    }
    nextHref =
      pageDoc.querySelector<HTMLAnchorElement>("a[rel='next'], li.next a, ol.pagination a[rel='next']")
        ?.href || null;
  }

  if (pages >= maxPages && nextHref) {
    warnings.push(`Stopped after ${maxPages} series pages; some works may be missing.`);
  }

  return {
    ...first,
    works,
    scrapeWarnings: warnings.length ? warnings : undefined,
  };
}
