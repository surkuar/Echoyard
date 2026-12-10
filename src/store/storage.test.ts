import { describe, expect, it } from "vitest";
import {
  LEGACY_STORAGE_KEY,
  migrateLegacyStorage,
  STORAGE_KEY,
} from "./useAppStore";

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

describe("migrateLegacyStorage", () => {
  it("moves data saved under the old name to the new key", () => {
    const s = memoryStorage({
      [LEGACY_STORAGE_KEY]: '{"state":{"theme":"light"}}',
    });
    migrateLegacyStorage(s);
    expect(s.getItem(STORAGE_KEY)).toBe('{"state":{"theme":"light"}}');
    expect(s.getItem(LEGACY_STORAGE_KEY)).toBeNull();
  });

  it("never overwrites data already under the new key", () => {
    const s = memoryStorage({
      [LEGACY_STORAGE_KEY]: "old",
      [STORAGE_KEY]: "new",
    });
    migrateLegacyStorage(s);
    expect(s.getItem(STORAGE_KEY)).toBe("new");
    expect(s.getItem(LEGACY_STORAGE_KEY)).toBeNull();
  });

  it("does nothing when there is no old data", () => {
    const s = memoryStorage({ [STORAGE_KEY]: "new" });
    migrateLegacyStorage(s);
    expect(s.getItem(STORAGE_KEY)).toBe("new");
  });
});
