import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PUT } from "@/app/api/workspace/route";
import { GET as VERSION } from "@/app/api/workspace/version/route";
import { useAppStore } from "./useAppStore";
import {
  MARKER_KEY,
  POLL_MS,
  SET_ASIDE_KEY,
  startWorkspaceSync,
  useWorkspaceStore,
} from "./workspaceSync";

vi.mock("next/server", () => ({ connection: async () => {} }));

const initial = useAppStore.getState();
let dir: string;
let storage: Map<string, string>;
let stop: (() => void) | undefined;

const memory = {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
};

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "echoyard-sync-"));
  process.env.ECHOYARD_WORKSPACE_DIR = dir;
  storage = new Map();
  useAppStore.setState(initial, true);
  useWorkspaceStore.setState({
    dir: null,
    error: null,
    warnings: [],
    setAside: null,
  });
  // The routes themselves stand in for the server.
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (url === "/api/workspace/version") return VERSION();
    if (init?.method === "PUT")
      return PUT(new Request(`http://localhost${url}`, init));
    return GET();
  });
  const events = { addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal("window", events);
  vi.stubGlobal("document", { ...events, visibilityState: "visible" });
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});

afterEach(async () => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete process.env.ECHOYARD_WORKSPACE_DIR;
  await rm(dir, { recursive: true, force: true });
});

const file = (rel: string) => readFile(path.join(dir, rel), "utf8");
const envFile = "environments/Development.yml";

async function write(rel: string, content: string) {
  await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
  await writeFile(path.join(dir, rel), content);
}

const eventually = (check: () => unknown) =>
  vi.waitFor(check, { timeout: 4000, interval: 20 });

async function start() {
  stop = startWorkspaceSync(memory);
  await eventually(() => expect(storage.has(MARKER_KEY)).toBe(true));
}

const names = () => useAppStore.getState().environments.map((e) => e.name);
const collection = () => useAppStore.getState().collections[0];

const REQUEST = (method: string) =>
  `# echoyard: {"id":"r1"}\ninfo: {name: Get, type: http}\nhttp: {method: ${method}, url: "https://x.test"}\n`;

describe("workspace sync (#51)", () => {
  it("fills an empty folder from the browser, then saves changes", async () => {
    await start();
    expect(await file(envFile)).toContain("baseUrl");
    expect(useWorkspaceStore.getState().dir).toBe(dir);
    useAppStore.getState().addCollection("Mine");
    await eventually(async () =>
      expect(await file("collections/Mine/opencollection.yml")).toContain(
        "name: Mine",
      ),
    );
  });

  it("loads a folder that has data, keeping what it replaced", async () => {
    await write("environments/Theirs.yml", "name: Theirs\n");
    await start();
    expect(names()).toEqual(["Theirs"]);
    expect(storage.get(SET_ASIDE_KEY)).toContain("Development");
    expect(useWorkspaceStore.getState().setAside).not.toBeNull();
    useWorkspaceStore.getState().dismissSetAside();
    expect(useWorkspaceStore.getState().setAside).toBeNull();
  });

  it("picks up changes made to the files", async () => {
    await write("collections/C/get.yml", REQUEST("GET"));
    await start();
    useAppStore.getState().openRequest("r1");
    await write("collections/C/get.yml", REQUEST("PUT"));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    // An open request without edits follows its file.
    await eventually(() =>
      expect(useAppStore.getState().draft.method).toBe("PUT"),
    );
    // Its own saves come back without being taken for someone else's.
    expect(useWorkspaceStore.getState().error).toBeNull();
  });

  it("keeps unsaved edits, and unlinks a request that is gone", async () => {
    await write("collections/C/get.yml", REQUEST("GET"));
    await start();
    useAppStore.getState().openRequest("r1");
    useAppStore.getState().updateDraft({ method: "DELETE" });
    await write("collections/C/get.yml", REQUEST("PUT"));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await eventually(() =>
      expect(
        (collection().children[0] as { request: { method: string } }).request
          .method,
      ).toBe("PUT"),
    );
    expect(useAppStore.getState().draft.method).toBe("DELETE");

    await rm(path.join(dir, "collections/C/get.yml"));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await eventually(() =>
      expect(useAppStore.getState().draft.savedId).toBeUndefined(),
    );
    expect(useAppStore.getState().draft.method).toBe("DELETE");
  });

  it("lets the files win when both changed", async () => {
    await start();
    await write("environments/Theirs.yml", "name: Theirs\n");
    useAppStore.getState().addEnvironment("Mine");
    await eventually(() => expect(names()).toContain("Theirs"));
    expect(names()).not.toContain("Mine");
    expect(storage.get(SET_ASIDE_KEY)).toContain("Mine");
  });

  it("writes on the next load what didn't reach the folder", async () => {
    await start();
    stop!();
    useAppStore.getState().addEnvironment("Late");
    stop = startWorkspaceSync(memory);
    await eventually(async () =>
      expect(await file("environments/Late.yml")).toContain("name: Late"),
    );
    expect(storage.has(SET_ASIDE_KEY)).toBe(false);
  });

  it("replaces nothing when the old data can't be kept", async () => {
    await write("environments/Theirs.yml", "name: Theirs\n");
    stop = startWorkspaceSync({
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
    });
    await eventually(() =>
      expect(useWorkspaceStore.getState().error).toContain("full"),
    );
    expect(names()).toContain("Development");
  });

  it("does nothing without a workspace", async () => {
    delete process.env.ECHOYARD_WORKSPACE_DIR;
    stop = startWorkspaceSync(memory);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(useWorkspaceStore.getState().dir).toBeNull();
    expect(storage.size).toBe(0);
  });
});
