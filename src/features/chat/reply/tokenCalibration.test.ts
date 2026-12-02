import { describe, expect, it } from "vitest";
import { asEstimated, nextRatio } from "./tokenCalibration";

describe("token calibration", () => {
  it("learns how many real tokens the model counts per estimated one, a share of the way each reply", () => {
    expect(nextRatio(undefined, 10_000, 8_000)).toBe(0.8);
    expect(nextRatio(0.8, 10_000, 9_000)).toBe(0.83);
  });

  it("ignores short requests and counts that can't be of the same text", () => {
    expect(nextRatio(0.8, 500, 400)).toBeUndefined();
    expect(nextRatio(0.8, 10_000, 50)).toBeUndefined();
    expect(nextRatio(0.8, 10_000, 40_000)).toBeUndefined();
    expect(nextRatio(0.8, 10_000, 0)).toBeUndefined();
  });

  it("gives a real context in the estimates' units", () => {
    expect(asEstimated(262_144, 0.8)).toBe(327_680);
    expect(asEstimated(16_384, 1)).toBe(16_384);
    expect(asEstimated(undefined, 0.8)).toBeUndefined();
  });
});
