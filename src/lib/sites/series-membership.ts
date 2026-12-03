import { sanitizeSeriesIndex } from "../bookorbit/metadata";
import type { SeriesSnapshot, WorkSnapshot } from "./types";

/**
 * Stamp AO3 series membership onto a work snapshot.
 * Always set both fields from the series listing (not the per-work page parse),
 * so every book in a batch gets seriesName + seriesIndex on metadata PATCH.
 */
export function applySeriesMembership(
  work: WorkSnapshot,
  seriesName: string,
  seriesIndex: string | number,
): WorkSnapshot {
  const name = seriesName.trim();
  const index =
    sanitizeSeriesIndex(seriesIndex) ??
    sanitizeSeriesIndex(String(seriesIndex).trim()) ??
    undefined;
  if (!name) {
    return { ...work };
  }
  return {
    ...work,
    seriesName: name,
    seriesIndex: index,
  };
}

/** Match by work id when possible; fall back to list position (1-based index in array). */
export function applySeriesMembershipFromSnapshot(
  work: WorkSnapshot,
  series: SeriesSnapshot,
  listIndex: number,
): WorkSnapshot {
  const ref =
    series.works.find((w) => w.workId === work.externalId) ||
    series.works[listIndex] ||
    null;
  const seriesIndex = ref?.seriesIndex ?? String(listIndex + 1);
  return applySeriesMembership(work, series.seriesName, seriesIndex);
}
