export type WorkSource = "ao3" | "ffn" | "wattpad" | "royalroad";

export interface WorkChapter {
  index: number;
  title: string;
  url: string;
  /** Chapter story body HTML (never the summary/notes). */
  html?: string;
  /** Optional per-chapter summary HTML; placed between title and body in the EPUB. */
  summaryHtml?: string;
  /** Optional start-of-chapter author notes (after summary, before body). */
  notesBeforeHtml?: string;
  /** Optional end-of-chapter author notes (after body). */
  notesAfterHtml?: string;
}

export interface WorkSnapshot {
  source: WorkSource;
  sourceUrl: string;
  externalId: string;
  title: string;
  authors: string[];
  summary: string;
  language?: string;
  /** Additional / freeform tags (AO3 freeform; Wattpad tags). */
  tags: string[];
  fandoms: string[];
  warnings: string[];
  relationships?: string[];
  characters?: string[];
  /** AO3 category tags (M/M, Gen, …) or FFN genres. */
  categories?: string[];
  rating?: string;
  seriesName?: string;
  /** Numeric series position label (e.g. "1" or "1.5"); free text is omitted at metadata map time. */
  seriesIndex?: string;
  publishedAt?: string;
  updatedAt?: string;
  wordCount?: number;
  complete?: boolean;
  coverUrl?: string;
  chapters: WorkChapter[];
  /** Soft scrape issues (login walls, skipped chapters, rate limits). Shown in popup; not silent. */
  scrapeWarnings?: string[];
}

/** Lightweight AO3 series listing (metadata preview / send orchestration). */
export interface SeriesSnapshot {
  source: "ao3";
  seriesId: string;
  seriesName: string;
  seriesUrl: string;
  summary: string;
  works: Array<{
    workId: string;
    title: string;
    authors: string[];
    url: string;
    seriesIndex: string;
  }>;
  scrapeWarnings?: string[];
}

export type ExtensionMessage =
  | { type: "PING" }
  | { type: "GET_WORK_SNAPSHOT"; includeChapterHtml?: boolean }
  | { type: "GET_SERIES_SNAPSHOT"; includeChapterHtml?: boolean }
  | {
      type: "FETCH_CHAPTERS";
      chapters: Array<{ index: number; title: string; url: string }>;
    }
  | {
      type: "SEND_PROGRESS";
      stage: string;
      detail?: string;
      percent?: number;
      current?: number;
      total?: number;
    }
  | { type: "SEND_RESULT"; ok: true; bookId: number }
  | { type: "SEND_RESULT"; ok: false; error: string };

export type ContentResponse =
  | { ok: true; snapshot: WorkSnapshot }
  | { ok: true; series: SeriesSnapshot; works?: WorkSnapshot[] }
  | { ok: true; chapters: WorkChapter[] }
  | { ok: true; pong: true }
  | { ok: false; error: string };
