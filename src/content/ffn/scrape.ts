import { withCanonicalSourceUrl } from "../../lib/sites/canonical-url";
import { fetchDocument, sleep, textContent } from "../../lib/sites/dom";
import {
  chapterProgressDetail,
  type ScrapeProgressFn,
} from "../../lib/sites/scrape-progress";
import type { WorkChapter, WorkSnapshot } from "../../lib/sites/types";
import {
  buildFfnChapterList,
  isFfnMissingChapterPage,
  mergeFfnChapterOptions,
  parseFfnSelectOptions,
} from "./chapters";
import { parseFfnMetaLine } from "./meta";

function storyIdFromLocation(): string {
  const m = location.pathname.match(/\/s\/(\d+)/);
  if (!m) throw new Error("Not on a FanFiction.net story page");
  return m[1];
}

function canonicalStoryUrl(storyId: string, chapter = 1): string {
  const host = location.hostname.includes("m.fanfiction.net")
    ? "https://m.fanfiction.net"
    : "https://www.fanfiction.net";
  return `${host}/s/${storyId}/${chapter}/`;
}

function profileRoot(doc: Document = document): Element | null {
  return doc.querySelector("#profile_top");
}

function storyBodyHtml(doc: Document = document): string {
  const el = doc.querySelector("#storytext, #storycontent, .storytext");
  return el?.innerHTML?.trim() || "";
}

function chapterSelects(doc: Document = document): HTMLSelectElement[] {
  return Array.from(
    doc.querySelectorAll<HTMLSelectElement>("#chap_select, select[name='chapter']"),
  ).filter((s) => s.options.length > 0);
}

function optionMapFromDoc(doc: Document = document): Map<number, string> {
  return parseFfnSelectOptions(
    chapterSelects(doc).map((s) => ({
      options: Array.from(s.options).map((o) => ({ value: o.value, text: textContent(o) })),
    })),
  );
}

function discoverChapters(storyId: string, metaChapters?: number): WorkChapter[] {
  const options = optionMapFromDoc(document);
  return buildFfnChapterList(options, metaChapters, (n) => canonicalStoryUrl(storyId, n));
}

function fandomFromPage(): string[] {
  const crumb = document.querySelector("#pre_story_links, #content_wrapper_inner > span > a, .lc-left a");
  const links = Array.from(document.querySelectorAll("#pre_story_links a, .lc a")).slice(0, 3);
  const names = links
    .map((a) => textContent(a))
    .filter((t) => t && !/^FanFiction/i.test(t) && t !== "Home");
  if (names.length) return [names[names.length - 1]];
  const single = textContent(crumb);
  return single ? [single] : [];
}

/** Character names from profile links (/c/) or the plain list after the meta line. */
function charactersFromProfile(profile: Element): string[] {
  const fromLinks = Array.from(profile.querySelectorAll<HTMLAnchorElement>('a[href*="/c/"]'))
    .map((a) => textContent(a))
    .filter(Boolean);
  if (fromLinks.length) return [...new Set(fromLinks)];

  const metaEl = profile.querySelector("span.xgray.xcontrast_txt, span.xgray");
  if (!metaEl) return [];
  let node: ChildNode | null = metaEl.nextSibling;
  while (node) {
    const raw =
      node.nodeType === Node.TEXT_NODE
        ? (node.textContent || "").replace(/\s+/g, " ").trim()
        : node instanceof Element
          ? textContent(node)
          : "";
    if (!raw) {
      node = node.nextSibling;
      continue;
    }
    // FFN often puts "Harry P., Hermione G." right after the gray meta line.
    if (/^id:/i.test(raw) || raw.length > 200) return [];
    if (/^(Reviews|Favs|Follows|Published|Updated|Status|Chapters|Words):/i.test(raw)) {
      return [];
    }
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s.length < 80);
  }
  return [];
}

export function scrapeWorkMetadata(): WorkSnapshot {
  const externalId = storyIdFromLocation();
  const profile = profileRoot();
  if (!profile) {
    throw new Error("FanFiction.net story profile not found. Open a story page (/s/…).");
  }

  const title =
    textContent(profile.querySelector("b.xcontrast_txt, b")) ||
    textContent(document.querySelector("title")).replace(/\s*\|\s*FanFiction$/, "") ||
    "Untitled";

  const authorLinks = Array.from(profile.querySelectorAll<HTMLAnchorElement>('a[href*="/u/"]'));
  const authors = authorLinks.map((a) => textContent(a)).filter(Boolean);
  const summaryCandidates = Array.from(profile.querySelectorAll("div.xcontrast_txt"));
  const summary =
    summaryCandidates.map((d) => textContent(d)).find((t) => t.length > 0 && !t.startsWith("Rated:")) ||
    "";

  const metaEl =
    profile.querySelector("span.xgray.xcontrast_txt, span.xgray") ||
    Array.from(profile.querySelectorAll("span.xcontrast_txt")).find((s) =>
      /Rated:/i.test(textContent(s)),
    );
  const meta = parseFfnMetaLine(textContent(metaEl));

  return withCanonicalSourceUrl({
    source: "ffn",
    sourceUrl: canonicalStoryUrl(externalId, 1),
    externalId,
    title,
    authors: authors.length ? authors : ["Anonymous"],
    summary,
    language: meta.language,
    tags: [],
    fandoms: fandomFromPage(),
    warnings: [],
    categories: meta.genres,
    characters: charactersFromProfile(profile),
    rating: meta.rating,
    // Published = first chapter; Updated = most recent chapter (BookOrbit published* uses updatedAt).
    publishedAt: meta.publishedAt,
    updatedAt: meta.updatedAt,
    wordCount: meta.wordCount,
    complete: meta.complete,
    // Prefer meta Chapters: N over a stale chapter-1 <select> (common FFN bug).
    chapters: discoverChapters(externalId, meta.chapters),
  });
}

