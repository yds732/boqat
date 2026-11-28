// The 3D idea space, drawn by hand on a canvas: no 3D library. Drag to rotate,
// scroll to zoom. In 2D view the camera looks straight down the third axis,
// and anything further away is drawn more faintly, so depth still reads.
// Double-click or right-click a point to pick it up; it follows the mouse in
// the plane of the screen until you click again (Esc puts it back).

import { useEffect, useRef, useState } from "react";
import { AXIS_RANGE, type Vec3, type WsIdea } from "@idea-collider/shared/workspace";
import { drawLabel, labelAlpha, shortTitle, titleBudget, type TitleMode } from "./labels";
import type { Theme } from "./settings";

export type ViewMode = "3d" | "2d";

interface Props {
  axes: string[];
  ideas: WsIdea[];
  mode: ViewMode;
  /** "less" shows only the titles near the mouse; "all" shows every title. */
  titles: TitleMode;
  /** The page theme, so the canvas draws in matching colours. */
  theme: Theme;
  selectedIds: string[];
  /** When set, everything outside it is greyed out (an idea and what inspired it). */
  focus: Set<string> | null;
  /** Ideas being weighed for a blend: drawn as numbered rings with a preview of where it lands. */
  tray: Array<{ id: string; weight: number }>;
  /** `add` is true for shift-, cmd- or ctrl-click, which adds to or removes from the selection. */
  onSelect: (id: string | null, add: boolean) => void;
  onHover: (hover: { id: string; x: number; y: number } | null) => void;
  /** A point being dragged by hand: sent while it moves, and once more when it's put down. Null puts it back where it was placed. */
  onPlace: (id: string, position: Vec3 | null) => void;
}

/** How often a dragged point's position is sent to everyone else. */
const PLACE_EVERY_MS = 60;

/**
 * A dot grows with how much is written about the idea and how connected it is:
 * from 0.6x for a bare title with no links to 2.6x for a full description and 5+ links.
 */
export function dotScale(detailsLength: number, links: number): number {
  return 0.6 + Math.min(1, detailsLength / 300) + Math.min(1, links / 5);
}

/** In the one-priority view, titles slant at 45 degrees; two this close (in px) would overlap. */
const SLANT_SPACING = 26;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Opacity for anything greyed out by the focus view. */
const DIMMED = 0.1;
/** Opacity for ideas outside a selection of two or more: faint, but still readable. */
const UNSELECTED = 0.2;

interface Projected {
  x: number;
  y: number;
  /** -1 (far) .. 1 (near) */
  depth: number;
  /** Perspective factor at this point (1 in 2D). */
  f: number;
}

const DEFAULT_YAW = -0.62;
const DEFAULT_PITCH = 0.38;
const CAMERA = 3.4;

const PALETTES = {
  dark: {
  grid: "148, 160, 178",
  axis: "196, 205, 218",
  text: "222, 228, 236",
  muted: "128, 139, 155",
  original: "236, 240, 245",
  iteration: "122, 162, 255",
  edge: "122, 162, 255",
  blend: "255, 177, 79",
  final: "255, 214, 102",
  },
  light: {
    grid: "96, 106, 122",
    axis: "70, 80, 96",
    text: "28, 34, 44",
    muted: "104, 112, 126",
    original: "44, 50, 62",
    iteration: "46, 98, 230",
    edge: "46, 98, 230",
    blend: "214, 122, 10",
    final: "196, 146, 0",
  },
};

/** Depth from -1 (far) to 1 (near) becomes an opacity. */
const fade = (depth: number) => 0.16 + 0.84 * Math.min(1, Math.max(0, (depth + 1) / 2));

