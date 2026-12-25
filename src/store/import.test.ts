import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixture } from "@/lib/formats/__fixtures__/read";
import { parseBackup } from "@/lib/formats/backup";
import { parseCurl } from "@/lib/formats/curl";
import { prepareImport } from "@/lib/formats/detect";
import { flattenRequests, updateNode } from "@/lib/tree";
import { isDraftDirty, useAppStore } from "./useAppStore";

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

describe("syncing with a spec (#144)", () => {
  const imported = () => {
    const plan = prepareImport(
      JSON.stringify({
        openapi: "3.0.3",
        info: { title: "A" },
        paths: { "/a": { get: {} }, "/b": { get: {} } },
      }),
    );
    if (plan.format !== "openapi") throw new Error("not OpenAPI");
    store().importCollection(plan.collection);
    return flattenRequests([plan.collection]).map((r) => r.node.id);
  };

  it("updates open tabs, except ones with unsaved edits", () => {
    const [a, b] = imported();
    store().openRequest(a);
    store().openRequest(b);
    store().setUrl("https://edited.test");
    let tree = store().collections;
    for (const id of [a, b])
      tree = updateNode(tree, id, (n) =>
        n.type === "request"
          ? { ...n, request: { ...n.request, method: "PUT" } }
          : n,
      );
    store().replaceCollection(tree[0]);
    expect(store().draft).toMatchObject({
      url: "https://edited.test",
      method: "GET",
    });
    store().openRequest(a);
    expect(store().draft.method).toBe("PUT");
    expect(isDraftDirty(store())).toBe(false);
  });

  it("reads a spec through the proxy with the collection's variables", async () => {
    imported();
    const { id } = store().collections[0];
    store().setFolderVariables(id, [
      { id: "v", key: "host", value: "https://specs.test", enabled: true },
    ]);
    const fetch = vi.fn(async () =>
      Response.json({ ok: true, status: 200, body: "text" }),
    );
    vi.stubGlobal("fetch", fetch);
    expect(await store().fetchDocument("{{host}}/api.json", id)).toBe("text");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/proxy");
    expect(JSON.parse(init.body as string).url).toBe(
      "https://specs.test/api.json",
    );
  });
});
