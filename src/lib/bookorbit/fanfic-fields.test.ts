import { describe, expect, it } from "vitest";
import { DESIRED_FANFIC_FIELDS, MANAGE_LIBRARIES_PERMISSION } from "./fanfic-fields";

describe("fanfic fields catalog", () => {
  it("includes Link url plus Fandoms/Warnings/Rating text fields", () => {
    expect(DESIRED_FANFIC_FIELDS).toEqual([
      { label: "Link", type: "url" },
      { label: "Fandoms", type: "text" },
      { label: "Warnings", type: "text" },
      { label: "Rating", type: "text" },
    ]);
    expect(MANAGE_LIBRARIES_PERMISSION).toBe("manage_libraries");
  });
});
