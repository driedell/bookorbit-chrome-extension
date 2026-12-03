import type { FanficBaseline, LightMetaSnapshot } from "./types";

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

/** True when remote looks newer than baseline (any advanced signal). */
export function isUpdateAvailable(
  remote: Pick<LightMetaSnapshot, "chapterCount" | "updatedAt" | "wordCount">,
  baseline: FanficBaseline | null | undefined,
): boolean {
  if (!baseline) {
    // No baseline yet: first successful check seeds BookOrbit; not an "update".
    return false;
  }

  if (
    Number.isFinite(remote.chapterCount) &&
    Number.isFinite(baseline.chapterCount) &&
    remote.chapterCount > baseline.chapterCount
  ) {
    return true;
  }

  if (
    typeof remote.wordCount === "number" &&
    typeof baseline.wordCount === "number" &&
    remote.wordCount > baseline.wordCount
  ) {
    return true;
  }

  const remoteUpdated = normalizeUpdatedAt(remote.updatedAt);
  const baseUpdated = normalizeUpdatedAt(baseline.updatedAt);
  if (remoteUpdated && baseUpdated && remoteUpdated > baseUpdated) {
    return true;
  }

  return false;
}
