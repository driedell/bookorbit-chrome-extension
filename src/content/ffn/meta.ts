/** Parse the gray metadata line on an FFN story profile. */
export function parseFfnMetaLine(raw: string): {
  rating?: string;
  language?: string;
  genres: string[];
  chapters?: number;
  wordCount?: number;
  complete?: boolean;
  publishedAt?: string;
  updatedAt?: string;
} {
  const parts = raw
    .split(/\s+-\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  let rating: string | undefined;
  let language: string | undefined;
  const genres: string[] = [];
  let chapters: number | undefined;
  let wordCount: number | undefined;
  let complete: boolean | undefined;
  let publishedAt: string | undefined;
  let updatedAt: string | undefined;
  let sawLanguage = false;

  for (const part of parts) {
    const rated = part.match(/^Rated:\s*(.+)$/i);
    if (rated) {
      rating = rated[1].trim();
      continue;
    }
    const ch = part.match(/^Chapters:\s*([\d,]+)/i);
    if (ch) {
      chapters = Number(ch[1].replace(/,/g, ""));
      continue;
    }
    const words = part.match(/^Words:\s*([\d,]+)/i);
    if (words) {
      wordCount = Number(words[1].replace(/,/g, ""));
      continue;
    }
    const status = part.match(/^Status:\s*(.+)$/i);
    if (status) {
      complete = /complete/i.test(status[1]);
      continue;
    }
    const published = part.match(/^Published:\s*(.+)$/i);
    if (published) {
      publishedAt = published[1].trim();
      continue;
    }
    const updated = part.match(/^Updated:\s*(.+)$/i);
    if (updated) {
      updatedAt = updated[1].trim();
      continue;
    }
    if (part.includes(":")) continue;
    if (!sawLanguage) {
      language = part;
      sawLanguage = true;
      continue;
    }
    for (const g of part.split("/")) {
      const t = g.trim();
      if (t) genres.push(t);
    }
  }

  return { rating, language, genres, chapters, wordCount, complete, publishedAt, updatedAt };
}
