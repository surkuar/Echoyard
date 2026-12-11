import type { ProxyRequest } from "./types";

/**
 * Turn a fully resolved request (the same thing the proxy receives) into
 * ready-to-run code snippets.
 */

export type SnippetLanguage = "curl" | "fetch" | "python";

export const SNIPPET_LANGUAGES: { id: SnippetLanguage; label: string }[] = [
  { id: "curl", label: "cURL" },
  { id: "fetch", label: "JavaScript (fetch)" },
  { id: "python", label: "Python (requests)" },
];

/** Single-quote for POSIX shells: 'it'\''s'. */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** A double-quoted string literal valid in both JavaScript and Python. */
const lit = (s: string) => JSON.stringify(s);

const hasBody = (r: ProxyRequest) =>
  !!r.body && r.method !== "GET" && r.method !== "HEAD";

const FILE_INPUT_NOTE =
  '// Files come from an <input type="file" id="files" multiple>.\nconst fileInput = document.getElementById("files");';

export function toCurl(r: ProxyRequest): string {
  const parts: string[] = ["curl"];
  if (r.method === "HEAD") parts.push("--head");
  else if (r.method !== "GET") parts.push(`-X ${r.method}`);
  parts.push(shellQuote(r.url));
  for (const [k, v] of r.headers) {
    // curl sets the multipart boundary itself.
    if (r.body?.type === "form-data" && k.toLowerCase() === "content-type")
      continue;
    parts.push(`-H ${shellQuote(`${k}: ${v}`)}`);
  }
  if (hasBody(r) && r.body) {
    if (r.body.type === "text")
      parts.push(`--data-raw ${shellQuote(r.body.text)}`);
    if (r.body.type === "urlencoded") {
      for (const [k, v] of r.body.fields) {
        parts.push(`--data-urlencode ${shellQuote(`${k}=${v}`)}`);
      }
    }
    if (r.body.type === "form-data") {
      // --form-string sends values literally (no @file or <file expansion).
      for (const [k, v] of r.body.fields) {
        parts.push(`--form-string ${shellQuote(`${k}=${v}`)}`);
      }
      for (const f of r.body.files ?? [])
        parts.push(
          `-F ${shellQuote(`${f.name}=@${f.filename};type=${f.contentType}`)}`,
        );
    }
    if (r.body.type === "binary")
      parts.push(`--data-binary ${shellQuote(`@${r.body.file.filename}`)}`);
  }
  // Keep one-liners on one line.
  return parts.length <= 2 ? parts.join(" ") : parts.join(" \\\n  ");
}

export function toFetch(r: ProxyRequest): string {
  const lines: string[] = [];
  const options: string[] = [`  method: ${lit(r.method)},`];
  const headers = r.headers.filter(
    ([k]) =>
      !(r.body?.type === "form-data" && k.toLowerCase() === "content-type"),
  );
  if (headers.length) {
    options.push("  headers: {");
    for (const [k, v] of headers) options.push(`    ${lit(k)}: ${lit(v)},`);
    options.push("  },");
  }
  if (hasBody(r) && r.body) {
    if (r.body.type === "text") options.push(`  body: ${lit(r.body.text)},`);
    if (r.body.type === "urlencoded") {
      const pairs = r.body.fields
        .map(([k, v]) => `[${lit(k)}, ${lit(v)}]`)
        .join(", ");
      options.push(`  body: new URLSearchParams([${pairs}]),`);
    }
    if (r.body.type === "form-data") {
      const files = r.body.files ?? [];
      if (files.length) lines.push(FILE_INPUT_NOTE);
      lines.push("const form = new FormData();");
      for (const [k, v] of r.body.fields)
        lines.push(`form.append(${lit(k)}, ${lit(v)});`);
      files.forEach((f, i) =>
        lines.push(
          `form.append(${lit(f.name)}, fileInput.files[${i}], ${lit(f.filename)});`,
        ),
      );
      lines.push("");
      options.push("  body: form,");
    }
    if (r.body.type === "binary") {
      lines.push(FILE_INPUT_NOTE, "");
      options.push(`  body: fileInput.files[0], // ${r.body.file.filename}`);
    }
  }
  if (r.followRedirects === false) options.push('  redirect: "manual",');
  lines.push(
    `const response = await fetch(${lit(r.url)}, {`,
    ...options,
    "});",
  );
  lines.push(
    "",
    "console.log(response.status);",
    "console.log(await response.text());",
  );
  return lines.join("\n");
}

export function toPython(r: ProxyRequest): string {
  const lines = ["import requests", "", `url = ${lit(r.url)}`];
  const args = ["url"];

  const headers = r.headers.filter(
    ([k]) =>
      !(r.body?.type === "form-data" && k.toLowerCase() === "content-type"),
  );
  if (headers.length) {
    lines.push("headers = {");
    for (const [k, v] of headers) lines.push(`    ${lit(k)}: ${lit(v)},`);
    lines.push("}");
    args.push("headers=headers");
  }

  if (hasBody(r) && r.body) {
    if (r.body.type === "text") {
      lines.push(`payload = ${lit(r.body.text)}`);
      args.push("data=payload.encode()");
    }
    if (r.body.type === "urlencoded") {
      lines.push("payload = [");
      for (const [k, v] of r.body.fields)
        lines.push(`    (${lit(k)}, ${lit(v)}),`);
      lines.push("]");
      args.push("data=payload");
    }
    if (r.body.type === "form-data") {
      // (None, value) sends a plain multipart field, not a file.
      lines.push("files = [");
      for (const [k, v] of r.body.fields)
        lines.push(`    (${lit(k)}, (None, ${lit(v)})),`);
      for (const f of r.body.files ?? [])
        lines.push(
          `    (${lit(f.name)}, (${lit(f.filename)}, open(${lit(f.filename)}, "rb"), ${lit(f.contentType)})),`,
        );
      lines.push("]");
      args.push("files=files");
    }
    if (r.body.type === "binary") {
      lines.push(`payload = open(${lit(r.body.file.filename)}, "rb")`);
      args.push("data=payload");
    }
  }

  if (r.followRedirects === false) args.push("allow_redirects=False");

  lines.push(
    "",
    `response = requests.request(${lit(r.method)}, ${args.join(", ")})`,
    "",
    "print(response.status_code)",
    "print(response.text)",
  );
  return lines.join("\n");
}

export function generateSnippet(
  lang: SnippetLanguage,
  r: ProxyRequest,
): string {
  if (lang === "curl") return toCurl(r);
  if (lang === "fetch") return toFetch(r);
  return toPython(r);
}
