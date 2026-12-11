import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSafeStorage, isQuotaError } from "./safeStorage";

function memoryStorage(failWith?: () => Error): Storage & {
  data: Map<string, string>;
  writes: number;
} {
  const data = new Map<string, string>();
  const s = {
    data,
    writes: 0,
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k: string) => data.get(k) ?? null,
    key: (i: number) => [...data.keys()][i] ?? null,
    removeItem: (k: string) => void data.delete(k),
    setItem: (k: string, v: string) => {
      s.writes++;
      if (failWith) throw failWith();
      data.set(k, v);
    },
  };
  return s;
}

const quota = () =>
  Object.assign(new Error("The quota has been exceeded."), {
    name: "QuotaExceededError",
  });

describe("createSafeStorage (#17)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("writes the first change at once and batches the rest", () => {
    const mem = memoryStorage();
    const onError = vi.fn();
    const storage = createSafeStorage(() => mem, onError, 100);
    storage.setItem("k", "1");
    expect(mem.data.get("k")).toBe("1");
    storage.setItem("k", "2");
    storage.setItem("k", "3");
    expect(mem.writes).toBe(1);
    expect(storage.getItem("k")).toBe("3");
    vi.advanceTimersByTime(100);
    expect(mem.writes).toBe(2);
    expect(mem.data.get("k")).toBe("3");
    expect(onError).toHaveBeenLastCalledWith(null);
  });

  it("doesn't write values storage already holds", () => {
    const mem = memoryStorage();
    mem.data.set("k", "same");
    const storage = createSafeStorage(
      () => mem,
      () => {},
    );
    expect(storage.getItem("k")).toBe("same");
    storage.setItem("k", "same");
    storage.setItem("k", "same");
    storage.flush();
    expect(mem.writes).toBe(0);
  });

  it("reports a full storage instead of throwing", () => {
    const onError = vi.fn();
    const storage = createSafeStorage(() => memoryStorage(quota), onError);
    expect(() => {
      storage.setItem("k", "v");
      storage.setItem("k", "w");
      storage.flush();
    }).not.toThrow();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ name: "QuotaExceededError" }),
    );
  });

  it("flush writes immediately and removeItem drops pending writes", () => {
    const mem = memoryStorage();
    const storage = createSafeStorage(
      () => mem,
      () => {},
    );
    storage.setItem("a", "1");
    storage.setItem("a", "2");
    storage.flush();
    expect(mem.data.get("a")).toBe("2");
    storage.setItem("a", "3");
    storage.removeItem("a");
    vi.runAllTimers();
    expect(mem.data.has("a")).toBe(false);
  });

  it("returns null when storage can't be read", () => {
    const storage = createSafeStorage(
      () => {
        throw new Error("denied");
      },
      () => {},
    );
    expect(storage.getItem("a")).toBeNull();
    expect(() => storage.removeItem("a")).not.toThrow();
  });
});

describe("isQuotaError", () => {
  it("recognises quota errors across browsers", () => {
    expect(isQuotaError(quota())).toBe(true);
    expect(
      isQuotaError(
        Object.assign(new Error("x"), { name: "NS_ERROR_DOM_QUOTA_REACHED" }),
      ),
    ).toBe(true);
    expect(isQuotaError(new Error("denied"))).toBe(false);
  });
});
