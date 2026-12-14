import { describe, expect, it } from "vitest";
import { filterHistory, matchesQuery, visibleNodeIds } from "./search";
import type { CollectionNode, HistoryEntry } from "./types";
import { newRequest } from "./utils";

describe("matchesQuery", () => {
  it("needs every word, in any order and case", () => {
    expect(matchesQuery("GET https://a.test/users 200", "users get")).toBe(
      true,
    );
    expect(matchesQuery("GET https://a.test/users 200", "users 404")).toBe(
      false,
    );
  });
});

describe("filterHistory", () => {
  const entry = (
    id: string,
    url: string,
    patch: Partial<HistoryEntry>,
  ): HistoryEntry => ({
    id,
    sentAt: "2026-01-01T00:00:00.000Z",
    request: newRequest({ url }),
    ...patch,
  });
  const history = [
    entry("1", "https://a.test/users", { status: 200 }),
    entry("2", "https://a.test/orders", { status: 404 }),
    entry("3", "https://b.test/users", { error: "boom" }),
  ];
  const ids = (q: string) => filterHistory(history, q).map((h) => h.id);

  it("matches the method, URL and status", () => {
    expect(ids("users")).toEqual(["1", "3"]);
    expect(ids("404")).toEqual(["2"]);
    expect(ids("error")).toEqual(["3"]);
    expect(ids("get a.test")).toEqual(["1", "2"]);
    expect(ids("  ")).toEqual(["1", "2", "3"]);
  });
});

describe("visibleNodeIds", () => {
  const request = (id: string, name: string, url: string): CollectionNode => ({
    id,
    type: "request",
    request: newRequest({ name, url }),
  });
  const folder = (id: string, children: CollectionNode[]): CollectionNode => ({
    id,
    type: "folder",
    name: id,
    children,
  });
  const tree = [
    folder("api", [
      folder("users", [
        request("list", "List users", "https://a.test/users"),
        request("add", "Add user", "https://a.test/users"),
      ]),
      request("health", "Health", "https://a.test/ping"),
    ]),
    folder("other", [request("x", "Elsewhere", "https://b.test")]),
  ];
  const visible = (q: string) => [...(visibleNodeIds(tree, q) ?? [])].sort();

  it("shows matches with the folders that hold them", () => {
    expect(visible("add")).toEqual(["add", "api", "users"]);
    expect(visible("ping")).toEqual(["api", "health"]);
    expect(visible("a.test/users")).toEqual(["add", "api", "list", "users"]);
    expect(visible("nothing")).toEqual([]);
  });

  it("is null without a query", () => {
    expect(visibleNodeIds(tree, " ")).toBeNull();
  });
});
