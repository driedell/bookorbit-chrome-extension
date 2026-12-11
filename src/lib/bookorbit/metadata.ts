import type { WorkSnapshot } from "../sites/types";
import type { CustomMetadataFieldSummary, UpdateBookMetadataDto } from "./types";

/** Libraries need a Link-typed custom field with this display name for source URL. */
export const LINK_FIELD_LABEL = "Link";

/** BookOrbit UpdateBookMetadataDto.seriesIndex pattern. */
export const SERIES_INDEX_PATTERN = /^\d+(?:\.\d+)?$/;
const SERIES_INDEX_MAX_LENGTH = 20;

export interface MetadataMapResult {
  dto: UpdateBookMetadataDto;
  warnings: string[];
  linkFieldId?: number;
}

const MONTHS: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

/** Normalize scraped fanfic dates to BookOrbit publishedDate / publishedYear. */
export function parsePublishedDate(raw?: string): { publishedDate?: string; publishedYear?: number } {
  if (!raw) return {};
  const iso = raw.trim();
  const ymd = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymd) {
    return { publishedDate: `${ymd[1]}-${ymd[2]}-${ymd[3]}`, publishedYear: Number(ymd[1]) };
  }
  // ISO datetime
  const ymdTime = iso.match(/^(\d{4})-(\d{2})-(\d{2})[T\s]/);
  if (ymdTime) {
    return {
      publishedDate: `${ymdTime[1]}-${ymdTime[2]}-${ymdTime[3]}`,
      publishedYear: Number(ymdTime[1]),
    };
  }
  // FFN-style: Jan 1, 2024 / January 1 2024
  const mon = iso.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (mon) {
    const mm = MONTHS[mon[1].toLowerCase()];
    if (mm) {
      const dd = mon[2].padStart(2, "0");
      return { publishedDate: `${mon[3]}-${mm}-${dd}`, publishedYear: Number(mon[3]) };
    }
  }
  // FFN current-year shorthand: "Dec 8" / "Jan 1" (no year in the meta line).
  const monNoYear = iso.match(/^([A-Za-z]+)\s+(\d{1,2})$/);
  if (monNoYear) {
    const mm = MONTHS[monNoYear[1].toLowerCase()];
    if (mm) {
      const dd = monNoYear[2].padStart(2, "0");
      const now = new Date();
      let year = now.getFullYear();
      // If the month is more than a month ahead of "now", it was last year (FFN omits year).
      const monthIndex = Number(mm) - 1;
      if (monthIndex > now.getMonth() + 1) year -= 1;
      return { publishedDate: `${year}-${mm}-${dd}`, publishedYear: year };
    }
  }
  // M/D/YYYY or MM/DD/YYYY
  const us = iso.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) {
    const mm = us[1].padStart(2, "0");
    const dd = us[2].padStart(2, "0");
    return { publishedDate: `${us[3]}-${mm}-${dd}`, publishedYear: Number(us[3]) };
  }
  const yearOnly = iso.match(/^(\d{4})$/);
  if (yearOnly) return { publishedYear: Number(yearOnly[1]) };
  return {};
}

/**
 * BookOrbit Published = most recent source update (AO3 Updated/Completed, FFN Updated,
 * Wattpad/RR latest chapter), falling back to first-published when Updated is absent.
 */
export function publicationDateForBookOrbit(work: {
  publishedAt?: string;
  updatedAt?: string;
}): { publishedDate?: string; publishedYear?: number } {
  const latest = work.updatedAt?.trim() || work.publishedAt?.trim() || undefined;
  return parsePublishedDate(latest);
}

/** Only emit a short numeric label string; never free text or raw numbers. */
export function sanitizeSeriesIndex(value: unknown): string | undefined {
  if (value == null || value === "") return undefined;
  const s = String(value).trim();
  if (s.length === 0 || s.length > SERIES_INDEX_MAX_LENGTH) return undefined;
  if (!SERIES_INDEX_PATTERN.test(s)) return undefined;
  return s;
}

function findField(
  fields: CustomMetadataFieldSummary[],
  libraryId: number,
  opts: { label?: string; type?: CustomMetadataFieldSummary["type"]; labels?: string[] },
): CustomMetadataFieldSummary | undefined {
  const labelSet = new Set(
    (opts.labels ?? (opts.label ? [opts.label] : [])).map((l) => l.toLowerCase()),
  );
  return fields.find((f) => {
    if (f.archivedAt) return false;
    if (!f.enabledLibraryIds.includes(libraryId)) return false;
    if (opts.type && f.type !== opts.type) return false;
    if (labelSet.size && !labelSet.has(f.label.toLowerCase())) return false;
    return true;
  });
}

function pushListValues(
  customMetadata: NonNullable<UpdateBookMetadataDto["customMetadata"]>,
  warnings: string[],
  fields: CustomMetadataFieldSummary[],
  libraryId: number,
  values: string[] | undefined,
  labels: string[],
  missingLabel: string,
): void {
  if (!values?.length) return;
  const chips = values.map((v) => v.trim()).filter(Boolean);
  if (!chips.length) return;
  const field = findField(fields, libraryId, { labels, type: "list" });
  if (field) {
    customMetadata.push({ fieldId: field.id, value: chips });
    return;
  }
  const wrongType = fields.find(
    (f) =>
      !f.archivedAt &&
      f.enabledLibraryIds.includes(libraryId) &&
      labels.some((l) => l.toLowerCase() === f.label.toLowerCase()) &&
      f.type !== "list",
  );
  if (wrongType) {
    warnings.push(
      `${missingLabel} field “${wrongType.label}” is type ${wrongType.type}, not list; values were not written. ` +
        `Archive the old field in BookOrbit and recreate it as list (or let Options Ensure create it).`,
    );
  } else {
    warnings.push(`${missingLabel} custom field not found; values were not written.`);
  }
}

