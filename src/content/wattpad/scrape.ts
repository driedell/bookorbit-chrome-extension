import { withCanonicalSourceUrl } from "../../lib/sites/canonical-url";
import { fetchDocument, sleep, textContent } from "../../lib/sites/dom";
import type { WorkChapter, WorkSnapshot } from "../../lib/sites/types";

interface WattpadPart {
  id: number;
  title: string;
  url?: string;
}

interface WattpadStoryApi {
  id: number;
  title: string;
  description?: string;
  cover?: string;
  url?: string;
  completed?: boolean;
  mature?: boolean;
  language?: { name?: string } | string;
  tags?: string[];
  user?: { name?: string; username?: string };
  parts?: WattpadPart[];
  numParts?: number;
}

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
  const story = location.pathname.match(/^\/story\/(\d+)/);
  if (story) return story[1];
  return null;
}

function partIdFromPath(): string | null {
  const part = location.pathname.match(/^\/(\d+)/);
  if (part && !location.pathname.startsWith("/story/")) return part[1];
  return null;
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
    "language",
    "tags",
    "user(name,username)",
    "numParts",
    "parts(id,title,url)",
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
    // Part pages often expose group_id / story id in meta or API
    try {
      const part = await fetchJson<{ group_id?: number; groupId?: number }>(
        `https://www.wattpad.com/api/v3/story_parts/${partId}?fields=${encodeURIComponent("id,group_id")}`,
      );
      const gid = part.group_id ?? part.groupId;
      if (gid) return String(gid);
    } catch {
      // fall through to DOM
    }
    const link = document.querySelector<HTMLAnchorElement>('a[href*="/story/"]');
    const m = link?.href.match(/\/story\/(\d+)/);
    if (m) return m[1];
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
  const reading = doc.querySelector(
    ".panel-reading, [data-test-id='story-part'] , article.story-parts, pre",
  );
  if (reading) {
    const paragraphs = reading.querySelectorAll("p, pre");
    if (paragraphs.length) {
      return Array.from(paragraphs)
        .map((p) => `<p>${p.textContent || ""}</p>`)
        .join("\n");
    }
    return reading.innerHTML;
  }
  // Wattpad often uses <pre data-p-id>
  const pres = Array.from(doc.querySelectorAll("pre[data-p-id], div.page pre"));
  if (pres.length) {
    return pres.map((p) => `<p>${p.textContent || ""}</p>`).join("\n");
  }
  return "";
}

async function fetchPartHtml(part: WattpadPart): Promise<string> {
  // Prefer text_url from API
  try {
    const meta = await fetchJson<{ text_url?: string; text?: string }>(
      `https://www.wattpad.com/api/v3/story_parts/${part.id}?fields=${encodeURIComponent("id,title,text_url,text")}`,
    );
    if (meta.text && meta.text.trim()) {
      return meta.text.includes("<") ? meta.text : `<p>${meta.text}</p>`;
    }
    if (meta.text_url) {
      const res = await fetch(meta.text_url, { credentials: "include" });
      if (res.status === 401 || res.status === 403) {
        throw new Error("login required");
      }
      if (res.status === 429) {
        throw new Error("rate limited");
      }
      if (!res.ok) throw new Error(`text fetch ${res.status}`);
      const body = await res.text();
      // text_url may return HTML fragment or plain
      if (!body.trim()) return "";
      if (body.trim().startsWith("{")) {
        const parsed = JSON.parse(body) as { text?: string };
        return parsed.text ? (parsed.text.includes("<") ? parsed.text : `<p>${parsed.text}</p>`) : "";
      }
      return body.includes("<") ? body : body.split(/\n+/).map((l) => `<p>${l}</p>`).join("\n");
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/login/i.test(msg)) throw new Error("login required");
    if (/rate/i.test(msg)) throw new Error("rate limited");
    // fall through to page fetch
  }

  const doc = await fetchDocument(partUrl(part));
  if (isLoginWall(doc)) throw new Error("login required");
  return chapterBodyFromDom(doc);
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
    const parts = story.parts?.length
      ? story.parts
      : [];
    const chapters: WorkChapter[] = parts.map((p, i) => ({
      index: i + 1,
      title: p.title || `Part ${i + 1}`,
      url: partUrl(p),
    }));

    if (!chapters.length) {
      return scrapeFromDomFallback(storyId);
    }

    return withCanonicalSourceUrl({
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
      coverUrl: story.cover,
      chapters,
    });

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/login/i.test(msg) || /rate-limited/i.test(msg)) {
      throw err;
    }
    return scrapeFromDomFallback(storyId);
  }
}

export async function scrapeWorkWithChapters(): Promise<WorkSnapshot> {
  const snapshot = await scrapeWorkMetadataAsync();
  const warnings = [...(snapshot.scrapeWarnings || [])];
  const filled: WorkChapter[] = [];

  if (isLoginWall(document) && snapshot.chapters.length > 1) {
    warnings.push(
      "Wattpad may show a login wall in this tab. Chapter fetch will use your session cookies; log in if parts fail.",
    );
  }

  for (let i = 0; i < snapshot.chapters.length; i++) {
    const ch = snapshot.chapters[i];
    try {
      // If we're already on this part, prefer DOM
      const onPart = partIdFromPath();
      let html = "";
      if (onPart && ch.url.includes(`/${onPart}`)) {
        if (isLoginWall(document)) throw new Error("login required");
        html = chapterBodyFromDom(document);
      }
      if (!html.trim()) {
        const partId =
          Number(new URL(ch.url, "https://www.wattpad.com").pathname.match(/^\/(\d+)/)?.[1]) || 0;
        if (!partId) {
          warnings.push(`Part “${ch.title}”: could not parse Wattpad part id from URL.`);
          continue;
        }
        html = await fetchPartHtml({
          id: partId,
          title: ch.title,
          url: ch.url,
        });
      }
      if (!html.trim()) {
        warnings.push(`Part “${ch.title}” returned empty text (paywall, login, or empty part).`);
        continue;
      }
      filled.push({ ...ch, html });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/login/i.test(msg)) {
        warnings.push(`Part “${ch.title}”: login required. Log into Wattpad and retry.`);
      } else if (/rate/i.test(msg)) {
        warnings.push(`Part “${ch.title}”: rate-limited. Wait and retry.`);
        // Stop hammering on rate limit
        warnings.push("Stopped fetching further Wattpad parts after rate limit.");
        break;
      } else {
        warnings.push(`Part “${ch.title}” failed: ${msg}`);
      }
    }
    if (i < snapshot.chapters.length - 1) await sleep(400);
  }

  if (!filled.length) {
    throw new Error(
      warnings.find((w) => /login/i.test(w)) ||
        "Could not load any Wattpad chapter text. Log in on wattpad.com if the story is restricted, then retry.",
    );
  }

  if (filled.length < snapshot.chapters.length) {
    warnings.push(
      `Loaded ${filled.length} of ${snapshot.chapters.length} parts. Incomplete EPUB will be built from available parts only.`,
    );
  }

  snapshot.chapters = filled;
  if (warnings.length) snapshot.scrapeWarnings = warnings;
  return snapshot;
}
