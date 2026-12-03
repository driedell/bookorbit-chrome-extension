import { withCanonicalSourceUrl } from "../../lib/sites/canonical-url";
import {
  chapterProgressDetail,
  type ScrapeProgressFn,
} from "../../lib/sites/scrape-progress";
import type { WorkChapter, WorkSnapshot } from "../../lib/sites/types";
import {
  extractChapterTitle,
  extractDocumentChapterBody,
  extractDocumentChapterNotesAfter,
  extractDocumentChapterNotesBefore,
  extractDocumentChapterSummary,
  parseFullWorkChapters,
  textContent,
} from "./chapter-dom";

function metaDd(groupClass: string): Element | null {
  const dt = document.querySelector(`dl.work.meta dt.${groupClass}, .work.meta dt.${groupClass}`);
  return dt?.nextElementSibling ?? null;
}

function tagsFromDd(dd: Element | null): string[] {
  if (!dd) return [];
  return Array.from(dd.querySelectorAll("a.tag"))
    .map((a) => textContent(a))
    .filter(Boolean);
}

function parseWordCount(): number | undefined {
  const stats = document.querySelector("dl.stats dd.words, .stats .words");
  const raw = textContent(stats).replace(/,/g, "");
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function parseComplete(): boolean | undefined {
  const chaptersDd = document.querySelector("dl.stats dd.chapters, .stats .chapters");
  const raw = textContent(chaptersDd);
  if (!raw) return undefined;
  const m = raw.match(/^(\d+)\s*\/\s*(\d+|\\?)$/);
  if (!m) return undefined;
  if (m[2] === "?") return false;
  return m[1] === m[2];
}

function parseSeries(): { seriesName?: string; seriesIndex?: string } {
  const dd = metaDd("series");
  if (!dd) return {};
  const link = dd.querySelector("a");
  const seriesName = textContent(link) || undefined;
  const positionText = textContent(dd);
  // BookOrbit seriesIndex is a numeric label string only (e.g. "3" or "1.5").
  const m = positionText.match(/Part\s+(\d+(?:\.\d+)?)\b/i);
  return {
    seriesName,
    seriesIndex: m?.[1],
  };
}

function workIdFromLocation(): string {
  const m = location.pathname.match(/\/works\/(\d+)/);
  if (!m) throw new Error("Not on an AO3 work page");
  return m[1];
}

function canonicalWorkUrl(workId: string): string {
  return `https://archiveofourown.org/works/${workId}`;
}

function discoverChapters(workId: string): WorkChapter[] {
  const select = document.querySelector<HTMLSelectElement>("#selected_id, #chapter_index select");
  if (select && select.options.length > 0) {
    return Array.from(select.options)
      .filter((opt) => opt.value)
      .map((opt, i) => {
        const value = opt.value;
        const url = value.startsWith("http")
          ? value
          : value.includes("/chapters/")
            ? `https://archiveofourown.org${value.startsWith("/") ? "" : "/"}${value}`
            : `https://archiveofourown.org/works/${workId}/chapters/${value}`;
        const label = textContent(opt) || `Chapter ${i + 1}`;
        const title = label.replace(/^\d+\.\s*/, "");
        return { index: i + 1, title, url };
      });
  }

  const chapterLinks = Array.from(
    document.querySelectorAll<HTMLAnchorElement>("ol.chapter.index a, #chapter_index a"),
  );
  if (chapterLinks.length) {
    return chapterLinks.map((a, i) => ({
      index: i + 1,
      title: textContent(a) || `Chapter ${i + 1}`,
      url: a.href,
    }));
  }

  return [
    {
      index: 1,
      title: textContent(document.querySelector(".chapter .title, h3.title")) || "Chapter 1",
      url: canonicalWorkUrl(workId),
    },
  ];
}

async function fetchDocument(url: string): Promise<Document> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`Failed to fetch chapter (${res.status}): ${url}`);
  const html = await res.text();
  return new DOMParser().parseFromString(html, "text/html");
}

function extractChapterFromDoc(doc: Document, fallbackTitle: string, index: number, url: string): WorkChapter {
  const html = extractDocumentChapterBody(doc);
  if (!html.trim()) {
    throw new Error(`Empty chapter body for chapter ${index}`);
  }
  const titleEl = doc.querySelector(".chapter.preface h3.title, .chapter h3.title, h3.title");
  let title = textContent(titleEl) || fallbackTitle;
  title = title.replace(/^Chapter\s+\d+:\s*/i, "").trim() || fallbackTitle;
  return {
    index,
    title,
    url,
    html,
    summaryHtml: extractDocumentChapterSummary(doc) || undefined,
    notesBeforeHtml: extractDocumentChapterNotesBefore(doc) || undefined,
    notesAfterHtml: extractDocumentChapterNotesAfter(doc) || undefined,
  };
}

