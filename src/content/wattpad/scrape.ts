import { withCanonicalSourceUrl } from "../../lib/sites/canonical-url";
import { fetchDocument, sleep, textContent } from "../../lib/sites/dom";
import {
  chapterProgressDetail,
  type ScrapeProgressFn,
} from "../../lib/sites/scrape-progress";
import type { WorkChapter, WorkSnapshot } from "../../lib/sites/types";
import {
  parseWattpadPath,
  storyIdFromDomLinks,
  storyIdFromPartApi,
  type WattpadPartParentFields,
} from "./resolve";
import {
  isSubstantialWattpadPartHtml,
  normalizeWattpadPartHtml,
  resolveWattpadTextUrl,
  storytextUrlForPart,
  type WattpadTextUrlField,
} from "./text";

interface WattpadPart {
  id: number;
  title: string;
  url?: string;
  createDate?: string;
  modifyDate?: string;
  /** Story-part word count when requested via fields=…wordCount. */
  wordCount?: number;
  text_url?: WattpadTextUrlField;
}

interface WattpadStoryApi {
  id: number;
  title: string;
  description?: string;
  cover?: string;
  url?: string;
  completed?: boolean;
  mature?: boolean;
  createDate?: string;
  modifyDate?: string;
  language?: { name?: string } | string;
  tags?: string[];
  user?: { name?: string; username?: string };
  parts?: WattpadPart[];
  numParts?: number;
  /** Story-level word count when requested via fields=length. */
  length?: number;
}

/** Prefer story.length; else sum part wordCounts when present and positive. */
export function wattpadWordCount(story: WattpadStoryApi): number | undefined {
  if (typeof story.length === "number" && Number.isFinite(story.length) && story.length > 0) {
    return Math.round(story.length);
  }
  const parts = story.parts || [];
  let sum = 0;
  let any = false;
  for (const p of parts) {
    if (typeof p.wordCount === "number" && Number.isFinite(p.wordCount) && p.wordCount > 0) {
      sum += Math.round(p.wordCount);
      any = true;
    }
  }
  return any && sum > 0 ? sum : undefined;
}

/** Prefer the newest part create/modify date; fall back to story modify/create. */
export function wattpadLatestChapterDate(story: WattpadStoryApi): string | undefined {
  const partDates = (story.parts || [])
    .flatMap((p) => [p.modifyDate, p.createDate])
    .filter((d): d is string => Boolean(d && String(d).trim()));
  if (partDates.length) {
    return partDates.reduce((a, b) => (a > b ? a : b));
  }
  return story.modifyDate || story.createDate || undefined;
}

type FetchDiag = { step: string; detail: string };

function isLoginWall(doc: Document = document): boolean {
  const bodyText = textContent(doc.body).toLowerCase();
  const markers = [
    "log in to continue reading",
    "login to continue",
    "sign up to continue",
    "create a free account to continue",
    "you must be logged in",
  ];
  if (markers.some((m) => bodyText.includes(m))) return true;
  if (doc.querySelector('[data-testid="login-wall"], .login-wall, #login-modal')) return true;
  return false;
}

function partUrl(part: WattpadPart): string {
  if (part.url?.startsWith("http")) return part.url;
  if (part.url?.startsWith("/")) return `https://www.wattpad.com${part.url}`;
  const slug = (part.title || "chapter")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `https://www.wattpad.com/${part.id}-${slug}`;
}

function storyIdFromPath(): string | null {
  const parsed = parseWattpadPath(location.pathname);
  return parsed.kind === "story" ? parsed.id : null;
}

function partIdFromPath(): string | null {
  const parsed = parseWattpadPath(location.pathname);
  return parsed.kind === "part" ? parsed.id : null;
}

function logWattpad(message: string, extra?: unknown): void {
  if (extra !== undefined) {
    console.info(`[Send-to-BookOrbit][wattpad] ${message}`, extra);
  } else {
    console.info(`[Send-to-BookOrbit][wattpad] ${message}`);
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error("Wattpad requires login to read this content (API blocked). Log in in this tab and retry.");
  }
  if (res.status === 429) {
    throw new Error("Wattpad rate-limited the request. Wait a bit and retry.");
  }
  if (!res.ok) {
    throw new Error(`Wattpad API error (${res.status}) for ${url}`);
  }
  return (await res.json()) as T;
}

