// The end of an Idea Space session: which ideas the group kept or dropped,
// which one is final, and the document written for it. It reads the
// workspace but never changes it.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { WorkspaceState } from "@idea-collider/shared/workspace";
import type { IdeaMark, WrapUpDoc, WrapUpState, WuAck } from "@idea-collider/shared/summary";
import { templateWriting, type WrapUpWriter } from "./writer";

export interface WrapUpOptions {
  /** The workspace as it is now. */
  workspace: () => WorkspaceState;
  writer: WrapUpWriter | null;
  onChange: (state: WrapUpState) => void;
  /** Where to save, so a restart keeps the marks and the document. Leave out to keep it in memory. */
  file?: string;
}

interface Saved {
  prompt: string;
  marks: Record<string, IdeaMark>;
  finalId: string | null;
  doc: WrapUpDoc | null;
}

export class WrapUp {
  /** The prompt the marks belong to: a new project starts a fresh wrap-up. */
  private prompt = "";
  private marks: Record<string, IdeaMark> = {};
  private finalId: string | null = null;
  private doc: WrapUpDoc | null = null;
  private writing: Promise<void> | null = null;

  constructor(private readonly opts: WrapUpOptions) {
    this.load();
    this.sync(false);
  }

  mark(ideaId: unknown, mark: unknown): WuAck {
    if (!this.has(ideaId)) return { ok: false, error: "That idea no longer exists." };
    if (mark !== null && mark !== "kept" && mark !== "dropped") return { ok: false, error: "Unknown mark." };
    if (mark === null) delete this.marks[ideaId];
    else this.marks[ideaId] = mark;
    if (mark !== "kept" && this.finalId === ideaId) this.finalId = null;
    this.changed();
    return { ok: true };
  }

  final(ideaId: unknown): WuAck {
    if (ideaId === null) {
      this.finalId = null;
    } else {
      if (!this.has(ideaId)) return { ok: false, error: "That idea no longer exists." };
      this.finalId = ideaId;
      this.marks[ideaId] = "kept";
    }
    this.changed();
    return { ok: true };
  }

  /** Writes the document for the final idea. Resolves when it is written. */
  write(): WuAck {
    if (!this.finalId) return { ok: false, error: "Pick the final idea first." };
    if (this.writing) return { ok: true };
    const ws = this.opts.workspace();
    const req = { prompt: ws.prompt, axes: ws.axes, ideas: ws.ideas, marks: { ...this.marks }, finalId: this.finalId };
    this.writing = (async () => {
      // Yield first, so this.writing is set before the code below clears it.
      await Promise.resolve();
      let result = null;
      if (this.opts.writer) {
        try {
          result = await this.opts.writer(req);
        } catch {
          result = null;
        }
      }
      this.writing = null;
      // If the project was reset or the final idea removed meanwhile, the document is moot.
      if (!this.opts.workspace().ideas.some((i) => i.id === req.finalId)) {
        this.changed();
        return;
      }
      this.doc = {
        finalId: req.finalId,
        by: result ? "ai" : "template",
        writing: result ?? templateWriting(req),
        createdAt: Date.now(),
      };
      this.changed();
    })();
    this.changed();
    return { ok: true };
  }

  /** Call when the workspace changes: drops marks for ideas that are gone. */
  sync(emit = true): void {
    const ws = this.opts.workspace();
    if (ws.prompt !== this.prompt) {
      this.prompt = ws.prompt;
      this.marks = {};
      this.finalId = null;
      this.doc = null;
    }
    const ids = new Set(ws.ideas.map((i) => i.id));
    for (const id of Object.keys(this.marks)) if (!ids.has(id)) delete this.marks[id];
    if (this.finalId && !ids.has(this.finalId)) this.finalId = null;
    if (this.doc && !ids.has(this.doc.finalId)) this.doc = null;
    if (emit) this.changed();
    else this.save();
  }

  state(): WrapUpState {
    return {
      workspace: this.opts.workspace(),
      marks: { ...this.marks },
      finalId: this.finalId,
      writing: this.writing !== null,
      doc: this.doc,
    };
  }

  /** Resolves once any document being written is done. For tests. */
  async settled(): Promise<void> {
    while (this.writing) await this.writing;
  }

  private has(ideaId: unknown): ideaId is string {
    return typeof ideaId === "string" && this.opts.workspace().ideas.some((i) => i.id === ideaId);
  }

  private changed(): void {
    this.save();
    this.opts.onChange(this.state());
  }

  private save(): void {
    if (!this.opts.file) return;
    const saved: Saved = { prompt: this.prompt, marks: this.marks, finalId: this.finalId, doc: this.doc };
    try {
      mkdirSync(path.dirname(this.opts.file), { recursive: true });
      const tmp = `${this.opts.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(saved));
      renameSync(tmp, this.opts.file);
    } catch (err) {
      console.error("Could not save the wrap-up:", err);
    }
  }

  private load(): void {
    if (!this.opts.file) return;
    try {
      const saved = JSON.parse(readFileSync(this.opts.file, "utf8")) as Saved;
      this.prompt = saved.prompt ?? "";
      this.marks = saved.marks ?? {};
      this.finalId = saved.finalId ?? null;
      this.doc = saved.doc ?? null;
    } catch {
      // Nothing saved yet.
    }
  }
}
