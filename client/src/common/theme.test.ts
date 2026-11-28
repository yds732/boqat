import { describe, expect, it } from "vitest";
import { loadTheme, nextTheme } from "./theme";

describe("theme", () => {
  it("cycles System → Light → Dark → System", () => {
    expect(nextTheme("system")).toBe("light");
    expect(nextTheme("light")).toBe("dark");
    expect(nextTheme("dark")).toBe("system");
  });

  it("loads a saved choice, and falls back to system when storage is empty, odd or broken", () => {
    expect(loadTheme(() => "dark")).toBe("dark");
    expect(loadTheme(() => null)).toBe("system");
    expect(loadTheme(() => "purple")).toBe("system");
    expect(
      loadTheme(() => {
        throw new Error("blocked");
      }),
    ).toBe("system");
  });
});
