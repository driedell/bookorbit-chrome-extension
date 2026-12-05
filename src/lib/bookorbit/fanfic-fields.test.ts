import { describe, expect, it } from "vitest";
import { DESIRED_FANFIC_FIELDS, MANAGE_LIBRARIES_PERMISSION } from "./fanfic-fields";

describe("fanfic fields catalog", () => {
  it("includes Link, list facets, Complete, and Word Count (not Fandoms/Additional Tags)", () => {
    expect(DESIRED_FANFIC_FIELDS).toEqual([
      { label: "Link", type: "url" },
      { label: "Warnings", type: "list" },
      { label: "Rating", type: "list" },
      { label: "Relationships", type: "list" },
      { label: "Characters", type: "list" },
      { label: "Categories", type: "list" },
      { label: "Complete", type: "boolean" },
      { label: "Word Count", type: "number" },
    ]);
    expect(DESIRED_FANFIC_FIELDS.some((f) => f.label === "Fandoms")).toBe(false);
    expect(DESIRED_FANFIC_FIELDS.some((f) => f.label === "Additional Tags")).toBe(false);
    expect(MANAGE_LIBRARIES_PERMISSION).toBe("manage_libraries");
  });
});
