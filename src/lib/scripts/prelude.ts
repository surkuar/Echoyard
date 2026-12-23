/**
 * The script API (#47), written in JavaScript and run inside the sandbox
 * before the user's script. Everything a script can reach is made here from
 * one JSON value, and everything it changes goes back as another: nothing of
 * the page or the computer is exposed.
 */
export const PRELUDE = String.raw`
(() => {
  const input = JSON.parse(globalThis.__input);
  delete globalThis.__input;
  const out = { logs: [], tests: [], env: {}, vars: {} };

  const text = (v) => {
    if (typeof v === "string") return v;
    if (v instanceof Error) return v.name + ": " + v.message;
    if (typeof v === "function") return "[function]";
    try {
      const json = JSON.stringify(v);
      return json === undefined ? String(v) : json;
    } catch (e) {
      return String(v);
    }
  };

  const console = {};
  for (const level of ["log", "info", "warn", "error"])
    console[level] = (...args) => {
      if (out.logs.length < 200)
        out.logs.push({ level, text: args.map(text).join(" ").slice(0, 10000) });
    };
  console.debug = console.log;

  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const lower = (s) => String(s).toLowerCase();

  const request = input.request;
  const req = {
    get method() { return request.method; },
    get url() { return request.url; },
    get body() { return request.body; },
    get headers() {
      return Object.fromEntries(request.headers);
    },
    getHeader(name) {
      const found = request.headers.find(([k]) => lower(k) === lower(name));
      return found ? found[1] : undefined;
    },
    setHeader(name, value) {
      req.removeHeader(name);
      request.headers.push([String(name), text(value)]);
    },
    removeHeader(name) {
      request.headers = request.headers.filter(([k]) => lower(k) !== lower(name));
    },
    setUrl(url) { request.url = String(url); },
    setMethod(method) { request.method = String(method).toUpperCase(); },
    setBody(body) {
      request.body = text(body);
      request.bodySet = true;
    },
  };

  const response = input.response;
  const res = response && {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
    body: response.body,
    responseTime: response.responseTime,
    getHeader: (name) => response.headers[lower(name)],
    json: () => JSON.parse(response.body),
  };

  const env = {
    name: input.env && input.env.name,
    get(name) {
      return input.env && own(input.env.variables, name)
        ? input.env.variables[name]
        : undefined;
    },
    set(name, value) {
      if (!input.env)
        throw new Error("env.set needs an active environment; use vars.set.");
      input.env.variables[name] = out.env[name] = text(value);
      input.vars[name] = out.env[name];
    },
  };

  const VARIABLE = /\{\{\s*([\w.$-]+)\s*\}\}/g;
  /**
   * The value of a variable with {{variables}} inside it filled in, like
   * resolveVariable in lib/variables.ts: a cycle, or more than 10 levels,
   * stays as its {{placeholder}}.
   */
  const resolve = (name, seen) => {
    const value = input.vars[name];
    if (value.indexOf("{{") === -1) return value;
    const chain = seen.concat(name);
    return value.replace(VARIABLE, (whole, inner) =>
      own(input.vars, inner) &&
      chain.indexOf(inner) === -1 &&
      chain.length < 10
        ? resolve(inner, chain)
        : whole,
    );
  };
  /** {{name}} replaced by its resolved value, passed through encode first. */
  const fill = (template, encode) =>
    String(template).replace(VARIABLE, (whole, name) =>
      own(input.vars, name) ? encode(resolve(name, [])) : whole,
    );
  const same = (v) => v;
  const encodePath = (v) => v.replace(/[?#\s]/g, encodeURIComponent);

  /**
   * The URL with {{variables}} filled in, each value encoded for where it is,
   * the same way as Send does (lib/url.ts, interpolateUrl): query keys and
   * values fully, the path so it can't end early, a leading {{baseUrl}} and a
   * query item without "=" as they are.
   */
  const fillUrl = (raw) => {
    let rest = String(raw);
    let hash = "";
    const h = rest.indexOf("#");
    if (h !== -1) {
      hash = rest.slice(h);
      rest = rest.slice(0, h);
    }
    const q = rest.indexOf("?");
    const base = q === -1 ? rest : rest.slice(0, q);
    const lead = (/^\{\{\s*[\w.$-]+\s*\}\}/.exec(base) || [""])[0];
    let url = fill(lead, same) + fill(base.slice(lead.length), encodePath);
    if (q !== -1)
      url +=
        "?" +
        rest
          .slice(q + 1)
          .split("&")
          .map((pair) => {
            const eq = pair.indexOf("=");
            if (eq === -1) return fill(pair, same);
            return (
              fill(pair.slice(0, eq), encodeURIComponent) +
              "=" +
              fill(pair.slice(eq + 1), encodeURIComponent)
            );
          })
          .join("&");
    return url + fill(hash, same);
  };

  const vars = {
    get(name) {
      return own(input.vars, name) ? input.vars[name] : undefined;
    },
    set(name, value) {
      input.vars[name] = out.vars[name] = text(value);
    },
    interpolate(template) {
      return fill(template, (v) => v);
    },
  };

  const reason = (e) => (e && e.message ? String(e.message) : text(e));
  const test = (name, check) => {
    const row = { name: String(name), passed: false, message: "Didn't finish" };
    out.tests.push(row);
    const pass = () => {
      row.passed = true;
      row.message = "Passed";
    };
    const fail = (e) => (row.message = reason(e));
    try {
      const result = check();
      if (result && typeof result.then === "function")
        result.then(pass, fail);
      else pass();
    } catch (e) {
      fail(e);
    }
  };

  const send = globalThis.__send;
  delete globalThis.__send;
  // Headers as an object, [name, value] pairs or Postman's {key, value} rows.
  const pairs = (headers) =>
    (Array.isArray(headers)
      ? headers
          .filter((h) => h && !h.disabled)
          .map((h) => (Array.isArray(h) ? h : [h.key, h.value]))
      : Object.entries(headers || {})
    ).map(([k, v]) => [vars.interpolate(k), vars.interpolate(text(v))]);
  const outgoing = (spec) => {
    const s = typeof spec === "string" ? { url: spec } : spec || {};
    const headers = pairs(s.headers || s.header);
    const typed = () => headers.some(([k]) => lower(k) === "content-type");
    let body = s.body;
    let type;
    if (body && body.mode === "raw") body = body.raw;
    else if (body && body.mode === "urlencoded") {
      body = pairs(body.urlencoded)
        .map((p) => p.map(encodeURIComponent).join("="))
        .join("&");
      type = "application/x-www-form-urlencoded";
    } else if (body && body.mode === "formdata") {
      const rows = (body.formdata || []).filter((f) => f && !f.disabled);
      if (rows.some((f) => f.type === "file" || f.src !== undefined))
        throw new Error(
          "sendRequest can't send files in form-data; send text fields, or use a request instead.",
        );
      const boundary =
        "----EchoyardScript" + Math.random().toString(36).slice(2, 12);
      const quoted = (name) => name.replace(/["\r\n]/g, encodeURIComponent);
      body = pairs(rows)
        .map(
          ([k, v]) =>
            "--" + boundary + "\r\n" +
            'Content-Disposition: form-data; name="' + quoted(k) + '"\r\n\r\n' +
            v + "\r\n",
        )
        .join("") + "--" + boundary + "--\r\n";
      type = "multipart/form-data; boundary=" + boundary;
      // The boundary is ours, so a Content-Type given for it is replaced.
      for (let i = headers.length; i--; )
        if (lower(headers[i][0]) === "content-type") headers.splice(i, 1);
      // Already filled in: values must not be interpolated twice.
      return finish(s, headers, typed, type, body);
    } else if (body !== null && typeof body === "object") {
      body = JSON.stringify(body);
      type = "application/json";
    }
    return finish(
      s,
      headers,
      typed,
      type,
      body === undefined || body === null
        ? undefined
        : vars.interpolate(String(body)),
    );
  };
  const finish = (s, headers, typed, type, body) => {
    if (type && !typed()) headers.push(["Content-Type", type]);
    return {
      method: String(s.method || "GET").toUpperCase(),
      url: fillUrl(String(s.url || "").trim()),
      headers,
      body,
    };
  };
  const sendRequest = (spec, callback) => {
    const answer = send(JSON.stringify(outgoing(spec))).then((json) => {
      const r = JSON.parse(json);
      r.code = r.status;
      r.getHeader = (name) => r.headers[lower(name)];
      r.json = () => JSON.parse(r.body);
      r.text = () => r.body;
      return r;
    });
    if (typeof callback !== "function") return answer;
    return answer
      .then(
        (r) => callback(null, r),
        (e) => callback(e, undefined),
      )
      .catch((e) => (out.failure = reason(e)));
  };
  const assert = (condition, message) => {
    if (!condition) throw new Error(message || "Assertion failed");
  };
  const validate = globalThis.__validate;
  delete globalThis.__validate;
  assert.schema = (value, schema) => {
    const errors = JSON.parse(
      validate(
        JSON.stringify(value === undefined ? null : value),
        typeof schema === "string" ? schema : JSON.stringify(schema),
      ),
    );
    if (errors.length) throw new Error(errors.join("; "));
  };

  // UTF-8, base64 and SHA-256, for signing requests.
  const utf8 = (s) => {
    const escaped = encodeURIComponent(String(s));
    const bytes = [];
    for (let i = 0; i < escaped.length; i++)
      if (escaped[i] === "%") {
        bytes.push(parseInt(escaped.slice(i + 1, i + 3), 16));
        i += 2;
      } else bytes.push(escaped.charCodeAt(i));
    return bytes;
  };
  const ABC =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const base64 = (bytes) => {
    let s = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      const rest = bytes.length - i;
      s += ABC[n >>> 18] + ABC[(n >>> 12) & 63];
      s += rest > 1 ? ABC[(n >>> 6) & 63] : "=";
      s += rest > 2 ? ABC[n & 63] : "=";
    }
    return s;
  };
  const btoa = (s) =>
    base64(
      Array.from(String(s), (c) => {
        const n = c.charCodeAt(0);
        if (n > 255) throw new Error("btoa: not a Latin-1 string");
        return n;
      }),
    );
  const atob = (s) => {
    const clean = String(s).replace(/[=\s]/g, "");
    let bits = 0;
    let have = 0;
    let result = "";
    for (const c of clean) {
      const n = ABC.indexOf(c);
      if (n < 0) throw new Error("atob: not base64");
      bits = ((bits << 6) | n) & 0xffffff;
      have += 6;
      if (have >= 8) {
        have -= 8;
        result += String.fromCharCode((bits >>> have) & 255);
      }
    }
    return result;
  };

  const primes = [];
  for (let n = 2; primes.length < 64; n++)
    if (primes.every((p) => n % p)) primes.push(n);
  const fraction = (x) => Math.floor((x - Math.floor(x)) * 4294967296) | 0;
  const K = primes.map((p) => fraction(Math.cbrt(p)));
  const rotate = (x, n) => (x >>> n) | (x << (32 - n));
  const sha256 = (bytes) => {
    const data = bytes.slice();
    data.push(128);
    while (data.length % 64 !== 56) data.push(0);
    const bits = bytes.length * 8;
    for (let i = 7; i >= 0; i--)
      data.push(Math.floor(bits / Math.pow(256, i)) & 255);
    const h = primes.slice(0, 8).map((p) => fraction(Math.sqrt(p)));
    const w = new Int32Array(64);
    for (let at = 0; at < data.length; at += 64) {
      for (let i = 0; i < 64; i++) {
        if (i < 16)
          w[i] =
            (data[at + 4 * i] << 24) | (data[at + 4 * i + 1] << 16) |
            (data[at + 4 * i + 2] << 8) | data[at + 4 * i + 3];
        else {
          const x = w[i - 15];
          const y = w[i - 2];
          w[i] =
            (rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3)) + w[i - 7] +
            (rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10)) + w[i - 16];
        }
      }
      let [a, b, c, d, e, f, g, k] = h;
      for (let i = 0; i < 64; i++) {
        const t1 =
          (k + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) +
            ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        const t2 =
          ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) +
            ((a & b) ^ (a & c) ^ (b & c))) | 0;
        k = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      [a, b, c, d, e, f, g, k].forEach((v, i) => (h[i] = (h[i] + v) | 0));
    }
    return h.flatMap((v) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
  };
  const encode = (bytes, encoding) =>
    encoding === "base64"
      ? base64(bytes)
      : bytes.map((b) => (b < 16 ? "0" : "") + b.toString(16)).join("");
  const hash = {
    sha256: (data, encoding) => encode(sha256(utf8(data)), encoding),
    hmacSha256(key, data, encoding) {
      let k = utf8(key);
      if (k.length > 64) k = sha256(k);
      while (k.length < 64) k.push(0);
      const inner = sha256(k.map((b) => b ^ 0x36).concat(utf8(data)));
      return encode(sha256(k.map((b) => b ^ 0x5c).concat(inner)), encoding);
    },
  };

  Object.assign(globalThis, {
    console, req, env, vars, test, assert, hash, btoa, atob, sendRequest,
  });
  if (res) globalThis.res = res;

  globalThis.__output = () => JSON.stringify({ ...out, request });
})();
`;
