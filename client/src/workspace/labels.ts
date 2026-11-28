// Idea titles on the canvas. "See all" shows every title that has room; "See less"
// shows only the titles near the mouse, so a crowded space stays readable.

export type TitleMode = "less" | "all";

/** How far from the mouse, in pixels, titles show in See less. */
export const TITLE_RADIUS = 110;
/** Titles fade out over the outer part of the radius instead of popping. */
const FADE_START = 0.7;
const MAX_CHARS = 28;

/**
 * How visible a title is, from 0 (hidden) to 1. `pinned` titles (selected,
 * hovered, or in the blend tray) always show.
 */
export function labelAlpha(
  mode: TitleMode,
  point: { x: number; y: number },
  mouse: { x: number; y: number } | null,
  pinned: boolean,
): number {
  if (mode === "all" || pinned) return 1;
  if (!mouse) return 0;
  const t = Math.hypot(point.x - mouse.x, point.y - mouse.y) / TITLE_RADIUS;
  if (t >= 1) return 0;
  if (t <= FADE_START) return 1;
  return (1 - t) / (1 - FADE_START);
}

export function shortTitle(title: string): string {
  return title.length > MAX_CHARS ? `${title.slice(0, MAX_CHARS - 1)}…` : title;
}

/**
 * Draws `text` at (x, y) (left, baseline), with no box: a thin outline in the
 * background colour keeps it readable where it crosses lines. Set the font first.
 */
export function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  textRgb: string,
  alpha: number,
  theme: "light" | "dark" = "dark",
) {
  ctx.save();
  ctx.textAlign = "left";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = theme === "light" ? `rgba(255, 255, 255, ${0.9 * alpha})` : `rgba(10, 12, 15, ${0.9 * alpha})`;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = `rgba(${textRgb}, ${alpha})`;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/**
 * How many titles (beyond the selected or hovered ones) a canvas of this size shows
 * at once: roughly one per 200 x 200 px, and never fewer than 5.
 */
export function titleBudget(width: number, height: number): number {
  return Math.max(5, Math.floor((width * height) / 40000));
}
