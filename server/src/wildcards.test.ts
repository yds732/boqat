import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadChallenges, loadDeck, loadSeedPlayers } from "./wildcards";

let root: string;
let content: string;
let data: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "collider-content-"));
  content = path.join(root, "content");
  data = path.join(root, "data");
  mkdirSync(content);
  mkdirSync(data);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const write = (dir: string, name: string, value: unknown) =>
  writeFileSync(path.join(dir, name), JSON.stringify(value));

describe("loadDeck", () => {
  it("returns empty lists when both files are missing", () => {
    expect(loadDeck(content, data)).toEqual({ wildcards: [], wikipedia: [] });
  });

  it("reads the wildcard deck and the Wikipedia cache", () => {
    write(content, "wildcards.json", ["a punt", "  your gran ", ""]);
    write(data, "wiki-cache.json", ["Lighthouse", { title: "Tea" }]);
    expect(loadDeck(content, data)).toEqual({ wildcards: ["a punt", "your gran"], wikipedia: ["Lighthouse", "Tea"] });
  });

  it("returns an empty list for a file that isn't valid JSON", () => {
    writeFileSync(path.join(content, "wildcards.json"), "oops");
    expect(loadDeck(content, data).wildcards).toEqual([]);
  });
});

describe("loadChallenges", () => {
  it("reads the list of challenges", () => {
    write(content, "challenges.json", ["Make Week 5 less miserable"]);
    expect(loadChallenges(content)).toEqual(["Make Week 5 less miserable"]);
  });
});

describe("loadSeedPlayers", () => {
  it("reads players that each carry a list of ideas", () => {
    write(content, "seed-ideas.json", [{ nickname: "Sam", ideas: ["nap pods", "soup van"] }]);
    expect(loadSeedPlayers(content)).toEqual([{ nickname: "Sam", ideas: ["nap pods", "soup van"] }]);
  });

  it("groups a flat list of ideas by nickname", () => {
    write(content, "seed-ideas.json", [
      { nickname: "Sam", text: "nap pods" },
      { nickname: "Jo", text: "soup van" },
      { nickname: "Sam", text: "quiet hour" },
    ]);
    expect(loadSeedPlayers(content)).toEqual([
      { nickname: "Sam", ideas: ["nap pods", "quiet hour"] },
      { nickname: "Jo", ideas: ["soup van"] },
    ]);
  });

  it("returns no players when the file is missing", () => {
    expect(loadSeedPlayers(content)).toEqual([]);
  });
});
