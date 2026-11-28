import { describe, expect, it } from "vitest";
import { dotScale } from "./Space";

describe("dot size", () => {
  it("grows with the description and the number of links, within 0.6x to 2.6x", () => {
    expect(dotScale(0, 0)).toBeCloseTo(0.6);
    expect(dotScale(150, 0)).toBeCloseTo(1.1);
    expect(dotScale(0, 5)).toBeCloseTo(1.6);
    expect(dotScale(400, 12)).toBeCloseTo(2.6);
    expect(dotScale(300, 3)).toBeGreaterThan(dotScale(300, 2));
  });
});
