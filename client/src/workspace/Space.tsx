// The 3D idea space, drawn by hand on a canvas: no 3D library. Drag to rotate,
// scroll to zoom. In 2D view the camera looks straight down the third axis,
// and anything further away is drawn more faintly, so depth still reads.

import { useEffect, useRef } from "react";
import { AXIS_RANGE, type Vec3, type WsIdea } from "@idea-collider/shared/workspace";

export type ViewMode = "3d" | "2d";

interface Props {
  axes: string[];
  ideas: WsIdea[];
  mode: ViewMode;
  selectedIds: string[];
  /** When set, everything outside it is greyed out (an idea and what inspired it). */
  focus: Set<string> | null;
  /** `add` is true for shift-, cmd- or ctrl-click, which adds to or removes from the selection. */
  onSelect: (id: string | null, add: boolean) => void;
  onHover: (hover: { id: string; x: number; y: number } | null) => void;
}

/** Opacity for anything greyed out by the focus view. */
const DIMMED = 0.1;

interface Projected {
  x: number;
  y: number;
  /** -1 (far) .. 1 (near) */
  depth: number;
}

const DEFAULT_YAW = -0.62;
const DEFAULT_PITCH = 0.38;
const CAMERA = 3.4;

const COLORS = {
  grid: "148, 160, 178",
  axis: "196, 205, 218",
  text: "222, 228, 236",
  muted: "128, 139, 155",
  original: "236, 240, 245",
  iteration: "122, 162, 255",
  edge: "122, 162, 255",
};

/** Depth from -1 (far) to 1 (near) becomes an opacity. */
const fade = (depth: number) => 0.16 + 0.84 * Math.min(1, Math.max(0, (depth + 1) / 2));

export function Space({ axes, ideas, mode, selectedIds, focus, onSelect, onHover }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const props = useRef({ axes, ideas, mode, selectedIds, focus, onSelect, onHover });
  props.current = { axes, ideas, mode, selectedIds, focus, onSelect, onHover };

  const view = useRef({
    yaw: DEFAULT_YAW,
    pitch: DEFAULT_PITCH,
    zoom: 1,
    /** Shown positions ease towards the real ones. */
    shown: new Map<string, { pos: Vec3; born: number }>(),
    projected: new Map<string, { x: number; y: number }>(),
    hoverId: null as string | null,
    drag: null as { x: number; y: number; yaw: number; pitch: number; moved: boolean } | null,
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
      const { axes, ideas, mode, selectedIds, focus } = props.current;
      const lit = (id: string) => (focus === null || focus.has(id) ? 1 : DIMMED);

      // Ease the camera into place for the 2D view.
      const targetYaw = mode === "2d" ? 0 : v.yaw;
      const targetPitch = mode === "2d" ? 0 : v.pitch;
      if (mode === "2d") {
        v.yaw += (targetYaw - v.yaw) * 0.18;
        v.pitch += (targetPitch - v.pitch) * 0.18;
      }

      // Ease ideas to their positions.
      const placed = ideas.filter((i) => i.position);
      for (const idea of placed) {
        const target = idea.position!;
        const entry = v.shown.get(idea.id);
        if (!entry) {
          v.shown.set(idea.id, { pos: [...target] as Vec3, born: now });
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

      const project = (p: Vec3): Projected => {
        const x = p[0] / extent;
        const y = p[1] / extent;
        const z = p[2] / extent;
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        const y2 = y * cosP - z1 * sinP;
        const z2 = y * sinP + z1 * cosP;
        const f = perspective ? CAMERA / (CAMERA - z2) : 1;
        return { x: cx + x1 * f * scale, y: cy - y2 * f * scale, depth: Math.max(-1, Math.min(1, z2 / 1.2)) };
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

      // Cube at -10..10 and a light grid on its back walls.
      const R = AXIS_RANGE;
      const corners: Vec3[] = [];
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

      // The three axes through the centre, with labels at the positive end.
      ctx.font = "500 11px ui-sans-serif, -apple-system, 'Inter', 'Segoe UI', sans-serif";
      for (let k = 0; k < 3; k++) {
        const a: Vec3 = [0, 0, 0];
        const b: Vec3 = [0, 0, 0];
        a[k] = -R;
        b[k] = R;
        const used = k < axes.length;
        line(a, b, COLORS.axis, used ? 0.75 : 0.22, 8);
        // In 2D the third axis points at you, so its labels would pile up in the middle.
        if (mode === "2d" && k === 2) continue;
        const end: Vec3 = [0, 0, 0];
        end[k] = R * 1.1;
        const label = project(end);
        ctx.fillStyle = `rgba(${COLORS.text}, ${(used ? 0.95 : 0.35) * fade(label.depth)})`;
        ctx.textAlign = "center";
        ctx.fillText(used ? axes[k].toUpperCase() : `AXIS ${k + 1}`, label.x, label.y);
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
        for (const parentId of idea.parentIds) if (v.shown.has(parentId)) links.push({ from: parentId, to: idea.id });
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

      // Points, far ones first so near ones sit on top.
      const drawn = placed
        .map((idea) => ({ idea, p: project(v.shown.get(idea.id)!.pos), born: v.shown.get(idea.id)!.born }))
        .sort((a, b) => a.p.depth - b.p.depth);
      v.projected.clear();
      for (const { idea, p, born } of drawn) {
        v.projected.set(idea.id, { x: p.x, y: p.y });
        const alpha = fade(p.depth) * lit(idea.id);
        const grow = Math.min(1, (now - born) / 350);
        const iteration = idea.parentIds.length > 0;
        const radius = (iteration ? 3.6 : 4.2) * (0.4 + 0.6 * grow);
        const rgb = iteration ? COLORS.iteration : COLORS.original;
        const active = selectedIds.includes(idea.id) || idea.id === v.hoverId;

        if (active) {
          ctx.strokeStyle = `rgba(${COLORS.iteration}, ${0.9 * alpha})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, radius + 5, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        if (idea.placement === "estimate") {
          ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
          ctx.stroke();
        } else {
          ctx.fillStyle = `rgba(${rgb}, ${alpha * grow})`;
          ctx.fill();
        }

        ctx.font = `${active ? 600 : 500} 12px ui-sans-serif, -apple-system, 'Inter', 'Segoe UI', sans-serif`;
        ctx.textAlign = "left";
        ctx.fillStyle = `rgba(${COLORS.text}, ${(active ? 1 : 0.86) * alpha * grow})`;
        ctx.fillText(idea.title.length > 28 ? `${idea.title.slice(0, 27)}…` : idea.title, p.x + 9, p.y + 4);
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
      let bestDist = 14;
      for (const [id, p] of view.current.projected) {
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < bestDist) {
          best = id;
          bestDist = d;
        }
      }
      return { id: best, x, y };
    };

    const onDown = (e: PointerEvent) => {
      if (e.shiftKey) e.preventDefault(); // no text selection on shift-click
      const v = view.current;
      v.drag = { x: e.clientX, y: e.clientY, yaw: v.yaw, pitch: v.pitch, moved: false };
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      const v = view.current;
      if (v.drag) {
        const dx = e.clientX - v.drag.x;
        const dy = e.clientY - v.drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) v.drag.moved = true;
        if (v.drag.moved && props.current.mode === "3d") {
          v.yaw = v.drag.yaw + dx * 0.008;
          v.pitch = Math.max(-1.45, Math.min(1.45, v.drag.pitch + dy * 0.008));
        }
        return;
      }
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

    return () => {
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

  return <canvas ref={canvasRef} className="space-canvas" />;
}
