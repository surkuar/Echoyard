/**
 * Code snippets for the languages beyond cURL, fetch and Python (#58).
 *
 * Request values often come from imported collections, and people run what
 * they copy. So every value goes through the target language's own quoting:
 * nothing from a request may end a string, start an interpolation or leave a
 * comment.
 */
import type { ProxyFile, ProxyRequest } from "./types";

// ---------- quoting ----------

/** A double-quoted literal; `hex` writes other control characters. */
function doubleQuoted(s: string, hex: (code: number) => string): string {
  const named: Record<string, string> = {
    "\\": "\\\\",
    '"': '\\"',
    "\n": "\\n",
    "\r": "\\r",
    "\t": "\\t",
  };
  return `"${s.replace(
    /[\\"\x00-\x1f\x7f]/g,
    (c) => named[c] ?? hex(c.charCodeAt(0)),
  )}"`;
}

const u4 = (n: number) => `\\u${n.toString(16).padStart(4, "0")}`;
const uBraces = (n: number) => `\\u{${n.toString(16)}}`;

/** Go, Java and C#. */
const cStyle = (s: string) => doubleQuoted(s, u4);
/** Kotlin also interpolates "$name" and "${code}". */
const kotlinString = (s: string) => cStyle(s).replace(/\$/g, "\\$");
/** Swift and Rust. */
const braceStyle = (s: string) => doubleQuoted(s, uBraces);
/** A JavaScript literal. */
const js = (s: string) => JSON.stringify(s);
/** Ruby and PHP: single quotes don't interpolate. */
const single = (s: string) => `'${s.replace(/[\\']/g, "\\$&")}'`;
/** POSIX shells. */
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** PowerShell also treats curly single quotes as quotes. */
const ps = (s: string) => `'${s.replace(/['‘-‛]/g, "$&$&")}'`;

// ---------- the request ----------

interface Request {
  method: string;
  url: string;
  headers: [string, string][];
  /** A text body, form fields already encoded. */
  text?: string;
  /** A file sent as the whole body. */
  file?: ProxyFile;
  form?: { fields: [string, string][]; files: ProxyFile[] };
  follow: boolean;
  auth: ProxyRequest["auth"];
}

/** Headers about the connection itself, which clients set on their own. */
const HOP_BY_HOP = new Set([
  "host",
  "connection",
  "content-length",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
]);

const isType = ([name]: [string, string]) =>
  name.toLowerCase() === "content-type";

function prepare(r: ProxyRequest): Request {
  const out: Request = {
    method: r.method,
    url: r.url,
    headers: r.headers.filter(([k]) => !HOP_BY_HOP.has(k.toLowerCase())),
    follow: r.followRedirects !== false,
    auth: r.auth,
  };
  const body = r.method === "GET" || r.method === "HEAD" ? undefined : r.body;
  if (body?.type === "text") out.text = body.text;
  if (body?.type === "binary") out.file = body.file;
  if (body?.type === "urlencoded") {
    // Encoded here, as the proxy does, so repeated names survive.
    out.text = new URLSearchParams(body.fields).toString();
    if (!out.headers.some(isType))
      out.headers.push([
        "Content-Type",
        "application/x-www-form-urlencoded;charset=UTF-8",
      ]);
  }
  if (body?.type === "form-data") {
    out.form = { fields: body.fields, files: body.files ?? [] };
    // Each client sets its own, with its boundary.
    out.headers = out.headers.filter((h) => !isType(h));
  }
  return out;
}

/** One header per name, for clients that keep them in a map. */
function merged(headers: [string, string][]): [string, string][] {
  const byName = new Map<string, [string, string]>();
  for (const [name, value] of headers) {
    const key = name.toLowerCase();
    const had = byName.get(key);
    const joiner = key === "cookie" ? "; " : ", ";
    byName.set(key, had ? [had[0], had[1] + joiner + value] : [name, value]);
  }
  return [...byName.values()];
}

const BOUNDARY = "----EchoyardFormBoundary7MA4YWxk";
const MULTIPART = `multipart/form-data; boundary=${BOUNDARY}`;

