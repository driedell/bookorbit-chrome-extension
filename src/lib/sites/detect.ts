import type { WorkSource } from "./types";

export type DetectedPageKind = "work" | "series";

export interface DetectedWorkPage {
  source: WorkSource;
  label: string;
  kind: DetectedPageKind;
}

export function detectWorkPage(
  url: string | undefined,
): DetectedWorkPage | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }

  const host = u.hostname.replace(/^www\./, "");

  if (host === "archiveofourown.org") {
    if (/^\/series\/\d+/.test(u.pathname)) {
      return { source: "ao3", label: "AO3 Series", kind: "series" };
    }
    if (/\/works\/\d+/.test(u.pathname)) {
      return { source: "ao3", label: "Archive of Our Own", kind: "work" };
    }
  }

  if (
    (host === "fanfiction.net" || host === "m.fanfiction.net") &&
    /\/s\/\d+/.test(u.pathname)
  ) {
    return { source: "ffn", label: "FanFiction.net", kind: "work" };
  }

  if (host === "wattpad.com") {
    if (/^\/story\/\d+/.test(u.pathname)) {
      return { source: "wattpad", label: "Wattpad", kind: "work" };
    }
    if (/^\/\d+(?:-|$)/.test(u.pathname)) {
      return { source: "wattpad", label: "Wattpad", kind: "work" };
    }
  }

  if (host === "royalroad.com" && /\/fiction\/\d+/.test(u.pathname)) {
    return { source: "royalroad", label: "Royal Road", kind: "work" };
  }

  return null;
}
