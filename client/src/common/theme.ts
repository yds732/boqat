// Light and dark mode for every Idea Space page. The default follows the
// system; the toggle in the stage rail overrides it (System → Light → Dark),
// remembered per browser. Pages use only the tokens in theme.css; canvases
// read them with readTokens() and redraw on onThemeChange().

import { useEffect, useState } from "react";

export type ThemeChoice = "system" | "light" | "dark";
export type Theme = "light" | "dark";

const KEY = "idea-space-theme";
const EVENT = "idea-space-theme";
const CHOICES: ThemeChoice[] = ["system", "light", "dark"];

export const nextTheme = (c: ThemeChoice): ThemeChoice => CHOICES[(CHOICES.indexOf(c) + 1) % CHOICES.length];

/** The saved choice, or "system" when there is none or storage is blocked. */
export function loadTheme(read: () => string | null = () => localStorage.getItem(KEY)): ThemeChoice {
  try {
    const saved = read();
    return CHOICES.includes(saved as ThemeChoice) ? (saved as ThemeChoice) : "system";
  } catch {
    return "system";
  }
}

const systemQuery = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null);

/** What the page actually shows. */
export function resolvedTheme(choice: ThemeChoice = loadTheme()): Theme {
  if (choice !== "system") return choice;
  return systemQuery()?.matches ? "light" : "dark";
}

/** Sets the page's theme now, and saves the choice. */
export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", choice);
  try {
    if (choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Storage blocked: the choice lasts until the page closes.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Calls fn whenever the theme changes, from the toggle or the system. Returns an unsubscribe. */
export function onThemeChange(fn: (theme: Theme) => void): () => void {
  const run = () => fn(resolvedTheme(document.documentElement.getAttribute("data-theme") as ThemeChoice | null ?? "system"));
  const media = systemQuery();
  window.addEventListener(EVENT, run);
  media?.addEventListener("change", run);
  return () => {
    window.removeEventListener(EVENT, run);
    media?.removeEventListener("change", run);
  };
}

/** Reads colour tokens (for example "--text") from the page, for canvases. */
export function readTokens<K extends string>(names: K[]): Record<K, string> {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(names.map((n) => [n, style.getPropertyValue(n).trim()])) as Record<K, string>;
}

/** "#12805a" or "rgb(18, 128, 90)" → "18, 128, 90", for rgba() with an alpha. */
export function toRgb(colour: string): string {
  const hex = colour.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  }
  const rgb = colour.match(/rgba?\(([^)]+)\)/);
  return rgb ? rgb[1].split(",").slice(0, 3).map((s) => s.trim()).join(", ") : "128, 128, 128";
}

/** The current choice and a function that moves to the next one. */
export function useTheme(): [ThemeChoice, () => void] {
  const [choice, setChoice] = useState<ThemeChoice>(() => loadTheme());
  useEffect(() => applyTheme(choice), [choice]);
  return [choice, () => setChoice((c) => nextTheme(c))];
}

/** Call once before the first render, so the page never flashes the wrong theme. */
export function initTheme(): void {
  const choice = loadTheme();
  if (choice !== "system") document.documentElement.setAttribute("data-theme", choice);
}
