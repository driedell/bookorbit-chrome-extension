import { describe, expect, it } from "vitest";
import {
  buildFfnChapterList,
  formatFfnChapterTitle,
  mergeFfnChapterOptions,
  parseFfnSelectOptions,
} from "./chapters";

describe("formatFfnChapterTitle", () => {
  it("keeps FFN numbered option text", () => {
    expect(formatFfnChapterTitle("1. Chapter 1", 1)).toBe("1. Chapter 1");
    expect(formatFfnChapterTitle("2. The Letter", 2)).toBe("2. The Letter");
  });

  it("prefixes bare titles", () => {
    expect(formatFfnChapterTitle("Chapter 3", 3)).toBe("3. Chapter 3");
    expect(formatFfnChapterTitle("", 4)).toBe("4. Chapter 4");
  });
});

describe("buildFfnChapterList", () => {
  it("extends a stale select using Chapters: meta count", () => {
    const opts = new Map([
      [1, "1. Chapter 1"],
      [18, "18. Chapter 18"],
    ]);
    // Fill keys 2-17 as FFN would
    for (let i = 2; i <= 17; i++) opts.set(i, `${i}. Chapter ${i}`);

    const list = buildFfnChapterList(opts, 31, (n) => `https://www.fanfiction.net/s/1/${n}/`);
    expect(list).toHaveLength(31);
    expect(list[0].title).toBe("1. Chapter 1");
    expect(list[17].title).toBe("18. Chapter 18");
    expect(list[30]).toEqual({
      index: 31,
      title: "31. Chapter 31",
      url: "https://www.fanfiction.net/s/1/31/",
    });
  });

  it("uses select alone when meta is missing", () => {
    const opts = parseFfnSelectOptions([
      {
        options: [
          { value: "1", text: "1. Chapter 1" },
          { value: "2", text: "2. Chapter 2" },
        ],
      },
    ]);
    expect(buildFfnChapterList(opts, undefined, (n) => `/s/x/${n}/`)).toHaveLength(2);
  });
});

describe("mergeFfnChapterOptions", () => {
  it("expands list when a later page select has more chapters", () => {
    const base = buildFfnChapterList(
      new Map([
        [1, "1. Chapter 1"],
        [2, "2. Chapter 2"],
      ]),
      2,
      (n) => `/s/x/${n}/`,
    );
    const merged = mergeFfnChapterOptions(
      base,
      new Map([
        [2, "2. Better Title"],
        [3, "3. Chapter 3"],
      ]),
      (n) => `/s/x/${n}/`,
    );
    expect(merged).toHaveLength(3);
    expect(merged[1].title).toBe("2. Better Title");
    expect(merged[2].title).toBe("3. Chapter 3");
  });
});
