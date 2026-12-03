import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import {
  extractWorkPrefaceSummaryText,
} from "./chapter-dom";
import { scrapeWorkMetadataFromDocument } from "./scrape";

const here = dirname(fileURLToPath(import.meta.url));

function loadDoc(name: string): Document {
  const html = readFileSync(join(here, "fixtures", name), "utf8");
  const win = new Window();
  win.document.write(html);
  return win.document as unknown as Document;
}

describe("AO3 work-level summary", () => {
  it("reads work preface summary from full-work markup", () => {
    const doc = loadDoc("full-work.html");
    expect(extractWorkPrefaceSummaryText(doc)).toContain("WORK_LEVEL_SUMMARY");
  });

  it("ignores chapter-only summaries on later chapter pages", () => {
    const doc = loadDoc("chapter-page-no-work-summary.html");
    expect(extractWorkPrefaceSummaryText(doc)).toBe("");
    const snap = scrapeWorkMetadataFromDocument(
      doc,
      "https://archiveofourown.org/works/99/chapters/202",
    );
    expect(snap.summary).toBe("");
    expect(snap.title).toBe("Example Work");
    expect(snap.fandoms).toEqual(["Test Fandom"]);
  });
});
