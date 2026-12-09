import { describe, expect, it } from "vitest";
import { detectWorkPage } from "./detect";

describe("detectWorkPage", () => {
  it("detects AO3 works and series", () => {
    expect(detectWorkPage("https://archiveofourown.org/works/123")?.source).toBe("ao3");
    expect(detectWorkPage("https://archiveofourown.org/works/123")?.kind).toBe("work");
    expect(detectWorkPage("https://archiveofourown.org/works/123/chapters/9")?.source).toBe("ao3");
    expect(detectWorkPage("https://archiveofourown.org/series/4053154")).toEqual({
      source: "ao3",
      label: "AO3 Series",
      kind: "series",
    });
  });

  it("detects FanFiction.net desktop and mobile", () => {
    expect(detectWorkPage("https://www.fanfiction.net/s/123/1/Title")?.source).toBe("ffn");
    expect(detectWorkPage("https://www.fanfiction.net/s/123/1/Title")?.kind).toBe("work");
    expect(detectWorkPage("https://m.fanfiction.net/s/123/2/")?.source).toBe("ffn");
  });

  it("detects Wattpad story and part pages", () => {
    expect(detectWorkPage("https://www.wattpad.com/story/12345-hello")?.source).toBe("wattpad");
    expect(detectWorkPage("https://www.wattpad.com/98765-chapter-one")?.source).toBe("wattpad");
    expect(detectWorkPage("https://www.wattpad.com/1667688095")?.source).toBe("wattpad");
    expect(detectWorkPage("https://www.wattpad.com/story/1")?.kind).toBe("work");
  });

  it("detects Royal Road fiction and chapter URLs", () => {
    expect(
      detectWorkPage("https://www.royalroad.com/fiction/196770/dancing-with-malfoy"),
    ).toEqual({
      source: "royalroad",
      label: "Royal Road",
      kind: "work",
    });
    expect(
      detectWorkPage(
        "https://www.royalroad.com/fiction/196770/dancing-with-malfoy/chapter/4076716/chapter-1",
      )?.source,
    ).toBe("royalroad");
  });

  it("rejects unrelated pages", () => {
    expect(detectWorkPage("https://www.wattpad.com/home")).toBeNull();
    expect(detectWorkPage("https://www.wattpad.com/user/foo")).toBeNull();
    expect(detectWorkPage("https://www.fanfiction.net/")).toBeNull();
    expect(detectWorkPage("https://www.royalroad.com/home")).toBeNull();
    expect(detectWorkPage("https://example.com")).toBeNull();
  });
});

