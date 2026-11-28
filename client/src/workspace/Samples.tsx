// The "Sample data" section: choose between your own ideas and a sample
// brainstorm, pick which sample people take part, load it, and see how the
// placement compares with a rough human guess.

import { useMemo, useState } from "react";
import type { WorkspaceState } from "@idea-collider/shared/workspace";
import { checkGuess, loadSample, pickIdeas, PEOPLE, SCENARIOS, type LoadResult, type SampleScenario } from "./sampleData";

const fmt = (n: number) => (Math.abs(n) < 0.05 ? "0" : n.toFixed(1));

export function SampleSection({ state, onSelect }: { state: WorkspaceState; onSelect: (id: string) => void }) {
  const [useSample, setUseSample] = useState(false);
  const [scenarioId, setScenarioId] = useState(SCENARIOS[0].id);
  const scenario = SCENARIOS.find((s) => s.id === scenarioId)!;
  const authorsIn = (s: SampleScenario) => Object.keys(PEOPLE).filter((p) => s.ideas.some((i) => i.by === p));
  const [people, setPeople] = useState<string[]>(() => authorsIn(SCENARIOS[0]));
  const [iterations, setIterations] = useState(true);
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState<{ scenario: SampleScenario; result: LoadResult } | null>(null);

  const ideas = pickIdeas(scenario, people, iterations);
  const originals = ideas.filter((i) => !i.iterates).length;

  const chooseScenario = (id: string) => {
    const next = SCENARIOS.find((s) => s.id === id)!;
    setScenarioId(id);
    setPeople(authorsIn(next));
  };
  const togglePerson = (p: string) => setPeople((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]));

  const load = async () => {
    if (state.ideas.length > 0 && !confirm("This replaces the current prompt, priorities and every idea, for everyone on this server. Load the sample?")) return;
    setBusy(true);
    setError("");
    setLoaded(null);
    try {
      const result = await loadSample({ scenario, people, iterations, onProgress: setProgress });
      setLoaded({ scenario, result });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the sample.");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  return (
    // Collapsed by default: most people use their own ideas.
    <details className="section disclosure">
      <summary className="section-head">
        <h2>Sample data</h2>
        <span className="disclosure-mark" aria-hidden />
      </summary>
      <div className="segmented" role="group" aria-label="Which ideas">
        <button className={!useSample ? "on" : ""} onClick={() => setUseSample(false)}>
          My own ideas
        </button>
        <button className={useSample ? "on" : ""} onClick={() => setUseSample(true)}>
          Sample ideas
        </button>
      </div>

      {!useSample && <p className="hint">Set your own prompt and add ideas as normal. Switch to sample ideas to fill the space with a made-up brainstorm.</p>}

      {useSample && (
        <>
          <label className="field">
            <span>Brainstorm</span>
            <select value={scenarioId} onChange={(e) => chooseScenario(e.target.value)} disabled={busy}>
              {SCENARIOS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.prompt}
                </option>
              ))}
            </select>
          </label>
          <p className="hint">
            Priorities: {scenario.axes.join(", ")}
            {scenario.about ? `. ${scenario.about}` : ""}
          </p>

          <div className="field">
            <span>
              People taking part
              <button className="link" type="button" onClick={() => setPeople(authorsIn(scenario))} disabled={busy}>
                All
              </button>
            </span>
            <ul className="sample-people">
              {authorsIn(scenario).map((p) => (
                <li key={p}>
                  <label>
                    <input type="checkbox" checked={people.includes(p)} onChange={() => togglePerson(p)} disabled={busy} />
                    <strong>{PEOPLE[p].name}</strong>
                    <span className="muted small"> {PEOPLE[p].style}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>

          <label className="sample-check">
            <input type="checkbox" checked={iterations} onChange={(e) => setIterations(e.target.checked)} disabled={busy} />
            Include iterations (ideas built on other ideas)
          </label>

          <div className="row">
            <button className="primary" onClick={load} disabled={busy || originals < 1}>
              {busy ? "Loading…" : `Load ${ideas.length} ideas`}
            </button>
            {progress && <span className="muted small">{progress}</span>}
          </div>
          {originals > 0 && originals < 3 && <p className="hint">Plotting starts at 3 ideas, so pick more people to see the cube.</p>}
          {error && <p className="error">{error}</p>}

          {loaded && <SampleResults state={state} loaded={loaded} onSelect={onSelect} />}
        </>
      )}
    </details>
  );
}

function SampleResults({
  state,
  loaded,
  onSelect,
}: {
  state: WorkspaceState;
  loaded: { scenario: SampleScenario; result: LoadResult };
  onSelect: (id: string) => void;
}) {
  const rows = useMemo(() => {
    const byId = new Map(state.ideas.map((i) => [i.id, i]));
    return loaded.scenario.ideas
      .filter((idea) => loaded.result.ids[idea.key] && byId.has(loaded.result.ids[idea.key]))
      .map((idea) => {
        const placed = byId.get(loaded.result.ids[idea.key])!;
        return { idea, placed, checks: checkGuess(idea, placed.position, state.axes.length) };
      });
  }, [state, loaded]);

  if (state.prompt !== loaded.scenario.prompt) return null;
  const checks = rows.flatMap((r) => r.checks).filter((c) => c !== null);
  const agree = checks.filter(Boolean).length;
  const onEdge = rows.filter((r) => r.placed.position?.slice(0, state.axes.length).some((v) => Math.abs(v) >= 9.99)).length;
  const guessed = rows.filter((r) => r.checks.some((c) => c !== null));

  return (
    <div className="sample-results">
      <div className="eyebrow">Results</div>
      <p className="small">
        {checks.length > 0 ? `The placement agrees with the human guess on ${agree} of ${checks.length}. ` : ""}
        {onEdge} of {rows.length} ideas sit on the edge of the cube.
        {!state.aiAvailable && " There's no AI key on this server, so these spots are estimates."}
      </p>
      {guessed.length > 0 && (
        <ul className="sample-guesses">
          {guessed.map(({ idea, placed, checks: c }) => (
            <li key={idea.key}>
              <button className="link sample-guess-title" onClick={() => onSelect(placed.id)}>
                {idea.title}
              </button>
              <span className="sample-guess-axes">
                {state.axes.map((axis, a) =>
                  c[a] === null ? null : (
                    <span key={axis} className={c[a] ? "guess-ok" : "guess-bad"} title={`${axis}: expected ${idea.expect![a]}`}>
                      {c[a] ? "✓" : "✗"} {axis} {placed.position ? fmt(placed.position[a]) : "–"}
                    </span>
                  ),
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {loaded.result.skipped.length > 0 && <p className="error">Refused by the server: {loaded.result.skipped.join("; ")}</p>}
    </div>
  );
}
