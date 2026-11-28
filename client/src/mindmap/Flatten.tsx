// The 3D → map animation: the cube squashes flat, its grid collapses onto the
// plane, and each kept idea travels to its card. Click or Esc skips it;
// reduced motion gets a short fade instead.

import { useEffect, useRef } from "react";
import type { WsIdea } from "@idea-collider/shared/workspace";
import { readTokens, toRgb } from "../common/theme";
import { TOTAL_MS, apply, flattenMatrix, phaseAt, smoothstep } from "./flattenMath";

const YAW = -0.62;
const PITCH = 0.38;
const RANGE = 10;

interface Props {
  ideas: WsIdea[];
  /** Ideas that are on the map, with where their card lands on screen (relative to the stage). */
  targets: Map<string, [number, number]>;
  /** The idea in the centre card: it lands last. */
  centreIdeaId: string | null;
  onDone: () => void;
}

export function Flatten({ ideas, targets, centreIdeaId, onDone }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ targets, onDone });
  live.current = { targets, onDone };

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const total = reduced ? 300 : TOTAL_MS;
    const colour = readTokens(["--bg", "--text", "--faint", "--accent", "--dim"]);
    const rgb = { text: toRgb(colour["--text"]), faint: toRgb(colour["--faint"]), accent: toRgb(colour["--accent"]), dim: toRgb(colour["--dim"]) };
    const start = performance.now();
    let frame = 0;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(frame);
      live.current.onDone();
    };

    const draw = (now: number) => {
      const ms = now - start;
      if (ms >= total) return finish();
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (reduced) {
        ctx.globalAlpha = 1 - ms / total;
        ctx.fillStyle = colour["--bg"];
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 1;
        frame = requestAnimationFrame(draw);
        return;
      }
      const { phase, t } = phaseAt(ms);
      const squash = phase === "hold" ? 0 : phase === "squash" ? t : 1;
      const travel = phase === "travel" ? smoothstep(t) : phase === "settle" ? 1 : 0;
      const fadeOut = phase === "settle" ? smoothstep(t) : 0;
      const m = flattenMatrix(squash, YAW, PITCH);
      const size = Math.min(w, h) * 0.34;
      const cx = w / 2;
      const cy = h / 2;
      const toScreen = (p: [number, number, number]): [number, number] => {
        const [x, y] = apply(m, p);
        return [cx + x * size, cy - y * size];
      };

      ctx.globalAlpha = 1 - fadeOut;
      ctx.fillStyle = colour["--bg"];
      ctx.fillRect(0, 0, w, h);

      // The cube's grid: lines on its faces, which fold into one flat grid, then fade into the dot grid.
      const gridAlpha = 0.35 * (1 - travel);
      ctx.lineWidth = 1;
      const seg = (a: [number, number, number], b: [number, number, number], alpha: number, colourRgb = rgb.faint) => {
        const [x1, y1] = toScreen(a);
        const [x2, y2] = toScreen(b);
        ctx.strokeStyle = `rgba(${colourRgb}, ${alpha})`;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      };
      for (let i = -1; i <= 1.001; i += 0.5) {
        for (const y of [-1, 1]) {
          seg([i, y, -1], [i, y, 1], gridAlpha);
          seg([-1, y, i], [1, y, i], gridAlpha);
        }
        seg([i, -1, -1], [i, 1, -1], gridAlpha * (1 - squash));
        seg([-1, i, -1], [1, i, -1], gridAlpha * (1 - squash));
      }
      // Basis arrows on the axes, folding flat with everything else.
      const basis = 0.9 * (1 - travel);
      seg([0, 0, 0], [0.55, 0, 0], basis, rgb.accent);
      seg([0, 0, 0], [0, 0.55, 0], basis, rgb.text);
      seg([0, 0, 0], [0, 0, 0.55], basis, rgb.text);

      // Ideas: kept ones ride along and travel to their cards; the rest fade out.
      const order = [...live.current.targets.keys()];
      for (const idea of ideas) {
        const p = (idea.position ?? [0, 0, 0]).map((v) => Math.max(-1.3, Math.min(1.3, v / RANGE))) as [number, number, number];
        const [sx, sy] = toScreen(p);
        const target = live.current.targets.get(idea.id);
        if (!target) {
          const alpha = 0.6 * (1 - squash) * (1 - travel);
          if (alpha <= 0.01) continue;
          ctx.fillStyle = `rgba(${rgb.dim}, ${alpha})`;
          ctx.beginPath();
          ctx.arc(sx, sy, 3, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }
        // The main idea leaves last and lands last.
        const late = idea.id === centreIdeaId ? 0.35 : (order.indexOf(idea.id) / Math.max(1, order.length)) * 0.25;
        const k = Math.min(1, Math.max(0, (travel - late) / (1 - late)));
        const e = smoothstep(k);
        // A gentle curve: the control point sits off the straight line.
        const mx = (sx + target[0]) / 2 + (target[1] - sy) * 0.2;
        const my = (sy + target[1]) / 2 - (target[0] - sx) * 0.2;
        const x = (1 - e) ** 2 * sx + 2 * (1 - e) * e * mx + e * e * target[0];
        const y = (1 - e) ** 2 * sy + 2 * (1 - e) * e * my + e * e * target[1];
        const r = 4 + e * (idea.id === centreIdeaId ? 14 : 7);
        ctx.fillStyle = `rgba(${rgb.accent}, ${0.95})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        if (phase === "hold" || phase === "squash") {
          ctx.fillStyle = `rgba(${rgb.text}, 0.85)`;
          ctx.font = "12px ui-sans-serif, -apple-system, Segoe UI, sans-serif";
          ctx.fillText(idea.title, x + 8, y + 4);
        }
      }
      ctx.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && finish();
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
    };
  }, [ideas, centreIdeaId]);

  return <canvas ref={ref} className="mm-flatten" onClick={() => live.current.onDone()} title="Click to skip" />;
}
