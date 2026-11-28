// Page settings: the theme (light, dark, or match the system) and how idea
// titles show. Kept per browser. Small and self-contained so other pages (the
// 2D map, the wrap-up) can reuse the hook and the menu.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { TitleMode } from "./labels";

export type ThemeChoice = "system" | "light" | "dark";
export type Theme = "light" | "dark";

export interface Settings {
  theme: ThemeChoice;
  titles: TitleMode;
}

const STORAGE_KEY = "idea-space-settings";
const DEFAULTS: Settings = { theme: "system", titles: "less" };

function load(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const saved = raw ? (JSON.parse(raw) as Partial<Settings>) : {};
    return {
      theme: saved.theme === "light" || saved.theme === "dark" || saved.theme === "system" ? saved.theme : DEFAULTS.theme,
      titles: saved.titles === "all" || saved.titles === "less" ? saved.titles : DEFAULTS.titles,
    };
  } catch {
    return DEFAULTS;
  }
}

const systemTheme = (): Theme =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";

/** The settings, a setter that saves them, and the theme actually in use. Sets data-theme on <html>. */
export function useSettings(): [Settings, (change: Partial<Settings>) => void, Theme] {
  const [settings, setSettings] = useState<Settings>(load);
  const [system, setSystem] = useState<Theme>(systemTheme);

  useEffect(() => {
    const query = window.matchMedia?.("(prefers-color-scheme: light)");
    if (!query) return;
    const onChange = () => setSystem(query.matches ? "light" : "dark");
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const theme: Theme = settings.theme === "system" ? system : settings.theme;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  const update = (change: Partial<Settings>) =>
    setSettings((s) => {
      const next = { ...s, ...change };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Private browsing: the settings last until the page closes.
      }
      return next;
    });

  return [settings, update, theme];
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div className="settings-row">
      <span className="settings-label">{label}</span>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} role="radio" aria-checked={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A gear button that opens the settings. `children` adds page-specific rows. */
export function SettingsMenu({
  settings,
  onChange,
  children,
}: {
  settings: Settings;
  onChange: (change: Partial<Settings>) => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="settings" ref={root}>
      <button className={`settings-button ${open ? "on" : ""}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
        </svg>
        Settings
      </button>
      {open && (
        <div className="settings-panel" role="dialog" aria-label="Settings">
          <Choice
            label="Idea titles"
            value={settings.titles}
            options={[
              { value: "less", label: "See less" },
              { value: "all", label: "See all" },
            ]}
            onChange={(titles) => onChange({ titles })}
          />
          <p className="settings-hint">
            {settings.titles === "less" ? "Only titles near the mouse show, plus selected ideas." : "Every idea shows its title."}
          </p>
          <Choice
            label="Theme"
            value={settings.theme}
            options={[
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
              { value: "system", label: "System" },
            ]}
            onChange={(theme) => onChange({ theme })}
          />
          {children}
        </div>
      )}
    </div>
  );
}
