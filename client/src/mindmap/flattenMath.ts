// The maths of the 3D → map animation, in the spirit of 3Blue1Brown's matrix
// videos: the projection matrix itself is interpolated from the cube's view
// to a flat top-down one, so the whole space squashes and the points ride along.

export const TIMINGS = { hold: 300, squash: 1000, travel: 800, settle: 400 } as const;
export const TOTAL_MS = TIMINGS.hold + TIMINGS.squash + TIMINGS.travel + TIMINGS.settle;

export type Phase = "hold" | "squash" | "travel" | "settle" | "done";

/** Which step is playing at `ms`, and how far through it (0..1). */
export function phaseAt(ms: number): { phase: Phase; t: number } {
  let start = 0;
  for (const phase of ["hold", "squash", "travel", "settle"] as const) {
    const length = TIMINGS[phase];
    if (ms < start + length) return { phase, t: Math.max(0, (ms - start) / length) };
    start += length;
  }
  return { phase: "done", t: 1 };
}

export const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** 2×3 matrix: screen x and screen y (up) from a point (x, y, z), as the 3D page draws it. */
export type Mat = [[number, number, number], [number, number, number]];

export function cubeMatrix(yaw: number, pitch: number): Mat {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  return [
    [cy, 0, sy],
    [sy * sp, cp, -cy * sp],
  ];
}

/** Top-down: x stays, z becomes the screen's vertical, and the vertical axis is squashed to zero. */
const FLAT: Mat = [
  [1, 0, 0],
  [0, 0, -1],
];

/** The projection at `t` (0 = cube, 1 = flat), eased. */
export function flattenMatrix(t: number, yaw: number, pitch: number): Mat {
  const k = smoothstep(Math.min(1, Math.max(0, t)));
  const a = cubeMatrix(yaw, pitch);
  return a.map((row, r) => row.map((v, c) => v + (FLAT[r][c] - v) * k)) as Mat;
}

export const apply = (m: Mat, p: [number, number, number]): [number, number] => [
  m[0][0] * p[0] + m[0][1] * p[1] + m[0][2] * p[2],
  m[1][0] * p[0] + m[1][1] * p[1] + m[1][2] * p[2],
];