async function fetchStoryApi(storyId: string): Promise<WattpadStoryApi> {
  const fields = [
    "id",
    "title",
    "description",
    "cover",
    "url",
    "completed",
    "mature",
    "createDate",
    "modifyDate",
    "language",
    "tags",
    "user(name,username)",
    "numParts",
    "length",
    // text_url is an object { text: "https://…/apiv2/?m=storytext&id=…&page=" }
    "parts(id,title,url,createDate,modifyDate,wordCount,text_url(text))",
  ].join(",");
  return fetchJson<WattpadStoryApi>(
    `https://www.wattpad.com/api/v3/stories/${storyId}?fields=${encodeURIComponent(fields)}`,
  );
}

async function resolveStoryId(): Promise<string> {
  const fromStory = storyIdFromPath();
  if (fromStory) return fromStory;

  const partId = partIdFromPath();
  if (partId) {
    try {
      // Wattpad ignores snake_case `group_id` in fields — use groupId / group(id).
      const part = await fetchJson<WattpadPartParentFields>(
        `https://www.wattpad.com/api/v3/story_parts/${partId}?fields=${encodeURIComponent(
          "id,groupId,group(id,title,url)",
        )}`,
      );
      const gid = storyIdFromPartApi(part);
      if (gid) {
        logWattpad(`Resolved parent story ${gid} from part ${partId}`);
        return gid;
      }
      logWattpad(`Part ${partId} API returned no groupId`, part);
    } catch (err) {
      logWattpad(`Part→story API failed for ${partId}`, err instanceof Error ? err.message : err);
    }

    const hrefs = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/story/"]')).map(
      (a) => a.href,
    );
    const og = document.querySelector('meta[property="og:url"]')?.getAttribute("content");
    if (og) hrefs.unshift(og);
    const fromDom = storyIdFromDomLinks(location.pathname, hrefs);
    if (fromDom) {
      logWattpad(`Resolved parent story ${fromDom} from DOM slug match (part ${partId})`);
      return fromDom;
    }

    throw new Error(
      "On a Wattpad chapter page but could not resolve the parent story. Open the story page (/story/…) or log in and retry.",
    );
  }
  throw new Error("Not on a Wattpad story or chapter page");
}

function languageName(lang: WattpadStoryApi["language"]): string | undefined {
  if (!lang) return undefined;
  if (typeof lang === "string") return lang;
  return lang.name;
}

function chapterBodyFromDom(doc: Document = document): string {
  // Prefer real story paragraphs — ignore title/stats chrome wrappers.
  const pres = Array.from(doc.querySelectorAll("pre[data-p-id], .panel-reading pre[data-p-id], div.page pre"));
  if (pres.length) {
    const html = pres.map((p) => `<p>${p.textContent || ""}</p>`).join("\n");
    return isSubstantialWattpadPartHtml(html) ? html : "";
  }
  const reading = doc.querySelector(".panel-reading");
  if (reading) {
    const paragraphs = reading.querySelectorAll("p[data-p-id], pre[data-p-id], p, pre");
    if (paragraphs.length) {
      const html = Array.from(paragraphs)
        .map((p) => `<p>${p.textContent || ""}</p>`)
        .join("\n");
      return isSubstantialWattpadPartHtml(html) ? html : "";
    }
  }
  return "";
}

function partIdFromChapterUrl(url: string): number {
  try {
    return Number(new URL(url, "https://www.wattpad.com").pathname.match(/^\/(\d+)/)?.[1]) || 0;
  } catch {
    return 0;
  }
}

async function fetchStorytextBody(url: string, diag: FetchDiag[]): Promise<string> {
  const res = await fetch(url, {
    credentials: "include",
    headers: { Accept: "text/html,application/json,*/*" },
  });
  diag.push({ step: "storytext", detail: `${res.status} ${url}` });
  if (res.status === 401 || res.status === 403) {
    throw new Error("login required");
  }
  if (res.status === 429) {
    throw new Error("rate limited");
  }
  if (!res.ok) {
    throw new Error(`storytext HTTP ${res.status}`);
  }
  const body = await res.text();
  if (!body.trim()) {
    diag.push({ step: "storytext", detail: "empty body" });
    return "";
  }
  // Rare JSON wrapper
  if (body.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(body) as { text?: string };
      return normalizeWattpadPartHtml(parsed.text || "");
    } catch {
      return normalizeWattpadPartHtml(body);
    }
  }
  return normalizeWattpadPartHtml(body);
}

