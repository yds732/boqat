// localStorage that never throws: private mode, blocked storage or a full
// quota just means nothing is saved. Owner: Agent B.

export function safeStorage(): Storage | null {
  try {
    const s = window.localStorage;
    const probe = "idea-collider:probe";
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export function readJson(storage: Storage | null, key: string): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function writeJson(storage: Storage | null, key: string, value: unknown): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked: carry on without saving.
  }
}
