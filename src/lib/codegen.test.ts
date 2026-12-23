import { describe, expect, it } from "vitest";
import {
  generateSnippet,
  shellQuote,
  toCurl,
  toFetch,
  toPython,
} from "./codegen";
import { parseCurl } from "./formats/curl";
import type { ProxyRequest } from "./types";

const json: ProxyRequest = {
  method: "POST",
  url: "https://a.test/users?x=1",
  headers: [
    ["Authorization", "Bearer t"],
    ["Content-Type", "application/json"],
  ],
  body: { type: "text", text: `{"name":"O'Brien"}` },
};

describe("shellQuote", () => {
  it("escapes single quotes", () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
});

describe("toCurl", () => {
  it("builds a POST with headers and a raw body", () => {
    expect(toCurl(json)).toBe(
      [
        "curl \\",
        "  -X POST \\",
        "  'https://a.test/users?x=1' \\",
        "  -H 'Authorization: Bearer t' \\",
        "  -H 'Content-Type: application/json' \\",
        `  --data-raw '{"name":"O'\\''Brien"}'`,
      ].join("\n"),
    );
  });

  it("uses no -X for GET, --head for HEAD, and never sends a GET body", () => {
    expect(
      toCurl({
        method: "GET",
        url: "https://a.test",
        headers: [],
        body: { type: "text", text: "x" },
      }),
    ).toBe("curl 'https://a.test'");
    expect(toCurl({ method: "HEAD", url: "https://a.test", headers: [] })).toBe(
      "curl \\\n  --head \\\n  'https://a.test'",
    );
  });

  it("encodes form bodies field by field and drops a manual multipart Content-Type", () => {
    expect(
      toCurl({
        method: "POST",
        url: "https://a.test",
        headers: [],
        body: { type: "urlencoded", fields: [["a", "b c"]] },
      }),
    ).toContain("--data-urlencode 'a=b c'");
    const form = toCurl({
      method: "POST",
      url: "https://a.test",
      headers: [["Content-Type", "multipart/form-data"]],
      body: { type: "form-data", fields: [["file", "@/etc/passwd"]] },
    });
    expect(form).toContain("--form-string 'file=@/etc/passwd'");
    expect(form).not.toContain("Content-Type");
  });
});

describe("toFetch", () => {
  it("produces runnable JavaScript", () => {
    expect(toFetch(json)).toBe(
      [
        'const response = await fetch("https://a.test/users?x=1", {',
        '  method: "POST",',
        "  headers: {",
        '    "Authorization": "Bearer t",',
        '    "Content-Type": "application/json",',
        "  },",
        `  body: "{\\"name\\":\\"O'Brien\\"}",`,
        "});",
        "",
        "console.log(response.status);",
        "console.log(await response.text());",
      ].join("\n"),
    );
  });

  it("uses URLSearchParams and FormData for form bodies", () => {
    expect(
      toFetch({
        method: "POST",
        url: "u",
        headers: [],
        body: { type: "urlencoded", fields: [["a", "1"]] },
      }),
    ).toContain('body: new URLSearchParams([["a", "1"]]),');
    const form = toFetch({
      method: "POST",
      url: "u",
      headers: [],
      body: { type: "form-data", fields: [["a", "1"]] },
    });
    expect(form).toContain('form.append("a", "1");');
    expect(form).toContain("body: form,");
  });

  it("is valid JavaScript", () => {
    // Parse it as the body of an async function to check syntax.
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    expect(() => new AsyncFunction(toFetch(json))).not.toThrow();
  });
});

describe("toPython", () => {
  it("produces a requests call", () => {
    expect(toPython(json)).toBe(
      [
        "import requests",
        "",
        'url = "https://a.test/users?x=1"',
        "headers = {",
        '    "Authorization": "Bearer t",',
        '    "Content-Type": "application/json",',
        "}",
        `payload = "{\\"name\\":\\"O'Brien\\"}"`,
        "",
        'response = requests.request("POST", url, headers=headers, data=payload.encode())',
        "",
        "print(response.status_code)",
        "print(response.text)",
      ].join("\n"),
    );
  });

  it("sends form-data as plain multipart fields", () => {
    expect(
      toPython({
        method: "POST",
        url: "u",
        headers: [],
        body: { type: "form-data", fields: [["a", "1"]] },
      }),
    ).toContain('("a", (None, "1")),');
    expect(
      toPython({
        method: "POST",
        url: "u",
        headers: [],
        body: { type: "urlencoded", fields: [["a", "1"]] },
      }),
    ).toContain("data=payload)");
  });
});

describe("generateSnippet", () => {
  it("dispatches by language", () => {
    const r: ProxyRequest = {
      method: "GET",
      url: "https://a.test",
      headers: [],
    };
    expect(generateSnippet("curl", r)).toBe(toCurl(r));
    expect(generateSnippet("fetch", r)).toBe(toFetch(r));
    expect(generateSnippet("python", r)).toBe(toPython(r));
  });
});

describe("redirect setting in snippets", () => {
  const r: ProxyRequest = {
    method: "GET",
    url: "https://a.test/login",
    headers: [],
    followRedirects: false,
  };

  it("tells fetch and requests not to follow redirects when turned off", () => {
    expect(toFetch(r)).toContain('redirect: "manual",');
    expect(toPython(r)).toContain("allow_redirects=False");
    expect(toFetch({ ...r, followRedirects: undefined })).not.toContain(
      "redirect",
    );
  });
});

describe("file bodies (#27)", () => {
  const file = {
    name: "avatar",
    filename: "me.png",
    contentType: "image/png",
    fileId: "f",
  };
  const form: ProxyRequest = {
    method: "POST",
    url: "https://x.test/up",
    headers: [],
    body: { type: "form-data", fields: [["n", "1"]], files: [file] },
  };
  const bin: ProxyRequest = {
    method: "PUT",
    url: "https://x.test/up",
    headers: [["Content-Type", "image/png"]],
    body: { type: "binary", file: { ...file, name: "" } },
  };

  it("uses @file in cURL", () => {
    expect(toCurl(form)).toContain("-F 'avatar=@me.png;type=image/png'");
    expect(toCurl(bin)).toContain("--data-binary '@me.png'");
  });

  it("reads files from an input in fetch", () => {
    expect(toFetch(form)).toContain(
      'form.append("avatar", fileInput.files[0], "me.png");',
    );
    expect(toFetch(bin)).toContain("body: fileInput.files[0], // me.png");
  });

  it("opens files in Python", () => {
    expect(toPython(form)).toContain(
      '("avatar", ("me.png", open("me.png", "rb"), "image/png")),',
    );
    expect(toPython(bin)).toContain('payload = open("me.png", "rb")');
  });
});

describe("Digest and AWS snippets (#53)", () => {
  const base = { method: "GET" as const, url: "https://a.test", headers: [] };
  const digest = {
    ...base,
    auth: { type: "digest" as const, username: "ada", password: "pw" },
  };
  const aws = {
    ...base,
    auth: {
      type: "awsv4" as const,
      accessKey: "AK",
      secretKey: "SK",
      sessionToken: "ST",
      region: "",
      service: "s3",
    },
  };

  it("uses each tool's own support", () => {
    expect(toCurl(digest)).toContain("--digest \\\n  -u 'ada:pw'");
    expect(toCurl(aws)).toContain("--aws-sigv4 'aws:amz:us-east-1:s3'");
    expect(toCurl(aws)).toContain("-H 'X-Amz-Security-Token: ST'");
    expect(toPython(digest)).toContain('auth=HTTPDigestAuth("ada", "pw")');
    expect(toPython(aws)).toContain(
      'auth=AWS4Auth("AK", "SK", "us-east-1", "s3", session_token="ST")',
    );
    expect(toFetch(digest)).toContain("fetch can't do Digest auth");
    expect(toFetch(aws)).toContain("fetch can't do AWS Signature v4 auth");
  });

  it("round-trips through the cURL importer", () => {
    expect(parseCurl(toCurl(digest)).request.auth).toEqual(digest.auth);
    expect(parseCurl(toCurl(aws)).request.auth).toEqual({
      ...aws.auth,
      region: "us-east-1",
    });
  });
});

describe("toCurl with the certificate check off (#59)", () => {
  it("adds --insecure", () => {
    const request = { method: "GET", url: "https://x.test", headers: [] };
    expect(toCurl({ ...request, method: "GET" })).not.toContain("--insecure");
    expect(toCurl({ ...request, method: "GET", insecure: true })).toContain(
      "--insecure",
    );
  });
});

describe("OAuth 1.0 and NTLM snippets (#142)", () => {
  const base = { method: "GET" as const, url: "https://a.test", headers: [] };
  const ntlm = {
    ...base,
    auth: {
      type: "ntlm" as const,
      username: "ann",
      password: "pw",
      domain: "CORP",
      workstation: "",
    },
  };
  const oauth1 = {
    ...base,
    auth: {
      type: "oauth1" as const,
      consumerKey: "ck",
      consumerSecret: "cs",
      token: "tk",
      tokenSecret: "ts",
      signatureMethod: "HMAC-SHA1" as const,
      callback: "",
      verifier: "",
      realm: "",
      addTo: "query" as const,
    },
  };

  it("uses each tool's own support", () => {
    expect(toCurl(ntlm)).toContain("--ntlm \\\n  -u 'CORP\\ann:pw'");
    expect(toPython(ntlm)).toContain('auth=HttpNtlmAuth("CORP\\\\ann", "pw")');
    expect(toPython(oauth1)).toContain(
      'auth=OAuth1("ck", client_secret="cs", resource_owner_key="tk", resource_owner_secret="ts", signature_method="HMAC-SHA1", signature_type="query")',
    );
    expect(toCurl(oauth1)).not.toContain("ck");
    expect(toFetch(oauth1)).toContain("fetch can't do OAuth 1.0 auth");
    expect(toFetch(ntlm)).toContain("fetch can't do NTLM auth");
  });

  it("round-trips NTLM through the cURL importer", () => {
    expect(parseCurl(toCurl(ntlm)).request.auth).toEqual({
      ...ntlm.auth,
      username: "CORP\\ann",
      domain: "",
    });
  });
});
