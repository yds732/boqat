// Loads the content files: the wildcard deck, cached Wikipedia titles,
// challenges and demo-mode seed ideas. Any of them may be missing or empty.
//
// Expected shapes:
//   content/wildcards.json   ["a punt", "your gran", ...]
//   content/challenges.json  ["Make Week 5 less miserable", ...]
//   content/seed-ideas.json  [{ "nickname": "Sam", "ideas": ["...", "..."] }, ...]
//   data/wiki-cache.json     ["Lighthouse", ...]

import { readFileSync } from "node:fs";
import path from "node:path";

export interface Deck {
  wildcards: string[];
  wikipedia: string[];
}

export interface SeedPlayer {
  nickname: string;
  ideas: string[];
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Pulls a string out of a plain string or an object such as { title } or { text }. */
function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["text", "title", "idea", "challenge", "name"]) {
      if (typeof record[key] === "string") return (record[key] as string).trim();
    }
  }
  return "";
}

function readStrings(file: string): string[] {
  const json = readJson(file);
  return Array.isArray(json) ? json.map(asText).filter((s) => s.length > 0) : [];
}

export function loadDeck(contentDir: string, dataDir: string): Deck {
  return {
    wildcards: readStrings(path.join(contentDir, "wildcards.json")),
    wikipedia: readStrings(path.join(dataDir, "wiki-cache.json")),
  };
}

export function loadChallenges(contentDir: string): string[] {
  return readStrings(path.join(contentDir, "challenges.json"));
}

export function loadSeedPlayers(contentDir: string): SeedPlayer[] {
  const json = readJson(path.join(contentDir, "seed-ideas.json"));
  const rows: unknown[] = Array.isArray(json)
    ? json
    : Array.isArray((json as { players?: unknown[] } | null)?.players)
      ? (json as { players: unknown[] }).players
      : [];

  const byNickname = new Map<string, string[]>();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    const nickname = asText(record.nickname ?? record.player ?? record.author ?? record.name);
    if (!nickname) continue;
    const ideas = Array.isArray(record.ideas) ? record.ideas.map(asText) : [asText(record.text ?? record.idea)];
    const list = byNickname.get(nickname) ?? [];
    list.push(...ideas.filter((s) => s.length > 0));
    byNickname.set(nickname, list);
  }
  return [...byNickname].map(([nickname, ideas]) => ({ nickname, ideas })).filter((p) => p.ideas.length > 0);
}
