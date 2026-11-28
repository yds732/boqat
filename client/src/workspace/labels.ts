// Idea titles on the canvas. "See all" shows every title; "See less" shows only
// the titles near the mouse, so a crowded space stays readable. Each title sits
// in a faint box that hides the lines behind it.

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

/** Draws `text` at (x, y) (left, baseline) inside a faint rounded box. Set the font first. */
export function drawBoxedLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  textRgb: string,
  alpha: number,
) {
  const padX = 5;
  const width = ctx.measureText(text).width + padX * 2;
  const height = 18;
  const left = x - padX;
  const top = y - 13;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, 5);
  ctx.fillStyle = `rgba(14, 17, 22, ${0.72 * alpha})`;
  ctx.fill();
  ctx.strokeStyle = `rgba(148, 160, 178, ${0.22 * alpha})`;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.textAlign = "left";
  ctx.fillStyle = `rgba(${textRgb}, ${alpha})`;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** The faint ring around the mouse that shows the See less radius. */
export function drawRadius(ctx: CanvasRenderingContext2D, mouse: { x: number; y: number }) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(mouse.x, mouse.y, TITLE_RADIUS, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(122, 162, 255, 0.035)";
  ctx.fill();
  ctx.setLineDash([4, 6]);
  ctx.strokeStyle = "rgba(122, 162, 255, 0.22)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}
