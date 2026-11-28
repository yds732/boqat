import { describe, expect, it } from "vitest";
import { keyToAction } from "./keys";

const press = (key: string, extra: Partial<Parameters<typeof keyToAction>[0]> = {}) =>
  keyToAction({ key, ctrlKey: false, metaKey: false, altKey: false, repeat: false, ...extra });

describe("host keys", () => {
  it("maps every host key from section 4", () => {
    expect(press(" ")).toBe("collide");
    expect(press("n")).toBe("next");
    expect(press("k")).toBe("keep");
    expect(press("x")).toBe("bin");
    expect(press("f")).toBe("final");
    expect(press("r")).toBe("reset");
    expect(press("d")).toBe("demo");
    expect(press("w")).toBe("wildcards");
    expect(press("m")).toBe("mute");
  });

  it("ignores case", () => {
    expect(press("N")).toBe("next");
    expect(press("X")).toBe("bin");
  });

  it("ignores keys held with a modifier, so Ctrl+R still reloads", () => {
    expect(press("r", { ctrlKey: true })).toBeNull();
    expect(press("r", { metaKey: true })).toBeNull();
    expect(press("d", { altKey: true })).toBeNull();
  });

  it("ignores auto-repeat so holding Space fires one collision", () => {
    expect(press(" ", { repeat: true })).toBeNull();
  });

  it("ignores other keys", () => {
    expect(press("q")).toBeNull();
    expect(press("Enter")).toBeNull();
  });
});
