import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "./useAppStore";

const initial = useAppStore.getState();
const store = () => useAppStore.getState();
const vars = [
  { id: "v", key: "baseUrl", value: "https://x.test", enabled: true },
];

beforeEach(() => useAppStore.setState(initial, true));

describe("importEnvironment (#18)", () => {
  it("adds the variables as an environment and activates it if none is active", () => {
    const first = store().importEnvironment("Demo", vars);
    expect(first).toMatchObject({ name: "Demo", activated: true });
    expect(store().activeEnvironmentId).toBe(first.id);
    expect(store().environments.at(-1)?.variables).toEqual(vars);

    const second = store().importEnvironment("Demo", vars);
    expect(second).toMatchObject({ name: "Demo (2)", activated: false });
    expect(store().activeEnvironmentId).toBe(first.id);
  });
});
