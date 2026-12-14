import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PUT } from "./route";
import { GET as VERSION } from "./version/route";

vi.mock("next/server", () => ({ connection: async () => {} }));

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "echoyard-workspace-"));
  process.env.ECHOYARD_WORKSPACE_DIR = dir;
});
afterEach(async () => {
  delete process.env.ECHOYARD_WORKSPACE_DIR;
  await rm(dir, { recursive: true, force: true });
});

const put = (body: unknown) =>
  PUT(
    new Request("http://localhost/api/workspace", {
      method: "PUT",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

const version = async () =>
  ((await (await VERSION()).json()) as { version: string }).version;

const environments = [{ id: "e", name: "Local", variables: [] }];

describe("/api/workspace (#51)", () => {
  it("is off without ECHOYARD_WORKSPACE_DIR", async () => {
    delete process.env.ECHOYARD_WORKSPACE_DIR;
    expect(await (await GET()).json()).toEqual({ enabled: false });
    expect(await (await VERSION()).json()).toEqual({ version: null });
    expect((await put({})).status).toBe(404);
  });

  it("saves and returns what the folder holds", async () => {
    const before = await (await GET()).json();
    expect(before).toMatchObject({ enabled: true, collections: [] });
    const saved = await put({
      baseVersion: before.version,
      collections: [],
      environments,
    });
    expect(saved.status).toBe(200);
    const { version: after } = await saved.json();
    expect(after).not.toBe(before.version);
    expect(await version()).toBe(after);
    expect((await (await GET()).json()).environments).toEqual(environments);
  });

  it("answers 409 when the files changed first", async () => {
    const baseVersion = await version();
    await put({ baseVersion, collections: [], environments });
    const res = await put({
      baseVersion,
      collections: [],
      environments: [],
    });
    expect(res.status).toBe(409);
    expect((await (await GET()).json()).environments).toHaveLength(1);
  });

  it("refuses data it can't read, writing nothing", async () => {
    const baseVersion = await version();
    await put({ baseVersion, collections: [], environments });
    const current = await version();
    for (const body of [
      "{",
      { collections: [], environments: [] },
      { baseVersion: current, environments: [] },
      { baseVersion: current, collections: [{}], environments: [] },
    ])
      expect((await put(body)).status).toBe(400);
    expect(await version()).toBe(current);
    expect(
      await readFile(path.join(dir, "environments", "Local.yml"), "utf8"),
    ).toContain("name: Local");
  });

  it("reports a folder it can't use", async () => {
    const file = path.join(dir, "not-a-folder");
    await writeFile(file, "");
    process.env.ECHOYARD_WORKSPACE_DIR = file;
    const res = await put({
      baseVersion: await version(),
      collections: [],
      environments,
    });
    expect(res.status).toBe(500);
  });
});
