import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findNode } from "@/lib/tree";
import type { CollectionFolder, ProxyResult } from "@/lib/types";
import { isDraftDirty, selectSending, useAppStore } from "./useAppStore";

const initial = useAppStore.getState();
const store = () => useAppStore.getState();

/** A collection with requests "A" and "B"; returns their saved ids. */
function seed(): { a: string; b: string } {
  const collection = store().addCollection("C");
  store().newDraft();
  store().updateDraft({ name: "A", url: "https://a.test" });
  store().saveDraftAs(collection, "A");
  const a = store().draft.savedId!;
  useAppStore.setState({ pendingOpen: null });
  store().newDraft();
  store().updateDraft({ url: "https://b.test" });
  store().saveDraftAs(collection, "B");
  const b = store().draft.savedId!;
  return { a, b };
}

beforeEach(() => useAppStore.setState(initial, true));

describe("unsaved edits (#12)", () => {
  it("asks before opening another request over unsaved edits", () => {
    const { a, b } = seed();
    store().openRequest(a);
    store().setUrl("https://a.test/edited");
    expect(isDraftDirty(store())).toBe(true);

    store().openRequest(b);
    expect(store().pendingOpen).toEqual({ kind: "request", id: b });
    expect(store().draft.url).toBe("https://a.test/edited");

    store().cancelOpen();
    expect(store().pendingOpen).toBeNull();
    expect(store().draft.url).toBe("https://a.test/edited");

    store().openRequest(b);
    store().saveDraft();
    store().continueOpen();
    expect(store().draft.savedId).toBe(b);
    store().openRequest(a);
    expect(store().draft.url).toBe("https://a.test/edited");
  });

  it("discards edits only when told to", () => {
    const { a, b } = seed();
    store().openRequest(a);
    store().updateDraft({ name: "changed" });
    store().openRequest(b);
    store().continueOpen();
    expect(store().draft.savedId).toBe(b);
    store().openRequest(a);
    expect(store().draft.name).toBe("A");
  });

  it("keeps edits when the open request is clicked again", () => {
    const { a } = seed();
    store().openRequest(a);
    store().setUrl("https://a.test/edited");
    store().openRequest(a);
    expect(store().pendingOpen).toBeNull();
    expect(store().draft.url).toBe("https://a.test/edited");
  });

  it("protects never-saved drafts from New and history entries", () => {
    useAppStore.setState({
      history: [
        {
          id: "h1",
          sentAt: new Date().toISOString(),
          request: { ...store().draft, url: "https://h.test" },
        },
      ],
    });
    store().newDraft();
    expect(store().pendingOpen).toBeNull(); // untouched draft: no prompt
    store().updateDraft({ body: { ...store().draft.body, raw: "long body" } });
    store().openHistory("h1");
    expect(store().pendingOpen).toEqual({ kind: "history", id: "h1" });
    store().newDraft();
    expect(store().pendingOpen).toEqual({ kind: "new" });
    store().continueOpen();
    expect(store().draft.body.raw).toBe("");
    expect(isDraftDirty(store())).toBe(false);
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

  it("asks before replacing unsaved edits, but still adds the request", () => {
    const { a } = seed();
    store().openRequest(a);
    store().setUrl("https://a.test/edited");
    const collection = store().collections[0].id;
    const id = store().addRequest(collection);

    expect(findNode(store().collections, id)).toBeDefined();
    expect(store().pendingOpen).toEqual({ kind: "request", id });
    expect(store().draft.url).toBe("https://a.test/edited");
    store().continueOpen();
    expect(store().draft.savedId).toBe(id);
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
