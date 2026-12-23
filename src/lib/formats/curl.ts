import type {
  AuthConfig,
  BodyConfig,
  HttpMethod,
  KeyValue,
  RawLanguage,
  RequestDraft,
} from "../types";
import { HTTP_METHODS } from "../types";
import { namedFileRef } from "../fileStore";
import { paramsFromUrl, splitUrl } from "../url";
import { newRequest, uid } from "../utils";

/**
 * Turn a pasted cURL command (bash or Windows cmd style, as browsers' "Copy as
 * cURL" produce) into a request draft.
 */

export interface CurlImport {
  request: RequestDraft;
  warnings: string[];
}

/** True when the text starts like a curl command (optionally after "$ "). */
export function looksLikeCurl(text: string): boolean {
  return /^\s*(\$\s*)?curl(\.exe)?(\s|$)/i.test(text);
}

/** Windows cmd escapes with ^ (Chrome's "Copy as cURL (cmd)"). */
const isCmdStyle = (text: string) => /\^\r?\n|\^"/.test(text);

/** Undo cmd's ^ escaping and line continuations; quoting is then "...". */
function unCmd(text: string): string {
  return text.replace(/\^\r?\n/g, " ").replace(/\^(.)/g, "$1");
}

const ANSI_ESCAPES: Record<string, string> = {
  n: "\n",
  t: "\t",
  r: "\r",
  "\\": "\\",
  "'": "'",
  '"': '"',
  a: "\x07",
  b: "\b",
  e: "\x1b",
  f: "\f",
  v: "\v",
};

/**
 * Split a command line into words the way a POSIX shell would: '...' is
 * literal, "..." allows \" \\ \$ \` escapes, $'...' understands \n and
 * friends, and a backslash outside quotes escapes the next character (so a
 * backslash-newline joins lines).
 */
export function tokenize(input: string): string[] {
  const words: string[] = [];
  let word = "";
  let inWord = false;
  let i = 0;
  const end = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  while (i < input.length) {
    const c = input[i];
    if (c === "'") {
      const close = input.indexOf("'", i + 1);
      if (close === -1) throw new Error("A single quote (') isn't closed.");
      word += input.slice(i + 1, close);
      inWord = true;
      i = close + 1;
    } else if (c === "$" && input[i + 1] === "'") {
      i += 2;
      inWord = true;
      for (;;) {
        if (i >= input.length) throw new Error("A $'...' string isn't closed.");
        const ch = input[i];
        if (ch === "'") break;
        if (ch === "\\" && i + 1 < input.length) {
          const next = input[i + 1];
          if (next === "x" || next === "u") {
            const len = next === "x" ? 2 : 4;
            const hex = input.slice(i + 2, i + 2 + len);
            if (/^[0-9a-fA-F]+$/.test(hex) && hex.length === len) {
              word += String.fromCharCode(parseInt(hex, 16));
              i += 2 + len;
              continue;
            }
          }
          word += ANSI_ESCAPES[next] ?? `\\${next}`;
          i += 2;
          continue;
        }
        word += ch;
        i++;
      }
      i++;
    } else if (c === '"') {
      i++;
      inWord = true;
      for (;;) {
        if (i >= input.length)
          throw new Error("A double quote (\") isn't closed.");
        const ch = input[i];
        if (ch === '"') break;
        if (ch === "\\" && i + 1 < input.length) {
          const next = input[i + 1];
          if (next === "\n") {
            i += 2;
            continue;
          }
          if (next === "\r" && input[i + 2] === "\n") {
            i += 3;
            continue;
          }
          if ('"\\$`'.includes(next)) {
            word += next;
            i += 2;
            continue;
          }
        }
        word += ch;
        i++;
      }
      i++;
    } else if (c === "\\") {
      const next = input[i + 1];
      if (next === "\n") i += 2;
      else if (next === "\r" && input[i + 2] === "\n") i += 3;
      else if (next === undefined) i++;
      else {
        word += next;
        inWord = true;
        i += 2;
      }
    } else if (/\s/.test(c)) {
      end();
      i++;
    } else {
      word += c;
      inWord = true;
      i++;
    }
  }
  end();
  return words;
}