async function fetchChapterDocument(url: string): Promise<Document> {
  const res = await fetch(url, { credentials: "include" });
  const html = await res.text();
  if (!res.ok) {
    throw new Error(`Failed to fetch (${res.status}): ${url}`);
  }
  if (isFfnMissingChapterPage(html)) {
    throw new Error("chapter not found");
  }
  return new DOMParser().parseFromString(html, "text/html");
}

/**
 * FFN chapter-1 select is often incomplete. Refresh titles/count from the last
 * listed chapter page (usually has the full dropdown), then probe one past max.
 */
async function refreshChapterListFromLaterPages(
  storyId: string,
  chapters: WorkChapter[],
): Promise<WorkChapter[]> {
  let list = chapters;
  const makeUrl = (n: number) => canonicalStoryUrl(storyId, n);

  if (list.length > 1) {
    try {
      const last = list[list.length - 1];
      const doc = await fetchChapterDocument(last.url);
      list = mergeFfnChapterOptions(list, optionMapFromDoc(doc), makeUrl);
    } catch {
      // keep current list
    }
  }

  // Probe beyond listed max while FFN serves a real chapter (cap runaway probes).
  for (let probe = 0; probe < 5; probe++) {
    const nextNum = list.length + 1;
    try {
      const doc = await fetchChapterDocument(makeUrl(nextNum));
      const body = storyBodyHtml(doc);
      if (!body.trim()) break;
      list = mergeFfnChapterOptions(list, optionMapFromDoc(doc), makeUrl);
      if (!list.some((c) => c.index === nextNum)) {
        list = mergeFfnChapterOptions(
          list,
          new Map([[nextNum, `${nextNum}. Chapter ${nextNum}`]]),
          makeUrl,
        );
      }
    } catch {
      break;
    }
  }

  return list;
}

export async function scrapeWorkWithChapters(
  onProgress?: ScrapeProgressFn,
): Promise<WorkSnapshot> {
  const snapshot = scrapeWorkMetadata();
  const warnings: string[] = [];
  const storyId = snapshot.externalId;

  onProgress?.("Resolving full chapter list…", 2);
  snapshot.chapters = await refreshChapterListFromLaterPages(storyId, snapshot.chapters);

  const filled: WorkChapter[] = [];
  // Mutable working list — may grow if a fetched page reveals more chapters
  let pending = [...snapshot.chapters];
  let i = 0;

  while (i < pending.length) {
    const ch = pending[i];
    const total = pending.length;
    const percent = Math.round(((i + 1) / total) * 100);
    onProgress?.(chapterProgressDetail(i + 1, total), percent);
    try {
      let html = "";
      const pathMatch = location.pathname.match(/\/s\/\d+\/(\d+)/);
      const currentChapter = pathMatch ? Number(pathMatch[1]) : 1;
      if (ch.index === currentChapter) {
        html = storyBodyHtml(document);
        pending = mergeFfnChapterOptions(pending, optionMapFromDoc(document), (n) =>
          canonicalStoryUrl(storyId, n),
        );
      }
      if (!html) {
        // Prefer bare /s/id/n/ URLs (more reliable than titled slugs on FFN)
        const doc = await fetchChapterDocument(canonicalStoryUrl(storyId, ch.index));
        html = storyBodyHtml(doc);
        pending = mergeFfnChapterOptions(pending, optionMapFromDoc(doc), (n) =>
          canonicalStoryUrl(storyId, n),
        );
        const refreshed = pending.find((c) => c.index === ch.index);
        if (refreshed) ch.title = refreshed.title;
      }
      if (!html.trim()) {
        warnings.push(`Chapter ${ch.index} (“${ch.title}”) returned empty HTML.`);
        i += 1;
        continue;
      }
      const latestTitle = pending.find((c) => c.index === ch.index)?.title || ch.title;
      filled.push({ ...ch, title: latestTitle, html });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/chapter not found/i.test(msg)) {
        warnings.push(`Chapter ${ch.index} not found — stopped expanding list.`);
        pending = pending.filter((c) => c.index < ch.index);
        break;
      }
      warnings.push(`Chapter ${ch.index} failed: ${msg}`);
    }
    i += 1;
    if (i < pending.length) await sleep(300);
  }

  if (!filled.length) {
    throw new Error(
      "Could not load any FanFiction.net chapter text. Try refreshing the story page.",
    );
  }

  snapshot.chapters = filled;
  if (filled.length < pending.length) {
    warnings.push(
      `Loaded ${filled.length} of ${pending.length} chapters. Incomplete EPUB built from available chapters only.`,
    );
  }
  if (warnings.length) snapshot.scrapeWarnings = warnings;
  return snapshot;
}