/**
 * Map WorkSnapshot → UpdateBookMetadataDto.
 * Fandoms → built-in genres; freeform/additional → built-in tags.
 * Other fanfic facets use custom fields when present on the library.
 */
export function mapWorkToMetadata(
  work: WorkSnapshot,
  libraryId: number,
  fields: CustomMetadataFieldSummary[],
): MetadataMapResult {
  const warnings: string[] = [];
  const dates = publicationDateForBookOrbit(work);
  const customMetadata: NonNullable<UpdateBookMetadataDto["customMetadata"]> = [];

  const linkField = findField(fields, libraryId, { label: LINK_FIELD_LABEL, type: "url" });
  if (linkField) {
    customMetadata.push({ fieldId: linkField.id, value: work.sourceUrl });
  } else {
    warnings.push(
      `No custom metadata field named "${LINK_FIELD_LABEL}" (type Link/url) is enabled on this library. ` +
        `Create one in BookOrbit so the work URL is stored.`,
    );
  }

  pushListValues(
    customMetadata,
    warnings,
    fields,
    libraryId,
    work.warnings,
    ["Warnings", "Archive Warnings"],
    "Warnings",
  );

  const ratingTrimmed = work.rating?.trim();
  if (ratingTrimmed) {
    pushListValues(
      customMetadata,
      warnings,
      fields,
      libraryId,
      [ratingTrimmed],
      ["Rating", "AO3 Rating"],
      "Rating",
    );
  }

  pushListValues(
    customMetadata,
    warnings,
    fields,
    libraryId,
    work.relationships,
    ["Relationships", "Relationship"],
    "Relationships",
  );
  pushListValues(
    customMetadata,
    warnings,
    fields,
    libraryId,
    work.characters,
    ["Characters", "Character"],
    "Characters",
  );
  pushListValues(
    customMetadata,
    warnings,
    fields,
    libraryId,
    work.categories,
    ["Categories", "Category"],
    "Categories",
  );

  if (typeof work.complete === "boolean") {
    const completeField = findField(fields, libraryId, {
      labels: ["Complete", "Completed"],
      type: "boolean",
    });
    if (completeField) {
      // BookOrbit boolean custom fields require a JSON boolean (not "true"/"yes").
      customMetadata.push({ fieldId: completeField.id, value: work.complete === true });
    } else {
      const wrongType = fields.find(
        (f) =>
          !f.archivedAt &&
          f.enabledLibraryIds.includes(libraryId) &&
          ["complete", "completed"].includes(f.label.toLowerCase()) &&
          f.type !== "boolean",
      );
      if (wrongType) {
        warnings.push(
          `Complete field “${wrongType.label}” is type ${wrongType.type}, not boolean/checkbox; completion was not written.`,
        );
      } else {
        warnings.push("Complete custom field not found; completion status was not written.");
      }
    }
  }

  if (typeof work.wordCount === "number" && Number.isFinite(work.wordCount) && work.wordCount > 0) {
    const wordCountField = findField(fields, libraryId, {
      labels: ["Word Count", "Words"],
      type: "number",
    });
    if (wordCountField) {
      // BookOrbit number custom fields require a JSON number (not a string).
      customMetadata.push({ fieldId: wordCountField.id, value: Math.round(work.wordCount) });
    } else {
      const wrongType = fields.find(
        (f) =>
          !f.archivedAt &&
          f.enabledLibraryIds.includes(libraryId) &&
          ["word count", "words"].includes(f.label.toLowerCase()) &&
          f.type !== "number",
      );
      if (wrongType) {
        warnings.push(
          `Word Count field “${wrongType.label}” is type ${wrongType.type}, not number; word count was not written.`,
        );
      } else {
        warnings.push("Word Count custom field not found; word count was not written.");
      }
    }
  }

  const seriesIndex = sanitizeSeriesIndex(work.seriesIndex);
  if (work.seriesIndex != null && work.seriesIndex !== "" && seriesIndex == null) {
    warnings.push(`Omitted seriesIndex "${String(work.seriesIndex)}" (must be a numeric label like "1" or "1.5").`);
  }
  const seriesName = work.seriesName?.trim() || undefined;
  // Keep series fields paired: never send a name without a valid index (or vice versa).
  if (seriesName && !seriesIndex) {
    warnings.push(
      `Omitted seriesName "${seriesName}" because seriesIndex is missing or invalid.`,
    );
  }
  if (seriesIndex && !seriesName) {
    warnings.push(
      `Omitted seriesIndex "${seriesIndex}" because seriesName is missing.`,
    );
  }

  const dto: UpdateBookMetadataDto = {
    title: work.title,
    authors: work.authors.length ? work.authors : ["Unknown"],
    description: work.summary || undefined,
    language: work.language || undefined,
    tags: work.tags.length ? work.tags : undefined,
    genres: work.fandoms.length ? work.fandoms : undefined,
    seriesName: seriesName && seriesIndex ? seriesName : undefined,
    seriesIndex: seriesName && seriesIndex ? seriesIndex : undefined,
    publishedDate: dates.publishedDate,
    publishedYear: dates.publishedYear,
    customMetadata: customMetadata.length ? customMetadata : undefined,
  };

  return { dto, warnings, linkFieldId: linkField?.id };
}
