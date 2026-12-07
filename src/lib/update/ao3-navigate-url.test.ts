import { describe, expect, it } from "vitest";
import { ao3NavigateUrl } from "./ao3-navigate-url";

describe("ao3NavigateUrl", () => {
  it("maps work URLs to /navigate with view_adult", () => {
    expect(
      ao3NavigateUrl("https://archiveofourown.org/works/94638931/chapters/99"),
    ).toBe(
      "https://archiveofourown.org/works/94638931/navigate?view_adult=true",
    );
  });

  it("leaves non-work URLs with view_adult only", () => {
    expect(ao3NavigateUrl("https://archiveofourown.org/tags/foo")).toBe(
      "https://archiveofourown.org/tags/foo?view_adult=true",
    );
  });
});
