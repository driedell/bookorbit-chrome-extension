import type { FanficWatch, LightMetaSnapshot } from "./types";

/**
 * Normalize site date strings for coarse compare.
 * AO3 uses YYYY-MM-DD; FFN often "Feb 2" / "2/15"; Wattpad ISO.
 * Returns sortable key when possible; otherwise raw trimmed string.
 */
export function normalizeUpdatedAt(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const t = raw.trim();
  if (!t) return undefined;
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const parsed = Date.parse(t);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  return t.toLowerCase();
}

/** Prefer ISO for BookOrbit query/body fields when parseable. */
export function toBookOrbitUpdatedAt(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const t = raw.trim();
  if (!t) return undefined;
  if (/^\d{4}-\d{2}-\d{2}T/.test(t)) return t;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return `${t}T00:00:00.000Z`;
  const parsed = Date.parse(t);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  return t;
}

export function watchHasBaseline(watch: FanficWatch): boolean {
  return (
    watch.baselineChapterCount != null ||
    Boolean(watch.baselineUpdatedAt) ||
    watch.baselineWordCount != null
  );
}

/**
 * Local preview of whether remote advanced vs BookOrbit baselines.
 * Server still decides updateAvailable on report-update; we use this for
 * `unchanged` and Options summary counts.
 */
export function isUpdateAvailable(
  remote: Pick<LightMetaSnapshot, "chapterCount" | "updatedAt" | "wordCount">,
  watch: Pick<
    FanficWatch,
    "baselineChapterCount" | "baselineUpdatedAt" | "baselineWordCount"
  > | null | undefined,
): boolean {
  if (!watch || !watchHasBaseline(watch as FanficWatch)) {
    // No baseline yet: first successful check seeds BookOrbit; not an "update".
    return false;
  }

  if (
    Number.isFinite(remote.chapterCount) &&
    typeof watch.baselineChapterCount === "number" &&
    remote.chapterCount > watch.baselineChapterCount
  ) {
    return true;
  }

  if (
    typeof remote.wordCount === "number" &&
    typeof watch.baselineWordCount === "number" &&
    remote.wordCount > watch.baselineWordCount
  ) {
    return true;
  }

  const remoteUpdated = normalizeUpdatedAt(remote.updatedAt);
  const baseUpdated = normalizeUpdatedAt(watch.baselineUpdatedAt);
  if (remoteUpdated && baseUpdated && remoteUpdated > baseUpdated) {
    return true;
  }

  return false;
}
