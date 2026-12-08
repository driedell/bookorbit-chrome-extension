import { describe, expect, it } from "vitest";
import { pollPeriodMinutes } from "./alarms";
import { PENDING_PULL_PERIOD_MINUTES } from "./types";

describe("fanfic alarms", () => {
  it("uses Daily/Weekly periods for Nest claim-backup detect wakes", () => {
    expect(pollPeriodMinutes("daily")).toBe(60 * 24);
    expect(pollPeriodMinutes("weekly")).toBe(60 * 24 * 7);
  });

  it("keeps legacy pending-pull constant (hybrid tip does not register that alarm)", () => {
    expect(PENDING_PULL_PERIOD_MINUTES).toBe(1);
  });
});
