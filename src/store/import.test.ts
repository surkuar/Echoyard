import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixture } from "@/lib/formats/__fixtures__/read";
import { parseBackup } from "@/lib/formats/backup";
import { parseCurl } from "@/lib/formats/curl";
import { useAppStore } from "./useAppStore";

const initial = useAppStore.getState();
const store = () => useAppStore.getState();

beforeEach(() => useAppStore.setState(initial, true));
afterEach(() => vi.unstubAllGlobals());

describe("openDraft", () => {
  it("opens a parsed cURL request in a tab", () => {
    const { request } = parseCurl("curl -X POST https://x.test/a -d a=1");
    store().openDraft(request);
    expect(store().draft).toMatchObject({
      method: "POST",
      url: "https://x.test/a",
      savedId: undefined,
    });

    store().setUrl("https://x.test/edited");
    store().openDraft(parseCurl("curl https://x.test/b").request);
    // It opens in a new tab, so the edits aren't lost.
    expect(store().draft.url).toBe("https://x.test/b");
    expect(store().tabs).toHaveLength(2);
  });
});

describe("restoreBackup", () => {
  it("adds the backup's data and saves its mock servers", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    const before = store().environments.length;
    const { backup } = parseBackup(JSON.parse(fixture("backup-v1.json")));

    const added = store().restoreBackup(backup);
    expect(added).toEqual({
      globals: 0,
      collections: 1,
      environments: 2,
      history: 1,
      mockServers: 1,
    });
    expect(store().collections[0].name).toBe("Demo API");
    expect(store().environments).toHaveLength(before + 2);
    expect(store().environments[before].name).toBe("Development (2)");
    expect(store().history).toHaveLength(1);
    expect(store().mockServers[0].slug).toBe("users");

    await vi.runAllTimersAsync();
    expect(fetch).toHaveBeenCalledWith(
      `/api/mocks/${store().mockServers[0].id}`,
      expect.objectContaining({ method: "PUT" }),
    );
    vi.useRealTimers();
  });
});
