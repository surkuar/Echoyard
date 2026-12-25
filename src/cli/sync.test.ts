import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareImport } from "@/lib/formats/detect";
import { flattenRequests } from "@/lib/tree";
import { readWorkspace, writeWorkspace } from "@/lib/workspace/files";
import { main } from "./main";

let dir: string;
let server: http.Server;
let base: string;
let spec: string;

const doc = (paths: object) =>
  JSON.stringify({
    openapi: "3.0.3",
    info: { title: "Shop", version: "1" },
    servers: [{ url: "https://api.test" }],
    paths,
  });

const before = doc({
  "/users": { get: { summary: "Users" } },
  "/old": { get: { summary: "Old" } },
});
const after = doc({
  "/users": {
    get: {
      summary: "Users",
      parameters: [
        { name: "page", in: "query", required: true, schema: { example: "1" } },
      ],
    },
  },
  "/orders/{order}": {
    get: {
      summary: "Order",
      parameters: [{ name: "order", in: "path", required: true }],
    },
  },
});

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "echoyard-sync-"));
  spec = after;
  server = http.createServer((req, res) => {
    res.statusCode = req.url === "/spec?t=s3" ? 200 : 404;
    res.setHeader("content-type", "application/octet-stream");
    res.end(spec);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise<unknown>((done) => server.close(done));
  await rm(dir, { recursive: true, force: true });
});

/** A workspace holding the first version of the spec. */
async function workspace(source: { url?: string } = {}) {
  const plan = prepareImport(before, "shop.json");
  if (plan.format !== "openapi") throw new Error("not OpenAPI");
  Object.assign(plan.collection.source!, source);
  await writeWorkspace(
    dir,
    { collections: [plan.collection], environments: [] },
    (await readWorkspace(dir)).version,
  );
}

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(["sync", ...args], {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const names = async () =>
  flattenRequests((await readWorkspace(dir)).collections).map(
    (r) => r.node.request.name,
  );

describe("echoyard sync", () => {
  it("updates a collection from its URL and keeps removed requests", async () => {
    const url = `${base}/spec?t={{t}}`;
    await workspace({ url });
    const dry = await cli(dir, "--var", "t=s3", "--dry-run");
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("Add query param page");
    expect(await names()).toEqual(["Users", "Old"]);

    const result = await cli(dir, "--var", "t=s3");
    expect(result.out).toBe(dry.out);
    expect(result.out).toContain("+ GET /orders/{order}  Order");
    expect(result.out).toContain("- GET /old  Old  (gone from the spec");
    expect(result.err).toContain("no environment sets baseUrl, order yet");
    expect(await names()).toEqual(["Users", "Old", "Order"]);
    const [collection] = (await readWorkspace(dir)).collections;
    expect(collection.source?.url).toBe(url);

    const again = await cli(dir, "--var", "t=s3");
    expect(again.out).toContain("Nothing to update.");
    await cli(dir, "--var", "t=s3", "--remove");
    expect(await names()).toEqual(["Users", "Order"]);
  });

  it("takes the spec from a file", async () => {
    await workspace();
    expect(await cli(dir)).toMatchObject({
      code: 2,
      err: expect.stringContaining("wasn't imported from a URL"),
    });
    const file = path.join(dir, "new.json");
    await writeFile(file, after);
    const result = await cli(dir, "--spec", file, "--collection", "shop");
    expect(result.code).toBe(0);
    expect(await names()).toContain("Order");
  });

  it("explains what it can't do, writing nothing", async () => {
    expect((await cli()).err).toContain("Usage: echoyard sync");
    expect((await cli("--nope")).code).toBe(2);
    expect((await cli(dir)).err).toContain("There are no collections");
    await workspace({ url: `${base}/spec` });
    expect((await cli(dir)).err).toContain("404 Not Found");
    expect((await cli(dir, "--collection", "x")).err).toContain(
      'There are: "Shop"',
    );
    const file = path.join(dir, "curl.txt");
    await writeFile(file, "curl https://a.test");
    expect((await cli(dir, "--spec", file)).err).toContain(
      "isn't an OpenAPI or Swagger document",
    );
    expect(await names()).toEqual(["Users", "Old"]);
  });

  it("starts from the bin script", async () => {
    const { stdout } = await promisify(execFile)(process.execPath, [
      path.join(__dirname, "../../bin/echoyard.mjs"),
      "sync",
      "--help",
    ]);
    expect(stdout).toContain("Usage: echoyard sync");
  }, 30_000);
});
