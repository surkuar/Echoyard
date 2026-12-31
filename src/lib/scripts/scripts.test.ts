import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ProxyRequest, ProxyResult, RequestDraft } from "../types";
import { newRequest } from "../utils";
import { sendDraft, type Sender } from "../sendDraft";
import { scriptChain, tidyScripts, type ScriptLevel } from "./chain";
import { runScript, type ScriptInput } from "./sandbox";

const input = (patch: Partial<ScriptInput> = {}): ScriptInput => ({
  request: {
    method: "POST",
    url: "{{base}}/login",
    headers: [["X-One", "1"]],
    body: "{}",
  },
  env: { name: "Local", variables: { base: "https://x.test" } },
  vars: { base: "https://x.test" },
  ...patch,
});

const logged = async (code: string, patch?: Partial<ScriptInput>) => {
  const out = await runScript(code, input(patch));
  expect(out.error).toBeUndefined();
  return out.logs.map((l) => l.text);
};

describe("the script sandbox (#47)", () => {
  it("reads and changes the request", async () => {
    const out = await runScript(
      `req.setHeader("x-one", 2);
       req.setHeader("X-Two", req.method);
       req.removeHeader("missing");
       req.setUrl(req.url + "?a=1");
       req.setMethod("put");
       req.setBody({ n: 1 });`,
      input(),
    );
    expect(out.error).toBeUndefined();
    expect(out.request).toEqual({
      method: "PUT",
      url: "{{base}}/login?a=1",
      headers: [
        ["x-one", "2"],
        ["X-Two", "POST"],
      ],
      body: '{"n":1}',
      bodySet: true,
    });
  });

  it("reads the response and sets variables", async () => {
    const out = await runScript(
      `const data = res.json();
       env.set("token", data.token);
       vars.set("id", data.id);
       console.log(res.status, res.getHeader("Content-Type"), env.get("token"));
       console.error(vars.interpolate("{{base}}/{{id}}/{{nope}}"));`,
      input({
        response: {
          status: 201,
          statusText: "Created",
          headers: { "content-type": "application/json" },
          body: '{"token":"abc","id":7}',
          responseTime: 3,
        },
      }),
    );
    expect(out.env).toEqual({ token: "abc" });
    expect(out.vars).toEqual({ id: "7" });
    expect(out.logs).toEqual([
      { level: "log", text: "201 application/json abc" },
      { level: "error", text: "https://x.test/7/{{nope}}" },
    ]);
  });

  it("fills in variables inside variable values", async () => {
    const out = await runScript(
      `vars.set("host", "api.test");
       vars.set("api", "https://{{host}}/v1");
       vars.set("loop", "<{{loop}}>");
       console.log(vars.interpolate("{{api}}/users {{loop}}"));
       console.log(vars.get("api"));`,
      input(),
    );
    expect(out.logs).toEqual([
      { level: "log", text: "https://api.test/v1/users <{{loop}}>" },
      { level: "log", text: "https://{{host}}/v1" },
    ]);
  });

  it("records test() results", async () => {
    const out = await runScript(
      `test("good", () => assert(1 === 1));
       test("bad", () => assert(false, "nope"));
       test("thrown", () => { throw "plain"; });
       test("async", async () => {});
       if (true) return;
       test("never", () => {});`,
      input(),
    );
    expect(out.tests.map((t) => [t.name, t.passed])).toEqual([
      ["good", true],
      ["bad", false],
      ["thrown", false],
      ["async", true],
    ]);
    expect(out.tests[1].message).toBe("nope");
  });

  it("hashes and encodes like Node does", async () => {
    const long = "k".repeat(100);
    const text = "héllo wörld ".repeat(20);
    const lines = await logged(
      `const t = ${JSON.stringify(text)};
       console.log(hash.sha256(t));
       console.log(hash.sha256(""));
       console.log(hash.sha256(t, "base64"));
       console.log(hash.hmacSha256("key", t));
       console.log(hash.hmacSha256(${JSON.stringify(long)}, t, "base64"));
       console.log(btoa("user:pass"), atob("dXNlcjpwYXNz"));`,
    );
    const sha = (d: string) => createHash("sha256").update(d);
    expect(lines).toEqual([
      sha(text).digest("hex"),
      sha("").digest("hex"),
      sha(text).digest("base64"),
      createHmac("sha256", "key").update(text).digest("hex"),
      createHmac("sha256", long).update(text).digest("base64"),
      "dXNlcjpwYXNz user:pass",
    ]);
  });

  it("can't reach anything outside", async () => {
    const lines = await logged(
      `console.log([typeof fetch, typeof window, typeof document,
         typeof localStorage, typeof process, typeof require,
         typeof XMLHttpRequest, typeof __input].join());
       console.log(typeof globalThis.constructor.constructor("return this")().process);`,
    );
    expect(lines).toEqual([new Array(8).fill("undefined").join(), "undefined"]);
  });

  it("keeps scripts apart from each other", async () => {
    await runScript("globalThis.leak = 1;", input());
    expect(await logged("console.log(typeof leak)")).toEqual(["undefined"]);
  });

  it("says what went wrong, keeping what was done first", async () => {
    const thrown = await runScript(
      `console.log("before");
       vars.set("a", 1);
       nothing();`,
      input(),
    );
    expect(thrown.error).toContain("ReferenceError");
    expect(thrown.error).toContain("(line 3)");
    expect(thrown.logs).toHaveLength(1);
    expect(thrown.vars).toEqual({ a: "1" });
    expect((await runScript("(", input())).error).toContain("SyntaxError");
    const noEnv = await runScript('env.set("a", 1)', input({ env: null }));
    expect(noEnv.error).toContain("active environment");
    const later = await runScript(
      "Promise.resolve().then(() => console.log('later'))",
      input(),
    );
    expect(later.logs[0].text).toBe("later");
  });

  it("stops scripts that run too long or use too much", async () => {
    const loop = await runScript("console.log(1); while (true) {}", input());
    expect(loop.error).toContain("more than 2 seconds");
    const memory = await runScript(
      "const a = []; while (true) a.push(new Array(1e6).fill(1));",
      input(),
    );
    expect(memory.error).toBeDefined();
    const deep = await runScript("const f = () => f(); f();", input());
    expect(deep.error).toContain("stack overflow");
    // Too deep for the host itself: the engine is replaced.
    const nested = await runScript(
      "let a = []; for (let i = 0; i < 1e5; i++) a = [a]; JSON.stringify(a);",
      input(),
    );
    expect(nested.error).toBeDefined();
    expect(await logged("console.log(1)")).toEqual(["1"]);
  }, 20_000);
});

