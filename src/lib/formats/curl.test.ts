import { describe, expect, it } from "vitest";
import { fixture } from "./__fixtures__/read";
import { looksLikeCurl, parseCurl, tokenize } from "./curl";

const header = (r: ReturnType<typeof parseCurl>["request"], key: string) =>
  r.headers.find((h) => h.key.toLowerCase() === key.toLowerCase())?.value;

describe("tokenize", () => {
  it("handles quotes, escapes and continuations", () => {
    expect(tokenize(`a 'b c' "d \\"e\\" \\$f" g\\ h`)).toEqual([
      "a",
      "b c",
      'd "e" $f',
      "g h",
    ]);
    expect(tokenize("a \\\n b \\\r\n c")).toEqual(["a", "b", "c"]);
    expect(tokenize(`"x\\\ny"`)).toEqual(["xy"]);
    expect(tokenize(`"x\\\r\ny"`)).toEqual(["xy"]);
    expect(tokenize(`"a\\nb"`)).toEqual(["a\\nb"]);
    expect(tokenize(`''`)).toEqual([""]);
    expect(tokenize(`a\\`)).toEqual(["a"]);
  });

  it("understands $'...' strings", () => {
    expect(tokenize(`$'a\\tb\\'c\\x41\\u00e9\\q'`)).toEqual(["a\tb'cAé\\q"]);
    expect(tokenize(`$'\\xZZ'`)).toEqual(["\\xZZ"]);
  });

  it("rejects unclosed quotes", () => {
    expect(() => tokenize(`'open`)).toThrow("single quote");
    expect(() => tokenize(`"open`)).toThrow("double quote");
    expect(() => tokenize(`$'open`)).toThrow("isn't closed");
  });
});

describe("looksLikeCurl", () => {
  it("accepts curl commands only", () => {
    expect(looksLikeCurl("curl https://x")).toBe(true);
    expect(looksLikeCurl("  $ curl https://x")).toBe(true);
    expect(looksLikeCurl("curl.exe https://x")).toBe(true);
    expect(looksLikeCurl("curly https://x")).toBe(false);
    expect(looksLikeCurl('{"curl": 1}')).toBe(false);
  });
});