export function Space({ axes, ideas, mode, titles, theme, selectedIds, focus, tray, onSelect, onHover, onPlace }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const props = useRef({ axes, ideas, mode, titles, theme, selectedIds, focus, tray, onSelect, onHover, onPlace });
  props.current = { axes, ideas, mode, titles, theme, selectedIds, focus, tray, onSelect, onHover, onPlace };
  /** The title of the point being dragged, for the hint under the canvas. */
  const [grabbing, setGrabbing] = useState<string | null>(null);

  const view = useRef({
    yaw: DEFAULT_YAW,
    pitch: DEFAULT_PITCH,
    zoom: 1,
    /** Shown positions ease towards the real ones. */
    shown: new Map<string, { pos: Vec3; born: number }>(),
    projected: new Map<string, { x: number; y: number; r: number; f: number }>(),
    hoverId: null as string | null,
    /** The mouse in canvas pixels, or null when it is off the canvas or dragging. */
    mouse: null as { x: number; y: number } | null,
    drag: null as { x: number; y: number; yaw: number; pitch: number; moved: boolean } | null,
    /** A point picked up by double- or right-click, following the mouse. */
    grab: null as { id: string; pos: Vec3; original: Vec3; wasManual: boolean; sentAt: number } | null,
    /** Where a dropped point was put, held until the server's copy catches up. */
    pinned: null as { id: string; pos: Vec3; until: number } | null,
    /** This frame's camera, so pointer handlers can turn screen movement into world movement. */
    cam: { cosY: 1, sinY: 0, cosP: 1, sinP: 0, scale: 1, extent: 1 },
  });

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    let frame = 0;
    let width = 0;
    let height = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const draw = (now: number) => {
      const v = view.current;
      const { axes, ideas, mode, titles, theme, selectedIds, focus, tray } = props.current;
      const COLORS = PALETTES[theme];
      // With two or more ideas selected, the rest grey out until you hover over one.
      const picking = focus === null && selectedIds.length >= 2;
      const lit = (id: string) => {
        if (focus !== null) return focus.has(id) ? 1 : DIMMED;
        if (picking) return selectedIds.includes(id) || id === v.hoverId ? 1 : UNSELECTED;
        return 1;
      };

      // Ease the camera into place for the 2D view.
      const targetYaw = mode === "2d" ? 0 : v.yaw;
      const targetPitch = mode === "2d" ? 0 : v.pitch;
      if (mode === "2d") {
        v.yaw += (targetYaw - v.yaw) * 0.18;
        v.pitch += (targetPitch - v.pitch) * 0.18;
      }

      // Ease ideas to their positions.
      const placed = ideas.filter((i) => i.position);
      if (v.pinned) {
        const server = ideas.find((i) => i.id === v.pinned!.id)?.position;
        const caughtUp = server && server.every((c, k) => Math.abs(c - v.pinned!.pos[k]) < 0.05);
        if (caughtUp || now > v.pinned.until) v.pinned = null;
      }
      for (const idea of placed) {
        // A point in your hand (or just put down) sits exactly where you put it.
        const held = v.grab?.id === idea.id ? v.grab.pos : v.pinned?.id === idea.id ? v.pinned.pos : null;
        const target = held ?? idea.position!;
        const entry = v.shown.get(idea.id);
        if (!entry) {
          v.shown.set(idea.id, { pos: [...target] as Vec3, born: now });
        } else if (held) {
          entry.pos = [...held] as Vec3;
        } else {
          for (let k = 0; k < 3; k++) entry.pos[k] += (target[k] - entry.pos[k]) * 0.12;
        }
      }
      for (const id of [...v.shown.keys()]) if (!placed.some((i) => i.id === id)) v.shown.delete(id);

      // Positions never leave the -10..10 cube, so the view frames the cube itself:
      // the scale, and with it how far you can zoom, doesn't depend on the ideas.
      const extent = AXIS_RANGE * 1.08;

      const scale = (Math.min(width, height) / 2) * 0.5 * v.zoom;
      const cx = width / 2;
      const cy = height / 2 + 6;
      const cosY = Math.cos(v.yaw);
      const sinY = Math.sin(v.yaw);
      const cosP = Math.cos(v.pitch);
      const sinP = Math.sin(v.pitch);
      const perspective = mode === "3d";
      v.cam = { cosY, sinY, cosP, sinP, scale, extent };

      const project = (p: Vec3): Projected => {
        const x = p[0] / extent;
        const y = p[1] / extent;
        const z = p[2] / extent;
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        const y2 = y * cosP - z1 * sinP;
        const z2 = y * sinP + z1 * cosP;
        const f = perspective ? CAMERA / (CAMERA - z2) : 1;
        return { x: cx + x1 * f * scale, y: cy - y2 * f * scale, depth: Math.max(-1, Math.min(1, z2 / 1.2)), f };
      };

      const line = (a: Vec3, b: Vec3, rgb: string, alpha: number, segments = 1) => {
        // Split long lines so each part fades with its own depth.
        for (let s = 0; s < segments; s++) {
          const t0 = s / segments;
          const t1 = (s + 1) / segments;
          const p0 = project([a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0, a[2] + (b[2] - a[2]) * t0]);
          const p1 = project([a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1, a[2] + (b[2] - a[2]) * t1]);
          ctx.strokeStyle = `rgba(${rgb}, ${alpha * fade((p0.depth + p1.depth) / 2)})`;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
      };

      ctx.clearRect(0, 0, width, height);
      ctx.lineWidth = 1;
      ctx.lineCap = "round";

      // With a single priority there's only a line: no cube, grid or other axes.
      const oneAxis = axes.length === 1;

      // Cube at -10..10 and a light grid on its back walls.
      const R = AXIS_RANGE;
      const corners: Vec3[] = [];
      if (!oneAxis) {
        for (const x of [-R, R]) for (const y of [-R, R]) for (const z of [-R, R]) corners.push([x, y, z]);
        for (let i = 0; i < corners.length; i++) {
          for (let j = i + 1; j < corners.length; j++) {
            const diff = corners[i].filter((c, k) => c !== corners[j][k]).length;
            if (diff === 1) line(corners[i], corners[j], COLORS.grid, 0.32, 6);
          }
        }
        for (const t of [-R / 2, 0, R / 2]) {
          line([-R, t, -R], [R, t, -R], COLORS.grid, 0.09, 4);
          line([t, -R, -R], [t, R, -R], COLORS.grid, 0.09, 4);
          line([-R, -R, t], [R, -R, t], COLORS.grid, 0.09, 4);
          line([t, -R, -R], [t, -R, R], COLORS.grid, 0.09, 4);
        }
      } else {
        // Small ticks every 5 along the one axis.
        for (const t of [-R / 2, 0, R / 2]) {
          const at = project([t, 0, 0]);
          ctx.strokeStyle = `rgba(${COLORS.grid}, 0.5)`;
          ctx.beginPath();
          ctx.moveTo(at.x, at.y - 4);
          ctx.lineTo(at.x, at.y + 4);
          ctx.stroke();
        }
      }

      /** Space already used by text, so idea labels can keep clear of it (axis names first). */
      const taken: Box[] = [];

      // The three axes through the centre, with labels at the positive end.
      ctx.font = "500 11px ui-sans-serif, -apple-system, 'Inter', 'Segoe UI', sans-serif";
      for (let k = 0; k < 3; k++) {
        const a: Vec3 = [0, 0, 0];
        const b: Vec3 = [0, 0, 0];
        a[k] = -R;
        b[k] = R;
        const used = k < axes.length;
        if (oneAxis && !used) continue;
        line(a, b, COLORS.axis, used ? 0.75 : 0.22, 8);
        // In 2D the third axis points at you, so its labels would pile up in the middle.
        if (mode === "2d" && k === 2) continue;
        const end: Vec3 = [0, 0, 0];
        end[k] = R * 1.1;
        const label = project(end);
        ctx.fillStyle = `rgba(${COLORS.text}, ${(used ? 0.95 : 0.35) * fade(label.depth)})`;
        ctx.textAlign = "center";
        const axisText = used ? axes[k].toUpperCase() : `AXIS ${k + 1}`;
        ctx.fillText(axisText, label.x, label.y);
        if (used) {
          const w = ctx.measureText(axisText).width;
          taken.push({ x: label.x - w / 2, y: label.y - 11, w, h: 14 });
        }
        const neg: Vec3 = [0, 0, 0];
        neg[k] = -R * 1.1;
        const negLabel = project(neg);
        ctx.fillStyle = `rgba(${COLORS.muted}, ${0.8 * fade(negLabel.depth)})`;
        ctx.fillText(used ? "−10" : "", negLabel.x, negLabel.y);
        const posTick: Vec3 = [0, 0, 0];
        posTick[k] = R;
        const tick = project(posTick);
        if (used) {
          ctx.fillStyle = `rgba(${COLORS.muted}, ${0.8 * fade(tick.depth)})`;
          ctx.fillText("10", tick.x + 10, tick.y - 6);
        }
      }

      // Links, as arrows from an idea to the one it inspired. The more an idea is
      // connected, the more solid its lines.
      const links: Array<{ from: string; to: string }> = [];
      for (const idea of placed) {
        for (const parentId of idea.parentIds) {
          // A blend's sources get their own weighted arrows below.
          if (idea.blend?.sources.some((s) => s.ideaId === parentId)) continue;
          if (v.shown.has(parentId)) links.push({ from: parentId, to: idea.id });
        }
      }
      const degree = new Map<string, number>();
      for (const { from, to } of links) {
        degree.set(from, (degree.get(from) ?? 0) + 1);
        degree.set(to, (degree.get(to) ?? 0) + 1);
      }
      for (const { from, to } of links) {
        const a = v.shown.get(from)!.pos;
        const b = v.shown.get(to)!.pos;
        const count = (degree.get(from) ?? 0) + (degree.get(to) ?? 0);
        const strength = Math.min(1, 0.4 + 0.12 * (count - 2)) * Math.min(lit(from), lit(to));
        line(a, b, COLORS.edge, strength, 10);

        // The arrowhead sits just outside the point it points at.
        const pa = project(a);
        const pb = project(b);
        const dx = pb.x - pa.x;
        const dy = pb.y - pa.y;
        const len = Math.hypot(dx, dy);
        if (len < 20) continue;
        const ux = dx / len;
        const uy = dy / len;
        const tipX = pb.x - ux * 8;
        const tipY = pb.y - uy * 8;
        const size = 9;
        ctx.fillStyle = `rgba(${COLORS.edge}, ${Math.min(1, strength + 0.4) * fade(pb.depth)})`;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX - ux * size - uy * size * 0.6, tipY - uy * size + ux * size * 0.6);
        ctx.lineTo(tipX - ux * size + uy * size * 0.6, tipY - uy * size - ux * size * 0.6);
        ctx.closePath();
        ctx.fill();
      }

      // Arrows from each source into its blend, as thick as the source's weight.
      const arrow = (from: Vec3, to: Vec3, rgb: string, weight: number, dashed: boolean, dim = 1) => {
        const a = project(from);
        const b = project(to);
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 14) return;
        const ux = (b.x - a.x) / len;
        const uy = (b.y - a.y) / len;
        // Stop short of both points so the arrowhead sits just outside the blend.
        const sx = a.x + ux * 7;
        const sy = a.y + uy * 7;
        const ex = b.x - ux * 10;
        const ey = b.y - uy * 10;
        const alpha = (0.35 + 0.6 * weight) * fade((a.depth + b.depth) / 2) * dim;
        const width = 1 + 4 * weight;
        ctx.save();
        ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
        ctx.fillStyle = `rgba(${rgb}, ${alpha})`;
        ctx.lineWidth = width;
        if (dashed) ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex - ux * width, ey - uy * width);
        ctx.stroke();
        ctx.setLineDash([]);
        const head = 7 + 2 * width;
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex - ux * head - uy * head * 0.55, ey - uy * head + ux * head * 0.55);
        ctx.lineTo(ex - ux * head + uy * head * 0.55, ey - uy * head - ux * head * 0.55);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };
      for (const idea of placed) {
        if (!idea.blend) continue;
        const to = v.shown.get(idea.id);
        if (!to) continue;
        for (const s of idea.blend.sources) {
          const from = v.shown.get(s.ideaId);
          if (from) arrow(from.pos, to.pos, COLORS.blend, s.weight, false, Math.min(lit(s.ideaId), lit(idea.id)));
        }
      }

      // A live preview of the blend being weighed: where it would land.
      const traySources = tray.map((t) => ({ w: t.weight, at: v.shown.get(t.id) })).filter((t) => t.at);
      let ghost: Projected | null = null;
      if (traySources.length >= 2) {
        const total = traySources.reduce((sum, t) => sum + t.w, 0);
        const centre = [0, 1, 2].map((k) => traySources.reduce((sum, t) => sum + t.w * t.at!.pos[k], 0) / total) as Vec3;
        for (const t of traySources) arrow(t.at!.pos, centre, COLORS.blend, t.w / total, true);
        ghost = project(centre);
      }

      // How many links each idea has, either way: bigger dots for better-connected ideas.
      const linkCount = new Map<string, number>();
      for (const idea of ideas) {
        for (const parentId of idea.parentIds) {
          linkCount.set(idea.id, (linkCount.get(idea.id) ?? 0) + 1);
          linkCount.set(parentId, (linkCount.get(parentId) ?? 0) + 1);
        }
      }

      // Points, far ones first so near ones sit on top. Labels go on afterwards.
      const drawn = placed
        .map((idea) => ({ idea, p: project(v.shown.get(idea.id)!.pos), born: v.shown.get(idea.id)!.born }))
        .sort((a, b) => a.p.depth - b.p.depth);
      v.projected.clear();
      const labels: Array<{ text: string; x: number; y: number; r: number; alpha: number; active: boolean; depth: number }> = [];
      for (const { idea, p, born } of drawn) {
        const alpha = fade(p.depth) * lit(idea.id);
        const grow = Math.min(1, (now - born) / 350);
        const iteration = idea.parentIds.length > 0;
        const size = dotScale(idea.details.length, linkCount.get(idea.id) ?? 0);
        const radius = (idea.blend ? 5.2 : iteration ? 3.6 : 4.2) * size * (0.4 + 0.6 * grow);
        v.projected.set(idea.id, { x: p.x, y: p.y, r: radius, f: p.f });
        const rgb = idea.final ? COLORS.final : idea.blend ? COLORS.blend : iteration ? COLORS.iteration : COLORS.original;
        const active = selectedIds.includes(idea.id) || idea.id === v.hoverId;
        const trayIndex = tray.findIndex((t) => t.id === idea.id);

        if (idea.final) {
          // Two gold rings mark a final idea.
          ctx.save();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = `rgba(${COLORS.final}, ${0.9 * alpha})`;
          for (const r of [radius + 4, radius + 8]) {
            ctx.beginPath();
            ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        }
        if (trayIndex >= 0) {
          // A numbered badge matching the row in the Blend panel.
          ctx.save();
          ctx.fillStyle = `rgba(${COLORS.blend}, ${alpha})`;
          ctx.beginPath();
          ctx.arc(p.x - radius - 9, p.y - radius - 9, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#0a0c0f";
          ctx.font = "700 10px ui-sans-serif, -apple-system, 'Inter', 'Segoe UI', sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(String(trayIndex + 1), p.x - radius - 9, p.y - radius - 5.5);
          ctx.restore();
        }

        if (active) {
          ctx.strokeStyle = `rgba(${COLORS.iteration}, ${0.9 * alpha})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, radius + 5, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.beginPath();
        if (idea.blend) {
          // A diamond, so a blend reads without colour too. It pulses while the AI writes it.
          const pulse = idea.blend.status === "writing" ? 1 + 0.25 * Math.sin(now / 160) : 1;
          const r = radius * 1.35 * pulse;
          ctx.moveTo(p.x, p.y - r);
          ctx.lineTo(p.x + r, p.y);
          ctx.lineTo(p.x, p.y + r);
          ctx.lineTo(p.x - r, p.y);
          ctx.closePath();
        } else {
          ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        }
        if (idea.placement === "estimate") {
          ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
          ctx.stroke();
        } else {
          ctx.fillStyle = `rgba(${rgb}, ${alpha * grow})`;
          ctx.fill();
        }

        // See less shows only the titles near the mouse (plus pinned ones); See all shows every title.
        const pinned = active || trayIndex >= 0 || v.grab?.id === idea.id;
        const show = labelAlpha(titles, p, v.mouse, pinned);
        // Titles of ideas far at the back, or greyed out by a selection, stay hidden unless pinned.
        const visible = pinned || (lit(idea.id) === 1 && fade(p.depth) >= 0.5);
        if (show > 0 && visible) {
          labels.push({
            text: shortTitle(`${idea.final ? "★ " : ""}${idea.title}`),
            x: p.x,
            y: p.y,
            r: radius + (idea.final ? 8 : 0),
            alpha: (active ? 1 : 0.86) * alpha * grow * show,
            active: pinned,
            depth: p.depth,
          });
        }
      }

      // Every dot is somewhere a title mustn't cover (apart from its own).
      const dots: Array<Box & { x0: number; y0: number }> = [...v.projected.values()].map((d) => ({
        x: d.x - d.r - 2,
        y: d.y - d.r - 2,
        w: 2 * d.r + 4,
        h: 2 * d.r + 4,
        x0: d.x,
        y0: d.y,
      }));

      // Labels: the selected or hovered ones first, then bigger dots, then nearer ones. Each
      // tries the right of its dot, then left, above and below. If all of those would touch
      // a title, an axis name or another dot, it isn't drawn, and only so many show at once,
      // so the screen stays uncluttered.
      labels.sort((a, b) => (a.active !== b.active ? (a.active ? -1 : 1) : b.r !== a.r ? b.r - a.r : b.depth - a.depth));
      let budget = titleBudget(width, height);
      // Room kept around each title, so neighbours don't touch.
      const PAD = 3;
      const BOX_H = 16;
      const GAP = 4;
      const inflate = (b: Box): Box => ({ x: b.x - PAD, y: b.y - PAD, w: b.w + 2 * PAD, h: b.h + 2 * PAD });
      // One priority: every point sits on one line, so titles slant at 45 degrees, up and to
      // the right, or down and to the right when that side is taken.
      const slantedUp: number[] = [];
      const slantedDown: number[] = [];
      for (const l of oneAxis ? labels : []) {
        if (!l.active && budget <= 0) continue;
        ctx.font = `${l.active ? 600 : 500} 12px ui-sans-serif, -apple-system, 'Inter', 'Segoe UI', sans-serif`;
        const clear = (xs: number[]) => !xs.some((x) => Math.abs(x - l.x) < SLANT_SPACING);
        const up = clear(slantedUp);
        const down = !up && clear(slantedDown);
        if (!up && !down && !l.active) continue;
        if (up) slantedUp.push(l.x);
        if (down) slantedDown.push(l.x);
        if (!l.active) budget--;
        ctx.save();
        ctx.translate(l.x, l.y);
        ctx.rotate(((down ? 1 : -1) * Math.PI) / 4);
        drawLabel(ctx, l.text, l.r + GAP, 4, COLORS.text, l.alpha, theme);
        ctx.restore();
      }
      for (const l of oneAxis ? [] : labels) {
        if (!l.active && budget <= 0) continue;
        ctx.font = `${l.active ? 600 : 500} 12px ui-sans-serif, -apple-system, 'Inter', 'Segoe UI', sans-serif`;
        const w = ctx.measureText(l.text).width;
        const spots: Box[] = [
          { x: l.x + l.r + GAP, y: l.y - BOX_H / 2, w, h: BOX_H },
          { x: l.x - l.r - GAP - w, y: l.y - BOX_H / 2, w, h: BOX_H },
          { x: l.x - w / 2, y: l.y - l.r - GAP - BOX_H, w, h: BOX_H },
          { x: l.x - w / 2, y: l.y + l.r + GAP, w, h: BOX_H },
        ];
        const fits = (b: Box) =>
          b.x >= 0 &&
          b.x + b.w <= width &&
          !taken.some((t) => overlaps(t, inflate(b))) &&
          !dots.some((d) => !(d.x0 === l.x && d.y0 === l.y) && overlaps(d, b));
        // A pinned title always shows, in its first free spot or (if none) to the right.
        const at = spots.find(fits) ?? (l.active ? spots[0] : null);
        if (!at) continue;
        taken.push(at);
        if (!l.active) budget--;
        drawLabel(ctx, l.text, at.x, at.y + 12, COLORS.text, l.alpha, theme);
      }

      if (ghost) {
        const r = 8;
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = `rgba(${COLORS.blend}, 0.95)`;
        ctx.fillStyle = `rgba(${COLORS.blend}, 0.18)`;
        ctx.beginPath();
        ctx.moveTo(ghost.x, ghost.y - r);
        ctx.lineTo(ghost.x + r, ghost.y);
        ctx.lineTo(ghost.x, ghost.y + r);
        ctx.lineTo(ghost.x - r, ghost.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = "600 12px ui-sans-serif, -apple-system, 'Inter', 'Segoe UI', sans-serif";
        ctx.textAlign = "left";
        ctx.fillStyle = `rgba(${COLORS.blend}, 1)`;
        ctx.fillText("New blend lands here", ghost.x + 12, ghost.y + 4);
        ctx.restore();
      }

      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);

    // ---------- Pointer ----------

    const pick = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      let best: string | null = null;
      let bestDist = Infinity;
      for (const [id, p] of view.current.projected) {
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < Math.max(14, p.r + 6) && d < bestDist) {
          best = id;
          bestDist = d;
        }
      }
      return { id: best, x, y };
    };

    // ---------- Moving a point by hand ----------

    const clamp = (n: number) => Math.max(-AXIS_RANGE, Math.min(AXIS_RANGE, n));

    const pickUp = (clientX: number, clientY: number) => {
      const v = view.current;
      const id = pick(clientX, clientY).id;
      const idea = id ? props.current.ideas.find((i) => i.id === id) : undefined;
      if (!idea || !idea.position) return false;
      const pos = [...(v.shown.get(idea.id)?.pos ?? idea.position)] as Vec3;
      v.grab = { id: idea.id, pos, original: [...idea.position] as Vec3, wasManual: idea.placement === "manual", sentAt: 0 };
      v.drag = null;
      canvas.style.cursor = "move";
      setGrabbing(idea.title);
      return true;
    };

    /** Moves the held point so it sits under the mouse, in the plane of the screen. */
    const follow = (clientX: number, clientY: number) => {
      const v = view.current;
      const grab = v.grab;
      const here = grab ? v.projected.get(grab.id) : undefined;
      if (!grab || !here) return;
      const rect = canvas.getBoundingClientRect();
      const { cosY, sinY, cosP, sinP, scale, extent } = v.cam;
      // Perspective makes a near point move further on screen for the same step.
      const k = extent / (scale * here.f);
      const dx1 = (clientX - rect.left - here.x) * k;
      const dy2 = -(clientY - rect.top - here.y) * k;
      // Undo the pitch, then the yaw, keeping the depth from the camera fixed.
      const dy = dy2 * cosP;
      const dz1 = -dy2 * sinP;
      const d: Vec3 = [dx1 * cosY - dz1 * sinY, dy, dx1 * sinY + dz1 * cosY];
      const axisCount = props.current.axes.length;
      grab.pos = grab.pos.map((c, i) => (i < axisCount ? clamp(c + d[i]) : 0)) as Vec3;
      here.x = clientX - rect.left;
      here.y = clientY - rect.top;
      const now = performance.now();
      if (now - grab.sentAt > PLACE_EVERY_MS) {
        grab.sentAt = now;
        props.current.onPlace(grab.id, grab.pos.map((c) => Math.round(c * 10) / 10) as Vec3);
      }
    };

    const putDown = (keep: boolean) => {
      const v = view.current;
      const grab = v.grab;
      if (!grab) return;
      v.grab = null;
      setGrabbing(null);
      canvas.style.cursor = "grab";
      if (keep) {
        const pos = grab.pos.map((c) => Math.round(c * 10) / 10) as Vec3;
        v.pinned = { id: grab.id, pos, until: performance.now() + 2000 };
        props.current.onPlace(grab.id, pos);
      } else {
        // Esc: back where it was, by hand or where the AI put it.
        v.pinned = { id: grab.id, pos: grab.original, until: performance.now() + 2000 };
        props.current.onPlace(grab.id, grab.wasManual ? grab.original : null);
      }
    };

    const onDouble = (e: MouseEvent) => {
      if (!view.current.grab) pickUp(e.clientX, e.clientY);
    };
    const onContext = (e: MouseEvent) => {
      if (view.current.grab) {
        e.preventDefault();
        putDown(true);
      } else if (pickUp(e.clientX, e.clientY)) {
        e.preventDefault();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && view.current.grab) putDown(false);
    };

    const onDown = (e: PointerEvent) => {
      if (e.shiftKey) e.preventDefault(); // no text selection on shift-click
      const v = view.current;
      if (v.grab) {
        // The click that puts a held point down doesn't rotate or select anything.
        if (e.button === 0) putDown(true);
        return;
      }
      if (e.button !== 0) return;
      v.drag = { x: e.clientX, y: e.clientY, yaw: v.yaw, pitch: v.pitch, moved: false };
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      const v = view.current;
      if (v.grab) {
        // See less keeps showing the titles around the point you're moving.
        const rect = canvas.getBoundingClientRect();
        v.mouse = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        follow(e.clientX, e.clientY);
        return;
      }
      if (v.drag) {
        const dx = e.clientX - v.drag.x;
        const dy = e.clientY - v.drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) v.drag.moved = true;
        if (v.drag.moved && props.current.mode === "3d") {
          v.yaw = v.drag.yaw + dx * 0.008;
          v.pitch = Math.max(-1.45, Math.min(1.45, v.drag.pitch + dy * 0.008));
        }
        if (v.drag.moved) v.mouse = null;
        return;
      }
      const rect = canvas.getBoundingClientRect();
      v.mouse = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const hit = pick(e.clientX, e.clientY);
      v.hoverId = hit.id;
      canvas.style.cursor = hit.id ? "pointer" : "grab";
      const p = hit.id ? v.projected.get(hit.id)! : null;
      props.current.onHover(hit.id && p ? { id: hit.id, x: p.x, y: p.y } : null);
    };
    const onUp = (e: PointerEvent) => {
      const v = view.current;
      const drag = v.drag;
      v.drag = null;
      if (drag && !drag.moved) props.current.onSelect(pick(e.clientX, e.clientY).id, e.shiftKey || e.metaKey || e.ctrlKey);
    };
    const onLeave = () => {
      view.current.hoverId = null;
      view.current.mouse = null;
      props.current.onHover(null);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = view.current;
      v.zoom = Math.max(0.5, Math.min(3, v.zoom * Math.exp(-e.deltaY * 0.0015)));
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("dblclick", onDouble);
    canvas.addEventListener("contextmenu", onContext);
    window.addEventListener("keydown", onKey);

    return () => {
      canvas.removeEventListener("dblclick", onDouble);
      canvas.removeEventListener("contextmenu", onContext);
      window.removeEventListener("keydown", onKey);
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, []);

  // Leaving 2D puts the camera back at an angle.
  useEffect(() => {
    if (mode === "3d") {
      view.current.yaw = DEFAULT_YAW;
      view.current.pitch = DEFAULT_PITCH;
    }
  }, [mode]);

  return (
    <>
      <canvas ref={canvasRef} className="space-canvas" />
      {grabbing && (
        <div className="stage-note grab-note">
          Moving <strong>{grabbing}</strong> · click to put it down · Esc to put it back
        </div>
      )}
    </>
  );
}
