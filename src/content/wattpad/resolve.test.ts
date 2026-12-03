import { describe, expect, it } from "vitest";
import {
  parseWattpadPath,
  storyIdFromDomLinks,
  storyIdFromPartApi,
} from "./resolve";

describe("parseWattpadPath", () => {
  it("parses story and part paths", () => {
    expect(parseWattpadPath("/story/418462564-my-father")).toEqual({
      kind: "story",
      id: "418462564",
    });
    expect(
      parseWattpadPath("/1667688095-my-father-must-never-hear-about-this-salutations"),
    ).toEqual({ kind: "part", id: "1667688095" });
    expect(parseWattpadPath("/1667688095")).toEqual({ kind: "part", id: "1667688095" });
  });

  it("rejects non-work paths", () => {
    expect(parseWattpadPath("/home").kind).toBeNull();
    expect(parseWattpadPath("/user/foo").kind).toBeNull();
  });
});

describe("storyIdFromPartApi", () => {
  it("reads groupId / group.id (API ignores snake_case group_id field request)", () => {
    expect(storyIdFromPartApi({})).toBeNull();
    expect(storyIdFromPartApi({ groupId: "418462564" })).toBe("418462564");
    expect(storyIdFromPartApi({ group: { id: 418462564 } })).toBe("418462564");
    expect(storyIdFromPartApi({ group_id: 99, groupId: "418462564" })).toBe("418462564");
  });
});

describe("storyIdFromDomLinks", () => {
  it("prefers story slug matching the part URL over promo Community Happenings", () => {
    const pathname = "/1667688095-my-father-must-never-hear-about-this-salutations";
    const id = storyIdFromDomLinks(pathname, [
      "https://www.wattpad.com/story/25279524-community-happenings",
      "https://www.wattpad.com/story/418462564-my-father-must-never-hear-about-this",
      "/story/999-unrelated-promo",
    ]);
    expect(id).toBe("418462564");
  });

  it("returns null when only unrelated promo story links exist", () => {
    expect(
      storyIdFromDomLinks("/1667688095-my-father-must-never-hear-about-this", [
        "https://www.wattpad.com/story/25279524-community-happenings",
      ]),
    ).toBeNull();
  });
});