describe("scriptChain", () => {
  it("runs the collection's, then folders', then the request's", () => {
    const chain = scriptChain(
      [
        {
          id: "c",
          type: "folder",
          name: "C",
          scripts: { pre: "1" },
          children: [
            {
              id: "f",
              type: "folder",
              name: "F",
              children: [{ id: "r", type: "request", request: newRequest() }],
              scripts: { post: "2" },
            },
          ],
        },
      ],
      { savedId: "r", scripts: { pre: "3" } },
    );
    expect(chain.map((l) => l.name)).toEqual(['"C"', '"F"', "this request"]);
    expect(scriptChain([], {})).toEqual([]);
  });

  it("drops empty scripts", () => {
    expect(tidyScripts({ pre: "  ", post: "" })).toBeUndefined();
    expect(tidyScripts({ pre: "x", post: "" })).toEqual({ pre: "x" });
  });
});

describe("sending with scripts (#47)", () => {
  const ok: ProxyResult = {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: [["content-type", "application/json"]],
    cookies: [],
    body: '{"token":"abc"}',
    bodyEncoding: "utf8",
    contentType: "application/json",
    sizeBytes: 15,
    timeMs: 4,
    url: "https://x.test/login",
  };

  async function send(chain: ScriptLevel[], draft: Partial<RequestDraft> = {}) {
    const vars: Record<string, string> = { base: "https://x.test" };
    const environment: Record<string, string> = {};
    const sent: ProxyRequest[] = [];
    const sender: Sender = {
      cookies: () => [],
      keepCookies: () => {},
      transport: async (request) => {
        sent.push(request);
        return { result: ok };
      },
      scripts: {
        chain,
        environment: () => ({ name: "E", variables: { ...environment } }),
        setEnvironmentVariables: (v) => {
          Object.assign(environment, v);
          Object.assign(vars, v);
        },
        setRuntimeVariables: (v) => Object.assign(vars, v),
      },
    };
    const result = await sendDraft(
      newRequest({ url: "{{base}}/login", method: "POST", ...draft }),
      () => vars,
      sender,
    );
    return { result, sent, vars, environment };
  }

  it("changes what is sent and checks what came back", async () => {
    const { result, sent, environment } = await send(
      [
        { name: "C", pre: 'vars.set("who", "ann"); req.setHeader("X-A", "1")' },
        {
          name: "this request",
          pre: `req.setHeader("X-B", "{{who}}");
                req.setBody('{"user":"{{who}}"}');`,
          post: `env.set("token", res.json().token);
                 test("sent", () => assert(req.body.includes("ann")));`,
        },
      ],
      {
        assertions: [
          {
            id: "a",
            enabled: true,
            target: "res.body.token",
            operator: "eq",
            expected: "{{token}}",
          },
        ],
      },
    );
    expect(sent[0].headers).toEqual([
      ["X-A", "1"],
      ["X-B", "ann"],
      ["Content-Type", "application/json"],
    ]);
    expect(sent[0].body).toEqual({ type: "text", text: '{"user":"ann"}' });
    expect(environment).toEqual({ token: "abc" });
    expect(result.ok && result.tests?.map((t) => t.passed)).toEqual([
      true,
      true,
    ]);
  });

  it("applies the URL bar defaults to bare hosts in sendRequest (#106, #112)", async () => {
    const { sent } = await send([
      {
        name: "C",
        pre: 'await sendRequest({ url: "localhost:9/a" }); await sendRequest({ url: "example.test/a" })',
      },
    ]);
    expect(sent.map((r) => r.url)).toEqual([
      "http://localhost:9/a",
      "https://example.test/a",
      "https://x.test/login",
    ]);
  });

  it("sends nothing when a before-request script fails", async () => {
    const { result, sent } = await send([
      { name: "C", pre: 'console.log("hi"); boom()' },
    ]);
    expect(sent).toHaveLength(0);
    expect(result).toMatchObject({
      ok: false,
      logs: [{ level: "log", text: "hi" }],
    });
    expect(!result.ok && result.error).toContain("Before-request script of C");
  });

  it("fails a test when an after-response script fails", async () => {
    const { result } = await send([{ name: "this request", post: "boom()" }]);
    expect(result.ok && result.tests).toMatchObject([
      { passed: false, name: "After-response script of this request" },
    ]);
  });
});
