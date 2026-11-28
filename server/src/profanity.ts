// Profanity filter for ideas, nicknames and AI lines: the bad-words list plus
// our own additions (CLAUDE.md section 5).

import { Filter } from "bad-words";

/** UK slang the default list misses. Add to this if something slips through on the day. */
const CUSTOM_WORDS = [
  "bellend",
  "tosser",
  "knobhead",
  "nobhead",
  "gobshite",
  "minger",
  "slag",
  "nonce",
  "pillock",
  "twat",
  "wankstain",
];

const LOOKALIKES: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  $: "s",
  "!": "i",
};

/** Turns "sh1t" into "shit" so simple disguises don't get through. */
function undisguise(text: string): string {
  return text.replace(/[013457@$!]/g, (ch) => LOOKALIKES[ch] ?? ch);
}

export type ProfanityCheck = (text: string) => boolean;

export function createProfanityCheck(extraWords: string[] = []): ProfanityCheck {
  const filter = new Filter();
  filter.addWords(...CUSTOM_WORDS, ...extraWords.map((w) => w.toLowerCase()));
  return (text) => filter.isProfane(text) || filter.isProfane(undisguise(text));
}
