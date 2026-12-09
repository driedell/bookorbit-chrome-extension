import { withCanonicalSourceUrl } from "../../lib/sites/canonical-url";
import { sleep, textContent } from "../../lib/sites/dom";
import {
  chapterProgressDetail,
  type ScrapeProgressFn,
} from "../../lib/sites/scrape-progress";
import type { WorkChapter, WorkSnapshot } from "../../lib/sites/types";
import {
  FFN_CHAPTER_ATTEMPTS,
  FFN_CHAPTER_GAP_MS,
  ffnRetryBackoffMs,
} from "../ffn/fetch-polite";
import {
  absoluteRoyalRoadUrl,
  descriptionTextFromDocument,
  extractRoyalRoadChapterParts,
  fictionStatusComplete,
  fictionTagsFromDocument,
  firstChapterDate,
  isCloudflareChallengeHtml,
  isSubstantialChapterHtml,
  latestChapterDate,
  parseRoyalRoadChaptersJson,
  royalRoadCanonicalUrl,
  royalRoadFictionId,
  type RoyalRoadChapterJson,
} from "./parse";

function fictionIdFromLocation(): string {
  return royalRoadFictionId(location.href);
}

function toWorkChapters(
  fictionId: string,
  raw: RoyalRoadChapterJson[],
): WorkChapter[] {
  const sorted = [...raw].sort((a, b) => {
    const ao = typeof a.order === "number" ? a.order : a.id;
    const bo = typeof b.order === "number" ? b.order : b.id;
    return ao - bo;
  });
  return sorted.map((c, i) => ({
    index: i + 1,
    title: (c.title || `Chapter ${i + 1}`).replace(/\s+/g, " ").trim(),
    url: absoluteRoyalRoadUrl(
      c.url ||
        `/fiction/${fictionId}/chapter/${c.id}/${c.slug || `chapter-${c.id}`}`,
    ),
  }));
}

function metadataFromFictionDocument(
  doc: Document,
  externalId: string,
): WorkSnapshot {
  const scripts = Array.from(doc.querySelectorAll("script"))
    .map((s) => s.textContent || "")
    .join("\n");
  const raw = parseRoyalRoadChaptersJson(scripts);
  const fromTable = raw.length
    ? []
    : Array.from(doc.querySelectorAll("#chapters tbody tr")).flatMap(
        (tr, order) => {
          const a = tr.querySelector<HTMLAnchorElement>("a[href*='/chapter/']");
          if (!a?.href) return [];
          const idMatch = a.href.match(/\/chapter\/(\d+)/);
          if (!idMatch) return [];
          const time = tr.querySelector("time");
          return [
            {
              id: Number(idMatch[1]),
              title: textContent(a) || `Chapter ${order + 1}`,
              date: time?.getAttribute("datetime") || undefined,
              url: a.pathname || a.getAttribute("href") || undefined,
              order,
            } satisfies RoyalRoadChapterJson,
          ];
        },
      );
  const list = raw.length ? raw : fromTable;
  const chapters = toWorkChapters(externalId, list);
  if (!chapters.length) {
    throw new Error(
      "Royal Road chapter list not found. Refresh the fiction page and retry.",
    );
  }

  const tags = fictionTagsFromDocument(doc);
  const title =
    textContent(doc.querySelector("h1.font-white, h1")) ||
    textContent(doc.querySelector("title")).replace(
      /\s*\|\s*Royal Road$/i,
      "",
    ) ||
    "Untitled";
  const author =
    textContent(
      doc.querySelector('h4 a[href*="/profile/"], a[href*="/profile/"]'),
    ) || "Anonymous";
  const cover =
    (
      doc.querySelector(
        ".cover-art-container img, img.thumbnail",
      ) as HTMLImageElement | null
    )?.src || undefined;

  return withCanonicalSourceUrl({
    source: "royalroad",
    sourceUrl: royalRoadCanonicalUrl(externalId),
    externalId,
    title,
    authors: [author],
    summary: descriptionTextFromDocument(doc),
    tags,
    fandoms: [],
    warnings: [],
    categories: tags.filter((t) => /Fan Fiction|Original/i.test(t)),
    coverUrl: cover,
    publishedAt: firstChapterDate(list),
    updatedAt: latestChapterDate(list),
    complete: fictionStatusComplete(doc),
    chapters,
    scrapeWarnings:
      !raw.length && fromTable.length
        ? [
            "Chapter list came from the visible table only (window.chapters missing). Some chapters may be missing if the table is paginated.",
          ]
        : undefined,
  });
}

