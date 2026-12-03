import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { POPUP_OPTIONAL_IDS, POPUP_REQUIRED_IDS } from "./ids";

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, "index.html"), "utf8");

describe("popup HTML id sync", () => {
  it("includes every required id used by main.ts", () => {
    for (const id of POPUP_REQUIRED_IDS) {
      expect(html).toContain(`id="${id}"`);
    }
  });

  it("includes documented optional ids when present in the catalog", () => {
    for (const id of POPUP_OPTIONAL_IDS) {
      expect(html).toContain(`id="${id}"`);
    }
  });
});
