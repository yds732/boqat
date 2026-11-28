import { describe, expect, it } from "vitest";
import { keepShare, secondsLeft } from "./time";

describe("secondsLeft", () => {
  it("is null when no timer runs", () => {
    expect(secondsLeft(null, 1000)).toBeNull();
  });
  it("rounds up partial seconds", () => {
    expect(secondsLeft(10_500, 1_000)).toBe(10);
    expect(secondsLeft(10_001, 1_000)).toBe(10);
  });
  it("never goes below zero", () => {
    expect(secondsLeft(1_000, 5_000)).toBe(0);
  });
});

describe("keepShare", () => {
  it("is 0.5 with no votes", () => {
    expect(keepShare({ keep: 0, bin: 0 })).toBe(0.5);
  });
  it("is the fraction of keeps", () => {
    expect(keepShare({ keep: 3, bin: 1 })).toBe(0.75);
  });
});
