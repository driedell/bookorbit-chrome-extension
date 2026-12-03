import { withCanonicalSourceUrl } from "../../lib/sites/canonical-url";
import { sleep, textContent } from "../../lib/sites/dom";
import {
  chapterProgressDetail,
  type ScrapeProgressFn,
} from "../../lib/sites/scrape-progress";
import type { WorkChapter, WorkSnapshot } from "../../lib/sites/types";
import {
  buildFfnChapterList,
  ffnChapterCoverageComplete,
  isFfnMissingChapterPage,
  mergeFfnChapterOptions,
  parseFfnSelectOptions,
} from "./chapters";
import {
  FFN_CHAPTER_GAP_MS,
  FFN_CHAPTER_RETRIES,
  FfnFetchError,
  ffnIncompleteExportMessage,
  ffnRetryBackoffMs,
  ffnRetryLimit,
  isFfnRateLimited,
  parseRetryAfterMs,
} from "./fetch-polite";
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
    throw new FfnFetchError(`Failed to fetch (${res.status}): ${url}`, {
      status: res.status,
      retryAfterMs: parseRetryAfterMs(res.headers.get("Retry-After")),
    });
  }
  if (isFfnMissingChapterPage(html)) {
    throw new FfnFetchError("chapter not found", { status: 404 });
  }
  return new DOMParser().parseFromString(html, "text/html");
}

type ChapterFetchResult = { doc: Document; html: string };

/**
 * Serialized chapter fetch with polite retries.
 * Empty storytext counts as failure. 429 uses longer backoff + Retry-After.
 */
async function fetchChapterWithRetry(
  url: string,
  onWait?: (detail: string) => void,
): Promise<ChapterFetchResult> {
  let lastError: Error | undefined;
  let attempts = FFN_CHAPTER_RETRIES;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const doc = await fetchChapterDocument(url);
      const html = storyBodyHtml(doc);
      if (!html.trim()) {
        throw new FfnFetchError("empty chapter HTML");
      }
      return { doc, html };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      const status = err instanceof FfnFetchError ? err.status : undefined;
      const retryAfterMs = err instanceof FfnFetchError ? err.retryAfterMs : undefined;
      // Expand budget once we see a 429 so mid-list rate limits can recover.
      attempts = Math.max(attempts, ffnRetryLimit(status));
      if (attempt < attempts) {
        const waitMs = ffnRetryBackoffMs(attempt, { status, retryAfterMs });
        if (status === 429) {
          onWait?.(
            `Rate-limited by FanFiction.net — waiting ${Math.ceil(waitMs / 1000)}s before retry…`,
          );
        }
        await sleep(waitMs);
      }
    }
  }
  throw lastError || new Error(`Failed to fetch chapter: ${url}`);
}

/**
 * FFN chapter-1 select is often incomplete. Refresh titles/count from the last
 * listed chapter page (usually has the full dropdown). Optionally probe past max
 * only when meta Chapters: N was unavailable.
 */
