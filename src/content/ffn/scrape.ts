import { withCanonicalSourceUrl } from "../../lib/sites/canonical-url";
import { fetchDocument, sleep, textContent } from "../../lib/sites/dom";
import {
  chapterProgressDetail,
  type ScrapeProgressFn,
} from "../../lib/sites/scrape-progress";
import type { WorkChapter, WorkSnapshot } from "../../lib/sites/types";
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

function discoverChapters(storyId: string): WorkChapter[] {
  const selects = Array.from(document.querySelectorAll<HTMLSelectElement>("#chap_select, select[name='chapter']"));
  const select = selects.find((s) => s.options.length > 0) || selects[0];
  if (select && select.options.length > 0) {
    return Array.from(select.options).map((opt, i) => {
      const num = Number(opt.value) || i + 1;
      const title = textContent(opt).replace(/^\d+\.\s*/, "") || `Chapter ${num}`;
      return {
        index: num,
        title,
        url: canonicalStoryUrl(storyId, num),
      };
    });
  }
  return [
    {
      index: 1,
      title: "Chapter 1",
      url: canonicalStoryUrl(storyId, 1),
    },
  ];
}

function fandomFromPage(): string[] {
  // Breadcrumb / category links near top: /book/... or /anime/... etc.
  const crumb = document.querySelector("#pre_story_links, #content_wrapper_inner > span > a, .lc-left a");
  const links = Array.from(document.querySelectorAll("#pre_story_links a, .lc a")).slice(0, 3);
  const names = links
    .map((a) => textContent(a))
    .filter((t) => t && !/^FanFiction/i.test(t) && t !== "Home");
  if (names.length) return [names[names.length - 1]];
  const single = textContent(crumb);
  return single ? [single] : [];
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
  // Summary is typically the first .xcontrast_txt div after the title block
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
    tags: meta.genres,
    fandoms: fandomFromPage(),
    warnings: [],
    rating: meta.rating,
    publishedAt: meta.publishedAt,
    updatedAt: meta.updatedAt,
    wordCount: meta.wordCount,
    complete: meta.complete,
    chapters: discoverChapters(externalId),
  });
}

export async function scrapeWorkWithChapters(
  onProgress?: ScrapeProgressFn,
): Promise<WorkSnapshot> {
  const snapshot = scrapeWorkMetadata();
  const warnings: string[] = [];
  const filled: WorkChapter[] = [];
  const total = snapshot.chapters.length;

  for (let i = 0; i < snapshot.chapters.length; i++) {
    const ch = snapshot.chapters[i];
    const percent = Math.round(((i + 1) / total) * 100);
    onProgress?.(chapterProgressDetail(i + 1, total), percent);
    try {
      let html = "";
      // Current page may already be this chapter
      const pathMatch = location.pathname.match(/\/s\/\d+\/(\d+)/);
      const currentChapter = pathMatch ? Number(pathMatch[1]) : 1;
      if (ch.index === currentChapter) {
        html = storyBodyHtml(document);
      }
      if (!html) {
        const doc = await fetchDocument(ch.url);
        html = storyBodyHtml(doc);
        // Chapter title from select on that page if needed
        const select = doc.querySelector<HTMLSelectElement>("#chap_select");
        const opt = select && Array.from(select.options).find((o) => Number(o.value) === ch.index);
        if (opt) {
          ch.title = textContent(opt).replace(/^\d+\.\s*/, "") || ch.title;
        }
      }
      if (!html.trim()) {
        warnings.push(`Chapter ${ch.index} (“${ch.title}”) returned empty HTML.`);
        continue;
      }
      filled.push({ ...ch, html });
    } catch (err) {
      warnings.push(
        `Chapter ${ch.index} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (i < snapshot.chapters.length - 1) await sleep(300);
  }

  if (!filled.length) {
    throw new Error(
      "Could not load any FanFiction.net chapter text. Try refreshing the story page.",
    );
  }

  snapshot.chapters = filled;
  if (warnings.length) snapshot.scrapeWarnings = warnings;
  return snapshot;
}
