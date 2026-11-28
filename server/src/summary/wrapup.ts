// The end of an Idea Space session: the document written from the
// Organise stage's map once the group says it is ready. It reads the
// workspace and the map but never changes them.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { WorkspaceState } from "@idea-collider/shared/workspace";
import type { MindMapState } from "@idea-collider/shared/mindmap";
import type { WrapUpDoc, WrapUpState, WuAck } from "@idea-collider/shared/summary";
import { templateWriting, type WrapUpWriter, type WriteRequest } from "./writer";

export interface WrapUpOptions {
  /** The workspace as it is now. */
  workspace: () => WorkspaceState;
  /** The map as it is now. */
  map: () => MindMapState;
  writer: WrapUpWriter | null;
  onChange: (state: WrapUpState) => void;
  /** Where to save, so a restart keeps the document. Leave out to keep it in memory. */
  file?: string;
}

interface Saved {
  prompt: string;
  doc: WrapUpDoc | null;
}

export class WrapUp {
  /** The prompt the document belongs to: a new project starts afresh. */
  private prompt = "";
  private doc: WrapUpDoc | null = null;
  private writing: Promise<void> | null = null;

  constructor(private readonly opts: WrapUpOptions) {
    this.load();
    this.sync(false);
  }

  /** Writes the document from the map. Resolves in the background; settled() waits. */
  write(): WuAck {
    const map = this.opts.map();
    if (!map.ready || !map.centreId) return { ok: false, error: "Finish the map first." };
    if (this.writing) return { ok: true };
    const ws = this.opts.workspace();
    const req: WriteRequest = { prompt: ws.prompt, axes: ws.axes, ideas: ws.ideas, map: structuredClone(map) };
    const centreId = map.centreId;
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
      // A new project, or a different main idea meanwhile, makes the document moot.
      if (this.opts.workspace().prompt !== req.prompt || this.opts.map().centreId !== centreId) {
        this.changed();
        return;
      }
      this.doc = { finalId: centreId, by: result ? "ai" : "template", writing: result ?? templateWriting(req), createdAt: Date.now() };
      this.changed();
    })();
    this.changed();
    return { ok: true };
  }

  /** Call when the workspace or the map changes. */
  sync(emit = true): void {
    const ws = this.opts.workspace();
    if (ws.prompt !== this.prompt) {
      this.prompt = ws.prompt;
      this.doc = null;
    }
    if (emit) this.changed();
    else this.save();
  }

  state(): WrapUpState {
    return { workspace: this.opts.workspace(), map: this.opts.map(), writing: this.writing !== null, doc: this.doc };
  }

  /** Resolves once any document being written is done. For tests. */
  async settled(): Promise<void> {
    while (this.writing) await this.writing;
  }

  private changed(): void {
    this.save();
    this.opts.onChange(this.state());
  }

  private save(): void {
    if (!this.opts.file) return;
    const saved: Saved = { prompt: this.prompt, doc: this.doc };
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
      const saved = JSON.parse(readFileSync(this.opts.file, "utf8")) as Partial<Saved>;
      this.prompt = saved.prompt ?? "";
      this.doc = saved.doc ?? null;
    } catch {
      // Nothing saved yet.
    }
  }
}
