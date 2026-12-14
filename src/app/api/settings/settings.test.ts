import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PUT } from "./route";

vi.mock("next/server", () => ({ connection: async () => {} }));

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "echoyard-settings-"));
  process.env.ECHOYARD_DATA_DIR = dir;
});
afterEach(async () => {
  delete process.env.ECHOYARD_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

const put = (body: string) =>
  PUT(new Request("http://localhost/api/settings", { method: "PUT", body }));
const file = () => path.join(dir, "settings.json");

describe("/api/settings (#59)", () => {
  it("saves on the server and never sends secrets back", async () => {
    expect((await (await GET()).json()).proxy.mode).toBe("none");
    const res = await put(
      JSON.stringify({
        proxy: { mode: "custom", url: "http://p.test", password: "hunter2" },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("hunter2");
    expect(await readFile(file(), "utf8")).toContain("hunter2");
    const shown = await (await GET()).json();
    expect(shown.proxy).toMatchObject({ hasPassword: true });
    expect(shown.proxy.password).toBeUndefined();

    // Saving what was shown keeps the password.
    await put(JSON.stringify(shown));
    expect(await readFile(file(), "utf8")).toContain("hunter2");
  });

  it("reports bad input and a damaged file", async () => {
    expect((await put("{")).status).toBe(400);
    const bad = await put('{"proxy":{"mode":"custom","url":"nope"}}');
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toContain("proxy URL");

    await writeFile(file(), "{oops");
    const res = await GET();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("Couldn't read the network");
    // It can be replaced.
    expect((await put("{}")).status).toBe(200);
    expect((await GET()).status).toBe(200);
  });
});
