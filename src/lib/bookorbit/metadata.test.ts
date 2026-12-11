import { describe, expect, it } from "vitest";
import type { WorkSnapshot } from "../sites/types";
import {
  LINK_FIELD_LABEL,
  mapWorkToMetadata,
  parsePublishedDate,
  publicationDateForBookOrbit,
  sanitizeSeriesIndex,
} from "./metadata";
import type { CustomMetadataFieldSummary } from "./types";

const work: WorkSnapshot = {
  source: "ao3",
  sourceUrl: "https://archiveofourown.org/works/99",
  externalId: "99",
  title: "T",
  authors: ["A"],
  summary: "S",
  language: "English",
  tags: ["fluff"],
  fandoms: ["Fandom X"],
  warnings: ["Graphic Depictions Of Violence"],
  relationships: ["A/B"],
  characters: ["A", "B"],
  categories: ["M/M"],
  rating: "Mature",
  complete: true,
  wordCount: 12345,
  publishedAt: "2020-01-15",
  updatedAt: "2024-06-01",
  chapters: [],
};

function field(
  id: number,
  label: string,
  type: CustomMetadataFieldSummary["type"],
  libraryId = 1,
): CustomMetadataFieldSummary {
  return { id, label, type, displayOrder: id, archivedAt: null, enabledLibraryIds: [libraryId] };
}

const fields: CustomMetadataFieldSummary[] = [field(10, LINK_FIELD_LABEL, "url")];

const allFields: CustomMetadataFieldSummary[] = [
  ...fields,
  field(12, "Warnings", "list"),
  field(13, "Rating", "list"),
  field(14, "Relationships", "list"),
  field(15, "Characters", "list"),
  field(16, "Categories", "list"),
  field(18, "Complete", "boolean"),
  field(19, "Word Count", "number"),
];

