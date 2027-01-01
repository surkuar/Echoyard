import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newAssertion } from "@/lib/assertions";
import { findNode } from "@/lib/tree";
import { newRequest } from "@/lib/utils";
import type { CollectionFolder, ProxyResult } from "@/lib/types";
import {
  isDraftDirty,
  normalizeTabs,
  selectSending,
  selectTabs,
  useAppStore,
} from "./useAppStore";

const initial = useAppStore.getState();
const store = () => useAppStore.getState();

/** A collection with requests "A" and "B"; returns their saved ids. */
function seed(): { a: string; b: string } {
  const collection = store().addCollection("C");
  store().newDraft();
  store().updateDraft({ name: "A", url: "https://a.test" });
  store().saveDraftAs(collection, "A");
  const a = store().draft.savedId!;
  store().newDraft();
  store().updateDraft({ url: "https://b.test" });
  store().saveDraftAs(collection, "B");
  const b = store().draft.savedId!;
  return { a, b };
}

beforeEach(() => useAppStore.setState(initial, true));

describe("request tabs (#24)", () => {
  const tabNames = () => selectTabs(store()).map((t) => t.draft.name);

  it("opens requests in tabs, and focuses one that's already open", () => {
    const { a, b } = seed();
    store().openRequest(a);
    store().setUrl("https://a.test/edited");
    expect(isDraftDirty(store())).toBe(true);

    // Another request opens in its own tab; the edits stay in theirs.
    store().openRequest(b);
    expect(store().draft.savedId).toBe(b);
    store().openRequest(a);
    expect(store().draft.url).toBe("https://a.test/edited");
    expect(tabNames().filter((n) => n === "A")).toHaveLength(1);
  });

  it("reuses an untouched, unsent tab instead of adding one", () => {
    store().newDraft();
    const before = store().tabs.length;
    store().newDraft();
    expect(store().tabs.length).toBe(before);
    store().setUrl("https://x.test");
    store().newDraft();
    expect(store().tabs.length).toBe(before + 1);
  });

  it("keeps each tab's draft and response when switching", () => {
    const first = store().activeTabId;
    store().setUrl("https://one.test");
    useAppStore.setState({ result: { ok: false, error: "one", timeMs: 1 } });
    store().newDraft();
    const second = store().activeTabId;
    expect(second).not.toBe(first);
    expect(store().result).toBeNull();
    store().setUrl("https://two.test");

    store().activateTab(first);
    expect(store().draft.url).toBe("https://one.test");
    expect(store().result).toMatchObject({ error: "one" });
    store().activateTab(second);
    expect(store().draft.url).toBe("https://two.test");
    expect(store().result).toBeNull();
    store().activateTab("missing");
    expect(store().activeTabId).toBe(second);

    store().moveTab(second, 0);
    expect(store().tabs.map((t) => t.id)).toEqual([second, first]);
    store().moveTab("missing", 0);
    expect(store().tabs.map((t) => t.id)).toEqual([second, first]);
  });

  it("closes clean tabs at once, and asks about unsaved edits", () => {
    const { a, b } = seed();
    // seed() left "B" open in a tab next to "A"'s.
    store().openRequest(a);
    const tabA = store().activeTabId;
    store().openRequest(b);
    const tabB = store().activeTabId;
    store().closeTab(tabB);
    expect(store().pendingClose).toBeNull();
    expect(store().tabs.some((t) => t.id === tabB)).toBe(false);
    expect(store().activeTabId).toBe(tabA);

    store().setUrl("https://a.test/edited");
    store().openRequest(b);
    store().closeTab(tabA);
    // The tab with edits is shown, and the close waits for an answer.
    expect(store().pendingClose).toBe(tabA);
    expect(store().activeTabId).toBe(tabA);
    store().cancelClose();
    expect(store().pendingClose).toBeNull();
    expect(store().tabs.some((t) => t.id === tabA)).toBe(true);

    store().closeTab(tabA);
    store().confirmClose();
    expect(store().tabs.some((t) => t.id === tabA)).toBe(false);
    store().openRequest(a);
    expect(store().draft.url).toBe("https://a.test");
  });

  it("closing a background tab leaves the active one alone", () => {
    const { a, b } = seed();
    store().openRequest(a);
    const tabA = store().activeTabId;
    store().openRequest(b);
    store().closeTab(tabA);
    expect(store().draft.savedId).toBe(b);
    store().closeTab("missing");
    store().confirmClose();
    expect(store().draft.savedId).toBe(b);
  });

  it("closing the last tab leaves a new, empty one", () => {
    for (const t of [...store().tabs]) {
      store().closeTab(t.id);
      if (store().pendingClose) store().confirmClose();
    }
    expect(store().tabs).toHaveLength(1);
    expect(store().draft.url).toBe("");
    expect(store().activeTabId).toBe(store().tabs[0].id);
  });

  it("renames and unlinks requests in every open tab", () => {
    const { a, b } = seed();
    store().openRequest(a);
    store().openRequest(b);
    store().renameItem(a, "Renamed");
    store().deleteItem(a);
    const tab = selectTabs(store()).find((t) => t.draft.name === "Renamed");
    expect(tab?.draft.savedId).toBeUndefined();
    expect(store().draft.savedId).toBe(b);
  });

  it("opens history entries in a tab", () => {
    useAppStore.setState({
      history: [
        {
          id: "h1",
          sentAt: new Date().toISOString(),
          request: { ...store().draft, url: "https://h.test" },
        },
      ],
    });
    store().updateDraft({ body: { ...store().draft.body, raw: "long body" } });
    store().openHistory("h1");
    expect(store().draft.url).toBe("https://h.test");
    expect(
      selectTabs(store()).some((t) => t.draft.body.raw === "long body"),
    ).toBe(true);
    store().openHistory("missing");
    expect(store().draft.url).toBe("https://h.test");
  });

  it("gives old saved data one tab", () => {
    const draft = store().draft;
    const fixed = normalizeTabs({
      draft,
      tabs: undefined,
      activeTabId: undefined as string | undefined,
    });
    expect(fixed.tabs).toEqual([
      { id: fixed.activeTabId, draft, draftBaseline: undefined },
    ]);
    expect(normalizeTabs({ tabs: [] })).toEqual({ tabs: [] });
    const ok = { draft, tabs: [{ id: "t", draft }], activeTabId: "t" };
    expect(normalizeTabs(ok)).toBe(ok);
  });
});

