import type { WorkSource } from "./types";

export interface DetectedWorkPage {
  source: WorkSource;
  label: string;
}

export function detectWorkPage(url: string | undefined): DetectedWorkPage | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }

  const host = u.hostname.replace(/^www\./, "");

  if (host === "archiveofourown.org" && /\/works\/\d+/.test(u.pathname)) {
    return { source: "ao3", label: "Archive of Our Own" };
  }

  if (
    (host === "fanfiction.net" || host === "m.fanfiction.net") &&
    /\/s\/\d+/.test(u.pathname)
  ) {
    return { source: "ffn", label: "FanFiction.net" };
  }

  if (host === "wattpad.com") {
    if (/^\/story\/\d+/.test(u.pathname)) {
      return { source: "wattpad", label: "Wattpad" };
    }
    // Individual part/chapter pages: /{partId} or /{partId}-slug
    // (same work as /story/{id} — scraper resolves parent story + all parts)
    if (/^\/\d+(?:-|$)/.test(u.pathname)) {
      return { source: "wattpad", label: "Wattpad" };
    }
  }

  return null;
}
