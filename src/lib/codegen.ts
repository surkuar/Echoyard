import {
  MORE_LANGUAGES,
  moreSnippet,
  proxyAuthName,
  type MoreLanguage,
} from "./snippets";
import type { ProxyRequest } from "./types";

/**
 * Turn a fully resolved request (the same thing the proxy receives) into
 * ready-to-run code snippets.
 */

export type SnippetLanguage = "curl" | "fetch" | "python" | MoreLanguage;

export const SNIPPET_LANGUAGES: { id: SnippetLanguage; label: string }[] = [
  { id: "curl", label: "cURL" },
  { id: "fetch", label: "JavaScript (fetch)" },
  { id: "python", label: "Python (requests)" },
  ...MORE_LANGUAGES,
];

export function isSnippetLanguage(v: unknown): v is SnippetLanguage {
  return SNIPPET_LANGUAGES.some((l) => l.id === v);
}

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

/** NTLM's user as tools take it: DOMAIN\user when a domain is set. */
const ntlmLogin = (a: { username: string; domain: string }) =>
  a.domain ? `${a.domain}\\${a.username}` : a.username;

export function toCurl(r: ProxyRequest): string {
  const parts: string[] = ["curl"];
  if (r.method === "HEAD") parts.push("--head");
  else if (r.method !== "GET") parts.push(`-X ${r.method}`);
  parts.push(shellQuote(r.url));
  if (r.insecure) parts.push("--insecure");
  if (r.auth?.type === "digest")
    parts.push(
      "--digest",
      `-u ${shellQuote(`${r.auth.username}:${r.auth.password}`)}`,
    );
  if (r.auth?.type === "ntlm")
    parts.push(
      "--ntlm",
      `-u ${shellQuote(`${ntlmLogin(r.auth)}:${r.auth.password}`)}`,
    );
  if (r.auth?.type === "awsv4") {
    const region = r.auth.region || "us-east-1";
    parts.push(
      `--aws-sigv4 ${shellQuote(`aws:amz:${region}:${r.auth.service}`)}`,
      `-u ${shellQuote(`${r.auth.accessKey}:${r.auth.secretKey}`)}`,
    );
    if (r.auth.sessionToken)
      parts.push(
        `-H ${shellQuote(`X-Amz-Security-Token: ${r.auth.sessionToken}`)}`,
      );
  }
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
      // A line break in the name must not end the comment.
      const name = r.body.file.filename.replace(/[\r\n\u2028\u2029]+/g, " ");
      options.push(`  body: fileInput.files[0], // ${name}`);
    }
  }
  if (r.auth) {
    const name = proxyAuthName(r.auth.type);
    lines.push(`// fetch can't do ${name} auth, so it isn't included here.`);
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
  const lines = ["import requests"];
  const args = ["url"];
  if (r.auth?.type === "digest") {
    lines.push("from requests.auth import HTTPDigestAuth");
    args.push(
      `auth=HTTPDigestAuth(${lit(r.auth.username)}, ${lit(r.auth.password)})`,
    );
  }
  if (r.auth?.type === "ntlm") {
    lines.push("from requests_ntlm import HttpNtlmAuth");
    args.push(
      `auth=HttpNtlmAuth(${lit(ntlmLogin(r.auth))}, ${lit(r.auth.password)})`,
    );
  }
  if (r.auth?.type === "oauth1") {
    const a = r.auth;
    const opts = [
      lit(a.consumerKey),
      `client_secret=${lit(a.consumerSecret)}`,
      ...(a.token ? [`resource_owner_key=${lit(a.token)}`] : []),
      ...(a.tokenSecret ? [`resource_owner_secret=${lit(a.tokenSecret)}`] : []),
      `signature_method=${lit(a.signatureMethod)}`,
      ...(a.addTo === "query" ? [`signature_type="query"`] : []),
      ...(a.realm ? [`realm=${lit(a.realm)}`] : []),
      ...(a.callback ? [`callback_uri=${lit(a.callback)}`] : []),
      ...(a.verifier ? [`verifier=${lit(a.verifier)}`] : []),
    ];
    lines.push("from requests_oauthlib import OAuth1");
    args.push(`auth=OAuth1(${opts.join(", ")})`);
  }
  if (r.auth?.type === "awsv4") {
    const { accessKey, secretKey, region, service, sessionToken } = r.auth;
    const keys = [accessKey, secretKey, region || "us-east-1", service]
      .map(lit)
      .join(", ");
    const token = sessionToken ? `, session_token=${lit(sessionToken)}` : "";
    lines.push("from requests_aws4auth import AWS4Auth");
    args.push(`auth=AWS4Auth(${keys}${token})`);
  }
  lines.push("", `url = ${lit(r.url)}`);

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
  if (lang === "python") return toPython(r);
  return moreSnippet(lang, r);
}
