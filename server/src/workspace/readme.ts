// Builds the README for a final idea: the chain of ideas that went into it
// (blends with their weights and what each one takes, and iterations), then a
// wrap-up. The structure is built here from the data; only the wrap-up text
// comes from the AI, with a plain fallback.

import type { WsIdea } from "@idea-collider/shared/workspace";
import type { WrapUpRequest, WrapUpText } from "./blender";

/** Every idea the final one came from, itself included, oldest first. */
export function lineage(ideas: WsIdea[], finalId: string): WsIdea[] {
  const byId = new Map(ideas.map((i) => [i.id, i]));
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    const idea = byId.get(id);
    if (!idea) return;
    seen.add(id);
    for (const id of idea.parentIds) visit(id);
    for (const s of idea.blend?.sources ?? []) visit(s.ideaId);
  };
  visit(finalId);
  return ideas.filter((i) => seen.has(i.id)).sort((a, b) => a.createdAt - b.createdAt);
}

const pct = (w: number) => `${Math.round(w * 100)}%`;
const kind = (i: WsIdea) => (i.blend ? "blend" : i.parentIds.length > 0 ? "iteration" : "original idea");

/** Links into an idea that aren't one of its blend sources. */
const inspirations = (i: WsIdea, byId: Map<string, WsIdea>): WsIdea[] =>
  i.parentIds
    .filter((id) => !i.blend?.sources.some((s) => s.ideaId === id))
    .map((id) => byId.get(id))
    .filter((p): p is WsIdea => p !== undefined);
const titles = (list: WsIdea[]) => list.map((p) => `"${p.title}"`).join(" and ");

/** One plain line per idea in the chain, for the wrap-up prompt. */
export function chainLines(chain: WsIdea[], byId: Map<string, WsIdea>): string[] {
  return chain.map((i) => {
    const what = i.details ? `: ${i.details}` : "";
    if (i.blend) {
      const parts = i.blend.sources
        .map((s) => `${pct(s.weight)} "${byId.get(s.ideaId)?.title ?? "a removed idea"}"${s.takes ? ` (takes ${s.takes})` : ""}`)
        .join(" + ");
      const also = inspirations(i, byId);
      return `Blend "${i.title}" of ${parts}${also.length ? `, also inspired by ${titles(also)}` : ""}${what}`;
    }
    const parents = inspirations(i, byId);
    if (parents.length > 0) return `Iteration "${i.title}" on ${titles(parents)}${what}`;
    return `Original "${i.title}" by ${i.authorName}${what}`;
  });
}

export function wrapUpRequest(prompt: string, axes: string[], ideas: WsIdea[], final: WsIdea): WrapUpRequest {
  const byId = new Map(ideas.map((i) => [i.id, i]));
  return {
    prompt,
    axes,
    final: { title: final.title, details: final.details, position: final.position ? final.position.slice(0, axes.length) : null },
    chain: chainLines(lineage(ideas, final.id), byId),
  };
}

/** A wrap-up written from the data alone, for when the AI is unavailable. */
export function fallbackWrapUp(ideas: WsIdea[], final: WsIdea): WrapUpText {
  const byId = new Map(ideas.map((i) => [i.id, i]));
  const chain = lineage(ideas, final.id);
  const originals = chain.filter((i) => !i.blend && i.parentIds.length === 0).length;
  const summary = `${final.title}${final.details ? `: ${final.details}` : "."} It grew out of ${chain.length - 1} earlier ${
    chain.length - 1 === 1 ? "idea" : "ideas"
  }, ${originals} of them original, from ${new Set(chain.map((i) => i.authorName)).size} ${
    new Set(chain.map((i) => i.authorName)).size === 1 ? "person" : "people"
  }.`;
  const does = (final.blend?.sources ?? [])
    .map((s) => {
      const src = byId.get(s.ideaId);
      return src ? `Uses ${s.takes || `the core of ${src.title}`} (${pct(s.weight)} from ${src.title})` : "";
    })
    .filter(Boolean);
  for (const p of inspirations(final, byId)) does.push(`Builds on ${p.title}`);
  return { summary, does };
}

