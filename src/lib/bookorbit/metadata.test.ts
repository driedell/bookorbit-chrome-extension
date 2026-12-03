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
  tags: ["tag1"],
  fandoms: ["Fandom X"],
  warnings: ["Graphic Depictions Of Violence"],
  rating: "Mature",
  publishedAt: "2020-01-15",
  chapters: [],
};

const fields: CustomMetadataFieldSummary[] = [
  {
    id: 10,
    label: LINK_FIELD_LABEL,
    type: "url",
    displayOrder: 0,
    archivedAt: null,
    enabledLibraryIds: [1],
  },
  {
    id: 11,
    label: "Fandoms",
    type: "text",
    displayOrder: 1,
    archivedAt: null,
    enabledLibraryIds: [1],
  },
];

describe("mapWorkToMetadata", () => {
  it("maps core fields and Link custom metadata", () => {
    const { dto, warnings, linkFieldId } = mapWorkToMetadata(work, 1, fields);
    expect(dto.title).toBe("T");
    expect(dto.authors).toEqual(["A"]);
    expect(dto.description).toBe("S");
    expect(dto.tags).toEqual(["tag1"]);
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
    expect(warnings.some((w) => /fandom:/i.test(w))).toBe(false);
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

