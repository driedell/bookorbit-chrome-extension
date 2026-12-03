import { describe, expect, it } from "vitest";
import { mapScrapePercent, stageBaselinePercent } from "./pull-progress";

describe("pull progress mapping", () => {
  it("keeps early stages indeterminate", () => {
    expect(stageBaselinePercent("queued")).toBeNull();
    expect(stageBaselinePercent("opening")).toBeNull();
    expect(stageBaselinePercent("error")).toBeNull();
  });

  it("assigns coarse baselines for later stages", () => {
    expect(stageBaselinePercent("scrape")).toBe(10);
    expect(stageBaselinePercent("epub")).toBe(75);
    expect(stageBaselinePercent("upload")).toBe(88);
    expect(stageBaselinePercent("metadata")).toBe(96);
    expect(stageBaselinePercent("done")).toBe(100);
  });

  it("maps chapter scrape percent into the scrape band", () => {
    expect(mapScrapePercent(0)).toBe(5);
    expect(mapScrapePercent(100)).toBe(74);
    expect(mapScrapePercent(50)).toBe(40);
    expect(mapScrapePercent(null)).toBeNull();
  });
});