const mermaidId = (id: string) => `n${id.replace(/[^a-zA-Z0-9]/g, "")}`;
const mermaidLabel = (text: string) => text.replace(/["\[\]{}()<>|#;`]/g, "").slice(0, 40);
const md = (text: string) => text.replace(/([*_`[\]<>|])/g, "\\$1");

/** The README in Markdown. */
export function buildReadme(opts: {
  prompt: string;
  axes: string[];
  ideas: WsIdea[];
  final: WsIdea;
  wrapUp: WrapUpText;
  date: Date;
}): string {
  const { prompt, axes, ideas, final, wrapUp } = opts;
  const byId = new Map(ideas.map((i) => [i.id, i]));
  const chain = lineage(ideas, final.id);
  const out: string[] = [];

  out.push(`# ${md(final.title)}`, "");
  out.push(`> Final idea for **${md(prompt)}**, chosen in Idea Space on ${opts.date.toISOString().slice(0, 10)}.`, "");
  if (final.details) out.push(md(final.details), "");
  if (final.position) {
    out.push("| Priority | Score (−10 to 10) |", "| --- | --- |");
    axes.forEach((a, i) => out.push(`| ${md(a)} | ${final.position![i].toFixed(1)} |`));
    out.push("");
  }

  // ---- The chain, as a diagram and as a tree ----
  out.push("## How it came together", "");
  out.push(
    chain.length === 1
      ? "This idea was chosen as it was first written: nothing was blended into it."
      : `${chain.length - 1} earlier ${chain.length - 1 === 1 ? "idea" : "ideas"} went into it. Arrows point from an idea to the one it fed into.`,
    "",
  );
  if (chain.length > 1) {
    out.push("```mermaid", "graph LR");
    for (const i of chain) out.push(`  ${mermaidId(i.id)}["${mermaidLabel(i.title)}"]`);
    for (const i of chain) {
      for (const s of i.blend?.sources ?? []) {
        if (byId.has(s.ideaId)) out.push(`  ${mermaidId(s.ideaId)} -->|${pct(s.weight)}| ${mermaidId(i.id)}`);
      }
      for (const p of inspirations(i, byId)) out.push(`  ${mermaidId(p.id)} -.->|inspired| ${mermaidId(i.id)}`);
    }
    out.push(`  style ${mermaidId(final.id)} stroke-width:3px`, "```", "");

    const tree = (idea: WsIdea, depth: number, label: string, seen: Set<string>) => {
      const pad = "  ".repeat(depth);
      out.push(`${pad}- ${label}**${md(idea.title)}** (${kind(idea)} by ${md(idea.authorName)})`);
      if (seen.has(idea.id)) return;
      const next = new Set(seen).add(idea.id);
      for (const s of idea.blend?.sources ?? []) {
        const src = byId.get(s.ideaId);
        if (!src) continue;
        tree(src, depth + 1, `${pct(s.weight)} · `, next);
        if (s.takes) out.push(`${"  ".repeat(depth + 2)}- uses: ${md(s.takes)}`);
      }
      for (const parent of inspirations(idea, byId)) tree(parent, depth + 1, "builds on ", next);
    };
    tree(final, 0, "", new Set());
    out.push("");
  }

  // ---- Every step, oldest first ----
  if (chain.length > 1) {
    out.push("## Step by step", "");
    chain.forEach((i, n) => {
      out.push(`### ${n + 1}. ${md(i.title)}`, "");
      out.push(`*${kind(i)[0].toUpperCase()}${kind(i).slice(1)} by ${md(i.authorName)}*${i.id === final.id ? " · **final**" : ""}`, "");
      if (i.blend) {
        out.push("| Weight | Ingredient | What it brings |", "| --- | --- | --- |");
        for (const s of i.blend.sources) {
          const src = byId.get(s.ideaId);
          out.push(`| ${pct(s.weight)} | ${src ? md(src.title) : "a removed idea"} | ${s.takes ? md(s.takes) : "—"} |`);
        }
        out.push("");
      }
      const parents = inspirations(i, byId);
      if (parents.length > 0) {
        out.push(`${i.blend ? "Also inspired by" : "Builds on"} ${parents.map((p) => `**${md(p.title)}**`).join(" and ")}.${i.blend ? "" : " What it adds:"}`, "");
      }
      if (i.details) out.push(md(i.details), "");
    });
  }

  // ---- Wrap-up ----
  out.push("## Wrap-up", "", md(wrapUp.summary), "");
  if (wrapUp.does.length > 0) {
    out.push("**What it does**", "");
    for (const d of wrapUp.does) out.push(`- ${md(d)}`);
    out.push("");
  }
  const people = [...new Set(chain.map((i) => i.authorName))];
  out.push(`**Ideas by:** ${people.map(md).join(", ")}`, "");
  return out.join("\n");
}
