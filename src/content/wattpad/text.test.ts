import { describe, expect, it } from "vitest";
import {
  isSubstantialWattpadPartHtml,
  normalizeWattpadPartHtml,
  resolveWattpadTextUrl,
  storytextUrlForPart,
} from "./text";

describe("resolveWattpadTextUrl", () => {
  it("reads text_url.text object from Wattpad API", () => {
    expect(
      resolveWattpadTextUrl({
        text: "https://www.wattpad.com/apiv2/?m=storytext&id=1667688095&page=",
        refresh_token: "",
      }),
    ).toBe("https://www.wattpad.com/apiv2/?m=storytext&id=1667688095&page=");
  });

  it("accepts a bare string URL", () => {
    expect(resolveWattpadTextUrl("https://www.wattpad.com/apiv2/storytext?id=1")).toBe(
      "https://www.wattpad.com/apiv2/storytext?id=1",
    );
  });

  it("rejects missing or bogus values (never String(object))", () => {
    expect(resolveWattpadTextUrl(undefined)).toBeNull();
    expect(resolveWattpadTextUrl(null)).toBeNull();
    expect(resolveWattpadTextUrl({})).toBeNull();
    expect(resolveWattpadTextUrl({ text: "" })).toBeNull();
    expect(resolveWattpadTextUrl("[object Object]")).toBeNull();
  });
});

describe("storytextUrlForPart", () => {
  it("builds apiv2 storytext without page pagination", () => {
    expect(storytextUrlForPart(1667688095)).toBe(
      "https://www.wattpad.com/apiv2/?m=storytext&id=1667688095",
    );
  });
});

describe("normalizeWattpadPartHtml", () => {
  it("passes through HTML fragments from storytext", () => {
    const html = '<p data-p-id="abc">Hello <i>world</i></p>';
    expect(normalizeWattpadPartHtml(html)).toBe(html);
  });

  it("wraps plain text lines", () => {
    expect(normalizeWattpadPartHtml("one\n\ntwo")).toBe("<p>one</p>\n<p>two</p>");
  });
});

describe("isSubstantialWattpadPartHtml", () => {
  it("accepts storytext with data-p-id paragraphs", () => {
    expect(
      isSubstantialWattpadPartHtml(
        '<p data-p-id="cc2520">On her first morning at Hogwarts, Draconia came down.</p>',
      ),
    ).toBe(true);
  });

  it("rejects part-page chrome (stats + byline) like empty EPUB bodies", () => {
    const chrome = `
      <h1 class="h2">Chapter 1.1: The Empty Seat</h1>
      <div class="story-stats">
        <span class="reads"><span class="fa fa-view"></span> 32.5K</span>
        <span class="votes"><span class="fa fa-vote"></span> 380</span>
        <span class="comments on-comments"><span class="fa fa-comment"></span>183</span>
      </div>
      <div class="author">by <a href="/user/nomoontwo">nomoontwo</a></div>
    `;
    expect(isSubstantialWattpadPartHtml(chrome)).toBe(false);
  });

  it("rejects empty or tiny fragments", () => {
    expect(isSubstantialWattpadPartHtml("")).toBe(false);
    expect(isSubstantialWattpadPartHtml("<p>Hi</p>")).toBe(false);
  });
});
