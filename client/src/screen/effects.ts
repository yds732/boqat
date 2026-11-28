// Confetti bursts for the crash and the reveal.

import confetti from "canvas-confetti";

const COLORS = ["#ffd60a", "#ff3d7f", "#3de0ff", "#7cff6b", "#ffffff"];

export function crashConfetti(): void {
  void confetti({ particleCount: 140, spread: 100, startVelocity: 55, origin: { x: 0.5, y: 0.5 }, colors: COLORS });
}

export function revealConfetti(): void {
  const shot = (x: number) =>
    void confetti({ particleCount: 160, angle: x < 0.5 ? 60 : 120, spread: 70, startVelocity: 70, origin: { x, y: 0.9 }, colors: COLORS });
  shot(0.1);
  shot(0.9);
  setTimeout(() => {
    shot(0.25);
    shot(0.75);
  }, 400);
}
