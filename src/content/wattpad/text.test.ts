import { describe, expect, it } from "vitest";
import {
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
