import { describe, expect, it } from "vitest";
import type {
  CollectionFolder,
  CollectionNode,
  CollectionRequest,
} from "./types";
import {
  cloneWithNewIds,
  findNode,
  findPath,
  insertNode,
  isWithin,
  listFolders,
  flattenRequests,
  moveNode,
  removeNode,
  renameNode,
  type Tree,
} from "./tree";
import { newRequest } from "./utils";

const req = (id: string): CollectionRequest => ({
  id,
  type: "request",
  request: newRequest({ name: id }),
});
const folder = (
  id: string,
  children: CollectionNode[] = [],
): CollectionFolder => ({
  id,
  type: "folder",
  name: id,
  children,
});

// api/ { users/ { list, get }, health }, other/ {}
const tree = (): Tree => [
  folder("api", [folder("users", [req("list"), req("get")]), req("health")]),
  folder("other"),
];

const ids = (nodes: CollectionNode[]): unknown =>
  nodes.map((n) => (n.type === "folder" ? { [n.id]: ids(n.children) } : n.id));

describe("tree helpers", () => {
  it("finds nodes and their paths", () => {
    expect(findNode(tree(), "get")?.id).toBe("get");
    expect(findNode(tree(), "nope")).toBeUndefined();
    expect(findPath(tree(), "get")).toEqual(["api", "users"]);
    expect(findPath(tree(), "api")).toEqual([]);
  });

  it("renames folders and requests", () => {
    const t = renameNode(renameNode(tree(), "users", "People"), "get", "Fetch");
    expect((findNode(t, "users") as CollectionFolder).name).toBe("People");
    expect((findNode(t, "get") as CollectionRequest).request.name).toBe(
      "Fetch",
    );
  });

  it("removes nested nodes without mutating the input", () => {
    const before = tree();
    const after = removeNode(before, "users");
    expect(ids(after)).toEqual([{ api: ["health"] }, { other: [] }]);
    expect(findNode(before, "users")).toBeDefined();
  });

  it("inserts at an index or the end", () => {
    expect(ids(insertNode(tree(), "other", req("x")))).toEqual(
      ids([
        folder("api", [
          folder("users", [req("list"), req("get")]),
          req("health"),
        ]),
        folder("other", [req("x")]),
      ]),
    );
    const t = insertNode(tree(), "users", req("first"), 0);
    expect(ids((findNode(t, "users") as CollectionFolder).children)).toEqual([
      "first",
      "list",
      "get",
    ]);
  });

  it("detects descendants", () => {
    expect(isWithin(tree(), "get", "api")).toBe(true);
    expect(isWithin(tree(), "api", "api")).toBe(true);
    expect(isWithin(tree(), "api", "get")).toBe(false);
  });

  describe("moveNode", () => {
    it("moves a request into another folder", () => {
      const t = moveNode(tree(), "get", "other");
      expect(ids(t)).toEqual([
        { api: [{ users: ["list"] }, "health"] },
        { other: ["get"] },
      ]);
    });

    it("reorders within the same folder, accounting for the removed slot", () => {
      const t = moveNode(tree(), "list", "users", 2);
      expect(ids((findNode(t, "users") as CollectionFolder).children)).toEqual([
        "get",
        "list",
      ]);
    });

    it("refuses to move a folder into itself or its descendants", () => {
      expect(ids(moveNode(tree(), "api", "users"))).toEqual(ids(tree()));
      expect(ids(moveNode(tree(), "users", "users"))).toEqual(ids(tree()));
    });

    it("reorders collections at the root only", () => {
      expect(ids(moveNode(tree(), "other", null, 0))).toEqual([
        { other: [] },
        { api: [{ users: ["list", "get"] }, "health"] },
      ]);
      expect(ids(moveNode(tree(), "get", null))).toEqual(ids(tree()));
    });

    it("ignores unknown ids and non-folder targets", () => {
      expect(ids(moveNode(tree(), "nope", "other"))).toEqual(ids(tree()));
      expect(ids(moveNode(tree(), "list", "get"))).toEqual(ids(tree()));
    });
  });

  it("lists folders with path labels and flattens requests", () => {
    expect(listFolders(tree())).toEqual([
      { id: "api", label: "api", depth: 0 },
      { id: "users", label: "api / users", depth: 1 },
      { id: "other", label: "other", depth: 0 },
    ]);
    expect(
      flattenRequests(tree()).map((r) => [r.node.id, r.path.join("/")]),
    ).toEqual([
      ["list", "api/users"],
      ["get", "api/users"],
      ["health", "api"],
    ]);
  });

  it("clones a subtree with fresh ids and links requests to their new ids", () => {
    let n = 0;
    const copy = cloneWithNewIds(tree()[0], () => `new-${++n}`);
    const all = JSON.stringify(copy);
    for (const old of ["api", "users", "list", "get", "health"]) {
      expect(all).not.toContain(`"id":"${old}"`);
    }
    const health = copy.children[1] as CollectionRequest;
    expect(health.request.savedId).toBe(health.id);
  });
});
