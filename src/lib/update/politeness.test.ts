import { describe, expect, it } from "vitest";
import {
  UPDATE_FETCH_ATTEMPTS,
  UPDATE_FETCH_GAP_MS,
  UPDATE_RETRY_WAIT_MS,
  sourcePollOrder,
  updateRetryBackoffMs,
} from "./politeness";

describe("update politeness", () => {
  it("reuses FFN 250ms / 1s→5s→10s×5", () => {
    expect(UPDATE_FETCH_GAP_MS).toBe(250);
    expect([...UPDATE_RETRY_WAIT_MS]).toEqual([1000, 5000, 10000, 10000, 10000, 10000, 10000]);
    expect(UPDATE_FETCH_ATTEMPTS).toBe(8);
    expect(updateRetryBackoffMs(1)).toBe(1000);
    expect(updateRetryBackoffMs(2)).toBe(5000);
    expect(updateRetryBackoffMs(3)).toBe(10000);
  });

  it("orders AO3 before FFN before Wattpad", () => {
    expect(sourcePollOrder("ao3")).toBeLessThan(sourcePollOrder("ffn"));
    expect(sourcePollOrder("ffn")).toBeLessThan(sourcePollOrder("wattpad"));
  });
});
