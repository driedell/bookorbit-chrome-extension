import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { parseAo3SeriesDocument, seriesIdFromPath } from "./series";

const SERIES_HTML = `<!DOCTYPE html><html><body>
  <h2 class="heading">Happier Every Day</h2>
  <div class="series meta"><blockquote class="userstuff"><p>A short series.</p></blockquote></div>
  <ul class="series work index group">
    <li class="work blurb group" id="work_111">
      <h4 class="heading">
        <a href="/works/111">First Work</a>
        by <a rel="author" href="/users/a">Alice</a>
      </h4>
    </li>
    <li class="work blurb group" id="work_222">
      <h4 class="heading">
        <a href="/works/222">Second Work</a>
        by <a rel="author" href="/users/a">Alice</a>
      </h4>
    </li>
    <li class="work blurb group" id="work_333">
      <h4 class="heading">
        <a href="/works/333">Third Work</a>
        by <a rel="author" href="/users/a">Alice</a>
      </h4>
    </li>
  </ul>
</body></html>`;

describe("seriesIdFromPath", () => {
  it("parses series ids", () => {
    expect(seriesIdFromPath("/series/4053154")).toBe("4053154");
    expect(seriesIdFromPath("/works/1")).toBeNull();
  });
});

describe("parseAo3SeriesDocument", () => {
  it("lists works in order with seriesIndex 1..N", () => {
    const window = new Window({ url: "https://archiveofourown.org/series/4053154" });
    window.document.write(SERIES_HTML);
    const doc = window.document as unknown as Document;
    const snap = parseAo3SeriesDocument(
      doc,
      "https://archiveofourown.org/series/4053154",
      "4053154",
    );
    expect(snap.seriesName).toBe("Happier Every Day");
    expect(snap.works).toHaveLength(3);
    expect(snap.works.map((w) => w.seriesIndex)).toEqual(["1", "2", "3"]);
    expect(snap.works[0]).toMatchObject({
      workId: "111",
      title: "First Work",
      url: "https://archiveofourown.org/works/111",
    });
    expect(snap.works[2].workId).toBe("333");
  });
});
