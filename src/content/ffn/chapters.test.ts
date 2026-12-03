import { describe, expect, it } from "vitest";
import {
  buildFfnChapterList,
  ffnChapterCoverageComplete,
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

  it("extends stale 17-option select to meta Chapters: 57 (Triwizard regression)", () => {
    // Live FFN chapter-1 <select> can be stale (17 options) while profile says Chapters: 57.
    const opts = parseFfnSelectOptions([
      {
        options: Array.from({ length: 17 }, (_, i) => {
          const n = i + 1;
          const titles = [
            "Disillusionment",
            "Discovery",
            "Dragons",
            "First Task",
            "Enter the dragon",
            "Un Deux Trois",
            "Fleckerl",
            "Words Have Power",
            "The Dolt & The Brat",
            "She Came In Like A Wrecking Ball",
            "Sucks To Your Ass-Mar",
            "Actions Have Meaning",
            "Meet The Parents",
            "Meet The Fockers",
            "Dinner for Schmucks",
            "Point of Contemplation",
            "Cunning Commencements",
          ];
          return { value: String(n), text: `${n}. ${titles[i]}` };
        }),
      },
    ]);
    expect(opts.size).toBe(17);

    const list = buildFfnChapterList(
      opts,
      57,
      (n) => `https://www.fanfiction.net/s/13140418/${n}/`,
    );
    expect(list).toHaveLength(57);
    expect(list.map((c) => c.index)).toEqual(Array.from({ length: 57 }, (_, i) => i + 1));
    expect(list[0].title).toBe("1. Disillusionment");
    expect(list[16].title).toBe("17. Cunning Commencements");
    // Gap-filled placeholders until a later-page select refresh supplies real titles
    expect(list[17].title).toBe("18. Chapter 18");
    expect(list[56]).toEqual({
      index: 57,
      title: "57. Chapter 57",
      url: "https://www.fanfiction.net/s/13140418/57/",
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

  it("uses max option value when select is sparse", () => {
    const opts = parseFfnSelectOptions([
      {
        options: [
          { value: "1", text: "1. Disillusionment" },
          { value: "17", text: "17. Cunning Commencements" },
          { value: "57", text: "57. Bloody Bastards" },
        ],
      },
    ]);
    const list = buildFfnChapterList(opts, undefined, (n) => `/s/x/${n}/`);
    expect(list).toHaveLength(57);
    expect(list[56].title).toBe("57. Bloody Bastards");
    expect(list[17].title).toBe("18. Chapter 18");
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

  it("fills gaps when refresh select reveals full 57-chapter list", () => {
    const stale = buildFfnChapterList(
      new Map(Array.from({ length: 17 }, (_, i) => [i + 1, `${i + 1}. Ch ${i + 1}`] as const)),
      57,
      (n) => `/s/x/${n}/`,
    );
    const fullSelect = new Map(
      Array.from({ length: 57 }, (_, i) => {
        const n = i + 1;
        return [n, n === 57 ? "57. Bloody Bastards" : `${n}. Title ${n}`] as const;
      }),
    );
    const merged = mergeFfnChapterOptions(stale, fullSelect, (n) => `/s/x/${n}/`);
    expect(merged).toHaveLength(57);
    expect(merged[56].title).toBe("57. Bloody Bastards");
  });
});

describe("ffnChapterCoverageComplete", () => {
  it("accepts contiguous 1..N", () => {
    expect(
      ffnChapterCoverageComplete(
        Array.from({ length: 57 }, (_, i) => ({ index: i + 1 })),
        57,
      ),
    ).toBe(true);
  });

  it("rejects gaps like 1-17 + 57 (incomplete Triwizard EPUB)", () => {
    const filled = [
      ...Array.from({ length: 17 }, (_, i) => ({ index: i + 1 })),
      { index: 57 },
    ];
    expect(ffnChapterCoverageComplete(filled, 57)).toBe(false);
    expect(ffnChapterCoverageComplete(filled, 18)).toBe(false);
  });
});
