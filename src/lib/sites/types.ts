export type WorkSource = "ao3" | "ffn" | "wattpad";

export interface WorkChapter {
  index: number;
  title: string;
  url: string;
  /** Chapter story body HTML (never the summary). */
  html?: string;
  /** Optional per-chapter summary HTML (AO3 chapter preface); placed between title and body in the EPUB. */
  summaryHtml?: string;
}

export interface WorkSnapshot {
  source: WorkSource;
  sourceUrl: string;
  externalId: string;
  title: string;
  authors: string[];
  summary: string;
  language?: string;
  tags: string[];
  fandoms: string[];
  warnings: string[];
  rating?: string;
  seriesName?: string;
  seriesIndex?: number;
  publishedAt?: string;
  updatedAt?: string;
  wordCount?: number;
  complete?: boolean;
  coverUrl?: string;
  chapters: WorkChapter[];
  /** Soft scrape issues (login walls, skipped chapters, rate limits). Shown in popup; not silent. */
  scrapeWarnings?: string[];
}

export type ExtensionMessage =
  | { type: "PING" }
  | { type: "GET_WORK_SNAPSHOT"; includeChapterHtml?: boolean }
  | {
      type: "FETCH_CHAPTERS";
      chapters: Array<{ index: number; title: string; url: string }>;
    }
  | { type: "SEND_PROGRESS"; stage: string; detail?: string; percent?: number }
  | { type: "SEND_RESULT"; ok: true; bookId: number }
  | { type: "SEND_RESULT"; ok: false; error: string };

export type ContentResponse =
  | { ok: true; snapshot: WorkSnapshot }
  | { ok: true; chapters: WorkChapter[] }
  | { ok: true; pong: true }
  | { ok: false; error: string };
