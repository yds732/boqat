import { describe, expect, it } from "vitest";
import { createProfanityCheck } from "./profanity";

describe("profanity check", () => {
  const isProfane = createProfanityCheck(["flibbertigibbet"]);

  it("flags common swear words", () => {
    expect(isProfane("this is shit")).toBe(true);
  });

  it("flags words from the custom list", () => {
    expect(isProfane("what a bellend")).toBe(true);
    expect(isProfane("total Flibbertigibbet")).toBe(true);
  });

  it("flags swear words disguised with numbers and symbols", () => {
    expect(isProfane("sh1t idea")).toBe(true);
    expect(isProfane("what an a$$")).toBe(true);
  });

  it("lets ordinary student ideas through", () => {
    for (const text of [
      "silent disco",
      "laundry room",
      "a punt",
      "your gran",
      "3am",
      "the UL",
      "Make Week 5 less miserable",
      "cocktail night in Scunthorpe",
      "free pizza at 5 lectures",
      "hello class of 2026",
    ]) {
      expect(isProfane(text), text).toBe(false);
    }
  });
});
