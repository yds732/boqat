import { describe, expect, it } from "vitest";
import { takeHomeUrl } from "./links";

describe("takeHomeUrl", () => {
  it("points at /s/<sessionId> on the join host when the session id is known", () => {
    expect(takeHomeUrl("http://10.0.0.2:3000/phone.html", "abc123")).toBe("http://10.0.0.2:3000/s/abc123");
  });
  it("falls back to the join URL when the session id is unknown", () => {
    expect(takeHomeUrl("http://10.0.0.2:3000/phone.html", undefined)).toBe("http://10.0.0.2:3000/phone.html");
  });
  it("survives a join URL that isn't a full URL", () => {
    expect(takeHomeUrl("", "abc")).toBe("/s/abc");
  });
});