/** Build WorkSnapshot metadata from the fiction page (or resolve from a chapter page). */
export function scrapeWorkMetadata(): WorkSnapshot {
  const externalId = fictionIdFromLocation();
  if (/\/chapter\//.test(location.pathname)) {
    throw new Error(
      "Open the Royal Road fiction page (/fiction/{id}) to Send. Chapter pages only provide the current chapter body.",
    );
  }
  return metadataFromFictionDocument(document, externalId);
}

export async function scrapeWorkMetadataAsync(): Promise<WorkSnapshot> {
  const externalId = fictionIdFromLocation();
  if (!/\/chapter\//.test(location.pathname)) {
    return scrapeWorkMetadata();
  }
  // Chapter tab: fetch canonical fiction page for the chapter list / meta.
  const fictionUrl = royalRoadCanonicalUrl(externalId);
  const res = await fetch(fictionUrl, { credentials: "include" });
  const html = await res.text();
  if (!res.ok || isCloudflareChallengeHtml(html)) {
    throw new Error(
      "Could not load the Royal Road fiction page from this chapter tab. Open /fiction/{id} and retry.",
    );
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  return metadataFromFictionDocument(doc, externalId);
}

type ChapterFetchResult = {
  html: string;
  notesBeforeHtml?: string;
  notesAfterHtml?: string;
};

async function fetchChapterHtml(url: string): Promise<ChapterFetchResult> {
  const res = await fetch(url, { credentials: "include" });
  const html = await res.text();
  if (isCloudflareChallengeHtml(html)) {
    const err = new Error("cloudflare") as Error & { code?: string };
    err.code = "CLOUDFLARE";
    throw err;
  }
  if (!res.ok) {
    throw new Error(`Royal Road chapter fetch failed (${res.status})`);
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (isCloudflareChallengeHtml(doc.documentElement?.outerHTML || html)) {
    const err = new Error("cloudflare") as Error & { code?: string };
    err.code = "CLOUDFLARE";
    throw err;
  }
  const parts = extractRoyalRoadChapterParts(doc);
  if (!isSubstantialChapterHtml(parts.bodyHtml)) {
    throw new Error("empty chapter HTML");
  }
  return {
    html: parts.bodyHtml,
    notesBeforeHtml: parts.notesBeforeHtml || undefined,
    notesAfterHtml: parts.notesAfterHtml || undefined,
  };
}

async function fetchChapterWithRetry(
  url: string,
  chapterNum: number,
  onWait?: (detail: string) => void,
): Promise<ChapterFetchResult> {
  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= FFN_CHAPTER_ATTEMPTS; attempt++) {
    try {
      return await fetchChapterHtml(url);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if ((lastError as Error & { code?: string }).code === "CLOUDFLARE") {
        throw lastError;
      }
      if (attempt < FFN_CHAPTER_ATTEMPTS) {
        const waitMs = ffnRetryBackoffMs(attempt);
        onWait?.(
          `Royal Road chapter ${chapterNum} retry in ${Math.round(waitMs / 1000)}s…`,
        );
        await sleep(waitMs);
      }
    }
  }
  throw lastError || new Error(`Failed to fetch chapter: ${url}`);
}

type TabScrapeResponse =
  { ok: true; chapters: WorkChapter[] } | { ok: false; error: string };

/**
 * Full scrape: metadata from fiction page, chapter bodies via credentialed fetch,
 * falling back to background-tab navigation when Cloudflare blocks XHR.
 */
export async function scrapeWorkWithChapters(
  onProgress?: ScrapeProgressFn,
): Promise<WorkSnapshot> {
  const snap = await scrapeWorkMetadataAsync();
  const total = snap.chapters.length;
  onProgress?.(chapterProgressDetail(0, total), 1, 0, total);

  const filled: WorkChapter[] = [];
  let useTabs = false;

  for (let i = 0; i < snap.chapters.length; i++) {
    const ch = snap.chapters[i]!;
    if (i > 0 && !useTabs) await sleep(FFN_CHAPTER_GAP_MS);

    if (!useTabs) {
      try {
        const fetched = await fetchChapterWithRetry(
          ch.url,
          ch.index,
          (detail) =>
            onProgress?.(
              detail,
              Math.max(1, Math.round((i / total) * 90)),
              i,
              total,
            ),
        );
        filled.push({
          ...ch,
          html: fetched.html,
          notesBeforeHtml: fetched.notesBeforeHtml,
          notesAfterHtml: fetched.notesAfterHtml,
        });
        onProgress?.(
          chapterProgressDetail(i + 1, total, ch.title),
          Math.round(((i + 1) / total) * 90),
          i + 1,
          total,
        );
        continue;
      } catch (err) {
        const code =
          err instanceof Error
            ? (err as Error & { code?: string }).code
            : undefined;
        if (
          code === "CLOUDFLARE" ||
          /cloudflare/i.test(err instanceof Error ? err.message : "")
        ) {
          onProgress?.(
            "Royal Road blocked chapter fetch (Cloudflare). Opening background tabs…",
            Math.max(1, Math.round((i / total) * 40)),
            i,
            total,
          );
          useTabs = true;
        } else {
          throw err;
        }
      }
    }

    if (useTabs) {
      const remaining = snap.chapters.slice(i).map((c) => ({
        index: c.index,
        title: c.title,
        url: c.url,
      }));
      const res = (await chrome.runtime.sendMessage({
        type: "ROYALROAD_SCRAPE_CHAPTERS",
        chapters: remaining,
      })) as TabScrapeResponse;
      if (!res?.ok) {
        throw new Error(
          res && "error" in res
            ? res.error
            : "Royal Road background chapter scrape failed. Open a chapter once (pass any check), then retry from the fiction page.",
        );
      }
      for (const c of res.chapters) {
        filled.push(c);
      }
      break;
    }
  }

  if (filled.length !== total || filled.some((c) => !c.html?.trim())) {
    throw new Error(
      `Royal Road scrape incomplete (${filled.filter((c) => c.html?.trim()).length}/${total} chapters).`,
    );
  }

  onProgress?.(chapterProgressDetail(total, total), 100, total, total);
  return { ...snap, chapters: filled };
}

/** Chapter-page helper for background-tab scrape. */
export function scrapeCurrentChapterBody(): {
  title: string;
  html: string;
  notesBeforeHtml?: string;
  notesAfterHtml?: string;
} {
  if (isCloudflareChallengeHtml(document.documentElement.outerHTML)) {
    throw new Error("cloudflare");
  }
  const parts = extractRoyalRoadChapterParts(document);
  if (!isSubstantialChapterHtml(parts.bodyHtml)) {
    throw new Error("Chapter body not found on this page.");
  }
  const title =
    textContent(document.querySelector("h1")) ||
    textContent(document.querySelector("title")).replace(/\s*-.*$/, "") ||
    "Chapter";
  return {
    title,
    html: parts.bodyHtml,
    notesBeforeHtml: parts.notesBeforeHtml || undefined,
    notesAfterHtml: parts.notesAfterHtml || undefined,
  };
}