describe("mapWorkToMetadata", () => {
  it("maps fandoms to genres and freeform to built-in tags", () => {
    const { dto, warnings, linkFieldId } = mapWorkToMetadata(work, 1, fields);
    expect(dto.title).toBe("T");
    expect(dto.authors).toEqual(["A"]);
    expect(dto.description).toBe("S");
    expect(dto.tags).toEqual(["fluff"]);
    expect(dto.genres).toEqual(["Fandom X"]);
    expect(dto.publishedDate).toBe("2024-06-01");
    expect(dto.publishedYear).toBe(2024);
    expect(linkFieldId).toBe(10);
    expect(dto.customMetadata).toEqual([{ fieldId: 10, value: work.sourceUrl }]);
    expect(warnings.some((w) => w.includes("Warnings"))).toBe(true);
    expect(warnings.some((w) => w.includes("Rating"))).toBe(true);
    expect(warnings.some((w) => w.includes("Complete"))).toBe(true);
    expect(warnings.some((w) => w.includes("Word Count"))).toBe(true);
    expect(warnings.some((w) => /Fandoms|Additional Tags/i.test(w))).toBe(false);
  });

  it("maps remaining fanfic custom fields including list chips, Complete boolean and Word Count number", () => {
    const { dto, warnings } = mapWorkToMetadata(work, 1, allFields);
    expect(warnings).toEqual([]);
    expect(dto.genres).toEqual(["Fandom X"]);
    expect(dto.tags).toEqual(["fluff"]);
    expect(dto.customMetadata).toEqual(
      expect.arrayContaining([
        { fieldId: 10, value: work.sourceUrl },
        { fieldId: 12, value: ["Graphic Depictions Of Violence"] },
        { fieldId: 13, value: ["Mature"] },
        { fieldId: 14, value: ["A/B"] },
        { fieldId: 15, value: ["A", "B"] },
        { fieldId: 16, value: ["M/M"] },
        { fieldId: 18, value: true },
        { fieldId: 19, value: 12345 },
      ]),
    );
    expect(dto.customMetadata?.some((c) => c.value === "Fandom X")).toBe(false);
    expect(dto.customMetadata?.some((c) => c.value === "fluff")).toBe(false);
    const wordEntry = dto.customMetadata?.find((c) => c.fieldId === 19);
    expect(typeof wordEntry?.value).toBe("number");
    const ratingEntry = dto.customMetadata?.find((c) => c.fieldId === 13);
    expect(Array.isArray(ratingEntry?.value)).toBe(true);
  });

  it("warns when a list facet still exists as text", () => {
    const textWarnings = [field(10, LINK_FIELD_LABEL, "url"), field(12, "Warnings", "text")];
    const { warnings, dto } = mapWorkToMetadata(work, 1, textWarnings);
    expect(warnings.some((w) => /Warnings.*type text, not list/i.test(w))).toBe(true);
    expect(dto.customMetadata?.some((c) => c.fieldId === 12)).toBe(false);
  });

  it("writes Complete false for WIPs", () => {
    const { dto } = mapWorkToMetadata({ ...work, complete: false }, 1, allFields);
    expect(dto.customMetadata).toEqual(
      expect.arrayContaining([{ fieldId: 18, value: false }]),
    );
  });

  it("omits Word Count when missing or non-positive", () => {
    const { dto } = mapWorkToMetadata({ ...work, wordCount: undefined }, 1, allFields);
    expect(dto.customMetadata?.some((c) => c.fieldId === 19)).toBe(false);
    const zero = mapWorkToMetadata({ ...work, wordCount: 0 }, 1, allFields);
    expect(zero.dto.customMetadata?.some((c) => c.fieldId === 19)).toBe(false);
  });

  it("warns when Link field is missing", () => {
    const { warnings, dto } = mapWorkToMetadata(work, 1, []);
    expect(warnings[0]).toContain(LINK_FIELD_LABEL);
    expect(dto.customMetadata).toBeUndefined();
    expect(dto.genres).toEqual(["Fandom X"]);
  });

  it("prefers latest chapter date (updatedAt) over work start for published*", () => {
    expect(publicationDateForBookOrbit(work)).toEqual({
      publishedDate: "2024-06-01",
      publishedYear: 2024,
    });
    expect(publicationDateForBookOrbit({ publishedAt: "2020-01-15" })).toEqual({
      publishedDate: "2020-01-15",
      publishedYear: 2020,
    });
    expect(parsePublishedDate("Jan 2, 2023")).toEqual({
      publishedDate: "2023-01-02",
      publishedYear: 2023,
    });
    expect(parsePublishedDate("3/4/2022")).toEqual({
      publishedDate: "2022-03-04",
      publishedYear: 2022,
    });
    // AO3 Updated wins over Published for BookOrbit Published field.
    expect(
      publicationDateForBookOrbit({
        publishedAt: "2026-10-11",
        updatedAt: "2026-12-08",
      }),
    ).toEqual({ publishedDate: "2026-12-08", publishedYear: 2026 });
    // FFN yearless Updated (current calendar year).
    const yearless = parsePublishedDate("Dec 8");
    expect(yearless.publishedDate).toMatch(/^\d{4}-12-08$/);
    expect(yearless.publishedYear).toBeTypeOf("number");
  });

  it("emits seriesIndex only as a short numeric string", () => {
    expect(sanitizeSeriesIndex(3)).toBe("3");
    expect(sanitizeSeriesIndex("1.5")).toBe("1.5");
    expect(sanitizeSeriesIndex("Part 3 of Foo")).toBeUndefined();
    expect(sanitizeSeriesIndex("1e2")).toBeUndefined();
    expect(sanitizeSeriesIndex("")).toBeUndefined();

    const withSeries = { ...work, seriesName: "Foo", seriesIndex: "2" };
    expect(mapWorkToMetadata(withSeries, 1, fields).dto.seriesIndex).toBe("2");

    const badSeries = { ...work, seriesName: "Foo", seriesIndex: "not-a-number" as unknown as string };
    const mapped = mapWorkToMetadata(badSeries, 1, fields);
    expect(mapped.dto.seriesIndex).toBeUndefined();
    expect(mapped.dto.seriesName).toBeUndefined();
    expect(mapped.warnings.some((w) => w.includes("Omitted seriesIndex"))).toBe(true);
  });
});
