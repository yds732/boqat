// The left rail on every Idea Space page: the three stages (Explore, Organise,
// Wrap-up), the project, and the theme toggle. Icons plus labels, so the
// current stage never relies on colour alone.

import type { ReactNode } from "react";
import { useTheme, type ThemeChoice } from "./theme";
import "./stagebar.css";

export type Stage = "explore" | "organise" | "wrapup";

const STAGES: { id: Stage; label: string; sub: string; href: string; icon: ReactNode }[] = [
  {
    id: "explore",
    label: "Explore",
    sub: "3D",
    href: "/workspace.html",
    icon: (
      <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Zm0 0v9m0 0 8-4.5M12 12l-8-4.5" />
    ),
  },
  {
    id: "organise",
    label: "Organise",
    sub: "Map",
    href: "/workspace.html#map",
    icon: (
      <>
        <circle cx="12" cy="12" r="2.5" />
        <circle cx="5" cy="6" r="1.8" />
        <circle cx="19" cy="6" r="1.8" />
        <circle cx="5" cy="18" r="1.8" />
        <circle cx="19" cy="18" r="1.8" />
        <path d="M10 10.5 6.4 7.2M14 10.5l3.6-3.3M10 13.5l-3.6 3.3M14 13.5l3.6 3.3" />
      </>
    ),
  },
  {
    id: "wrapup",
    label: "Wrap-up",
    sub: "Doc",
    href: "/wrapup.html",
    icon: <path d="M7 3h7l4 4v14H7V3Zm7 0v4h4M10 12h6M10 16h6" />,
  },
];

const THEME_LABEL: Record<ThemeChoice, string> = { system: "System", light: "Light", dark: "Dark" };
const THEME_ICON: Record<ThemeChoice, string> = { system: "◐", light: "☀", dark: "☾" };

interface Props {
  stage: Stage;
  /** The project prompt, shown under Projects. */
  project?: string;
  /** Shown as a hint on stages that aren't useful yet, by stage. */
  hints?: Partial<Record<Stage, string>>;
  /** Extra content at the bottom of the rail, above the theme toggle. */
  children?: ReactNode;
}

export function StageBar({ stage, project, hints = {}, children }: Props) {
  const [theme, cycleTheme] = useTheme();
  return (
    <nav className="rail" aria-label="Stages">
      <a className="rail-brand" href="/workspace.html">
        <svg viewBox="0 0 32 24" aria-hidden="true">
          <path d="M2 22 11 6l5 8 4-6 10 14H2Z" />
        </svg>
        <span>Idea Space</span>
      </a>
      <ol className="rail-stages">
        {STAGES.map((s, n) => (
          <li key={s.id}>
            <a
              href={s.href}
              className={`rail-stage${s.id === stage ? " current" : ""}${hints[s.id] ? " waiting" : ""}`}
              aria-current={s.id === stage ? "page" : undefined}
              title={hints[s.id]}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {s.icon}
              </svg>
              <span className="rail-label">
                {s.label}
                <small>
                  {n + 1} · {s.sub}
                </small>
              </span>
            </a>
          </li>
        ))}
      </ol>
      {project ? (
        <div className="rail-project">
          <span className="rail-heading">Project</span>
          <span className="rail-project-name" title={project}>
            {project}
          </span>
        </div>
      ) : null}
      <div className="rail-foot">
        {children}
        <button type="button" className="rail-theme" onClick={cycleTheme} title="Switch between system, light and dark">
          <span aria-hidden="true">{THEME_ICON[theme]}</span> Theme: {THEME_LABEL[theme]}
        </button>
      </div>
    </nav>
  );
}