/**
 * Prefer session-authenticated apiv2 storytext (via text_url.text or constructed URL).
 * DOM fallback is last resort — Wattpad part pages are SPA shells without chapter HTML.
 */
async function fetchPartHtml(part: WattpadPart): Promise<string> {
  const diag: FetchDiag[] = [];
  const candidates: string[] = [];

  const fromField = resolveWattpadTextUrl(part.text_url);
  if (fromField) candidates.push(fromField);
  candidates.push(storytextUrlForPart(part.id));

  // Refresh text_url from part meta if story list lacked it
  if (!fromField) {
    try {
      const meta = await fetchJson<{ text_url?: WattpadTextUrlField; text?: string }>(
        `https://www.wattpad.com/api/v3/story_parts/${part.id}?fields=${encodeURIComponent("id,title,text_url(text)")}`,
      );
      diag.push({ step: "part-meta", detail: "ok" });
      if (meta.text?.trim()) {
        return normalizeWattpadPartHtml(meta.text);
      }
      const refreshed = resolveWattpadTextUrl(meta.text_url);
      if (refreshed && !candidates.includes(refreshed)) {
        candidates.unshift(refreshed);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      diag.push({ step: "part-meta", detail: msg });
      if (/login/i.test(msg)) throw new Error("login required");
      if (/rate/i.test(msg)) throw new Error("rate limited");
    }
  }

  let lastErr: Error | null = null;
  for (const url of candidates) {
    try {
      const html = await fetchStorytextBody(url, diag);
      if (html.trim()) {
        logWattpad(`Part ${part.id} loaded via storytext`, { bytes: html.length, url });
        return html;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastErr = err instanceof Error ? err : new Error(msg);
      diag.push({ step: "storytext-error", detail: msg });
      if (/login/i.test(msg)) throw new Error("login required");
      if (/rate/i.test(msg)) throw new Error("rate limited");
    }
  }

  // Last resort: HTML page fetch (usually empty SPA shell)
  try {
    const page = partUrl(part);
    const doc = await fetchDocument(page);
    if (isLoginWall(doc)) throw new Error("login required");
    const html = chapterBodyFromDom(doc);
    const ok = isSubstantialWattpadPartHtml(html);
    diag.push({
      step: "dom-fallback",
      detail: ok ? `ok ${html.length} chars` : html.trim() ? `chrome-only ${html.length} chars` : "empty (SPA shell?)",
    });
    if (ok) return html;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/login/i.test(msg)) throw new Error("login required");
    if (/rate/i.test(msg)) throw new Error("rate limited");
    diag.push({ step: "dom-fallback", detail: msg });
    lastErr = err instanceof Error ? err : new Error(msg);
  }

  logWattpad(`Part ${part.id} failed all fetch paths`, diag);
  throw lastErr || new Error(`empty text after ${diag.map((d) => d.step).join("→")}`);
}

function scrapeFromDomFallback(storyId: string): WorkSnapshot {
  if (isLoginWall(document)) {
    throw new Error(
      "Wattpad login wall detected. Log into Wattpad in this tab, open the story, and try again.",
    );
  }

  const title =
    textContent(document.querySelector("h1, .story-info__title, header h1")) ||
    textContent(document.querySelector("title")).replace(/\s*-\s*Wattpad.*$/i, "") ||
    "Untitled";
  const author =
    textContent(document.querySelector('a[href*="/user/"] span, a.on-user, .author-info__username')) ||
    "Unknown";
  const summary = textContent(
    document.querySelector(".description-text, .story-info__description, header .description"),
  );
  const partLinks = Array.from(
    document.querySelectorAll<HTMLAnchorElement>('a[href^="/"][href*="-"]'),
  ).filter((a) => /^\/\d+/.test(new URL(a.href, location.origin).pathname));

  const seen = new Set<string>();
  const chapters: WorkChapter[] = [];
  for (const a of partLinks) {
    const path = new URL(a.href, location.origin).pathname;
    const m = path.match(/^\/(\d+)/);
    if (!m || seen.has(m[1])) continue;
    seen.add(m[1]);
    chapters.push({
      index: chapters.length + 1,
      title: textContent(a) || `Part ${chapters.length + 1}`,
      url: a.href,
    });
  }

  if (!chapters.length && partIdFromPath()) {
    chapters.push({
      index: 1,
      title: title,
      url: location.href,
    });
  }

  if (!chapters.length) {
    throw new Error(
      "Could not find Wattpad chapters. Open the story page (/story/…) while logged in if needed.",
    );
  }

  return withCanonicalSourceUrl({
    source: "wattpad",
    sourceUrl: `https://www.wattpad.com/story/${storyId}`,
    externalId: storyId,
    title,
    authors: [author],
    summary,
    tags: [],
    fandoms: [],
    warnings: [],
    chapters,
    scrapeWarnings: ["Used DOM fallback (Wattpad API metadata unavailable)."],
  });
}

export async function scrapeWorkMetadataAsync(): Promise<WorkSnapshot> {
  const storyId = await resolveStoryId();
  try {
    const story = await fetchStoryApi(storyId);
    const authors = [story.user?.name || story.user?.username || "Unknown"].filter(Boolean);
    const parts = story.parts?.length ? story.parts : [];
    const chapters: WorkChapter[] = parts.map((p, i) => ({
      index: i + 1,
      title: p.title || `Part ${i + 1}`,
      url: partUrl(p),
      // Stash text_url on the chapter via url query is ugly; keep parallel map in scrapeWithChapters
    }));

    if (!chapters.length) {
      return scrapeFromDomFallback(storyId);
    }

    // Attach text_url onto chapters via a side channel on the snapshot object
    const withTextUrls = withCanonicalSourceUrl({
      source: "wattpad",
      sourceUrl: story.url || `https://www.wattpad.com/story/${storyId}`,
      externalId: String(story.id || storyId),
      title: story.title || "Untitled",
      authors,
      summary: story.description || "",
      language: languageName(story.language),
      tags: story.tags || [],
      fandoms: [],
      warnings: [],
      rating: story.mature ? "Mature" : undefined,
      complete: story.completed,
      publishedAt: story.createDate || undefined,
      updatedAt: wattpadLatestChapterDate(story),
      wordCount: wattpadWordCount(story),
      coverUrl: story.cover,
      chapters,
    });
    (withTextUrls as WorkSnapshot & { _wattpadParts?: WattpadPart[] })._wattpadParts = parts;
    return withTextUrls;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/login/i.test(msg) || /rate-limited/i.test(msg)) {
      throw err;
    }
    return scrapeFromDomFallback(storyId);
  }
}