describe("responses in flight (#13)", () => {
  let resolve: (r: ProxyResult) => void;

  beforeEach(() => {
    vi.stubGlobal("window", { location: { origin: "http://localhost" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((r) => {
            resolve = (result) => r({ json: async () => result });
          }),
      ),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const ok: ProxyResult = {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: [],
    cookies: [],
    body: "A's body",
    bodyEncoding: "utf8",
    contentType: "text/plain",
    sizeBytes: 8,
    timeMs: 5,
    url: "https://a.test",
  };

  it("records what was sent and doesn't show it under another request", async () => {
    const { a, b } = seed();
    store().openRequest(a);
    const sending = store().send();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(selectSending(store())).toBe(true);

    store().openRequest(b);
    expect(selectSending(store())).toBe(false);
    resolve(ok);
    await sending;

    expect(store().result).toBeNull();
    expect(store().history[0].request.url).toBe("https://a.test");
    expect(store().history[0].status).toBe(200);
    expect(store().sendingIds).toEqual([]);
  });

  it("records the request as sent even if it is edited meanwhile", async () => {
    const { a } = seed();
    store().openRequest(a);
    const sending = store().send();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    store().setUrl("https://a.test/edited");
    resolve(ok);
    await sending;
    expect(store().result).toEqual(ok);
    expect(store().history[0].request.url).toBe("https://a.test");
  });
});

describe("sent drafts (#12)", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { location: { origin: "http://localhost" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        json: async () => ({ ok: false, error: "x", timeMs: 1 }),
      })),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("doesn't ask about an unsaved draft once it was sent, since history has it", async () => {
    store().newDraft();
    store().setUrl("https://scratch.test");
    expect(isDraftDirty(store())).toBe(true);
    await store().send();
    expect(isDraftDirty(store())).toBe(false);
    store().setUrl("https://scratch.test/more");
    expect(isDraftDirty(store())).toBe(true);
  });
});

describe("adding a request to a folder", () => {
  it("creates an empty request in the folder and opens it", () => {
    const collection = store().addCollection("C");
    const folder = store().addFolder(collection, "F");
    const id = store().addRequest(folder);

    const parent = findNode(store().collections, folder) as CollectionFolder;
    expect(parent.children.map((c) => c.id)).toEqual([id]);
    const node = findNode(store().collections, id);
    expect(node?.type === "request" && node.request.name).toBe("New request");
    expect(store().draft.savedId).toBe(id);
    expect(store().draft.url).toBe("");
    expect(isDraftDirty(store())).toBe(false);

    store().renameItem(id, "List users");
    expect(store().draft.name).toBe("List users");
    expect(isDraftDirty(store())).toBe(false);
  });

  it("opens the new request in a tab, keeping unsaved edits in theirs", () => {
    const { a } = seed();
    store().openRequest(a);
    store().setUrl("https://a.test/edited");
    const collection = store().collections[0].id;
    const id = store().addRequest(collection);

    expect(findNode(store().collections, id)).toBeDefined();
    expect(store().draft.savedId).toBe(id);
    store().openRequest(a);
    expect(store().draft.url).toBe("https://a.test/edited");
  });
});

describe("cancel and timeout (#23)", () => {
  let last: { body?: { timeoutMs?: number } } = {};
  // A function, so TypeScript doesn't narrow `last` between awaits.
  const sentTimeout = () => last.body?.timeoutMs;

  beforeEach(() => {
    last = {};
    vi.stubGlobal("window", { location: { origin: "http://localhost" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            last.body = JSON.parse(String(init.body));
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      ),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("cancels the request in flight without adding it to history", async () => {
    const { a } = seed();
    store().openRequest(a);
    const sending = store().send();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    store().cancelSend();
    await sending;
    expect(store().result).toMatchObject({
      ok: false,
      error: "Request cancelled",
    });
    expect(store().history).toEqual([]);
    expect(selectSending(store())).toBe(false);
  });

  it("treats a cancel during a script's sendRequest as a cancel (#108)", async () => {
    store().newDraft();
    store().updateDraft({
      url: "https://a.test",
      scripts: { pre: 'await sendRequest("https://slow.test/")' },
    });
    const sending = store().send();
    await vi.waitFor(() => expect(last.body).toBeDefined());
    store().cancelSend();
    await sending;
    expect(store().result).toMatchObject({
      ok: false,
      error: "Request cancelled",
    });
    expect(store().history).toEqual([]);
  });

  it("sends the request's timeout, or the default", async () => {
    const { a } = seed();
    store().openRequest(a);
    store().setDefaultTimeoutMs(45_000);
    let sending = store().send();
    await vi.waitFor(() => expect(last.body).toBeDefined());
    expect(sentTimeout()).toBe(45_000);
    store().cancelSend();
    await sending;

    last = {};
    store().updateDraft({ timeoutMs: 2_000 });
    sending = store().send();
    await vi.waitFor(() => expect(last.body).toBeDefined());
    expect(sentTimeout()).toBe(2_000);
    store().cancelSend();
    await sending;
  });
});

describe("inherited auth (#54)", () => {
  let sent: { headers: [string, string][] }[] = [];
  beforeEach(() => {
    sent = [];
    vi.stubGlobal("window", { location: { origin: "http://localhost" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        sent.push(JSON.parse(init.body));
        return { json: async () => ({ ok: false, error: "x", timeMs: 1 }) };
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("new requests in a collection inherit, and send the folder's auth", async () => {
    const collection = store().addCollection("C");
    store().setFolderAuth(collection, { type: "bearer", token: "{{tok}}" });
    const env = store().addEnvironment("Dev");
    store().setActiveEnvironment(env);
    store().updateEnvironment(env, {
      variables: [{ id: "v", key: "tok", value: "abc", enabled: true }],
    });
    const id = store().addRequest(collection);
    expect(store().draft.savedId).toBe(id);
    expect(store().draft.auth).toEqual({ type: "inherit" });
    store().setUrl("https://a.test");

    expect(store().resolvedRequest().headers).toContainEqual([
      "Authorization",
      "Bearer abc",
    ]);
    await store().send();
    expect(sent[0].headers).toContainEqual(["Authorization", "Bearer abc"]);
    // History keeps the auth that was sent; the request keeps Inherit.
    expect(store().history[0].request.auth).toEqual({
      type: "bearer",
      token: "{{tok}}",
    });
    expect(store().draft.auth).toEqual({ type: "inherit" });
  });

  it("opens and closes the folder auth dialog", () => {
    expect(store().folderAuthId).toBeNull();
    store().editFolderAuth("x");
    expect(store().folderAuthId).toBe("x");
    store().editFolderAuth(null);
    expect(store().folderAuthId).toBeNull();
  });
});

describe("cookie jar (#25)", () => {
  let sent: { headers: [string, string][] }[] = [];
  beforeEach(() => {
    sent = [];
    vi.stubGlobal("window", { location: { origin: "http://localhost" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const req = JSON.parse(init.body);
        sent.push(req);
        return {
          json: async () => ({
            ok: true,
            status: 200,
            statusText: "OK",
            headers: [],
            cookies: [
              {
                name: "sid",
                value: `s${sent.length}`,
                path: "/",
                httpOnly: true,
                secure: false,
              },
            ],
            body: "",
            bodyEncoding: "utf8",
            contentType: "",
            sizeBytes: 0,
            timeMs: 1,
            url: req.url,
          }),
        };
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const cookieOf = (i: number) =>
    sent[i].headers.find(([k]) => k.toLowerCase() === "cookie")?.[1];

  it("keeps cookies from responses and sends them with later requests", async () => {
    store().newDraft();
    store().setUrl("https://api.test/login");
    await store().send();
    expect(cookieOf(0)).toBeUndefined();
    expect(store().cookieJar).toMatchObject([
      { name: "sid", value: "s1", domain: "api.test", hostOnly: true },
    ]);

    store().setUrl("https://api.test/me");
    await store().send();
    expect(cookieOf(1)).toBe("sid=s1");
    expect(store().cookieJar).toHaveLength(1);
    expect(store().cookieJar[0].value).toBe("s2");

    // Another host doesn't get them.
    store().setUrl("https://other.test/");
    await store().send();
    expect(cookieOf(2)).toBeUndefined();

    // Turned off for this request, or replaced by its own Cookie header.
    store().setUrl("https://api.test/me");
    store().updateDraft({ sendCookies: false });
    await store().send();
    expect(cookieOf(3)).toBeUndefined();
    store().updateDraft({
      sendCookies: undefined,
      headers: [{ id: "h", key: "Cookie", value: "mine=1", enabled: true }],
    });
    await store().send();
    expect(cookieOf(4)).toBe("mine=1");
  });

  it("opens the cookie manager and edits the jar", () => {
    store().openCookieManager(true);
    expect(store().cookieManagerOpen).toBe(true);
    store().setCookieJar([]);
    expect(store().cookieJar).toEqual([]);
    store().openCookieManager(false);
    expect(store().cookieManagerOpen).toBe(false);
  });
});

describe("executeRequest for the collection runner (#49)", () => {
  let sent: { url: string; headers: [string, string][] }[] = [];
  beforeEach(() => {
    sent = [];
    vi.stubGlobal("window", { location: { origin: "http://localhost" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (_url: string, init: { body: string; signal?: AbortSignal }) => {
          if (init.signal?.aborted) throw new DOMException("x", "AbortError");
          const req = JSON.parse(init.body);
          if (req.url.includes("down")) throw new Error("offline");
          sent.push(req);
          return {
            json: async () => ({
              ok: true,
              status: 200,
              statusText: "OK",
              headers: [],
              cookies: [],
              body: '{"user":"ada"}',
              bodyEncoding: "utf8",
              contentType: "application/json",
              sizeBytes: 14,
              timeMs: 1,
              url: req.url,
            }),
          };
        },
      ),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("uses the chosen environment, data variables and inherited auth", async () => {
    const collection = store().addCollection("C");
    store().setFolderAuth(collection, { type: "bearer", token: "{{tok}}" });
    const dev = store().addEnvironment("Dev");
    store().updateEnvironment(dev, {
      variables: [
        { id: "1", key: "host", value: "https://dev.test", enabled: true },
        { id: "2", key: "tok", value: "dev-token", enabled: true },
        { id: "3", key: "user", value: "env-user", enabled: true },
      ],
    });
    const id = store().addRequest(collection);
    const node = findNode(store().collections, id);
    if (node?.type !== "request") throw new Error("no request");
    const draft = {
      ...node.request,
      url: "{{host}}/users/{{user}}",
      assertions: [
        {
          id: "a",
          enabled: true,
          target: "res.body.user",
          operator: "eq" as const,
          expected: "{{user}}",
        },
      ],
    };
    const before = store().draft;

    const result = await store().executeRequest(draft, {
      environmentId: dev,
      variables: { user: "ada" },
    });
    expect(sent[0].url).toBe("https://dev.test/users/ada");
    expect(sent[0].headers).toContainEqual([
      "Authorization",
      "Bearer dev-token",
    ]);
    expect(result.ok && result.tests).toEqual([
      expect.objectContaining({ passed: true }),
    ]);
    // The open tab and history are left alone unless asked.
    expect(store().draft).toBe(before);
    expect(store().history).toHaveLength(0);

    await store().executeRequest(draft, {
      environmentId: null,
      addToHistory: true,
    });
    expect(sent[1].url).toBe("{{host}}/users/{{user}}");
    expect(store().history).toHaveLength(1);
  });

  it("reports an unreachable proxy, and rejects when cancelled", async () => {
    const down = newRequest({ url: "https://down.test" });
    const result = await store().executeRequest(down);
    expect(result).toMatchObject({
      ok: false,
      error: "Could not reach the local proxy: offline",
    });
    const abort = new AbortController();
    abort.abort();
    await expect(
      store().executeRequest(newRequest({ url: "https://x.test" }), {
        signal: abort.signal,
      }),
    ).rejects.toThrow();
  });

  it("opens and closes the runner", () => {
    store().openRunner("c");
    expect(store().runnerTargetId).toBe("c");
    store().openRunner(null);
    expect(store().runnerTargetId).toBeNull();
  });
});

it("appends response assertions to the matching active draft only (#137)", () => {
  store().setUrl("https://one.test");
  const tab = store().activeTabId;
  const draft = store().draft.id;
  const existing = newAssertion({ target: "res.status", expected: "200" });
  const row = newAssertion({ target: "res.body.id", expected: "42" });
  store().updateDraft({ assertions: [existing] });
  expect(store().appendResponseAssertion(tab, draft, row)).toBe(true);
  expect(store().draft.assertions).toEqual([existing, row]);
  expect(isDraftDirty(store())).toBe(true);
  expect(store().appendResponseAssertion(tab, "other-draft", row)).toBe(false);
  store().newDraft();
  expect(store().appendResponseAssertion(tab, draft, row)).toBe(false);
  expect(store().draft.assertions ?? []).toEqual([]);
  store().activateTab(tab);
  expect(store().draft.assertions).toEqual([existing, row]);
});
