import { describe, expect, it } from "vitest";
import { dotScale } from "./Space";

describe("dot size", () => {
  it("grows with the description and the number of links, within 0.8x to 2x", () => {
    expect(dotScale(0, 0)).toBeCloseTo(0.8);
    expect(dotScale(150, 0)).toBeCloseTo(1.1);
    expect(dotScale(0, 5)).toBeCloseTo(1.4);
    expect(dotScale(400, 12)).toBeCloseTo(2);
    expect(dotScale(300, 3)).toBeGreaterThan(dotScale(300, 2));
  });
});
