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

function parsePublishedDate(raw?: string): { publishedDate?: string; publishedYear?: number } {
  if (!raw) return {};
  const iso = raw.trim();
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    return { publishedDate: `${m[1]}-${m[2]}-${m[3]}`, publishedYear: Number(m[1]) };
  }
  const yearOnly = iso.match(/^(\d{4})$/);
  if (yearOnly) return { publishedYear: Number(yearOnly[1]) };
  return {};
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

function pushJoinedText(
  customMetadata: NonNullable<UpdateBookMetadataDto["customMetadata"]>,
  warnings: string[],
  fields: CustomMetadataFieldSummary[],
  libraryId: number,
  values: string[] | undefined,
  labels: string[],
  missingLabel: string,
): void {
  if (!values?.length) return;
  const field = findField(fields, libraryId, { labels, type: "text" });
  if (field) {
    customMetadata.push({ fieldId: field.id, value: values.join(", ") });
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
  const dates = parsePublishedDate(work.publishedAt);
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

  pushJoinedText(
    customMetadata,
    warnings,
    fields,
    libraryId,
    work.warnings,
    ["Warnings", "Archive Warnings"],
    "Warnings",
  );

  const ratingField = findField(fields, libraryId, {
    labels: ["Rating", "AO3 Rating"],
    type: "text",
  });
  if (ratingField && work.rating) {
    customMetadata.push({ fieldId: ratingField.id, value: work.rating });
  } else if (work.rating) {
    warnings.push("Rating custom field not found; rating was not written.");
  }

  pushJoinedText(
    customMetadata,
    warnings,
    fields,
    libraryId,
    work.relationships,
    ["Relationships", "Relationship"],
    "Relationships",
  );
  pushJoinedText(
    customMetadata,
    warnings,
    fields,
    libraryId,
    work.characters,
    ["Characters", "Character"],
    "Characters",
  );
  pushJoinedText(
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