async function refreshChapterListFromLaterPages(
  storyId: string,
  chapters: WorkChapter[],
  metaChapters: number | undefined,
  bodyCache: Map<number, string>,
  onProgress?: ScrapeProgressFn,
): Promise<WorkChapter[]> {
  let list = chapters;
  const makeUrl = (n: number) => canonicalStoryUrl(storyId, n);

  if (list.length > 1) {
    try {
      await sleep(FFN_CHAPTER_GAP_MS);
      const last = list[list.length - 1];
      const { doc, html } = await fetchChapterWithRetry(last.url, (detail) =>
        onProgress?.(detail, 2),
      );
      bodyCache.set(last.index, html);
      list = mergeFfnChapterOptions(list, optionMapFromDoc(doc), makeUrl);
    } catch {
      // keep current list — fill loop will retry this chapter
    }
  }

  // Only probe beyond listed max when meta did not already give an authoritative count.
  // Probing burns requests and can trip FFN soft-blocks before the real fill loop.
  const shouldProbe = metaChapters == null || metaChapters < 1;
  if (shouldProbe) {
    for (let probe = 0; probe < 5; probe++) {
      const nextNum = Math.max(0, ...list.map((c) => c.index)) + 1;
      try {
        await sleep(FFN_CHAPTER_GAP_MS);
        const { doc, html } = await fetchChapterWithRetry(makeUrl(nextNum), (detail) =>
          onProgress?.(detail, 2),
        );
        bodyCache.set(nextNum, html);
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
  }

  return list;
}

function metaChaptersFromPage(): number | undefined {
  const profile = profileRoot();
  if (!profile) return undefined;
  const metaEl =
    profile.querySelector("span.xgray.xcontrast_txt, span.xgray") ||
    Array.from(profile.querySelectorAll("span.xcontrast_txt")).find((s) =>
      /Rated:/i.test(textContent(s)),
    );
  return parseFfnMetaLine(textContent(metaEl)).chapters;
}

export async function scrapeWorkWithChapters(
  onProgress?: ScrapeProgressFn,
): Promise<WorkSnapshot> {
  const snapshot = scrapeWorkMetadata();
  const warnings: string[] = [];
  const storyId = snapshot.externalId;
  const metaChapters = metaChaptersFromPage();
  const bodyCache = new Map<number, string>();
  let sawRateLimit = false;

  onProgress?.("Resolving full chapter list…", 2);
  snapshot.chapters = await refreshChapterListFromLaterPages(
    storyId,
    snapshot.chapters,
    metaChapters,
    bodyCache,
    onProgress,
  );

  const expected = Math.max(metaChapters || 0, snapshot.chapters.length);
  const filled: WorkChapter[] = [];
  // Mutable working list — may grow if a fetched page reveals more chapters
  let pending = [...snapshot.chapters];
  let i = 0;

  while (i < pending.length) {
    const ch = pending[i];
    const total = Math.max(pending.length, expected);
    const percent = Math.round(((i + 1) / total) * 100);
    onProgress?.(chapterProgressDetail(i + 1, total), percent);
    try {
      let html = bodyCache.get(ch.index) || "";
      const pathMatch = location.pathname.match(/\/s\/\d+\/(\d+)/);
      const currentChapter = pathMatch ? Number(pathMatch[1]) : 1;
      if (!html && ch.index === currentChapter) {
        html = storyBodyHtml(document);
        pending = mergeFfnChapterOptions(pending, optionMapFromDoc(document), (n) =>
          canonicalStoryUrl(storyId, n),
        );
      }
      if (!html) {
        // Prefer bare /s/id/n/ URLs (more reliable than titled slugs on FFN)
        const { doc, html: fetched } = await fetchChapterWithRetry(
          canonicalStoryUrl(storyId, ch.index),
          (detail) => onProgress?.(detail, percent),
        );
        html = fetched;
        pending = mergeFfnChapterOptions(pending, optionMapFromDoc(doc), (n) =>
          canonicalStoryUrl(storyId, n),
        );
        const refreshed = pending.find((c) => c.index === ch.index);
        if (refreshed) ch.title = refreshed.title;
      }
      if (!html.trim()) {
        throw new FfnFetchError("empty chapter HTML");
      }
      const latestTitle = pending.find((c) => c.index === ch.index)?.title || ch.title;
      filled.push({ ...ch, title: latestTitle, html });
    } catch (err) {
      if (isFfnRateLimited(err)) sawRateLimit = true;
      const msg = err instanceof Error ? err.message : String(err);
      if (/chapter not found/i.test(msg)) {
        // Past the true end (e.g. over-probe). Stop only if we already have a contiguous prefix.
        if (ch.index > expected || filled.length >= expected) {
          warnings.push(`Chapter ${ch.index} not found — treating as end of story.`);
          pending = pending.filter((c) => c.index < ch.index);
          break;
        }
        // Within expected range: FFN sometimes 404s transiently on valid chapters.
        warnings.push(`Chapter ${ch.index} not found after retries.`);
      } else {
        warnings.push(`Chapter ${ch.index} failed: ${msg}`);
      }
    }
    i += 1;
    // Always serialize with a polite gap between chapter attempts.
    if (i < pending.length) await sleep(FFN_CHAPTER_GAP_MS);
  }

  filled.sort((a, b) => a.index - b.index);

  if (!filled.length) {
    throw new Error(
      sawRateLimit
        ? "FanFiction.net rate-limited every chapter request (HTTP 429). Wait 1–2 minutes, refresh the story page, then try Send again."
        : "Could not load any FanFiction.net chapter text. Wait a moment, refresh the story page, then try Send again.",
    );
  }

  const finalExpected = Math.max(expected, pending.length);
  // Second pass: retry any gaps (common when FFN soft-blocks mid-list after a long fetch).
  const have = new Set(filled.map((c) => c.index));
  const missing = pending.map((c) => c.index).filter((n) => n <= finalExpected && !have.has(n));
  for (let m = 0; m < missing.length; m++) {
    const num = missing[m];
    const ch = pending.find((c) => c.index === num) || {
      index: num,
      title: `${num}. Chapter ${num}`,
      url: canonicalStoryUrl(storyId, num),
    };
    onProgress?.(
      chapterProgressDetail(filled.length + 1, finalExpected),
      Math.round(((filled.length + 1) / finalExpected) * 100),
    );
    try {
      // Extra cool-down before gap refill — especially after 429s.
      await sleep(sawRateLimit ? FFN_CHAPTER_GAP_MS * 3 : FFN_CHAPTER_GAP_MS * 2);
      const { doc, html } = await fetchChapterWithRetry(
        canonicalStoryUrl(storyId, num),
        (detail) => onProgress?.(detail, Math.round(((filled.length + 1) / finalExpected) * 100)),
      );
      const title = optionMapFromDoc(doc).get(num) || ch.title;
      filled.push({ ...ch, title, html });
      have.add(num);
    } catch (err) {
      if (isFfnRateLimited(err)) sawRateLimit = true;
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`Chapter ${num} retry failed: ${msg}`);
    }
  }
  filled.sort((a, b) => a.index - b.index);

  if (!ffnChapterCoverageComplete(filled, finalExpected)) {
    throw new Error(
      ffnIncompleteExportMessage(filled.length, finalExpected, {
        rateLimited: sawRateLimit,
        indexes: filled.map((c) => c.index).join(", "),
      }),
    );
  }

  snapshot.chapters = filled;
  if (warnings.length) snapshot.scrapeWarnings = warnings;
  return snapshot;
}
