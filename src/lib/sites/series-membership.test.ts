import { describe, expect, it } from "vitest";
import { mapWorkToMetadata } from "../bookorbit/metadata";
import type { SeriesSnapshot, WorkSnapshot } from "./types";
import { applySeriesMembership, applySeriesMembershipFromSnapshot } from "./series-membership";

const baseWork = (id: string, title: string): WorkSnapshot => ({
  source: "ao3",
  sourceUrl: `https://archiveofourown.org/works/${id}`,
  externalId: id,
  title,
  authors: ["A"],
  summary: "",
  tags: [],
  fandoms: [],
  warnings: [],
  chapters: [],
});

const series: SeriesSnapshot = {
  source: "ao3",
  seriesId: "4053154",
  seriesName: "Happier Every Day",
  seriesUrl: "https://archiveofourown.org/series/4053154",
  summary: "",
  works: [
    {
      workId: "1",
      title: "Summer of Recovery",
      authors: ["A"],
      url: "https://archiveofourown.org/works/1",
      seriesIndex: "1",
    },
    {
      workId: "2",
      title: "Terms of Growth",
      authors: ["A"],
      url: "https://archiveofourown.org/works/2",
      seriesIndex: "2",
    },
    {
      workId: "3",
      title: "Moments of Hope",
      authors: ["A"],
      url: "https://archiveofourown.org/works/3",
      seriesIndex: "3",
    },
  ],
};

describe("applySeriesMembership", () => {
  it("stamps seriesName + seriesIndex onto every work for metadata PATCH", () => {
    const stamped = series.works.map((ref, i) =>
      applySeriesMembershipFromSnapshot(baseWork(ref.workId, ref.title), series, i),
    );

    expect(stamped.map((w) => w.seriesName)).toEqual([
      "Happier Every Day",
      "Happier Every Day",
      "Happier Every Day",
    ]);
    expect(stamped.map((w) => w.seriesIndex)).toEqual(["1", "2", "3"]);

    for (const work of stamped) {
      const { dto } = mapWorkToMetadata(work, 1, []);
      expect(dto.seriesName).toBe("Happier Every Day");
      expect(dto.seriesIndex).toBe(work.seriesIndex);
    }
  });

  it("overwrites blank/wrong per-work series parse", () => {
    const wrong = {
      ...baseWork("2", "Terms of Growth"),
      seriesName: undefined,
      seriesIndex: undefined,
    };
    const fixed = applySeriesMembership(wrong, "Happier Every Day", "2");
    expect(fixed.seriesName).toBe("Happier Every Day");
    expect(fixed.seriesIndex).toBe("2");
  });
});
