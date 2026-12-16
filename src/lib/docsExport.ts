/** A collection's docs as one HTML page (#93). */
import { renderMarkdown } from "./markdown";
import type { CollectionFolder, CollectionNode, KeyValue } from "./types";

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ENTITIES[c]);

const docs = (text: string | undefined) => (text ? renderMarkdown(text) : "");

/** Names and descriptions only: values may be credentials. */
function fields(title: string, rows: KeyValue[]): string {
  const used = rows.filter((r) => r.enabled && r.key);
  if (!used.length) return "";
  const items = used
    .map(
      (r) =>
        `<li><code>${escape(r.key)}</code>${r.description ? ` ${escape(r.description)}` : ""}</li>`,
    )
    .join("");
  return `<p><strong>${title}</strong></p><ul>${items}</ul>`;
}

function node(item: CollectionNode, level: number): string {
  const h = Math.min(level, 6);
  if (item.type === "folder")
    return `<section><h${h}>${escape(item.name)}</h${h}>${docs(item.docs)}${item.children.map((c) => node(c, level + 1)).join("")}</section>`;
  const r = item.request;
  const method =
    r.kind === "websocket" ? "WS" : r.kind === "grpc" ? "gRPC" : r.method;
  return `<section><h${h}>${escape(r.name)}</h${h}><pre><code>${escape(`${method} ${r.url}`)}</code></pre>${docs(r.docs)}${fields("Query parameters", r.params)}${fields("Headers", r.headers)}</section>`;
}

export function docsToHtml(collection: CollectionFolder): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(collection.name)}</title>
<style>
body { font: 15px/1.55 system-ui, sans-serif; max-width: 52rem; margin: 2rem auto; padding: 0 1rem; color: #1a1a1a; }
pre { background: #f4f4f5; padding: .6rem .8rem; border-radius: 6px; overflow-x: auto; }
code { font-family: ui-monospace, monospace; font-size: .9em; }
table { border-collapse: collapse; }
th, td { border: 1px solid #ddd; padding: .25rem .6rem; text-align: left; }
h2, h3 { margin-top: 2rem; }
</style>
</head>
<body>
<h1>${escape(collection.name)}</h1>
${docs(collection.docs)}${collection.children.map((c) => node(c, 2)).join("\n")}
</body>
</html>
`;
}
