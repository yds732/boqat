import { describe, expect, it } from "vitest";
import { cubeMatrix, flattenMatrix, phaseAt, TIMINGS } from "./flattenMath";

describe("flatten animation", () => {
  it("runs hold, squash, travel, settle, then done", () => {
    expect(phaseAt(0).phase).toBe("hold");
    expect(phaseAt(TIMINGS.hold + 1).phase).toBe("squash");
    expect(phaseAt(TIMINGS.hold + TIMINGS.squash + 1).phase).toBe("travel");
    expect(phaseAt(TIMINGS.hold + TIMINGS.squash + TIMINGS.travel + 1).phase).toBe("settle");
    expect(phaseAt(10_000)).toEqual({ phase: "done", t: 1 });
    expect(phaseAt(TIMINGS.hold + TIMINGS.squash / 2).t).toBeCloseTo(0.5);
  });

  it("starts from the cube's view", () => {
    expect(flattenMatrix(0, -0.6, 0.4)).toEqual(cubeMatrix(-0.6, 0.4));
  });

  it("ends flat: the vertical axis collapses to nothing", () => {
    const m = flattenMatrix(1, -0.6, 0.4);
    expect(m[0][1]).toBeCloseTo(0);
    expect(m[1][1]).toBeCloseTo(0);
  });
});
