/** Filtering for the History and Collections panels (#31). */
import type { CollectionNode, HistoryEntry } from "./types";

/** True if `text` contains every word of `query`, ignoring case. */
export function matchesQuery(text: string, query: string): boolean {
  const haystack = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}

/** History entries matching by method, URL or status ("error" if failed). */
export function filterHistory(
  history: HistoryEntry[],
  query: string,
): HistoryEntry[] {
  if (!query.trim()) return history;
  return history.filter((h) =>
    matchesQuery(
      `${h.request.method} ${h.request.url} ${h.error ? "error" : h.status}`,
      query,
    ),
  );
}

/**
 * Ids to show in the collections tree: requests matching by name or URL, and
 * the folders that hold them. Null means no filter.
 */
export function visibleNodeIds(
  nodes: CollectionNode[],
  query: string,
): Set<string> | null {
  if (!query.trim()) return null;
  const visible = new Set<string>();
  const visit = (node: CollectionNode): boolean => {
    const shown =
      node.type === "request"
        ? matchesQuery(`${node.request.name} ${node.request.url}`, query)
        : // Visit every child, not only up to the first match.
          node.children.map(visit).includes(true);
    if (shown) visible.add(node.id);
    return shown;
  };
  nodes.forEach(visit);
  return visible;
}

/**
 * How well `text` matches a command palette query: each word must appear, as
 * is or as letters in order ("gu" finds "Get user"). Higher is better; null
 * means no match.
 */
export function fuzzyScore(text: string, query: string): number | null {
  const haystack = text.toLowerCase();
  let total = 0;
  for (const word of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    const at = haystack.indexOf(word);
    if (at !== -1) {
      const startsWord = at === 0 || /[^a-z0-9]/.test(haystack[at - 1]);
      total += 100 + (startsWord ? 50 : 0) - Math.min(at, 40);
      continue;
    }
    let from = 0;
    let gaps = 0;
    for (const letter of word) {
      const found = haystack.indexOf(letter, from);
      if (found === -1) return null;
      gaps += found - from;
      from = found + 1;
    }
    total += Math.max(1, 60 - gaps);
  }
  return total;
}
