import { describe, expect, it } from "vitest";
import { DESIRED_FANFIC_FIELDS, MANAGE_LIBRARIES_PERMISSION } from "./fanfic-fields";

describe("fanfic fields catalog", () => {
  it("includes Link, tag texts, and Complete boolean", () => {
    expect(DESIRED_FANFIC_FIELDS).toEqual([
      { label: "Link", type: "url" },
      { label: "Fandoms", type: "text" },
      { label: "Warnings", type: "text" },
      { label: "Rating", type: "text" },
      { label: "Relationships", type: "text" },
      { label: "Characters", type: "text" },
      { label: "Categories", type: "text" },
      { label: "Additional Tags", type: "text" },
      { label: "Complete", type: "boolean" },
    ]);
    expect(MANAGE_LIBRARIES_PERMISSION).toBe("manage_libraries");
  });
});
