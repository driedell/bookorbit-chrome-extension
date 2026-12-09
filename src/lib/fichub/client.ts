import { ensureNumberedChapterTitle } from "../epub/chapter-title";
import { canonicalWorkUrl } from "../sites/canonical-url";
import type { WorkSnapshot } from "../sites/types";

const FICHUB_EPUB_API = "https://fichub.net/api/v0/epub";
const FICHUB_UA = "BookOrbitExtension/0.9 (fichub client; +https://github.com/driedell/bookorbit-chrome-extension)";

export interface FichubEpubResult {
  blob: Blob;
  filename: string;
  work: WorkSnapshot;
  warnings: string[];
}

export class FichubError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "FichubError";
  }
}

interface FichubEpubJson {
  err?: number;
  msg?: string;
  meta?: {
    id?: string;
    title?: string;
    author?: string;
    authorLocalId?: string;
    description?: string;
    chapters?: number;
    words?: number;
    status?: string;
    created?: string;
    updated?: string;
    source?: string;
    extraMeta?: string | null;
    rawExtendedMeta?: {
      language?: string;
      genres?: string | string[];
      characters?: string | string[];
      rated?: string;
      raw_fandom?: string;
      category?: string | string[];
    } | null;
  };
  urls?: {
    epub?: string;
    mobi?: string;
    pdf?: string;
    html?: string;
  };
  hashes?: { epub?: string };
}

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function asStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof value === "string" && value.trim()) {
    return value
      .split(/[,/]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function ffnExternalId(url: string): string {
  const m = url.match(/\/s\/(\d+)/);
  if (!m?.[1]) throw new FichubError(`Not an FFN story URL: ${url}`, "BAD_URL");
  return m[1];
}

function safeFilename(title: string, externalId: string): string {
  const base = (title || `ffn-${externalId}`)
    .replace(/[\\/:"*?<>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${base || `ffn-${externalId}`}.epub`;
}

/** Map FicHub meta JSON into a WorkSnapshot (metadata only; no chapter HTML). */
export function workFromFichubMeta(
  sourceUrl: string,
  meta: NonNullable<FichubEpubJson["meta"]>,
): WorkSnapshot {
  const externalId = ffnExternalId(sourceUrl);
  const ext = meta.rawExtendedMeta;
  const genres = asStringList(ext?.genres);
  const characters = asStringList(ext?.characters);
  const fandoms = asStringList(ext?.raw_fandom || ext?.category);
  const chapterCount =
    typeof meta.chapters === "number" && meta.chapters > 0 ? Math.round(meta.chapters) : 1;

  return {
    source: "ffn",
    sourceUrl: canonicalWorkUrl("ffn", sourceUrl, externalId),
    externalId,
    title: (meta.title || `FFN ${externalId}`).trim(),
    authors: meta.author?.trim() ? [meta.author.trim()] : ["Anonymous"],
    summary: meta.description ? stripHtml(meta.description) : "",
    language: ext?.language?.trim() || undefined,
    tags: [],
    fandoms,
    warnings: [],
    characters,
    categories: genres,
    rating: ext?.rated?.trim() || undefined,
    publishedAt: meta.created,
    updatedAt: meta.updated,
    wordCount:
      typeof meta.words === "number" && Number.isFinite(meta.words) && meta.words > 0
        ? Math.round(meta.words)
        : undefined,
    complete: /^complete$/i.test(meta.status || "") ? true : /^ongoing$/i.test(meta.status || "") ? false : undefined,
    chapters: Array.from({ length: chapterCount }, (_, i) => ({
      index: i + 1,
      title: ensureNumberedChapterTitle(`Chapter ${i + 1}`, i + 1),
      url: canonicalWorkUrl("ffn", sourceUrl, externalId),
      // Prebuilt FicHub EPUB — chapter HTML intentionally empty.
      html: "",
    })),
    scrapeWarnings: ["EPUB body from FicHub; metadata mapped from FicHub JSON."],
  };
}

/**
 * Fetch FFN EPUB from FicHub (`GET /api/v0/epub?q=` → download `urls.epub`).
 * Throws FichubError when FicHub is down / returns err / missing download URL.
 */
export async function fetchFichubFfnEpub(ffnUrl: string): Promise<FichubEpubResult> {
  const externalId = ffnExternalId(ffnUrl);
  const queryUrl = canonicalWorkUrl("ffn", ffnUrl, externalId);
  const apiUrl = `${FICHUB_EPUB_API}?${new URLSearchParams({ q: queryUrl }).toString()}`;

  const res = await fetch(apiUrl, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "User-Agent": FICHUB_UA,
    },
  });
  if (!res.ok) {
    throw new FichubError(`FicHub EPUB API HTTP ${res.status}`, "HTTP", { status: res.status });
  }

  let json: FichubEpubJson;
  try {
    json = (await res.json()) as FichubEpubJson;
  } catch {
    throw new FichubError("FicHub EPUB API returned non-JSON", "BAD_JSON");
  }

  if (typeof json.err === "number" && json.err !== 0) {
    throw new FichubError(
      `FicHub EPUB failed (err ${json.err}${json.msg ? `: ${json.msg}` : ""})`,
      "FICHUB_ERR",
      json,
    );
  }

  const epubPath = json.urls?.epub?.trim();
  if (!epubPath || !json.meta) {
    throw new FichubError("FicHub response missing urls.epub or meta", "INCOMPLETE", json);
  }

  const downloadUrl = epubPath.startsWith("http")
    ? epubPath
    : `https://fichub.net${epubPath.startsWith("/") ? "" : "/"}${epubPath}`;

  const fileRes = await fetch(downloadUrl, {
    method: "GET",
    headers: { "User-Agent": FICHUB_UA },
  });
  if (!fileRes.ok) {
    throw new FichubError(
      `FicHub EPUB download HTTP ${fileRes.status}`,
      "DOWNLOAD_HTTP",
      { status: fileRes.status, downloadUrl },
    );
  }

  const blob = await fileRes.blob();
  if (!blob.size) {
    throw new FichubError("FicHub EPUB download was empty", "EMPTY");
  }

  const work = workFromFichubMeta(queryUrl, json.meta);
  const filename =
    epubPath.split("/").pop()?.split("?")[0]?.replace(/[\\/:"*?<>|]+/g, "") ||
    safeFilename(work.title, work.externalId);

  return {
    blob,
    filename: filename.endsWith(".epub") ? filename : `${filename}.epub`,
    work,
    warnings: work.scrapeWarnings ?? [],
  };
}