describe("parseCurl", () => {
  it("parses Chrome's bash 'Copy as cURL'", () => {
    const { request, warnings } = parseCurl(fixture("chrome-bash.curl.txt"));
    expect(warnings).toEqual([]);
    expect(request.method).toBe("POST");
    expect(request.url).toBe(
      "https://api.example.com/v1/users?page=2&limit=10",
    );
    expect(request.name).toBe("POST /v1/users");
    expect(request.params.map((p) => [p.key, p.value])).toEqual([
      ["page", "2"],
      ["limit", "10"],
    ]);
    expect(header(request, "authorization")).toBe("Bearer abc.def");
    expect(header(request, "cookie")).toBe("session=xyz; theme=dark");
    expect(request.body.mode).toBe("raw");
    expect(request.body.rawLanguage).toBe("json");
    expect(JSON.parse(request.body.raw)).toEqual({
      name: "Ada",
      bio: "It's me\nhi",
    });
  });

  it("parses Chrome's Windows cmd 'Copy as cURL' (^ escapes)", () => {
    const { request } = parseCurl(fixture("chrome-cmd.curl.txt"));
    expect(request.url).toBe("https://api.example.com/v1/items");
    expect(header(request, "accept")).toBe("*/*");
    expect(header(request, "x-trace")).toBe("a&b");
    expect(request.method).toBe("POST");
    expect(request.body.raw).toBe('{"id":1}');
    expect(request.body.rawLanguage).toBe("json");
  });

  it("joins CRLF backslash continuations", () => {
    const { request } = parseCurl(
      "curl -X PUT \\\r\n  https://x.test/a \\\r\n  -H 'A: 1'",
    );
    expect(request.method).toBe("PUT");
    expect(request.url).toBe("https://x.test/a");
    expect(header(request, "A")).toBe("1");
  });

  it("reads form fields from -d and --data-urlencode", () => {
    const { request } = parseCurl(
      `curl https://x.test -d 'a=1&b=hello%20world' --data-urlencode 'c=x y' --data-urlencode =solo --data-urlencode bare`,
    );
    expect(request.method).toBe("POST");
    expect(request.body.mode).toBe("urlencoded");
    expect(request.body.urlencoded.map((f) => [f.key, f.value])).toEqual([
      ["a", "1"],
      ["b", "hello world"],
      ["c", "x y"],
      ["solo", ""],
      ["bare", ""],
    ]);
  });

  it("keeps non-form data raw and guesses its language", () => {
    expect(parseCurl(`curl x.test -d '<a/>'`).request.body).toMatchObject({
      mode: "raw",
      raw: "<a/>",
      rawLanguage: "xml",
    });
    expect(
      parseCurl(`curl x.test -H 'Content-Type: text/plain' -d 'a=1'`).request
        .body,
    ).toMatchObject({ mode: "raw", raw: "a=1", rawLanguage: "text" });
    expect(
      parseCurl(`curl x.test -d '{"a":"b=c"}'`).request.body,
    ).toMatchObject({ mode: "raw", rawLanguage: "json" });
    expect(
      parseCurl(`curl x.test -H 'Content-Type: application/xml' -d 'x'`).request
        .body.rawLanguage,
    ).toBe("xml");
    expect(parseCurl(`curl x.test -d '{nope'`).request.body.rawLanguage).toBe(
      "text",
    );
    // Several -d values are joined with &.
    expect(
      parseCurl(`curl x.test --data-binary 'x y' -d 'z'`).request.body.raw,
    ).toBe("x y&z");
  });

  it("adds http:// to URLs without a scheme, but not to {{variables}}", () => {
    expect(parseCurl("curl example.com/a").request.url).toBe(
      "http://example.com/a",
    );
    expect(parseCurl("curl {{baseUrl}}/a").request.url).toBe("{{baseUrl}}/a");
    expect(parseCurl("curl --url https://x.test/u").request.url).toBe(
      "https://x.test/u",
    );
  });

  it("handles --json", () => {
    const { request } = parseCurl(`curl --json '{"a":1}' https://x.test`);
    expect(request.method).toBe("POST");
    expect(request.body).toMatchObject({ mode: "raw", rawLanguage: "json" });
    expect(header(request, "content-type")).toBe("application/json");
    expect(header(request, "accept")).toBe("application/json");
    const custom = parseCurl(
      `curl --json '{}' -H 'Content-Type: application/vnd+json' -H 'Accept: */*' x.test`,
    ).request;
    expect(
      custom.headers.filter((h) => /content-type/i.test(h.key)),
    ).toHaveLength(1);
    expect(header(custom, "accept")).toBe("*/*");
  });

  it("handles -F form data and keeps files to choose again", () => {
    const { request, warnings } = parseCurl(
      `curl -F 'name=Ada' -F 'file=@photo.png' -F 'meta={};type=application/json' --form-string 'raw=@literal' -F noequals -H 'Content-Type: multipart/form-data' https://x.test`,
    );
    expect(request.method).toBe("POST");
    expect(request.body.mode).toBe("form-data");
    expect(
      request.body.formData.map((f) => [f.key, f.value, f.file?.name]),
    ).toEqual([
      ["name", "Ada", undefined],
      ["file", "", "photo.png"],
      ["meta", "{}", undefined],
      ["raw", "@literal", undefined],
    ]);
    expect(header(request, "content-type")).toBeUndefined();
    expect(warnings.join(" ")).toContain('"file"');
    expect(warnings.join(" ")).toContain('"noequals"');
    expect(parseCurl(`curl -F a=1 -d b=2 x.test`).warnings.join(" ")).toContain(
      "-F and -d",
    );
  });

  it("reads auth, cookies and agent options", () => {
    const basic = parseCurl(
      `curl -u 'ada:p:w' -A 'agent/1' -e https://ref.test -b a=1 -b jar.txt x.test`,
    );
    expect(basic.request.auth).toEqual({
      type: "basic",
      username: "ada",
      password: "p:w",
    });
    expect(header(basic.request, "user-agent")).toBe("agent/1");
    expect(header(basic.request, "referer")).toBe("https://ref.test");
    expect(header(basic.request, "cookie")).toBe("a=1");
    expect(basic.warnings.join(" ")).toContain("jar.txt");
    expect(parseCurl("curl -u ada x.test").request.auth).toMatchObject({
      username: "ada",
      password: "",
    });
    expect(parseCurl("curl --oauth2-bearer T x.test").request.auth).toEqual({
      type: "bearer",
      token: "T",
    });
  });

  it("supports -G, -I, -L and combined short flags", () => {
    const g = parseCurl(
      `curl -G 'https://x.test/s?q=1#top' -d 'a=b' --data-urlencode 'c=d e' --data-urlencode f`,
    ).request;
    expect(g.method).toBe("GET");
    expect(g.url).toBe("https://x.test/s?q=1&a=b&c=d%20e&f#top");
    expect(g.body.mode).toBe("none");
    expect(parseCurl("curl -G x.test -d a=1").request.url).toBe(
      "http://x.test?a=1",
    );
    expect(parseCurl("curl -I x.test").request.method).toBe("HEAD");
    const combined = parseCurl(`curl -sSLXDELETE -HX-A:1 x.test`).request;
    expect(combined.method).toBe("DELETE");
    expect(header(combined, "X-A")).toBe("1");
  });

  it("ignores harmless flags quietly and warns about the rest", () => {
    const { request, warnings } = parseCurl(
      `curl --compressed -s -v -m 5 -w '%{http_code}' -o out.json --frobnicate -x http://proxy:8080 x.test`,
    );
    expect(request.url).toBe("http://x.test");
    expect(warnings).toEqual([
      "Option -o isn't supported, so it was ignored.",
      "Option --frobnicate isn't supported, so it was ignored.",
      "Option -x isn't supported, so it was ignored.",
    ]);
  });

  it("keeps -k / --insecure, with a notice (#107)", () => {
    for (const cmd of [
      "curl -k https://self-signed.test/",
      "curl -sSk x.test",
      "curl --insecure x.test",
    ]) {
      const { request, warnings } = parseCurl(cmd);
      expect(request.skipTlsVerify).toBe(true);
      expect(warnings).toEqual([
        expect.stringContaining("skips the certificate check"),
      ]);
    }
    const checked = parseCurl("curl https://x.test/");
    expect(checked.request.skipTlsVerify).toBeUndefined();
    expect(checked.warnings).toEqual([]);
  });

  it("handles headers without values", () => {
    const { request } = parseCurl(`curl -H 'X-Empty;' -H 'X-Remove' x.test`);
    expect(request.headers.map((h) => [h.key, h.value])).toEqual([
      ["X-Empty", ""],
    ]);
  });

  it("warns about body files and extra URLs", () => {
    const { request, warnings } = parseCurl(
      `curl -d @body.json --data-urlencode name@file.txt x.test y.test`,
    );
    expect(request.url).toBe("http://x.test");
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toContain("body.json");
  });

  it("uses the URL after --", () => {
    expect(parseCurl("curl -s -- -weird.test").request.url).toBe(
      "http://-weird.test",
    );
  });

  it("changes unsupported methods to GET", () => {
    const { request, warnings } = parseCurl("curl -X TRACE x.test");
    expect(request.method).toBe("GET");
    expect(warnings[0]).toContain("TRACE");
  });

  it("rejects bad input with a readable message", () => {
    expect(() => parseCurl("wget x.test")).toThrow("doesn't look like");
    expect(() => parseCurl("curl -s")).toThrow("no URL");
    expect(() => parseCurl("curl x.test -H")).toThrow("needs a value");
    expect(() => parseCurl("curl 'x.test")).toThrow("isn't closed");
  });
});
