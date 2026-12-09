import type { WorkSource } from "./types";

/**
 * Canonical "chapter 1 / work" URL stored in BookOrbit's Link field.
 * Later-chapter pages normalize to the same work URL for overwrite matching.
 */
export function canonicalWorkUrl(
  source: WorkSource,
  sourceUrl: string,
  externalId?: string,
): string {
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    if (externalId) return fallbackFromId(source, externalId);
    return sourceUrl;
  }

  switch (source) {
    case "ao3": {
      const id = externalId || url.pathname.match(/\/works\/(\d+)/)?.[1];
      if (!id) return sourceUrl;
      return `https://archiveofourown.org/works/${id}`;
    }
    case "ffn": {
      const id = externalId || url.pathname.match(/\/s\/(\d+)/)?.[1];
      if (!id) return sourceUrl;
      return `https://www.fanfiction.net/s/${id}/1/`;
    }
    case "wattpad": {
      const storyId =
        externalId ||
        url.pathname.match(/^\/story\/(\d+)/)?.[1] ||
        // Part pages are /{partId}-slug — callers should pass externalId (story id).
        undefined;
      if (!storyId) return sourceUrl;
      return `https://www.wattpad.com/story/${storyId}`;
    }
    case "royalroad": {
      const id = externalId || url.pathname.match(/\/fiction\/(\d+)/)?.[1];
      if (!id) return sourceUrl;
      return `https://www.royalroad.com/fiction/${id}`;
    }
    default:
      return sourceUrl;
  }
}

function fallbackFromId(source: WorkSource, externalId: string): string {
  switch (source) {
    case "ao3":
      return `https://archiveofourown.org/works/${externalId}`;
    case "ffn":
      return `https://www.fanfiction.net/s/${externalId}/1/`;
    case "wattpad":
      return `https://www.wattpad.com/story/${externalId}`;
    case "royalroad":
      return `https://www.royalroad.com/fiction/${externalId}`;
    default:
      return externalId;
  }
}

/** Apply canonical work URL onto a snapshot (mutates and returns it). */
export function withCanonicalSourceUrl<
  T extends { source: WorkSource; sourceUrl: string; externalId: string },
>(snapshot: T): T {
  snapshot.sourceUrl = canonicalWorkUrl(
    snapshot.source,
    snapshot.sourceUrl,
    snapshot.externalId,
  );
  return snapshot;
}
