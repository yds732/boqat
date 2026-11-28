import { describe, expect, it } from "vitest";
import { parseScores } from "./placer";

describe("parseScores", () => {
  it("reads the scores out of a JSON reply, even with text around it", () => {
    const reply = 'Here you go:\n{"scores": {"i1": [1, -2.5, 3], "i2": [0, 0, 0]}}\nDone.';
    expect(parseScores(reply, ["i1", "i2"], 3)).toEqual({ i1: [1, -2.5, 3], i2: [0, 0, 0] });
  });

  it("drops ideas it wasn't asked about and scores of the wrong length", () => {
    const reply = '{"scores": {"i1": [1, 2], "i9": [1, 2, 3], "i2": [1, 2, 3]}}';
    expect(parseScores(reply, ["i1", "i2"], 3)).toEqual({ i2: [1, 2, 3] });
  });

  it("returns null for a reply with no usable JSON", () => {
    expect(parseScores("sorry", ["i1"], 3)).toBeNull();
    expect(parseScores('{"scores": {"i1": ["a", 2, 3]}}', ["i1"], 3)).toBeNull();
  });
});