/** A multipart body as text pieces and files, in order. */
function multipart(
  form: NonNullable<Request["form"]>,
): ({ text: string } | { path: string })[] {
  const name = (s: string) =>
    s.replace(/\r/g, "%0D").replace(/\n/g, "%0A").replace(/"/g, "%22");
  const head = `--${BOUNDARY}\r\nContent-Disposition: form-data; name=`;
  return [
    ...form.fields.map(([k, v]) => ({
      text: `${head}"${name(k)}"\r\n\r\n${v}\r\n`,
    })),
    ...form.files.flatMap((f) => [
      {
        text: `${head}"${name(f.name)}"; filename="${name(f.filename)}"\r\nContent-Type: ${name(f.contentType)}\r\n\r\n`,
      },
      { path: f.filename },
      { text: "\r\n" },
    ]),
    { text: `--${BOUNDARY}--\r\n` },
  ];
}

/** The name of auth the proxy applies, for notes in snippets. */
export function proxyAuthName(type: NonNullable<ProxyRequest["auth"]>["type"]) {
  return {
    digest: "Digest",
    awsv4: "AWS Signature v4",
    oauth1: "OAuth 1.0",
    ntlm: "NTLM",
  }[type];
}

/** A comment saying the request's auth couldn't be written, if it has any. */
function authNote(r: Request, comment: string): string[] {
  if (!r.auth) return [];
  const name = proxyAuthName(r.auth.type);
  return [
    `${comment} ${name} auth isn't included in this snippet, so it's sent without it.`,
    `${comment} ${r.auth.type === "oauth1" ? "The Python snippet includes" : "The cURL and Python snippets include"} it.`,
  ];
}

const BODY_REQUIRED = new Set(["POST", "PUT", "PATCH"]);

// ---------- Node.js ----------

/** `const body = …` for the Node snippets, if there's a body. */
function nodeBody(r: Request): string[] {
  if (r.text !== undefined) return [`const body = ${js(r.text)};`];
  if (r.file) return [`const body = fs.readFileSync(${js(r.file.filename)});`];
  return [];
}

function nodeAxios(r: Request): string {
  const lines = [...authNote(r, "//"), 'const axios = require("axios");'];
  if (r.file || r.form?.files.length) lines.push('const fs = require("fs");');
  lines.push("");
  if (r.form) {
    lines.push("const body = new FormData();");
    for (const [k, v] of r.form.fields)
      lines.push(`body.append(${js(k)}, ${js(v)});`);
    for (const f of r.form.files)
      lines.push(
        `body.append(${js(f.name)}, new Blob([fs.readFileSync(${js(f.filename)})], { type: ${js(f.contentType)} }), ${js(f.filename)});`,
      );
  } else lines.push(...nodeBody(r));
  const hasBody = r.form || r.text !== undefined || r.file;
  lines.push("", "axios", "  .request({");
  lines.push(`    method: ${js(r.method)},`, `    url: ${js(r.url)},`);
  if (r.headers.length) {
    lines.push("    headers: {");
    for (const [k, v] of merged(r.headers))
      lines.push(`      ${js(k)}: ${js(v)},`);
    lines.push("    },");
  }
  if (hasBody) lines.push("    data: body,");
  if (!r.follow) lines.push("    maxRedirects: 0,");
  lines.push(
    "    validateStatus: () => true,",
    "  })",
    "  .then((res) => console.log(res.status, res.data))",
    "  .catch((err) => console.error(err));",
  );
  return lines.join("\n");
}

function nodeHttp(r: Request): string {
  const lib = /^http:/i.test(r.url) ? "http" : "https";
  const lines = [...authNote(r, "//"), `const http = require("${lib}");`];
  if (r.file || r.form?.files.length) lines.push('const fs = require("fs");');
  const headers = merged(r.headers);
  lines.push("");
  if (r.form) {
    headers.push(["Content-Type", MULTIPART]);
    lines.push("const body = Buffer.concat([");
    for (const part of multipart(r.form))
      lines.push(
        "text" in part
          ? `  Buffer.from(${js(part.text)}),`
          : `  fs.readFileSync(${js(part.path)}),`,
      );
    lines.push("]);");
  } else lines.push(...nodeBody(r));
  const hasBody = r.form || r.text !== undefined || r.file;
  lines.push(
    "",
    "const req = http.request(",
    `  ${js(r.url)},`,
    "  {",
    `    method: ${js(r.method)},`,
    "    headers: {",
    ...headers.map(([k, v]) => `      ${js(k)}: ${js(v)},`),
    "    },",
    "  },",
    "  (res) => {",
    "    const chunks = [];",
    '    res.on("data", (chunk) => chunks.push(chunk));',
    '    res.on("end", () => {',
    "      console.log(res.statusCode);",
    "      console.log(Buffer.concat(chunks).toString());",
    "    });",
    "  },",
    ");",
    hasBody ? "req.end(body);" : "req.end();",
  );
  return lines.join("\n");
}

// ---------- Go ----------

function go(r: Request): string {
  const imports = new Set(["fmt", "io", "net/http"]);
  const check = ["\tif err != nil {", "\t\tpanic(err)", "\t}"];
  const main: string[] = [];
  let body = "nil";
  if (r.text !== undefined) {
    imports.add("strings");
    main.push(`\tbody := strings.NewReader(${cStyle(r.text)})`);
    body = "body";
  }
  const read = (path: string, into: string) => {
    imports.add("os");
    main.push(`\t${into}, err := os.ReadFile(${cStyle(path)})`, ...check);
  };
  if (r.file) {
    imports.add("bytes");
    read(r.file.filename, "data");
    main.push("\tbody := bytes.NewReader(data)");
    body = "body";
  }
  if (r.form) {
    imports.add("bytes").add("mime/multipart");
    main.push(
      "\tbody := &bytes.Buffer{}",
      "\tform := multipart.NewWriter(body)",
    );
    for (const [k, v] of r.form.fields)
      main.push(`\tform.WriteField(${cStyle(k)}, ${cStyle(v)})`);
    r.form.files.forEach((f, i) => {
      imports.add("mime").add("net/textproto");
      read(f.filename, `data${i + 1}`);
      main.push(
        `\tpart${i + 1}, _ := form.CreatePart(textproto.MIMEHeader{`,
        `\t\t"Content-Disposition": {mime.FormatMediaType("form-data", map[string]string{"name": ${cStyle(f.name)}, "filename": ${cStyle(f.filename)}})},`,
        `\t\t"Content-Type": {${cStyle(f.contentType)}},`,
        "\t})",
        `\tpart${i + 1}.Write(data${i + 1})`,
      );
    });
    main.push("\tform.Close()");
    body = "body";
  }
  main.push(
    `\treq, err := http.NewRequest(${cStyle(r.method)}, ${cStyle(r.url)}, ${body})`,
    ...check,
  );
  for (const [k, v] of r.headers)
    main.push(`\treq.Header.Add(${cStyle(k)}, ${cStyle(v)})`);
  if (r.form)
    main.push('\treq.Header.Set("Content-Type", form.FormDataContentType())');
  if (r.follow) main.push("\tres, err := http.DefaultClient.Do(req)");
  else
    main.push(
      "\tclient := &http.Client{",
      "\t\tCheckRedirect: func(*http.Request, []*http.Request) error {",
      "\t\t\treturn http.ErrUseLastResponse",
      "\t\t},",
      "\t}",
      "\tres, err := client.Do(req)",
    );
  main.push(
    ...check,
    "\tdefer res.Body.Close()",
    "\ttext, err := io.ReadAll(res.Body)",
    ...check,
    "\tfmt.Println(res.Status)",
    "\tfmt.Println(string(text))",
  );
  return [
    ...authNote(r, "//"),
    "package main",
    "",
    "import (",
    ...[...imports].sort().map((i) => `\t"${i}"`),
    ")",
    "",
    "func main() {",
    ...main,
    "}",
  ].join("\n");
}

// ---------- Java and Kotlin (OkHttp) ----------

function okhttp(r: Request, kotlin: boolean): string {
  const q = kotlin ? kotlinString : cStyle;
  const end = kotlin ? "" : ";";
  const make = kotlin ? "" : "new ";
  const type = (s: string) =>
    kotlin ? `${q(s)}.toMediaType()` : `MediaType.parse(${q(s)})`;
  const fileBody = (f: ProxyFile) =>
    kotlin
      ? `File(${q(f.filename)}).asRequestBody(${type(f.contentType)})`
      : `RequestBody.create(${type(f.contentType)}, new File(${q(f.filename)}))`;
  const textBody = (s: string) =>
    kotlin
      ? `${q(s)}.toRequestBody(null)`
      : `RequestBody.create(null, ${q(s)})`;

  const lines = authNote(r, "//");
  if (kotlin)
    lines.push(
      "import java.io.File",
      "import okhttp3.*",
      "import okhttp3.MediaType.Companion.toMediaType",
      "import okhttp3.RequestBody.Companion.asRequestBody",
      "import okhttp3.RequestBody.Companion.toRequestBody",
      "",
    );
  const client = kotlin ? "val client" : "OkHttpClient client";
  lines.push(
    r.follow
      ? `${client} = ${make}OkHttpClient()${end}`
      : `${client} = ${make}OkHttpClient.Builder().followRedirects(false).build()${end}`,
  );
  let body = "null";
  const declare = kotlin ? "val body" : "RequestBody body";
  if (r.form) {
    lines.push(
      `${declare} = ${make}MultipartBody.Builder()`,
      "  .setType(MultipartBody.FORM)",
      ...r.form.fields.map(([k, v]) => `  .addFormDataPart(${q(k)}, ${q(v)})`),
      ...r.form.files.map(
        (f) =>
          `  .addFormDataPart(${q(f.name)}, ${q(f.filename)}, ${fileBody(f)})`,
      ),
      `  .build()${end}`,
    );
    body = "body";
  } else if (r.text !== undefined || r.file || BODY_REQUIRED.has(r.method)) {
    const value = r.file ? fileBody(r.file) : textBody(r.text ?? "");
    lines.push(`${declare} = ${value}${end}`);
    body = "body";
  }
  lines.push(
    `${kotlin ? "val request" : "Request request"} = ${make}Request.Builder()`,
    `  .url(${q(r.url)})`,
    `  .method(${q(r.method)}, ${body})`,
    ...r.headers.map(([k, v]) => `  .addHeader(${q(k)}, ${q(v)})`),
    `  .build()${end}`,
    "",
    ...(kotlin
      ? [
          "client.newCall(request).execute().use { response ->",
          "  println(response.code)",
          "  println(response.body?.string())",
          "}",
        ]
      : [
          "try (Response response = client.newCall(request).execute()) {",
          "  System.out.println(response.code());",
          "  System.out.println(response.body().string());",
          "}",
        ]),
  );
  return lines.join("\n");
}

// ---------- Java (HttpClient) ----------

function javaHttpClient(r: Request): string {
  // URI.create rejects these unencoded.
  const url = r.url.replace(/[ "<>\\^`{|}]/g, encodeURIComponent);
  let publisher = "HttpRequest.BodyPublishers.noBody()";
  const main: string[] = [];
  const headers = [...r.headers];
  if (r.text !== undefined)
    publisher = `HttpRequest.BodyPublishers.ofString(${cStyle(r.text)})`;
  if (r.file)
    publisher = `HttpRequest.BodyPublishers.ofFile(Path.of(${cStyle(r.file.filename)}))`;
  if (r.form) {
    headers.push(["Content-Type", MULTIPART]);
    const parts = multipart(r.form).map((p) =>
      "text" in p
        ? `      ${cStyle(p.text)}.getBytes(StandardCharsets.UTF_8)`
        : `      Files.readAllBytes(Path.of(${cStyle(p.path)}))`,
    );
    main.push(`    var body = List.of(`, parts.join(",\n"), "    );");
    publisher = "HttpRequest.BodyPublishers.ofByteArrays(body)";
  }
  return [
    ...authNote(r, "//"),
    "import java.net.URI;",
    "import java.net.http.HttpClient;",
    "import java.net.http.HttpRequest;",
    "import java.net.http.HttpResponse;",
    ...(r.form ? ["import java.nio.charset.StandardCharsets;"] : []),
    ...(r.form?.files.length ? ["import java.nio.file.Files;"] : []),
    ...(r.file || r.form?.files.length ? ["import java.nio.file.Path;"] : []),
    ...(r.form ? ["import java.util.List;"] : []),
    "",
    "public class Main {",
    "  public static void main(String[] args) throws Exception {",
    ...main,
    "    HttpClient client = HttpClient.newBuilder()",
    `      .followRedirects(HttpClient.Redirect.${r.follow ? "NORMAL" : "NEVER"})`,
    "      .build();",
    "    HttpRequest request = HttpRequest.newBuilder()",
    `      .uri(URI.create(${cStyle(url)}))`,
    ...headers.map(([k, v]) => `      .header(${cStyle(k)}, ${cStyle(v)})`),
    `      .method(${cStyle(r.method)}, ${publisher})`,
    "      .build();",
    "    HttpResponse<String> response =",
    "      client.send(request, HttpResponse.BodyHandlers.ofString());",
    "    System.out.println(response.statusCode());",
    "    System.out.println(response.body());",
    "  }",
    "}",
  ].join("\n");
}

// ---------- C# ----------

/** Headers .NET keeps on the content rather than the request. */
const CONTENT_HEADER = /^(allow|content-[\w-]+|expires|last-modified)$/i;

function csharp(r: Request): string {
  const lines = [
    ...authNote(r, "//"),
    "using System;",
    "using System.IO;",
    "using System.Net.Http;",
    "using System.Text;",
    "",
    r.follow
      ? "var client = new HttpClient();"
      : "var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });",
    `var request = new HttpRequestMessage(new HttpMethod(${cStyle(r.method)}), ${cStyle(r.url)});`,
  ];
  const headers = [...r.headers];
  let content = false;
  const setContent = (bytes: string) => {
    lines.push(`request.Content = new ByteArrayContent(${bytes});`);
    content = true;
  };
  if (r.text !== undefined)
    setContent(`Encoding.UTF8.GetBytes(${cStyle(r.text)})`);
  if (r.file) setContent(`File.ReadAllBytes(${cStyle(r.file.filename)})`);
  if (r.form) {
    headers.push(["Content-Type", MULTIPART]);
    lines.push("var body = new MemoryStream();");
    for (const p of multipart(r.form))
      lines.push(
        "text" in p
          ? `body.Write(Encoding.UTF8.GetBytes(${cStyle(p.text)}));`
          : `body.Write(File.ReadAllBytes(${cStyle(p.path)}));`,
      );
    setContent("body.ToArray()");
  }
  for (const [k, v] of headers) {
    const onContent = CONTENT_HEADER.test(k);
    if (onContent && !content) continue;
    lines.push(
      `request.${onContent ? "Content." : ""}Headers.TryAddWithoutValidation(${cStyle(k)}, ${cStyle(v)});`,
    );
  }
  lines.push(
    "",
    "using var response = await client.SendAsync(request);",
    "Console.WriteLine((int)response.StatusCode);",
    "Console.WriteLine(await response.Content.ReadAsStringAsync());",
  );
  return lines.join("\n");
}

// ---------- PHP ----------

function php(r: Request): string {
  const lines = ["<?php", ...authNote(r, "//"), ""];
  const headers = [...r.headers];
  let body = false;
  if (r.text !== undefined) {
    lines.push(`$body = ${single(r.text)};`);
    body = true;
  }
  if (r.file) {
    lines.push(`$body = file_get_contents(${single(r.file.filename)});`);
    body = true;
  }
  if (r.form) {
    headers.push(["Content-Type", MULTIPART]);
    lines.push("$body = '';");
    for (const p of multipart(r.form))
      lines.push(
        "text" in p
          ? `$body .= ${single(p.text)};`
          : `$body .= file_get_contents(${single(p.path)});`,
      );
    body = true;
  }
  lines.push(
    "$curl = curl_init();",
    "curl_setopt_array($curl, [",
    `  CURLOPT_URL => ${single(r.url)},`,
    "  CURLOPT_RETURNTRANSFER => true,",
    `  CURLOPT_FOLLOWLOCATION => ${r.follow},`,
    `  CURLOPT_CUSTOMREQUEST => ${single(r.method)},`,
  );
  if (r.method === "HEAD") lines.push("  CURLOPT_NOBODY => true,");
  if (body) lines.push("  CURLOPT_POSTFIELDS => $body,");
  if (headers.length) {
    lines.push("  CURLOPT_HTTPHEADER => [");
    // "Name;" is how curl sends a header with no value.
    for (const [k, v] of headers)
      lines.push(`    ${single(v ? `${k}: ${v}` : `${k};`)},`);
    lines.push("  ],");
  }
  lines.push(
    "]);",
    "",
    "$response = curl_exec($curl);",
    "if ($response === false) {",
    "  echo curl_error($curl);",
    "} else {",
    '  echo curl_getinfo($curl, CURLINFO_HTTP_CODE), "\\n", $response;',
    "}",
    "curl_close($curl);",
  );
  return lines.join("\n");
}

// ---------- Ruby ----------

function ruby(r: Request): string {
  const method = r.method[0] + r.method.slice(1).toLowerCase();
  const lines = [
    ...authNote(r, "#"),
    "require 'net/http'",
    "require 'uri'",
    "",
    `url = URI(${single(r.url)})`,
    `request = Net::HTTP::${method}.new(url)`,
  ];
  const seen = new Set<string>();
  for (const [k, v] of r.headers) {
    const again = seen.has(k.toLowerCase());
    seen.add(k.toLowerCase());
    lines.push(
      again
        ? `request.add_field(${single(k)}, ${single(v)})`
        : `request[${single(k)}] = ${single(v)}`,
    );
  }
  if (r.text !== undefined) lines.push(`request.body = ${single(r.text)}`);
  if (r.file)
    lines.push(`request.body = File.binread(${single(r.file.filename)})`);
  if (r.form) {
    lines.push("form = [");
    for (const [k, v] of r.form.fields)
      lines.push(`  [${single(k)}, ${single(v)}],`);
    for (const f of r.form.files)
      lines.push(
        `  [${single(f.name)}, File.open(${single(f.filename)}, 'rb'), { filename: ${single(f.filename)}, content_type: ${single(f.contentType)} }],`,
      );
    lines.push("]", "request.set_form(form, 'multipart/form-data')");
  }
  lines.push(
    "",
    "response = Net::HTTP.start(url.hostname, url.port, use_ssl: url.scheme == 'https') do |http|",
    "  http.request(request)",
    "end",
    "puts response.code",
    "puts response.body",
  );
  return lines.join("\n");
}

// ---------- Swift ----------

function swift(r: Request): string {
  const q = braceStyle;
  const data = (s: string) => `Data(${q(s)}.utf8)`;
  const file = (path: string) =>
    `try Data(contentsOf: URL(fileURLWithPath: ${q(path)}))`;
  const lines = [
    ...authNote(r, "//"),
    ...(r.follow
      ? []
      : ["// URLSession follows redirects; stopping it needs a delegate."]),
    "import Foundation",
    "#if canImport(FoundationNetworking)",
    "import FoundationNetworking",
    "#endif",
    "",
    `var request = URLRequest(url: URL(string: ${q(r.url)})!)`,
    `request.httpMethod = ${q(r.method)}`,
  ];
  const headers = [...r.headers];
  if (r.form) headers.push(["Content-Type", MULTIPART]);
  for (const [k, v] of headers)
    lines.push(`request.addValue(${q(v)}, forHTTPHeaderField: ${q(k)})`);
  if (r.text !== undefined) lines.push(`request.httpBody = ${data(r.text)}`);
  if (r.file) lines.push(`request.httpBody = ${file(r.file.filename)}`);
  if (r.form) {
    lines.push("var body = Data()");
    for (const p of multipart(r.form))
      lines.push(`body.append(${"text" in p ? data(p.text) : file(p.path)})`);
    lines.push("request.httpBody = body");
  }
  lines.push(
    "",
    "let (data, response) = try await URLSession.shared.data(for: request)",
    "print((response as! HTTPURLResponse).statusCode)",
    "print(String(decoding: data, as: UTF8.self))",
  );
  return lines.join("\n");
}

// ---------- Rust ----------

function rust(r: Request): string {
  const q = braceStyle;
  const read = (path: string) => `std::fs::read(${q(path)})?`;
  const main: string[] = [];
  if (r.form) {
    main.push("    let form = reqwest::multipart::Form::new()");
    for (const [k, v] of r.form.fields)
      main.push(`        .text(${q(k)}, ${q(v)})`);
    for (const f of r.form.files)
      main.push(
        "        .part(",
        `            ${q(f.name)},`,
        `            reqwest::multipart::Part::bytes(${read(f.filename)})`,
        `                .file_name(${q(f.filename)})`,
        `                .mime_str(${q(f.contentType)})?,`,
        "        )",
      );
    main[main.length - 1] += ";";
  }
  main.push(
    r.follow
      ? "    let client = reqwest::Client::new();"
      : "    let client = reqwest::Client::builder()\n        .redirect(reqwest::redirect::Policy::none())\n        .build()?;",
    "    let response = client",
    `        .request(reqwest::Method::${r.method}, ${q(r.url)})`,
    ...r.headers.map(([k, v]) => `        .header(${q(k)}, ${q(v)})`),
  );
  if (r.text !== undefined) main.push(`        .body(${q(r.text)})`);
  if (r.file) main.push(`        .body(${read(r.file.filename)})`);
  if (r.form) main.push("        .multipart(form)");
  return [
    ...authNote(r, "//"),
    "#[tokio::main]",
    "async fn main() -> Result<(), Box<dyn std::error::Error>> {",
    ...main,
    "        .send()",
    "        .await?;",
    '    println!("{}", response.status());',
    '    println!("{}", response.text().await?);',
    "    Ok(())",
    "}",
  ].join("\n");
}

// ---------- HTTPie and wget ----------

function httpie(r: Request): string {
  // In HTTPie's "name:value" and "name=value" items these are separators,
  // and "name=@path" reads a file.
  const name = (s: string) => s.replace(/[\\:=@;]/g, "\\$&");
  const value = (s: string) => (/^[=@:;]/.test(s) ? `\\${s}` : s);
  // A binary body comes in on stdin.
  const parts = [r.file ? "http" : "http --ignore-stdin"];
  if (r.follow) parts.push("--follow");
  if (r.auth?.type === "digest")
    parts.push(
      `--auth-type=digest --auth=${sh(`${r.auth.username}:${r.auth.password}`)}`,
    );
  if (r.form) parts.push("--multipart");
  parts.push(`${r.method} ${sh(r.url)}`);
  for (const [k, v] of r.headers)
    parts.push(sh(v ? `${name(k)}:${value(v)}` : `${name(k)};`));
  if (r.text !== undefined) parts.push(`--raw=${sh(r.text)}`);
  if (r.form) {
    for (const [k, v] of r.form.fields)
      parts.push(sh(`${name(k)}=${value(v)}`));
    for (const f of r.form.files)
      parts.push(sh(`${name(f.name)}@${f.filename};type=${f.contentType}`));
  }
  if (r.file) parts.push(`< ${sh(r.file.filename)}`);
  const note = r.auth && r.auth.type !== "digest" ? authNote(r, "#") : [];
  return [...note, parts.join(" \\\n  ")].join("\n");
}

function wget(r: Request): string {
  const notes =
    r.auth?.type === "awsv4" || r.auth?.type === "oauth1"
      ? authNote(r, "#")
      : [];
  const headers = merged(r.headers);
  const parts = ["wget -qO- --content-on-error"];
  parts.push(`--method=${r.method}`);
  if (!r.follow) parts.push("--max-redirect=0");
  // wget answers Digest and NTLM challenges itself.
  if (r.auth?.type === "digest" || r.auth?.type === "ntlm")
    parts.push(
      `--user=${sh(r.auth.type === "ntlm" && r.auth.domain ? `${r.auth.domain}\\${r.auth.username}` : r.auth.username)}`,
      `--password=${sh(r.auth.password)}`,
    );
  let body = r.text;
  if (r.form) {
    if (r.form.files.length)
      notes.push(
        "# wget can't attach files to form-data, so they are left out. Use cURL.",
      );
    headers.push(["Content-Type", MULTIPART]);
    body = multipart({ ...r.form, files: [] })
      .map((p) => ("text" in p ? p.text : ""))
      .join("");
  }
  for (const [k, v] of headers) parts.push(`--header=${sh(`${k}: ${v}`)}`);
  if (body !== undefined) parts.push(`--body-data=${sh(body)}`);
  if (r.file) parts.push(`--body-file=${sh(r.file.filename)}`);
  parts.push(sh(r.url));
  return [...notes, parts.join(" \\\n  ")].join("\n");
}

// ---------- PowerShell ----------

function powershell(r: Request): string {
  const lines = authNote(r, "#");
  const args = [`-Uri ${ps(r.url)}`, `-Method ${r.method}`];
  const all = merged(r.headers);
  // Windows PowerShell only takes Content-Type as its own parameter.
  const type = all.find(isType)?.[1];
  const headers = all.filter((h) => !isType(h));
  if (headers.length) {
    lines.push("$headers = @{");
    for (const [k, v] of headers) lines.push(`    ${ps(k)} = ${ps(v)}`);
    lines.push("}");
    args.push("-Headers $headers");
  }
  if (type !== undefined) args.push(`-ContentType ${ps(type)}`);
  if (r.text !== undefined) {
    lines.push(`$body = ${ps(r.text)}`);
    // A string body would be sent as Latin-1.
    args.push(
      /^[\x00-\x7f]*$/.test(r.text)
        ? "-Body $body"
        : "-Body ([Text.Encoding]::UTF8.GetBytes($body))",
    );
  }
  if (r.form) {
    // A repeated name takes a list of values. Hashtable keys ignore case.
    const byName = new Map<string, { name: string; values: string[] }>();
    const add = (name: string, value: string) => {
      const entry = byName.get(name.toLowerCase()) ?? { name, values: [] };
      entry.values.push(value);
      byName.set(name.toLowerCase(), entry);
    };
    for (const [k, v] of r.form.fields) add(k, ps(v));
    for (const f of r.form.files)
      add(f.name, `(Get-Item -LiteralPath ${ps(f.filename)})`);
    lines.push("# -Form needs PowerShell 7 or later.", "$form = @{");
    for (const { name, values } of byName.values())
      lines.push(`    ${ps(name)} = ${values.join(", ")}`);
    lines.push("}");
    args.push("-Form $form");
  }
  if (r.file) args.push(`-InFile ${ps(r.file.filename)}`);
  if (!r.follow) args.push("-MaximumRedirection 0");
  args.push("-UseBasicParsing");
  if (lines.length) lines.push("");
  lines.push(
    `$response = Invoke-WebRequest ${args.join(" `\n    ")}`,
    "",
    "$response.StatusCode",
    "$response.Content",
  );
  return lines.join("\n");
}

// ---------- the list ----------

const LANGUAGES = {
  "node-axios": ["Node.js (axios)", nodeAxios],
  "node-native": ["Node.js (http)", nodeHttp],
  go: ["Go (net/http)", go],
  "java-okhttp": ["Java (OkHttp)", (r: Request) => okhttp(r, false)],
  "java-httpclient": ["Java (HttpClient)", javaHttpClient],
  csharp: ["C# (HttpClient)", csharp],
  php: ["PHP (cURL)", php],
  ruby: ["Ruby (Net::HTTP)", ruby],
  swift: ["Swift (URLSession)", swift],
  kotlin: ["Kotlin (OkHttp)", (r: Request) => okhttp(r, true)],
  rust: ["Rust (reqwest)", rust],
  httpie: ["HTTPie", httpie],
  wget: ["wget", wget],
  powershell: ["PowerShell", powershell],
} satisfies Record<string, [string, (r: Request) => string]>;

export type MoreLanguage = keyof typeof LANGUAGES;

export const MORE_LANGUAGES = (Object.keys(LANGUAGES) as MoreLanguage[]).map(
  (id) => ({ id, label: LANGUAGES[id][0] }),
);

export function moreSnippet(lang: MoreLanguage, r: ProxyRequest): string {
  return LANGUAGES[lang][1](prepare(r));
}
