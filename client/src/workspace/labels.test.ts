import { describe, expect, it } from "vitest";
import { TITLE_RADIUS, labelAlpha, shortTitle, titleBudget } from "./labels";

describe("labelAlpha", () => {
  const point = { x: 100, y: 100 };

  it("shows every title in See all", () => {
    expect(labelAlpha("all", point, null, false)).toBe(1);
    expect(labelAlpha("all", point, { x: 900, y: 900 }, false)).toBe(1);
  });

  it("hides titles in See less when the mouse is away or off the canvas", () => {
    expect(labelAlpha("less", point, null, false)).toBe(0);
    expect(labelAlpha("less", point, { x: 100 + TITLE_RADIUS + 1, y: 100 }, false)).toBe(0);
  });

  it("shows titles fully near the mouse and fades them at the edge of the radius", () => {
    expect(labelAlpha("less", point, { x: 110, y: 100 }, false)).toBe(1);
    const edge = labelAlpha("less", point, { x: 100 + TITLE_RADIUS * 0.9, y: 100 }, false);
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(1);
  });

  it("always shows pinned titles (selected, hovered or in the blend tray)", () => {
    expect(labelAlpha("less", point, null, true)).toBe(1);
  });
});

describe("shortTitle", () => {
  it("keeps short titles and cuts long ones with an ellipsis", () => {
    expect(shortTitle("Laundry Rave")).toBe("Laundry Rave");
    const long = shortTitle("A very long idea title that goes on and on");
    expect(long.length).toBe(28);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("titleBudget", () => {
  it("shows about one title per 200 x 200 px, and never fewer than 5", () => {
    expect(titleBudget(800, 600)).toBe(12);
    expect(titleBudget(1600, 1000)).toBe(40);
    expect(titleBudget(300, 200)).toBe(5);
  });
});
