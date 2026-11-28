// Loads the take-home page's data: the server's summary when it can be
// reached (saved on the phone for next time), otherwise what this phone
// saw itself. Owner: Agent B.

import { sessionApiPath } from "@idea-collider/shared/protocol";
import { keptKey, keptLogFromSummary, parseKeptLog, type KeptLog } from "./logic";
import { readJson, writeJson } from "./storage";

export type TakeHomeSource = "server" | "phone";

const FETCH_TIMEOUT_MS = 5000;

export async function loadTakeHome(
  sessionId: string,
  storage: Storage | null,
  fetchFn: typeof fetch = fetch,
  base = "",
): Promise<{ source: TakeHomeSource; log: KeptLog }> {
  try {
    const res = await fetchFn(`${base}${sessionApiPath(encodeURIComponent(sessionId))}`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.ok) {
      const log = keptLogFromSummary(await res.json(), sessionId);
      if (log) {
        writeJson(storage, keptKey(sessionId), log);
        return { source: "server", log };
      }
    }
  } catch {
    // Not on the game's network, or the server is off: fall back below.
  }
  return { source: "phone", log: parseKeptLog(readJson(storage, keptKey(sessionId)), sessionId) };
}
