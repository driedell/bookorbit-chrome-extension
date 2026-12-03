import { describe, expect, it } from "vitest";
import { wattpadLatestChapterDate } from "./scrape";

describe("wattpadLatestChapterDate", () => {
  it("picks the newest part date over story createDate", () => {
    expect(
      wattpadLatestChapterDate({
        id: 1,
        title: "S",
        createDate: "2020-01-01T00:00:00Z",
        modifyDate: "2020-02-01T00:00:00Z",
        parts: [
          { id: 1, title: "1", createDate: "2020-01-01T00:00:00Z" },
          { id: 2, title: "2", createDate: "2024-05-10T12:00:00Z", modifyDate: "2024-05-11T00:00:00Z" },
        ],
      }),
    ).toBe("2024-05-11T00:00:00Z");
  });

  it("falls back to story modifyDate when parts lack dates", () => {
    expect(
      wattpadLatestChapterDate({
        id: 1,
        title: "S",
        createDate: "2020-01-01T00:00:00Z",
        modifyDate: "2021-03-03T00:00:00Z",
        parts: [{ id: 1, title: "1" }],
      }),
    ).toBe("2021-03-03T00:00:00Z");
  });
});
