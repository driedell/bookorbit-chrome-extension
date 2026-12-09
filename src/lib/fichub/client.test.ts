import { describe, expect, it } from "vitest";
import { workFromFichubMeta } from "./client";

describe("workFromFichubMeta", () => {
  it("maps FicHub meta into an FFN WorkSnapshot", () => {
    const work = workFromFichubMeta("https://www.fanfiction.net/s/11111990/3/Later", {
      id: "a84Ttx3i",
      title: "Grow Young with Me",
      author: "Taliesin19",
      description: "<p>He always sat there.</p>",
      chapters: 31,
      words: 285204,
      status: "ongoing",
      created: "2015-03-14T07:30:39",
      updated: "2023-06-07T03:48:52",
      rawExtendedMeta: {
        language: "English",
        genres: "Family/Romance",
        characters: "Harry P., OC",
        rated: "T",
        raw_fandom: "Harry Potter",
      },
    });

    expect(work.source).toBe("ffn");
    expect(work.externalId).toBe("11111990");
    expect(work.sourceUrl).toBe("https://www.fanfiction.net/s/11111990/1/");
    expect(work.title).toBe("Grow Young with Me");
    expect(work.authors).toEqual(["Taliesin19"]);
    expect(work.summary).toContain("He always sat there");
    expect(work.wordCount).toBe(285204);
    expect(work.complete).toBe(false);
    expect(work.chapters).toHaveLength(31);
    expect(work.chapters[0]?.html).toBe("");
    expect(work.fandoms).toContain("Harry Potter");
  });
});
