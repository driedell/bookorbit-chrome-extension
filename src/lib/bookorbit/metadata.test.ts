import { describe, expect, it } from "vitest";
import type { WorkSnapshot } from "../sites/types";
import { LINK_FIELD_LABEL, mapWorkToMetadata, sanitizeSeriesIndex } from "./metadata";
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
  publishedAt: "2020-01-15",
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

const fields: CustomMetadataFieldSummary[] = [
  field(10, LINK_FIELD_LABEL, "url"),
  field(11, "Fandoms", "text"),
];

const allFields: CustomMetadataFieldSummary[] = [
  ...fields,
  field(12, "Warnings", "text"),
  field(13, "Rating", "text"),
  field(14, "Relationships", "text"),
  field(15, "Characters", "text"),
  field(16, "Categories", "text"),
  field(17, "Additional Tags", "text"),
  field(18, "Complete", "boolean"),
];

describe("mapWorkToMetadata", () => {
  it("maps core fields and Link custom metadata", () => {
    const { dto, warnings, linkFieldId } = mapWorkToMetadata(work, 1, fields);
    expect(dto.title).toBe("T");
    expect(dto.authors).toEqual(["A"]);
    expect(dto.description).toBe("S");
    expect(dto.tags).toEqual(["fluff"]);
    expect(dto.publishedDate).toBe("2020-01-15");
    expect(linkFieldId).toBe(10);
    expect(dto.customMetadata).toEqual(
      expect.arrayContaining([
        { fieldId: 10, value: work.sourceUrl },
        { fieldId: 11, value: "Fandom X" },
      ]),
    );
    expect(warnings.some((w) => w.includes("Warnings"))).toBe(true);
    expect(warnings.some((w) => w.includes("Rating"))).toBe(true);
    expect(warnings.some((w) => w.includes("Relationships"))).toBe(true);
    expect(warnings.some((w) => w.includes("Complete"))).toBe(true);
    expect(warnings.some((w) => /fandom:/i.test(w))).toBe(false);
  });

  it("maps expanded fanfic custom fields including Complete boolean", () => {
    const { dto, warnings } = mapWorkToMetadata(work, 1, allFields);
    expect(warnings).toEqual([]);
    expect(dto.customMetadata).toEqual(
      expect.arrayContaining([
        { fieldId: 10, value: work.sourceUrl },
        { fieldId: 11, value: "Fandom X" },
        { fieldId: 12, value: "Graphic Depictions Of Violence" },
        { fieldId: 13, value: "Mature" },
        { fieldId: 14, value: "A/B" },
        { fieldId: 15, value: "A, B" },
        { fieldId: 16, value: "M/M" },
        { fieldId: 17, value: "fluff" },
        { fieldId: 18, value: true },
      ]),
    );
  });

  it("warns when Link field is missing", () => {
    const { warnings, dto } = mapWorkToMetadata(work, 1, []);
    expect(warnings[0]).toContain(LINK_FIELD_LABEL);
    expect(dto.customMetadata).toBeUndefined();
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
