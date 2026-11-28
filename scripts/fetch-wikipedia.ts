// Caches 50 random Wikipedia titles into data/wiki-cache.json, for use as
// wildcard ingredients with no internet on the day. Owner: Agent D.
//
// Run with: npx tsx scripts/fetch-wikipedia.ts [count]
//
// Skips titles over 40 characters, disambiguation pages, lists, years, people
// (anything Wikipedia describes as a person) and anything that matches the
// unsuitable-topic list below, so every title is fine for a public room.
// Keeps any titles already cached and tops up to the target count.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ENDPOINT = "https://en.wikipedia.org/api/rest_v1/page/random/summary";
const MAX_TITLE_LENGTH = 40;
const MAX_ATTEMPTS_PER_TITLE = 20;
const REQUEST_TIMEOUT_MS = 10_000;
const USER_AGENT = "IdeaColliderHackathon/1.0 (student hackathon project)";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_FILE = path.join(ROOT, "data", "wiki-cache.json");

// Whole words (plurals included) that make a title or its description
// unsuitable for a public event.
const BLOCKED_WORDS = [
  "abuse", "accident", "assassination", "attack", "battle", "bomb", "cancer",
  "crash", "crime", "dead", "death", "died", "disaster", "disease", "drug",
  "execution", "explosion", "genocide", "gun", "holocaust", "killed", "killing",
  "massacre", "militant", "murder", "nazi", "porn", "prison", "rape", "sex",
  "shooting", "slave", "slavery", "suicide", "torture", "violence", "war",
  "weapon",
  // Politics and real people are risky as jokes, so leave them out too.
  "election", "politician", "minister", "president", "senator",
];

// Word starts that catch a whole family of words ("terrorist", "religious").
const BLOCKED_STEMS = ["casualt", "crimin", "extremis", "fascis", "religio", "terror", "sexual"];

const BLOCKED_PATTERN = new RegExp(
  `\\b(?:(?:${BLOCKED_WORDS.join("|")})s?\\b|${BLOCKED_STEMS.join("|")})`,
  "i",
);

// Descriptions that mean the page is about a person or something too obscure
// to make a good ingredient.
const BLOCKED_DESCRIPTIONS = [
  /\b(born|died)\b/i,
  /\b(1[0-9]{3}|20[0-9]{2})\s*[–-]\s*(1[0-9]{3}|20[0-9]{2})\b/, // life dates
  /\b(actor|actress|singer|footballer|cricketer|player|athlete|politician|writer|author|poet|painter|musician|rapper|businessman|businesswoman|journalist|priest|bishop|coach|wrestler|boxer|model|scientist|professor)\b/i,
  /\b(species of|genus of|family of)\b.*\b(moth|beetle|snail|fly|wasp|fungus|bacteri)/i,
  /\b(village|commune|municipality|parish|census|unincorporated)\b/i,
  /\b(album|single|song|episode|season|film|television series)\b/i,
];

interface Summary {
  title?: string;
  type?: string;
  description?: string;
  extract?: string;
}

function containsBlockedWord(text: string): boolean {
  return BLOCKED_PATTERN.test(text);
}

export function isSuitable(summary: Summary): boolean {
  const title = summary.title?.trim() ?? "";
  if (!title || title.length > MAX_TITLE_LENGTH) return false;
  if (summary.type && summary.type !== "standard") return false; // disambiguation etc.
  if (/^list of\b/i.test(title)) return false;
  if (/\d{3,}/.test(title)) return false; // years, route numbers, catalogue codes
  if (/[()]/.test(title)) return false; // "Foo (band)" style qualifiers
  const description = summary.description ?? "";
  const extract = (summary.extract ?? "").slice(0, 300);
  if (containsBlockedWord(`${title} ${description} ${extract}`)) return false;
  if (BLOCKED_DESCRIPTIONS.some((pattern) => pattern.test(description))) return false;
  return true;
}

async function fetchRandomSummary(): Promise<Summary | null> {
  try {
    const response = await fetch(ENDPOINT, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return (await response.json()) as Summary;
  } catch {
    return null;
  }
}

function readExisting(): string[] {
  try {
    const json: unknown = JSON.parse(readFileSync(OUT_FILE, "utf8"));
    return Array.isArray(json) ? json.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const target = Number.parseInt(process.argv[2] ?? "50", 10) || 50;
  const titles = new Set(readExisting().slice(0, target));
  const startCount = titles.size;
  const maxAttempts = (target - startCount) * MAX_ATTEMPTS_PER_TITLE;
  let attempts = 0;
  let failures = 0;

  while (titles.size < target && attempts < maxAttempts) {
    attempts += 1;
    const summary = await fetchRandomSummary();
    if (!summary) {
      failures += 1;
      if (failures >= 10 && titles.size === startCount) break; // probably offline
      continue;
    }
    if (isSuitable(summary)) titles.add(summary.title!.trim());
  }

  mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  writeFileSync(OUT_FILE, `${JSON.stringify([...titles], null, 2)}\n`);

  const added = titles.size - startCount;
  console.log(`Wrote ${titles.size} titles to ${OUT_FILE} (${added} new, ${attempts} requests).`);
  if (titles.size < target) {
    console.error(`Only ${titles.size} of ${target} titles. Check the internet connection and run again.`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