/** Options that take a value, by every name curl accepts for them. */
const WITH_VALUE: Record<string, string> = {
  "-X": "request",
  "--request": "request",
  "-H": "header",
  "--header": "header",
  "-d": "data",
  "--data": "data",
  "--data-ascii": "data",
  "--data-raw": "data-raw",
  "--data-binary": "data",
  "--data-urlencode": "data-urlencode",
  "--json": "json",
  "-F": "form",
  "--form": "form",
  "--form-string": "form-string",
  "-u": "user",
  "--user": "user",
  "-b": "cookie",
  "--cookie": "cookie",
  "-A": "user-agent",
  "--user-agent": "user-agent",
  "-e": "referer",
  "--referer": "referer",
  "--url": "url",
  "--oauth2-bearer": "bearer",
  "--aws-sigv4": "aws-sigv4",
  // Ignored, but their value mustn't be mistaken for the URL.
  "-o": "ignore",
  "--output": "ignore",
  "-m": "ignore-quiet",
  "--max-time": "ignore-quiet",
  "--connect-timeout": "ignore-quiet",
  "-x": "ignore",
  "--proxy": "ignore",
  "-U": "ignore",
  "--proxy-user": "ignore",
  "--retry": "ignore-quiet",
  "--retry-delay": "ignore-quiet",
  "--retry-max-time": "ignore-quiet",
  "-w": "ignore-quiet",
  "--write-out": "ignore-quiet",
  "-c": "ignore",
  "--cookie-jar": "ignore",
  "-E": "ignore",
  "--cert": "ignore",
  "--key": "ignore",
  "--cacert": "ignore",
  "--capath": "ignore",
  "-r": "ignore",
  "--range": "ignore",
  "-T": "ignore",
  "--upload-file": "ignore",
  "--resolve": "ignore",
  "--connect-to": "ignore",
  "--limit-rate": "ignore-quiet",
  "-K": "ignore",
  "--config": "ignore",
  "--max-redirs": "ignore-quiet",
  "--interface": "ignore",
  "-Y": "ignore-quiet",
  "-y": "ignore-quiet",
  "-z": "ignore",
  "--time-cond": "ignore",
  "--trace": "ignore-quiet",
  "--trace-ascii": "ignore-quiet",
  "--stderr": "ignore-quiet",
  "-D": "ignore-quiet",
  "--dump-header": "ignore-quiet",
  "--ciphers": "ignore-quiet",
  "--tls-max": "ignore-quiet",
};

/** Flags without a value that change the request. */
const FLAGS: Record<string, string> = {
  "--digest": "digest",
  "--ntlm": "ntlm",
  "-G": "get",
  "--get": "get",
  "-I": "head",
  "--head": "head",
  "-L": "location",
  "--location": "location",
  "--location-trusted": "location",
  "-k": "insecure",
  "--insecure": "insecure",
};

/** Flags without a value that only change how curl itself behaves. */
const QUIET_FLAGS = new Set([
  "--compressed",
  "-s",
  "--silent",
  "-S",
  "--show-error",
  "-v",
  "--verbose",
  "-i",
  "--include",
  "-f",
  "--fail",
  "--fail-with-body",
  "-g",
  "--globoff",
  "-N",
  "--no-buffer",
  "-#",
  "--progress-bar",
  "--http1.0",
  "--http1.1",
  "--http2",
  "--http2-prior-knowledge",
  "--http3",
  "-0",
  "-4",
  "-6",
  "--ipv4",
  "--ipv6",
  "-n",
  "--netrc",
  "--tr-encoding",
  "--path-as-is",
  "-j",
  "--junk-session-cookies",
  "--raw",
  "--no-keepalive",
  "--tcp-nodelay",
  "--ssl",
  "--ssl-reqd",
  "--no-progress-meter",
  "-O",
  "--remote-name",
  "-J",
  "--remote-header-name",
  "-l",
  "--list-only",
]);