export function scrapeWorkMetadata(): WorkSnapshot {
  const externalId = workIdFromLocation();
  const title =
    textContent(document.querySelector("h2.title.heading, .work.meta + .preface h2.title, h2.title")) ||
    "Untitled";
  const authors = Array.from(document.querySelectorAll('a[rel="author"]'))
    .map((a) => textContent(a))
    .filter(Boolean);
  const summary = textContent(document.querySelector(".summary .userstuff, .preface .summary .userstuff"));
  const language = textContent(metaDd("language")) || undefined;
  const rating = tagsFromDd(metaDd("rating"))[0];
  const warnings = tagsFromDd(metaDd("warning"));
  const fandoms = tagsFromDd(metaDd("fandom"));
  const freeform = [
    ...tagsFromDd(metaDd("category")),
    ...tagsFromDd(metaDd("relationship")),
    ...tagsFromDd(metaDd("character")),
    ...tagsFromDd(metaDd("freeform")),
  ];
  const publishedAt = textContent(document.querySelector("dl.stats dd.published, .stats .published")) || undefined;
  const updatedAt =
    textContent(document.querySelector("dl.stats dd.status, dl.stats dd.updated, .stats .status")) || undefined;
  const series = parseSeries();
  const chapters = discoverChapters(externalId);

  return withCanonicalSourceUrl({
    source: "ao3",
    sourceUrl: canonicalWorkUrl(externalId),
    externalId,
    title,
    authors: authors.length ? authors : ["Anonymous"],
    summary,
    language,
    tags: freeform,
    fandoms,
    warnings,
    rating,
    seriesName: series.seriesName,
    seriesIndex: series.seriesIndex,
    publishedAt,
    updatedAt,
    wordCount: parseWordCount(),
    complete: parseComplete(),
    chapters,
  });
}

export async function scrapeWorkWithChapters(
  includeChapterHtml = true,
  onProgress?: ScrapeProgressFn,
): Promise<WorkSnapshot> {
  const snapshot = scrapeWorkMetadata();
  if (!includeChapterHtml) return snapshot;

  // Prefer full-work view when multi-chapter
  if (snapshot.chapters.length > 1) {
    try {
      onProgress?.("Fetching full work…", 5);
      const fullUrl = `${snapshot.sourceUrl}?view_full_work=true`;
      const doc = await fetchDocument(fullUrl);
      const parsed = parseFullWorkChapters(doc);
      const withBodies = parsed.filter((c) => c.html.trim());
      if (withBodies.length >= snapshot.chapters.length) {
        snapshot.chapters = withBodies.map((c, i) => {
          const meta = snapshot.chapters[i] ?? snapshot.chapters.find((m) => m.index === c.index);
          return {
            index: i + 1,
            title: c.title || meta?.title || `Chapter ${i + 1}`,
            url: meta?.url || snapshot.sourceUrl,
            html: c.html,
            summaryHtml: c.summaryHtml || undefined,
            notesBeforeHtml: c.notesBeforeHtml || undefined,
            notesAfterHtml: c.notesAfterHtml || undefined,
          };
        });
        onProgress?.("Chapters loaded from full work", 100);
        return snapshot;
      }
      // Partial full-work parse: still usable if we got real bodies for every known chapter count
      if (withBodies.length > 0 && withBodies.length === parsed.length) {
        snapshot.chapters = withBodies.map((c, i) => ({
          index: i + 1,
          title: c.title || `Chapter ${i + 1}`,
          url: snapshot.chapters[i]?.url || snapshot.sourceUrl,
          html: c.html,
          summaryHtml: c.summaryHtml || undefined,
          notesBeforeHtml: c.notesBeforeHtml || undefined,
          notesAfterHtml: c.notesAfterHtml || undefined,
        }));
        onProgress?.("Chapters loaded from full work", 100);
        return snapshot;
      }
    } catch {
      // Fall through to per-chapter fetch
    }
  }

  const filled: WorkChapter[] = [];
  for (let i = 0; i < snapshot.chapters.length; i++) {
    const ch = snapshot.chapters[i];
    const percent = Math.round(((i + 1) / snapshot.chapters.length) * 100);
    onProgress?.(chapterProgressDetail(i + 1, snapshot.chapters.length), percent);

    const pathMatch = location.pathname.match(/\/chapters\/(\d+)/);
    const chapterIdFromUrl = ch.url.match(/\/chapters\/(\d+)/)?.[1];
    const onThisChapter =
      snapshot.chapters.length === 1 ||
      (pathMatch && chapterIdFromUrl && pathMatch[1] === chapterIdFromUrl) ||
      (i === 0 && /\/works\/\d+\/?$/.test(location.pathname) && !location.pathname.includes("/chapters/"));

    if (onThisChapter) {
      const html = extractDocumentChapterBody(document);
      if (html.trim()) {
        filled.push({
          ...ch,
          title: extractChapterTitle(document.body, ch.title),
          html,
          summaryHtml: extractDocumentChapterSummary(document) || undefined,
          notesBeforeHtml: extractDocumentChapterNotesBefore(document) || undefined,
          notesAfterHtml: extractDocumentChapterNotesAfter(document) || undefined,
        });
        if (i < snapshot.chapters.length - 1) {
          await new Promise((r) => setTimeout(r, 250));
        }
        continue;
      }
    }

    const doc = await fetchDocument(ch.url);
    filled.push(extractChapterFromDoc(doc, ch.title, ch.index, ch.url));
    if (i < snapshot.chapters.length - 1) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  snapshot.chapters = filled;
  return snapshot;
}
