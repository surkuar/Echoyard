import type { StateStorage } from "zustand/middleware";

export interface SafeStorage extends StateStorage {
  /** Write pending changes now (e.g. when the page is hidden). */
  flush: () => void;
}

/**
 * Wrap localStorage for zustand's persist middleware so that:
 * - writes are throttled: the first change is written at once, later ones
 *   at most once per `delayMs` (instead of serializing the whole state on
 *   every keystroke), and unchanged values aren't written again;
 * - storage errors, such as QuotaExceededError when the quota is used up,
 *   never throw into app code. `onError` gets the error, and null once a
 *   write succeeds again.
 */
export function createSafeStorage(
  getStorage: () => Storage,
  onError: (error: Error | null) => void,
  delayMs = 300,
): SafeStorage {
  const pending = new Map<string, string>();
  /** What storage holds for each key, as far as we know. */
  const known = new Map<string, string | null>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const write = (writes: [string, string][]) => {
    let error: Error | null = null;
    let wrote = false;
    for (const [name, value] of writes) {
      if (known.get(name) === value) continue;
      try {
        getStorage().setItem(name, value);
        known.set(name, value);
        wrote = true;
      } catch (err) {
        error = err as Error;
      }
    }
    if (error || wrote) onError(error);
  };

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const writes = [...pending];
    pending.clear();
    write(writes);
  };

  return {
    getItem: (name) => {
      if (pending.has(name)) return pending.get(name) ?? null;
      try {
        const value = getStorage().getItem(name);
        known.set(name, value);
        return value;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      if (timer) {
        pending.set(name, value);
        return;
      }
      write([[name, value]]);
      timer = setTimeout(flush, delayMs);
    },
    removeItem: (name) => {
      pending.delete(name);
      known.delete(name);
      try {
        getStorage().removeItem(name);
      } catch {
        // nothing to do
      }
    },
    flush,
  };
}

/** True for the errors browsers throw when localStorage is full. */
export function isQuotaError(error: Error): boolean {
  return (
    error.name === "QuotaExceededError" ||
    error.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    /quota/i.test(error.message)
  );
}