const SHORT_WITH_VALUE = new Set(
  Object.keys(WITH_VALUE)
    .filter((k) => /^-[^-]$/.test(k))
    .map((k) => k[1]),
);

/** Expand "-XPOST" and "-sSL" into separate options. */
function expandShort(arg: string): string[] {
  if (!/^-[^-]./.test(arg)) return [arg];
  const out: string[] = [];
  for (let i = 1; i < arg.length; i++) {
    const letter = arg[i];
    if (SHORT_WITH_VALUE.has(letter)) {
      out.push(`-${letter}`);
      const rest = arg.slice(i + 1);
      if (rest) out.push(rest);
      return out;
    }
    out.push(`-${letter}`);
  }
  return out;
}

const decode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
};

/** Parse "a=1&b=2" (already URL-encoded) into fields, or null if it isn't. */
function parseFormBody(text: string): { key: string; value: string }[] | null {
  const t = text.trim();
  if (!t || /\s/.test(t) || !t.includes("=") || /^[[{<]/.test(t)) return null;
  const fields = text.split("&").map((pair) => {
    const eq = pair.indexOf("=");
    return eq === -1
      ? { key: decode(pair), value: "" }
      : { key: decode(pair.slice(0, eq)), value: decode(pair.slice(eq + 1)) };
  });
  return fields.every((f) => f.key) ? fields : null;
}

const kvRow = (key: string, value: string): KeyValue => ({
  id: uid(),
  key,
  value,
  enabled: true,
});

function rawLanguageFor(contentType: string, body: string): RawLanguage {
  const ct = contentType.toLowerCase();
  if (ct.includes("json")) return "json";
  if (ct.includes("xml") || ct.includes("html")) return "xml";
  const t = body.trim();
  if (/^[[{]/.test(t)) {
    try {
      JSON.parse(t);
      return "json";
    } catch {
      // not JSON
    }
  }
  if (t.startsWith("<")) return "xml";
  return "text";
}

/** A short name for the request, e.g. "POST /users". */
function requestName(method: string, url: string): string {
  const { base } = splitUrl(url);
  const path = base.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, "") || "/";
  return `${method} ${path}`.slice(0, 80);
}

/** Parse a cURL command. Throws with a readable message if it isn't one. */
export function parseCurl(input: string): CurlImport {
  let text = input.trim().replace(/^\$\s*/, "");
  if (!looksLikeCurl(text))
    throw new Error("This doesn't look like a cURL command.");
  if (isCmdStyle(text)) text = unCmd(text);
  const words = tokenize(text);
  // Drop "curl" itself.
  words.shift();

  const warnings: string[] = [];
  const warn = (m: string) => {
    if (!warnings.includes(m)) warnings.push(m);
  };
  let method: string | undefined;
  let url: string | undefined;
  const headers: KeyValue[] = [];
  const data: string[] = [];
  const urlencoded: { key: string; value: string }[] = [];
  const form: KeyValue[] = [];
  let json: string | undefined;
  let auth: AuthConfig = { type: "none" };
  let get = false;
  let head = false;
  let digest = false;
  let ntlm = false;
  let insecure = false;
  let sigv4: string | undefined;
  const cookies: string[] = [];

  // Everything after "--" is a URL, so leave it as it is.
  const dashes = words.indexOf("--");
  const options = dashes === -1 ? words : words.slice(0, dashes);
  const args = [
    ...options.flatMap((w) => (w.startsWith("--") ? [w] : expandShort(w))),
    ...(dashes === -1 ? [] : words.slice(dashes)),
  ];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      url ??= args[i + 1];
      break;
    }
    if (!arg.startsWith("-") || arg === "-") {
      if (url === undefined) url = arg;
      else warn(`Extra URL "${arg}" was ignored; only the first one is used.`);
      continue;
    }
    if (FLAGS[arg]) {
      if (FLAGS[arg] === "get") get = true;
      if (FLAGS[arg] === "head") head = true;
      if (FLAGS[arg] === "digest") digest = true;
      if (FLAGS[arg] === "ntlm") ntlm = true;
      if (FLAGS[arg] === "insecure") insecure = true;
      continue;
    }
    if (QUIET_FLAGS.has(arg)) continue;
    const kind = WITH_VALUE[arg];
    if (!kind) {
      warn(`Option ${arg} isn't supported, so it was ignored.`);
      continue;
    }
    const value = args[++i];
    if (value === undefined) throw new Error(`Option ${arg} needs a value.`);
    switch (kind) {
      case "request":
        method = value.toUpperCase();
        break;
      case "header": {
        const colon = value.indexOf(":");
        if (colon === -1) {
          // "-H 'X-Foo;'" sends an empty header; "-H 'X-Foo'" removes one.
          if (value.endsWith(";")) headers.push(kvRow(value.slice(0, -1), ""));
          break;
        }
        headers.push(
          kvRow(value.slice(0, colon).trim(), value.slice(colon + 1).trim()),
        );
        break;
      }
      case "data":
        if (value.startsWith("@")) {
          warn(
            `The body file ${value.slice(1)} can't be read, so it was left out. Paste its contents into the body instead.`,
          );
          break;
        }
        data.push(value);
        break;
      case "data-raw":
        data.push(value);
        break;
      case "data-urlencode": {
        // name=content, =content, content, or name@file / @file
        const eq = value.indexOf("=");
        const at = value.indexOf("@");
        if (at !== -1 && (eq === -1 || at < eq)) {
          warn(
            `The file in --data-urlencode ${value} can't be read, so it was left out.`,
          );
          break;
        }
        if (eq === -1) urlencoded.push({ key: value, value: "" });
        else if (eq === 0) urlencoded.push({ key: value.slice(1), value: "" });
        else
          urlencoded.push({
            key: value.slice(0, eq),
            value: value.slice(eq + 1),
          });
        break;
      }
      case "json":
        json = (json ?? "") + value;
        break;
      case "form":
      case "form-string": {
        const eq = value.indexOf("=");
        if (eq === -1) {
          warn(`Form field "${value}" has no "=", so it was left out.`);
          break;
        }
        const key = value.slice(0, eq);
        let v = value.slice(eq + 1);
        if (kind === "form" && v.startsWith("@")) {
          // A file field: keep it, to be chosen again before sending.
          const path = v.slice(1).replace(/;(type|filename|headers)=.*$/, "");
          warn(`Choose the file for form field "${key}" (${path}) again.`);
          form.push({
            ...kvRow(key, ""),
            type: "file",
            file: namedFileRef(path),
          });
          break;
        }
        if (kind === "form" && v.startsWith("<")) {
          warn(
            `The file for form field "${key}" can't be read, so the field was left out.`,
          );
          break;
        }
        // Drop ";type=..." and similar attributes curl reads from -F values.
        if (kind === "form") v = v.replace(/;(type|filename|headers)=.*$/, "");
        form.push(kvRow(key, v));
        break;
      }
      case "user": {
        const colon = value.indexOf(":");
        auth = {
          type: "basic",
          username: colon === -1 ? value : value.slice(0, colon),
          password: colon === -1 ? "" : value.slice(colon + 1),
        };
        break;
      }
      case "bearer":
        auth = { type: "bearer", token: value };
        break;
      case "aws-sigv4":
        sigv4 = value;
        break;
      case "cookie":
        if (value.includes("=")) cookies.push(value);
        else
          warn(
            `The cookie file ${value} can't be read, so its cookies were left out.`,
          );
        break;
      case "user-agent":
        headers.push(kvRow("User-Agent", value));
        break;
      case "referer":
        headers.push(kvRow("Referer", value));
        break;
      case "url":
        if (url === undefined) url = value;
        break;
      case "ignore":
        warn(`Option ${arg} isn't supported, so it was ignored.`);
        break;
      // "ignore-quiet": nothing to do
    }
  }

  // -u gives the user (or keys) that --digest, --ntlm and --aws-sigv4 then use.
  const login = auth as AuthConfig;
  if (login.type === "basic" && sigv4 !== undefined) {
    // "provider1:provider2:region:service"
    const [, , region = "", service = ""] = sigv4.split(":");
    const at = headers.findIndex(
      (h) => h.key.toLowerCase() === "x-amz-security-token",
    );
    const sessionToken = at === -1 ? "" : headers.splice(at, 1)[0].value;
    auth = {
      type: "awsv4",
      accessKey: login.username,
      secretKey: login.password,
      sessionToken,
      region,
      service,
    };
  } else if (login.type === "basic" && digest) {
    auth = { ...login, type: "digest" };
  } else if (login.type === "basic" && ntlm) {
    // DOMAIN\user stays in the username; the domain field is for when it's apart.
    auth = {
      type: "ntlm",
      username: login.username,
      password: login.password,
      domain: "",
      workstation: "",
    };
  }

  if (!url) throw new Error("The cURL command has no URL.");
  if (!/^[a-z][\w+.-]*:\/\//i.test(url) && !url.startsWith("{{"))
    url = `http://${url}`;
  if (cookies.length) headers.push(kvRow("Cookie", cookies.join("; ")));

  if (json !== undefined) {
    data.push(json);
    const has = (name: string) =>
      headers.some((h) => h.key.toLowerCase() === name);
    if (!has("content-type"))
      headers.push(kvRow("Content-Type", "application/json"));
    if (!has("accept")) headers.push(kvRow("Accept", "application/json"));
  }

  // -G sends the data in the query string instead of the body.
  if (get && (data.length || urlencoded.length)) {
    const query = [
      ...data,
      ...urlencoded.map((f) =>
        f.value === ""
          ? encodeURIComponent(f.key)
          : `${f.key}=${encodeURIComponent(f.value)}`,
      ),
    ].join("&");
    const { base, query: existing, hash } = splitUrl(url);
    url = `${base}?${existing ? `${existing}&` : ""}${query}${hash}`;
    data.length = 0;
    urlencoded.length = 0;
  }

  const contentType =
    headers.find((h) => h.key.toLowerCase() === "content-type")?.value ?? "";
  const body: BodyConfig = {
    mode: "none",
    raw: "",
    rawLanguage: "json",
    formData: [],
    urlencoded: [],
  };
  const hasData = data.length > 0 || urlencoded.length > 0;
  if (form.length) {
    if (hasData)
      warn(
        "A command can't send both -F and -d data; the -d data was left out.",
      );
    body.mode = "form-data";
    body.formData = form;
  } else if (hasData) {
    const joined = data.join("&");
    const isForm = !contentType || /x-www-form-urlencoded/i.test(contentType);
    const fields = isForm && joined ? parseFormBody(joined) : [];
    if (urlencoded.length || (isForm && fields && json === undefined)) {
      body.mode = "urlencoded";
      body.urlencoded = [...(fields ?? []), ...urlencoded].map((f) =>
        kvRow(f.key, f.value),
      );
      if (fields === null && joined)
        warn("Some -d data couldn't be read as form fields and was left out.");
    } else {
      body.mode = "raw";
      body.raw = joined;
      body.rawLanguage = rawLanguageFor(contentType, joined);
    }
  }
  // curl sets the multipart boundary itself, and so does the proxy.
  const finalHeaders =
    body.mode === "form-data"
      ? headers.filter((h) => h.key.toLowerCase() !== "content-type")
      : headers;

  let finalMethod =
    method ?? (head ? "HEAD" : body.mode !== "none" ? "POST" : "GET");
  if (!HTTP_METHODS.includes(finalMethod as HttpMethod)) {
    warn(`Method ${finalMethod} isn't supported, so it was changed to GET.`);
    finalMethod = "GET";
  }

  const request = newRequest({
    name: requestName(finalMethod, url),
    method: finalMethod as HttpMethod,
    url,
    params: paramsFromUrl(url, []),
    headers: finalHeaders,
    auth,
    body,
    ...(insecure ? { skipTlsVerify: true } : {}),
  });
  // Pasted text turned the check off, so say so (#107).
  if (insecure)
    warn(
      "The command uses -k, so this request skips the certificate check. Turn it back on in the request's settings if you don't need that.",
    );
  return { request, warnings };
}
