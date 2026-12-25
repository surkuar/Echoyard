import { describe, expect, it } from "vitest";
import {
  findRoute,
  matchPath,
  mockServerUrl,
  newMockRoute,
  normalizePath,
  planMockRequest,
  renderTemplate,
  routeLabel,
  slugify,
  uniqueSlug,
  validateMockServer,
  defaultContentType,
  type TemplateContext,
} from "./mock";
import type { MockServer } from "./types";

describe("slugs", () => {
  it("slugifies names", () => {
    expect(slugify("Pet Store v2!")).toBe("pet-store-v2");
    expect(slugify("  ")).toBe("mock");
  });
  it("finds a free slug", () => {
    expect(uniqueSlug("API", [])).toBe("api");
    expect(uniqueSlug("API", ["api", "api-2"])).toBe("api-3");
  });
});

describe("normalizePath", () => {
  it("adds a leading slash and drops trailing/duplicate ones", () => {
    expect(normalizePath("users//1/")).toBe("/users/1");
    expect(normalizePath("/")).toBe("/");
    expect(normalizePath("")).toBe("/");
  });
});

describe("matchPath", () => {
  it("matches literals and captures params", () => {
    expect(matchPath("/users/:id", "/users/42")).toEqual({ id: "42" });
    expect(matchPath("/users/:id", "/users/a%20b")).toEqual({ id: "a b" });
    expect(matchPath("/users/:id", "/users")).toBeNull();
    expect(matchPath("/users/:id", "/users/1/posts")).toBeNull();
    expect(matchPath("/users", "/posts")).toBeNull();
    expect(matchPath("/", "/")).toEqual({});
  });
  it("keeps an encoded slash within its segment and decodes only once", () => {
    expect(matchPath("/a/b", "/a%2Fb")).toBeNull();
    expect(matchPath("/:value", "/a%2Fb")).toEqual({ value: "a/b" });
    expect(matchPath("/café", "/caf%25C3%25A9")).toBeNull();
  });
  it("captures the rest with a trailing *", () => {
    expect(matchPath("/files/*", "/files/a/b.txt")).toEqual({
      "*": "a/b.txt",
    });
    expect(matchPath("/files/*", "/files")).toEqual({ "*": "" });
  });
  it("keeps undecodable segments as they are", () => {
    expect(matchPath("/x/:v", "/x/%E0%A4%A")).toEqual({ v: "%E0%A4%A" });
  });
});

describe("findRoute", () => {
  const byId = newMockRoute({ id: "byId", path: "/users/:id" });
  const me = newMockRoute({ id: "me", path: "/users/me" });
  const any = newMockRoute({ id: "any", method: "ANY", path: "/users/me" });
  const rest = newMockRoute({ id: "rest", path: "/*" });
  const off = newMockRoute({ id: "off", path: "/off", enabled: false });
  const routes = [rest, byId, any, me, off];

  it("prefers the most specific route", () => {
    expect(findRoute(routes, "GET", "/users/me")?.route.id).toBe("me");
    expect(findRoute(routes, "GET", "/users/7")?.route.id).toBe("byId");
    expect(findRoute(routes, "GET", "/other/x")?.route.id).toBe("rest");
    expect(findRoute(routes, "post", "/users/me")?.route.id).toBe("any");
  });
  it("skips disabled routes and falls back from HEAD to GET", () => {
    expect(findRoute([off], "GET", "/off")).toBeNull();
    expect(findRoute([byId], "HEAD", "/users/1")?.params).toEqual({ id: "1" });
    const head = newMockRoute({
      id: "head",
      method: "HEAD",
      path: "/users/:id",
    });
    expect(findRoute([byId, head], "HEAD", "/users/1")?.route.id).toBe("head");
  });
  it("breaks ties by order", () => {
    const a = newMockRoute({ id: "a", path: "/x" });
    const b = newMockRoute({ id: "b", path: "/x" });
    expect(findRoute([a, b], "GET", "/x")?.route.id).toBe("a");
  });
});

describe("renderTemplate", () => {
  const ctx: TemplateContext = {
    method: "POST",
    path: "/users/7",
    params: { id: "7" },
    query: new URLSearchParams("page=2"),
    headers: new Headers({ "x-key": "k1" }),
    body: JSON.stringify({ user: { name: "Ada", tags: ["a"] } }),
  };

  it("fills request values", () => {
    expect(
      renderTemplate(
        "{{method}} {{path}} {{params.id}} {{query.page}} {{headers.x-key}} {{body.user.name}} {{ body.user.tags }}",
        ctx,
      ),
    ).toBe('POST /users/7 7 2 k1 Ada ["a"]');
    expect(renderTemplate("{{body}}", ctx)).toBe(ctx.body);
  });
  it("fills generated values", () => {
    expect(renderTemplate("{{$uuid}}", ctx)).toMatch(/^[0-9a-f-]{36}$/);
    expect(Number(renderTemplate("{{$timestamp}}", ctx))).toBeGreaterThan(0);
    expect(renderTemplate("{{$isoDate}}", ctx)).toMatch(/^\d{4}-/);
    expect(Number(renderTemplate("{{$randomInt}}", ctx))).toBeLessThan(1000);
  });
  it("leaves unknown placeholders alone", () => {
    expect(
      renderTemplate("{{params.nope}} {{other}} {{query}} {{body.x}}", {
        ...ctx,
        body: "not json",
      }),
    ).toBe("{{params.nope}} {{other}} {{query}} {{body.x}}");
    expect(renderTemplate("{{headers}}", ctx)).toBe("{{headers}}");
    expect(renderTemplate("{{params}}", ctx)).toBe("{{params}}");
  });
});

