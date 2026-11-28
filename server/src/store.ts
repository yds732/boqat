// Saved data: data/wall.json (every collision kept by any group) and
// data/sessions/<id>.json (one summary per session, for the take-home page).

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Collision, SessionSummary } from "@idea-collider/shared/protocol";

/** A kept collision on the wall, with the session and challenge it came from. */
export interface WallEntry extends Collision {
  sessionId: string;
  challenge: string;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export class Store {
  private wall: WallEntry[] | null = null;

  constructor(private readonly dataDir: string) {}

  loadWall(): WallEntry[] {
    if (!this.wall) {
      const saved = this.readJson(this.wallFile);
      this.wall = Array.isArray(saved) ? (saved as WallEntry[]) : [];
    }
    return [...this.wall];
  }

  /** Adds an entry, or replaces the one with the same id. */
  addToWall(entry: WallEntry): void {
    const wall = this.loadWall().filter((e) => e.id !== entry.id);
    wall.push(entry);
    this.saveWall(wall);
  }

  removeFromWall(collisionId: string): void {
    const wall = this.loadWall();
    const remaining = wall.filter((e) => e.id !== collisionId);
    if (remaining.length !== wall.length) this.saveWall(remaining);
  }

  saveSession(summary: SessionSummary): void {
    if (!SAFE_ID.test(summary.sessionId)) return;
    this.writeJson(this.sessionFile(summary.sessionId), summary);
  }

  loadSession(sessionId: string): SessionSummary | null {
    if (!SAFE_ID.test(sessionId)) return null;
    const saved = this.readJson(this.sessionFile(sessionId));
    return saved && typeof saved === "object" ? (saved as SessionSummary) : null;
  }

  private get wallFile(): string {
    return path.join(this.dataDir, "wall.json");
  }

  private sessionFile(sessionId: string): string {
    return path.join(this.dataDir, "sessions", `${sessionId}.json`);
  }

  private saveWall(wall: WallEntry[]): void {
    this.wall = wall;
    this.writeJson(this.wallFile, wall);
  }

  private readJson(file: string): unknown {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  }

  /** Writes to a temporary file first, so a crash mid-write can't damage the real one. */
  private writeJson(file: string, value: unknown): void {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(value, null, 2));
      renameSync(tmp, file);
    } catch (err) {
      console.error(`Could not save ${file}:`, err);
    }
  }
}
