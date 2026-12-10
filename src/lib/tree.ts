import type { CollectionFolder, CollectionNode } from "./types";

/**
 * Immutable helpers for the collections tree. The root is a list of
 * top-level folders (collections); every function returns a new tree.
 */

export type Tree = CollectionFolder[];

export function findNode(
  nodes: CollectionNode[],
  id: string,
): CollectionNode | undefined {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.type === "folder") {
      const found = findNode(n.children, id);
      if (found) return found;
    }
  }
  return undefined;
}

/** Ids from the root down to `id`'s parent, or undefined if not found. */
export function findPath(
  nodes: CollectionNode[],
  id: string,
  trail: string[] = [],
): string[] | undefined {
  for (const n of nodes) {
    if (n.id === id) return trail;
    if (n.type === "folder") {
      const found = findPath(n.children, id, [...trail, n.id]);
      if (found) return found;
    }
  }
  return undefined;
}

function mapNodes(
  nodes: CollectionNode[],
  fn: (n: CollectionNode) => CollectionNode,
): CollectionNode[] {
  return nodes.map((n) => {
    const mapped = fn(n);
    return mapped.type === "folder"
      ? { ...mapped, children: mapNodes(mapped.children, fn) }
      : mapped;
  });
}

export function updateNode(
  tree: Tree,
  id: string,
  fn: (n: CollectionNode) => CollectionNode,
): Tree {
  return mapNodes(tree, (n) => (n.id === id ? fn(n) : n)) as Tree;
}

export function renameNode(tree: Tree, id: string, name: string): Tree {
  return updateNode(tree, id, (n) =>
    n.type === "folder"
      ? { ...n, name }
      : { ...n, request: { ...n.request, name } },
  );
}

function removeFrom(nodes: CollectionNode[], id: string): CollectionNode[] {
  return nodes
    .filter((n) => n.id !== id)
    .map((n) =>
      n.type === "folder" ? { ...n, children: removeFrom(n.children, id) } : n,
    );
}

export function removeNode(tree: Tree, id: string): Tree {
  return removeFrom(tree, id) as Tree;
}

/** Insert `node` into folder `parentId` at `index` (default: end). */
export function insertNode(
  tree: Tree,
  parentId: string,
  node: CollectionNode,
  index?: number,
): Tree {
  return updateNode(tree, parentId, (n) => {
    if (n.type !== "folder") return n;
    const children = [...n.children];
    children.splice(index ?? children.length, 0, node);
    return { ...n, children };
  });
}

/** True if `id` is `ancestorId` or lives somewhere inside it. */
export function isWithin(tree: Tree, id: string, ancestorId: string): boolean {
  if (id === ancestorId) return true;
  const ancestor = findNode(tree, ancestorId);
  return ancestor?.type === "folder" && !!findNode(ancestor.children, id);
}

/**
 * Move a node into `targetFolderId` at `index`. Top-level collections can
 * only be reordered at the root (pass targetFolderId = null). Moves that would
 * put a folder inside itself are ignored.
 */
export function moveNode(
  tree: Tree,
  id: string,
  targetFolderId: string | null,
  index?: number,
): Tree {
  const node = findNode(tree, id);
  if (!node) return tree;

  const isRoot = tree.some((c) => c.id === id);
  if (targetFolderId === null) {
    if (!isRoot) return tree;
    const rest = tree.filter((c) => c.id !== id);
    rest.splice(index ?? rest.length, 0, node as CollectionFolder);
    return rest;
  }
  if (isWithin(tree, targetFolderId, id)) return tree;
  const target = findNode(tree, targetFolderId);
  if (target?.type !== "folder") return tree;

  // Adjust the index when moving down within the same folder.
  const parentPath = findPath(tree, id) ?? [];
  const sameParent = parentPath[parentPath.length - 1] === targetFolderId;
  let at = index;
  if (sameParent && at !== undefined) {
    const from = target.children.findIndex((c) => c.id === id);
    if (from !== -1 && from < at) at -= 1;
  }
  return insertNode(removeNode(tree, id), targetFolderId, node, at);
}

/** Every saved request, depth first, with its folder path names. */
export function flattenRequests(
  nodes: CollectionNode[],
  path: string[] = [],
): { node: Extract<CollectionNode, { type: "request" }>; path: string[] }[] {
  return nodes.flatMap((n) =>
    n.type === "request"
      ? [{ node: n, path }]
      : flattenRequests(n.children, [...path, n.name]),
  );
}

/** Every folder, depth first, with a display label like "API / Users". */
export function listFolders(
  nodes: CollectionNode[],
  path: string[] = [],
): { id: string; label: string; depth: number }[] {
  return nodes.flatMap((n) => {
    if (n.type !== "folder") return [];
    const here = [...path, n.name];
    return [
      { id: n.id, label: here.join(" / "), depth: path.length },
      ...listFolders(n.children, here),
    ];
  });
}

/** Deep-copy a subtree with fresh ids. */
export function cloneWithNewIds<T extends CollectionNode>(
  node: T,
  newId: () => string,
): T {
  if (node.type === "request") {
    const id = newId();
    return {
      ...node,
      id,
      request: { ...node.request, id: newId(), savedId: id },
    };
  }
  return {
    ...node,
    id: newId(),
    children: node.children.map((c) => cloneWithNewIds(c, newId)),
  };
}
