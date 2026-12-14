import { describe, expect, it } from "vitest";
import {
  generateSnippet,
  isSnippetLanguage,
  SNIPPET_LANGUAGES,
} from "./codegen";
import { MORE_LANGUAGES, moreSnippet, type MoreLanguage } from "./snippets";
import type { ProxyFile, ProxyRequest } from "./types";

const get: ProxyRequest = {
  method: "GET",
  url: "https://a.test/items?page=2",
  headers: [["Accept", "application/json"]],
};
const json: ProxyRequest = {
  method: "POST",
  url: "https://a.test/users",
  headers: [["Content-Type", "application/json"]],
  body: { type: "text", text: '{"name":"Brien"}' },
};
const form: ProxyRequest = {
  method: "POST",
  url: "https://a.test/upload",
  headers: [["Content-Type", "multipart/form-data"]],
  body: {
    type: "form-data",
    fields: [
      ["tag", "first"],
      ["tag", "second"],
    ],
  },
};
const urlencoded: ProxyRequest = {
  method: "POST",
  url: "https://a.test/login",
  headers: [],
  body: {
    type: "urlencoded",
    fields: [
      ["id", "first"],
      ["id", "second"],
    ],
  },
};
const file: ProxyFile = {
  name: "doc",
  filename: "data.bin",
  contentType: "text/plain",
  fileId: "f1",
};
const binary: ProxyRequest = {
  method: "PUT",
  url: "https://a.test/blob",
  headers: [["Content-Type", "application/octet-stream"]],
  body: { type: "binary", file },
};
const upload: ProxyRequest = {
  ...form,
  body: { type: "form-data", fields: [], files: [file] },
};

/** Something each language's snippet must contain to be the right shape. */
const marker: Record<MoreLanguage, string> = {
  "node-axios": "axios",
  "node-native": "http.request(",
  go: "http.NewRequest(",
  "java-okhttp": "new OkHttpClient",
  "java-httpclient": "HttpRequest.newBuilder()",
  csharp: "new HttpClient(",
  php: "curl_init()",
  ruby: "Net::HTTP",
  swift: "URLRequest(",
  kotlin: "OkHttpClient()",
  rust: "reqwest::Client::new()",
  httpie: "http --ignore-stdin",
  wget: "wget -qO-",
  powershell: "Invoke-WebRequest",
};

describe("more languages (#58)", () => {
  for (const { id } of MORE_LANGUAGES) {
    it(`${id}: GET, JSON, form-data and urlencoded`, () => {
      for (const r of [get, json, form, urlencoded]) {
        const code = moreSnippet(id, r);
        expect(code).toContain(marker[id]);
        expect(code).toContain("a.test");
        expect(code.toUpperCase()).toContain(r.method);
      }
      expect(moreSnippet(id, json)).toContain("Brien");
      // Repeated names keep both values, under their own name.
      for (const r of [form, urlencoded]) {
        const code = moreSnippet(id, r);
        expect(code).toContain("first");
        expect(code).toContain("second");
        expect(code).not.toContain("%5B0%5D");
      }
    });

    it(`${id}: reads binary and form files by name`, () => {
      expect(moreSnippet(id, binary)).toContain("data.bin");
      if (id !== "wget") expect(moreSnippet(id, upload)).toContain("data.bin");
    });

    it(`${id}: handles redirects off and other options`, () => {
      const code = moreSnippet(id, {
        ...get,
        method: "HEAD",
        url: "http://a.test/x",
        headers: [
          ["X-Empty", ""],
          ["Cookie", "a=1"],
          ["cookie", "b=2"],
          ["Host", "dropped.example"],
        ],
        followRedirects: false,
      });
      expect(code).toContain("X-Empty");
      expect(code).toContain("b=2");
      expect(code).not.toContain("dropped.example");
    });
  }

  it("lists every language once, keeping the first three in front", () => {
    const ids = SNIPPET_LANGUAGES.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.slice(0, 3)).toEqual(["curl", "fetch", "python"]);
    expect(isSnippetLanguage("cobol")).toBe(false);
    expect(generateSnippet("go", get)).toBe(moreSnippet("go", get));
  });

  it("includes auth where the tool can, and says so where it can't", () => {
    const digest: ProxyRequest = {
      ...get,
      auth: { type: "digest", username: "ada", password: "pw" },
    };
    const aws: ProxyRequest = {
      ...get,
      auth: {
        type: "awsv4",
        accessKey: "AK",
        secretKey: "SK",
        sessionToken: "",
        region: "",
        service: "s3",
      },
    };
    expect(moreSnippet("httpie", digest)).toContain("--auth-type=digest");
    expect(moreSnippet("wget", digest)).toContain("--password='pw'");
    for (const { id } of MORE_LANGUAGES) {
      expect(moreSnippet(id, aws)).toContain("auth isn't included");
      if (id !== "httpie" && id !== "wget")
        expect(moreSnippet(id, digest)).toContain("auth isn't included");
    }
  });
});