function ensureCurrentPartInChapterList(
  snapshot: WorkSnapshot,
  partsById: Map<number, WattpadPart>,
): void {
  const onPart = partIdFromPath();
  if (!onPart) return;
  const id = Number(onPart);
  if (!id) return;
  if (snapshot.chapters.some((ch) => partIdFromChapterUrl(ch.url) === id)) return;

  const known = partsById.get(id);
  const title =
    known?.title ||
    textContent(document.querySelector("h1, .story-part-title, header h1")) ||
    `Part ${onPart}`;
  const url = known ? partUrl(known) : location.href;
  // Unknown to story.parts — still include so Send from that part page does not drop it.
  snapshot.chapters.unshift({ index: 1, title, url });
  snapshot.chapters.forEach((ch, i) => {
    ch.index = i + 1;
  });
  if (known) partsById.set(id, known);
  else partsById.set(id, { id, title, url });
  logWattpad(`Inserted current part ${id} missing from story.parts list`);
}

export async function scrapeWorkWithChapters(
  onProgress?: ScrapeProgressFn,
): Promise<WorkSnapshot> {
  const snapshot = await scrapeWorkMetadataAsync();
  const warnings = [...(snapshot.scrapeWarnings || [])];
  const filled: WorkChapter[] = [];
  const partsById = new Map<number, WattpadPart>();
  const cached = (snapshot as WorkSnapshot & { _wattpadParts?: WattpadPart[] })._wattpadParts;
  if (cached) {
    for (const p of cached) partsById.set(Number(p.id), p);
  }

  ensureCurrentPartInChapterList(snapshot, partsById);

  const total = snapshot.chapters.length;
  logWattpad(`Fetching ${total} parts for story ${snapshot.externalId}`);
  onProgress?.(total ? `Starting ${total} parts…` : "Fetching parts…", 0);

  if (isLoginWall(document) && snapshot.chapters.length > 1) {
    warnings.push(
      "Wattpad may show a login wall in this tab. Chapter fetch will use your session cookies; log in if parts fail.",
    );
  }

  const onPart = partIdFromPath();

  for (let i = 0; i < snapshot.chapters.length; i++) {
    const ch = snapshot.chapters[i];
    const current = i + 1;
    const percent = Math.round((current / total) * 100);
    onProgress?.(chapterProgressDetail(current, total, "part"), percent, current, total);
    try {
      const partId = partIdFromChapterUrl(ch.url);
      if (!partId) {
        warnings.push(`Part “${ch.title}”: could not parse Wattpad part id from URL.`);
        continue;
      }

      // Always prefer apiv2 storytext. Part-page DOM often only has title/stats chrome
      // (empty EPUB bodies); only use live DOM if it looks like real storytext.
      let html = "";
      const known = partsById.get(partId);
      try {
        html = await fetchPartHtml({
          id: partId,
          title: ch.title,
          url: ch.url,
          text_url: known?.text_url,
        });
      } catch (fetchErr) {
        // If storytext failed for the open part, try live DOM as last resort.
        if (onPart && String(partId) === onPart) {
          if (isLoginWall(document)) throw fetchErr;
          const domHtml = chapterBodyFromDom(document);
          if (isSubstantialWattpadPartHtml(domHtml)) {
            logWattpad(`Part ${partId}: using live DOM after storytext failure`);
            html = domHtml;
          } else {
            throw fetchErr;
          }
        } else {
          throw fetchErr;
        }
      }

      if (!isSubstantialWattpadPartHtml(html)) {
        // Open tab chrome must not win over a failed/empty fetch
        if (onPart && String(partId) === onPart) {
          const domHtml = chapterBodyFromDom(document);
          if (isSubstantialWattpadPartHtml(domHtml)) html = domHtml;
        }
      }

      if (!isSubstantialWattpadPartHtml(html)) {
        warnings.push(
          `Part “${ch.title}” returned empty or chrome-only text (paywall, login, or SPA shell).`,
        );
        continue;
      }
      filled.push({ ...ch, html });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/login/i.test(msg)) {
        warnings.push(`Part “${ch.title}”: login required. Log into Wattpad and retry.`);
      } else if (/rate/i.test(msg)) {
        warnings.push(`Part “${ch.title}”: rate-limited. Wait and retry.`);
        warnings.push("Stopped fetching further Wattpad parts after rate limit.");
        break;
      } else {
        warnings.push(`Part “${ch.title}” failed: ${msg}`);
      }
    }
    if (i < snapshot.chapters.length - 1) await sleep(350);
  }

  delete (snapshot as WorkSnapshot & { _wattpadParts?: WattpadPart[] })._wattpadParts;

  if (!filled.length) {
    const loginHint = warnings.find((w) => /login/i.test(w));
    const detail = warnings.filter((w) => /failed|empty|parse/i.test(w)).slice(0, 3).join(" · ");
    throw new Error(
      loginHint ||
        (detail
          ? `Could not load any Wattpad chapter text. ${detail}`
          : "Could not load any Wattpad chapter text. Storytext API failed and the part page DOM had no body (SPA). Check the console for [wattpad] logs, stay logged in on wattpad.com, then retry."),
    );
  }

  if (filled.length < snapshot.chapters.length) {
    warnings.push(
      `Loaded ${filled.length} of ${snapshot.chapters.length} parts. Incomplete EPUB will be built from available parts only.`,
    );
  }

  const totalParts = snapshot.chapters.length;
  snapshot.chapters = filled;
  if (warnings.length) snapshot.scrapeWarnings = warnings;
  logWattpad(`Loaded ${filled.length}/${totalParts} parts`);
  return snapshot;
}