describe("planMockRequest", () => {
  const server: MockServer = {
    id: "s1",
    name: "Store",
    slug: "store",
    routes: [newMockRoute({ name: "One", path: "/users/:id" })],
  };
  const base = {
    method: "GET" as const,
    servers: [server],
    origin: "http://localhost:3000",
  };

  it("sends to the real URL when mocking is off", () => {
    expect(
      planMockRequest({
        ...base,
        url: "https://a.test/users/1",
        settings: undefined,
      }),
    ).toEqual({ url: "https://a.test/users/1" });
    expect(
      planMockRequest({
        ...base,
        url: "https://a.test/users/1",
        settings: { serverId: "gone", passthrough: false },
      }),
    ).toEqual({ url: "https://a.test/users/1" });
  });
  it("rewrites matched requests to the mock server", () => {
    expect(
      planMockRequest({
        ...base,
        url: "https://a.test/users/1?x=1",
        settings: { serverId: "s1", passthrough: true },
      }),
    ).toEqual({
      url: "http://localhost:3000/api/mock/store/users/1?x=1",
      mock: { server: "Store", route: "One" },
    });
  });
  it("keeps escaped literal paths on the mock server with passthrough on", () => {
    const route = newMockRoute({ name: "Café", path: "/café/hello world" });
    const plan = planMockRequest({
      ...base,
      servers: [{ ...server, routes: [route] }],
      settings: { serverId: "s1", passthrough: true },
      url: "https://a.test/caf%C3%A9/hello%20world?q=one",
    });
    expect(plan).toEqual({
      url: "http://localhost:3000/api/mock/store/caf%C3%A9/hello%20world?q=one",
      mock: { server: "Store", route: "Café" },
    });
  });
  it("handles unmatched requests per the passthrough setting", () => {
    const url = "https://a.test/";
    expect(
      planMockRequest({
        ...base,
        url,
        settings: { serverId: "s1", passthrough: true },
      }),
    ).toEqual({ url });
    expect(
      planMockRequest({
        ...base,
        url,
        settings: { serverId: "s1", passthrough: false },
      }),
    ).toEqual({
      url: "http://localhost:3000/api/mock/store",
      mock: { server: "Store", route: undefined },
    });
  });
  it("leaves invalid URLs for the proxy to report", () => {
    expect(
      planMockRequest({
        ...base,
        url: "nope",
        settings: { serverId: "s1", passthrough: false },
      }),
    ).toEqual({ url: "nope" });
  });
});

describe("helpers", () => {
  it("labels routes and builds URLs", () => {
    expect(routeLabel(newMockRoute({ path: "/a" }))).toBe("GET /a");
    expect(routeLabel(newMockRoute({ name: " Named " }))).toBe("Named");
    expect(mockServerUrl("http://h", "s")).toBe("http://h/api/mock/s");
  });
  it("picks a content type for the body language", () => {
    expect(defaultContentType("json")).toContain("json");
    expect(defaultContentType("xml")).toContain("xml");
    expect(defaultContentType("text")).toContain("text/plain");
  });
});

describe("validateMockServer", () => {
  const good = {
    id: "s1",
    slug: "store",
    routes: [
      {
        method: "post",
        path: "users/",
        status: 201,
        delayMs: 99999,
        bodyLanguage: "yaml",
        headers: [{ key: "A", value: "b" }, "junk"],
      },
    ],
  };

  it("normalises a valid server", () => {
    const s = validateMockServer(good);
    expect(s.name).toBe("store");
    const [r] = s.routes;
    expect(r).toMatchObject({
      method: "POST",
      path: "/users",
      status: 201,
      delayMs: 30000,
      bodyLanguage: "text",
      enabled: true,
    });
    expect(r.headers).toHaveLength(1);
    expect(r.id).toBeTruthy();
  });

  it.each([
    [null, "Expected a mock server object."],
    [{ slug: "x", routes: [] }, "needs an id"],
    [{ id: "a", slug: "Bad Slug", routes: [] }, "URL name"],
    [{ id: "a", slug: "ok" }, "routes list"],
    [{ id: "a", slug: "ok", routes: [1] }, "not an object"],
    [
      { id: "a", slug: "ok", routes: [{ method: "BREW" }] },
      "unsupported method",
    ],
    [{ id: "a", slug: "ok", routes: [{ status: 99 }] }, "status code"],
  ])("rejects %j", (input, message) => {
    expect(() => validateMockServer(input)).toThrow(message);
  });

  it("treats a non-numeric delay as 0", () => {
    const s = validateMockServer({
      id: "a",
      slug: "ok",
      routes: [{ delayMs: "soon" }],
    });
    expect(s.routes[0].delayMs).toBe(0);
  });
});