// People run what they copy, and values can come from imported collections.
describe("snippet quoting (#58)", () => {
  const evil = "a'b\"c$(x)`y`${z}#{w}\\(v) \\ \n?>";
  const hostile: ProxyRequest = {
    method: "POST",
    url: "https://a.test/p",
    headers: [["X-Evil", "a'b\"${z}#{w}"]],
    body: { type: "text", text: evil },
  };
  const code = (id: MoreLanguage) => moreSnippet(id, hostile);

  it("escapes double-quoted strings, leaving no interpolation", () => {
    const cStyle = `"a'b\\"c$(x)\`y\`\${z}#{w}\\\\(v) \\\\ \\n?>"`;
    for (const id of [
      "go",
      "java-httpclient",
      "csharp",
      "swift",
      "rust",
      "java-okhttp",
    ] as const)
      expect(code(id)).toContain(cStyle);
    expect(code("kotlin")).toContain("c\\$(x)`y`\\${z}");
    expect(code("kotlin")).not.toMatch(/(?<!\\)\$\{z\}/);
  });

  it("uses quotes that don't interpolate", () => {
    const escaped = "'a\\'b\"c$(x)`y`${z}#{w}\\\\(v) \\\\ \n?>'";
    expect(code("php")).toContain(escaped);
    expect(code("ruby")).toContain(escaped);
    const shell = "'a'\\''b\"c$(x)`y`${z}#{w}\\(v) \\ \n?>'";
    expect(code("httpie")).toContain(`--raw=${shell}`);
    expect(code("wget")).toContain(`--body-data=${shell}`);
    expect(code("powershell")).toContain(
      "'a''b\"c$(x)`y`${z}#{w}\\(v) \\ \n?>'",
    );
  });

  it("never puts a file name in a comment or an unquoted place", () => {
    const named: ProxyRequest = {
      ...binary,
      body: { type: "binary", file: { ...file, filename: "x\nevil()" } },
    };
    for (const { id } of MORE_LANGUAGES) {
      const snippet = moreSnippet(id, named);
      if (id === "httpie" || id === "wget" || id === "powershell")
        expect(snippet).toContain("'x\nevil()'");
      else if (id === "php" || id === "ruby")
        expect(snippet).toContain("'x\nevil()'");
      else expect(snippet).toContain('"x\\nevil()"');
    }
    expect(generateSnippet("fetch", named)).toContain("// x evil()");
  });

  it("doesn't let HTTPie read a file named by a value", () => {
    const snippet = moreSnippet("httpie", {
      ...form,
      headers: [["X-A", "@/etc/passwd"]],
      body: { type: "form-data", fields: [["a=b", "@/etc/passwd"]] },
    });
    expect(snippet).toContain("'X-A:\\@/etc/passwd'");
    expect(snippet).toContain("'a\\=b=\\@/etc/passwd'");
  });
});
