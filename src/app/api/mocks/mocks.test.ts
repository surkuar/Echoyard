import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newMockRoute } from "@/lib/mock";
import { listMockServers } from "@/lib/mockStore";
import type { MockServer } from "@/lib/types";
import { GET as list } from "./route";
import { DELETE as remove, PUT as put } from "./[id]/route";
import * as serve from "../mock/[server]/[[...path]]/route";

// connection() needs a Next.js request scope, which unit tests don't have.
vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "echoyard-mocks-"));
  process.env.ECHOYARD_DATA_DIR = dir;
});

afterEach(async () => {
  delete process.env.ECHOYARD_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

async function save(server: MockServer | unknown, id?: string) {
  const sid = id ?? (server as MockServer).id;
  return put(
    new Request(`http://localhost/api/mocks/${sid}`, {
      method: "PUT",
      body: typeof server === "string" ? server : JSON.stringify(server),
    }),
    idCtx(sid),
  );
}

async function call(
  method: string,
  slug: string,
  parts: string[] = [],
  init: RequestInit & { query?: string } = {},
) {
  const handler = serve[method as keyof typeof serve] as (
    req: Request,
    ctx: unknown,
  ) => Promise<Response>;
  return handler(
    new Request(
      `http://localhost/api/mock/${slug}/${parts.join("/")}${init.query ?? ""}`,
      { method, ...init },
    ),
    { params: Promise.resolve({ server: slug, path: parts }) },
  );
}

const store: MockServer = {
  id: "s1",
  name: "Store",
  slug: "store",
  routes: [
    newMockRoute({
      name: "Get user",
      path: "/users/:id",
      body: '{"id":"{{params.id}}","page":"{{query.page}}"}',
      headers: [
        { id: "h", key: "X-Id", value: "{{params.id}}", enabled: true },
        { id: "h2", key: "X-Off", value: "no", enabled: false },
        { id: "h3", key: "Bad Header", value: "x", enabled: true },
      ],
    }),
    newMockRoute({
      method: "POST",
      path: "/users",
      status: 201,
      bodyLanguage: "text",
      body: "hello {{body.name}}",
    }),
    newMockRoute({
      method: "DELETE",
      path: "/users/:id",
      status: 204,
      body: "x",
    }),
    newMockRoute({
      path: "/slow",
      delayMs: 30,
      bodyLanguage: "xml",
      body: "<a/>",
    }),
  ],
};

describe("/api/mocks", () => {
  it("saves, lists, persists and deletes servers", async () => {
    expect(await (await list()).json()).toEqual([]);
    expect((await save(store)).status).toBe(200);
    const listed = (await (await list()).json()) as MockServer[];
    expect(listed.map((s) => s.slug)).toEqual(["store"]);

    const file = JSON.parse(
      await readFile(path.join(dir, "mocks.json"), "utf8"),
    );
    expect(file[0].routes).toHaveLength(4);

    // Replacing keeps one copy.
    expect((await save({ ...store, name: "Shop" })).status).toBe(200);
    expect((await listMockServers()).map((s) => s.name)).toEqual(["Shop"]);

    const del = await remove(new Request("http://localhost"), idCtx("s1"));
    expect(del.status).toBe(204);
    const again = await remove(new Request("http://localhost"), idCtx("s1"));
    expect(again.status).toBe(404);
  });

  it("rejects bad input", async () => {
    expect((await save("{not json", "x")).status).toBe(400);
    expect((await save({ id: "x", slug: "BAD", routes: [] })).status).toBe(400);
    expect((await save(store, "other")).status).toBe(400);
    await save(store);
    const clash = await save({ ...store, id: "s2" });
    expect(clash.status).toBe(409);
  });

  it("loads servers saved earlier and skips invalid entries", async () => {
    await writeFile(
      path.join(dir, "mocks.json"),
      JSON.stringify([store, { id: "bad" }]),
    );
    expect((await listMockServers()).map((s) => s.id)).toEqual(["s1"]);
  });
});

describe("/api/mock/<server>/...", () => {
  beforeEach(async () => {
    await save(store);
  });

  it("answers a matching route with templated body and headers", async () => {
    const res = await call("GET", "store", ["users", "7"], {
      query: "?page=3",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "7", page: "3" });
    expect(res.headers.get("x-id")).toBe("7");
    expect(res.headers.get("x-off")).toBeNull();
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("x-echoyard-mock")).toBe("Get%20user");
  });

  it("serves literal Unicode and spaces and renders the decoded path", async () => {
    await save({
      ...store,
      routes: [
        newMockRoute({
          path: "/café/hello world/:id",
          body: "{{path}}|{{params.id}}",
        }),
      ],
    });
    const res = await call("GET", "store", ["café", "hello world", "100%"]);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("/café/hello world/100%|100%");
  });

  it("sandboxes mock responses, even when a route sets those headers", async () => {
    await save({
      id: "h1",
      slug: "html",
      routes: [
        newMockRoute({
          bodyLanguage: "text",
          body: "<script>alert(1)</script>",
          headers: [
            { id: "a", key: "Content-Type", value: "text/html", enabled: true },
            {
              id: "b",
              key: "Content-Security-Policy",
              value: "default-src *",
              enabled: true,
            },
          ],
        }),
      ],
    });
    const res = await call("GET", "html");
    expect(res.headers.get("content-type")).toBe("text/html");
    expect(res.headers.get("content-security-policy")).toBe("sandbox");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("templates from the request body", async () => {
    const res = await call("POST", "store", ["users"], {
      body: JSON.stringify({ name: "Ada" }),
    });
    expect(res.status).toBe(201);
    expect(await res.text()).toBe("hello Ada");
  });

  it("sends no body for HEAD and 204", async () => {
    const head = await call("HEAD", "store", ["users", "1"]);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const del = await call("DELETE", "store", ["users", "1"]);
    expect(del.status).toBe(204);
  });

  it("waits for the route's delay", async () => {
    const started = Date.now();
    const res = await call("GET", "store", ["slow"]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
    expect(await res.text()).toBe("<a/>");
  });

  it("explains unmatched requests and unknown servers", async () => {
    const res = await call("PUT", "store", ["café", "hello world", "%2F"]);
    expect(res.status).toBe(404);
    expect(res.headers.get("x-echoyard-mock")).toBe("unmatched");
    const body = (await res.json()) as { error: string; routes: string[] };
    expect(body.error).toBe(
      'No mock route matches PUT /café/hello world/%2F on "Store".',
    );
    expect(body.routes).toContain("GET /users/:id");

    const unknown = await call("GET", "missing");
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get("x-echoyard-mock")).toBe("unknown-server");
  });

  it("answers CORS preflights", async () => {
    const res = await call("OPTIONS", "store", ["users", "1"], {
      headers: { "Access-Control-Request-Headers": "x-token" },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toBe("x-token");
  });
});
