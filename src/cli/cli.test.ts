import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { createBackup } from "@/lib/formats/backup";
import type { CollectionFolder, RequestDraft } from "@/lib/types";
import { newRequest } from "@/lib/utils";
import { main } from "./main";

let server: http.Server;
let base: string;
let dir: string;
let dataDirBefore: string | undefined;

/** Echoes what it got; /login sets a cookie, /fail answers 500. */
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/token") {
      res.end(JSON.stringify({ access_token: "cli-token" }));
      return;
    }
    if (req.url === "/login") res.setHeader("set-cookie", "sid=42; Path=/");
    res.statusCode = req.url?.startsWith("/fail") ? 500 : 200;
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        url: req.url,
        auth: req.headers.authorization ?? null,
        cookie: req.headers.cookie ?? null,
      }),
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<unknown>((done) => server.close(done)));

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "echoyard-cli-"));
  dataDirBefore = process.env.ECHOYARD_DATA_DIR;
  process.env.ECHOYARD_DATA_DIR = path.join(dir, "data");
});
afterEach(async () => {
  if (dataDirBefore === undefined) delete process.env.ECHOYARD_DATA_DIR;
  else process.env.ECHOYARD_DATA_DIR = dataDirBefore;
  await rm(dir, { recursive: true, force: true });
});

async function write(rel: string, content: unknown) {
  const file = path.join(dir, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    file,
    typeof content === "string" ? content : JSON.stringify(content),
  );
  return file;
}

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const check = (target: string, expected: string) => ({
  id: target,
  enabled: true,
  target,
  operator: "eq" as const,
  expected,
});

const request = (id: string, partial: Partial<RequestDraft>) => ({
  id,
  type: "request" as const,
  request: newRequest({ name: id, ...partial }),
});

const collection: CollectionFolder = {
  id: "c",
  type: "folder",
  name: "API",
  auth: { type: "bearer", token: "{{token}}" },
  variables: [{ id: "v", key: "base", value: "unset", enabled: true }],
  children: [
    request("login", {
      url: "{{base}}/login",
      assertions: [check("res.status", "200")],
    }),
    {
      id: "f",
      type: "folder",
      name: "Users",
      children: [
        request("me", {
          url: "{{base}}/me?page={{page}}",
          auth: { type: "inherit" },
          assertions: [
            check("res.body.auth", "Bearer t0k"),
            check("res.body.cookie", "sid=42"),
          ],
        }),
      ],
    },
  ],
};

const backup = (collections = [collection]) =>
  write(
    "backup.json",
    createBackup({
      globals: [],
      collections,
      environments: [
        {
          id: "e",
          name: "Test",
          variables: [
            { id: "b", key: "base", value: base, enabled: true },
            {
              id: "t",
              key: "token",
              value: "kept",
              enabled: true,
              secret: true,
            },
          ],
        },
        {
          id: "m",
          name: "Mocked",
          variables: [],
          mock: { serverId: "s", passthrough: false },
        },
      ],
      history: [],
      mockServers: [],
    }),
  );

describe("echoyard run (#50)", () => {
  it("runs a backup with inherited auth, cookies and assertions", async () => {
    const file = await backup();
    const { code, out, err } = await cli(
      "run",
      file,
      "--env",
      "test",
      "--var",
      "token=t0k",
    );
    expect(out).toContain("✓ GET login  200");
    expect(out).toContain("✓ GET Users / me  200");
    expect(out).toContain("2 requests, 0 failed. 3 assertions, 0 failed.");
    expect(err).toBe("");
    expect(code).toBe(0);
  });

  it("fails on a failed assertion, saying which", async () => {
    const file = await backup();
    // Secrets aren't in the backup, so the token is missing.
    const { code, out, err } = await cli("run", file, "--env", "Test");
    expect(err).toContain('secret variable "token"');
    expect(out).toContain("✗ GET Users / me");
    expect(out).toContain("res.body.auth eq Bearer t0k");
    expect(code).toBe(1);
  });

  it("runs a folder once per data row, and stops with --bail", async () => {
    const file = await backup();
    const data = await write("rows.csv", "page,token\n1,t0k\n2,t0k\n");
    const folder = await cli(
      "run",
      file,
      "--env",
      "Test",
      "--folder",
      "api/users",
      "--data",
      data,
      "--reporter",
      "json",
    );
    const report = JSON.parse(folder.out);
    expect(report.results).toHaveLength(2);
    expect(report.results[1]).toMatchObject({ iteration: 2, name: "me" });
    // Without the login request there is no cookie to send.
    expect(folder.code).toBe(1);
    expect(folder.err).toContain("✗");

    const bail = await cli(
      "run",
      file,
      "--env",
      "Test",
      "--folder",
      "Users",
      "--iterations",
      "3",
      "--bail",
    );
    expect(bail.out).toContain("1 request, 1 failed");
    expect(bail.out).toContain("Stopped at the first failure.");
  });

  it("writes JUnit and HTML reports", async () => {
    const file = await backup();
    const args = ["run", file, "--env", "Test", "--var", "token=t0k"];
    const junit = path.join(dir, "out", "report.xml");
    expect((await cli(...args, "--reporter", "junit", "-o", junit)).code).toBe(
      0,
    );
    expect(await readFile(junit, "utf8")).toContain(
      '<testsuites name="API" tests="2" failures="0"',
    );
    const html = await cli(...args, "--reporter", "html");
    expect(html.out).toContain("<h1>API</h1>");
    expect(html.out).not.toContain("t0k<script");
  });

  it("names each collection when there are several", async () => {
    const file = await backup([
      collection,
      {
        ...collection,
        id: "c2",
        name: "Two",
        children: [request("ping", { url: `${base}/ping` })],
      },
    ]);
    const { out } = await cli(
      "run",
      file,
      "--env",
      "Test",
      "--var",
      "token=t0k",
    );
    expect(out).toContain("GET API / Users / me");
    expect(out).toContain("GET Two / ping");
  });

  it("runs a workspace folder with its environment", async () => {
    await write(
      "ws/collections/API/ping.yml",
      "info: {name: Ping, type: http}\nhttp: {method: GET, url: '{{base}}/ping'}\n",
    );
    const env = await write(
      "ws/environments/CI.yml",
      `name: CI\nvariables:\n  - {name: base, value: "${base}"}\n`,
    );
    const ws = path.join(dir, "ws");
    expect((await cli("run", ws, "--env", "CI")).code).toBe(0);
    expect((await cli("run", ws, "--env", env)).out).toContain(
      "✓ GET Ping  200",
    );
    await write("ws/collections/API/broken.yml", "info: [\n");
    const broken = await cli("run", ws, "--env", "CI");
    expect(broken.code).toBe(2);
    expect(broken.err).toContain("broken.yml");
  });

  it("runs a Postman collection with a Postman environment", async () => {
    const file = await write("postman.json", {
      info: {
        name: "PM",
        schema:
          "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
      },
      item: [
        { name: "Fail", request: { method: "GET", url: "{{base}}/fail" } },
      ],
    });
    const env = await write("env.json", {
      name: "E",
      values: [{ key: "base", value: base }],
    });
    const { code, out } = await cli("run", file, "--env", env);
    // No assertions: an answer is a pass, whatever its status.
    expect(out).toContain("✓ GET Fail  500");
    expect(code).toBe(0);
  });

  it("skips WebSocket requests, saying so", async () => {
    const socket = request("chat", {
      kind: "websocket",
      url: "ws://127.0.0.1:1/chat",
    });
    const file = await backup([
      { ...collection, children: [...collection.children, socket] },
    ]);
    const { code, err } = await cli(
      "run",
      file,
      "--env",
      "Test",
      "--var",
      "token=t0k",
    );
    expect(err).toContain("1 WebSocket request skipped");
    expect(code).toBe(0);
    const only = await backup([{ ...collection, children: [socket] }]);
    expect((await cli("run", only)).err).toContain("no requests");
  });

  it("reports requests that can't be sent", async () => {
    const file = await backup([
      {
        ...collection,
        children: [
          request("nowhere", { url: "{{nothing}}/x" }),
          request("upload", {
            method: "POST",
            url: `${base}/x`,
            body: {
              mode: "binary",
              raw: "",
              rawLanguage: "json",
              formData: [],
              urlencoded: [],
              binary: { id: "1", name: "a.bin", size: 1, type: "" },
            },
          }),
        ],
      },
    ]);
    const { code, out } = await cli("run", file);
    expect(out).toContain("Invalid URL");
    expect(out).toContain("can't be run from the command line");
    expect(code).toBe(1);
  });

  it("exits 2 when the run can't start", async () => {
    const file = await backup();
    const empty = await write("empty.json", {
      app: "echoyard",
      kind: "backup",
      version: 1,
      data: {
        collections: [],
        environments: [],
        history: [],
        mockServers: [],
      },
    });
    const curl = await write("curl.txt", "curl https://example.com");
    const cases: [string[], string][] = [
      [[], "Usage"],
      [["run"], "Usage"],
      [["run", file, "--nope"], "nope"],
      [["run", path.join(dir, "missing.json")], "Couldn't read"],
      [["run", dir], "isn't a workspace folder"],
      [["run", curl], "cURL command"],
      [["run", empty], "no requests"],
      [["run", file, "--env", "Prod"], '"Test"'],
      [["run", file, "--env", "Mocked"], "--no-mock"],
      [["run", file, "--env", file], "isn't an environment"],
      [["run", file, "--folder", "Nope"], '"API / Users"'],
      [["run", file, "--iterations", "0"], "--iterations"],
      [["run", file, "--var", "x"], "name=value"],
      [["run", file, "--reporter", "toString"], "junit, json or html"],
      [["run", file, "-o", "x"], "--reporter"],
      [["run", file, "--data", path.join(dir, "no.csv")], "no.csv"],
    ];
    for (const [args, message] of cases) {
      const result = await cli(...args);
      expect([args, result.code]).toEqual([args, 2]);
      expect(result.err).toContain(message);
    }
    expect((await cli("--help")).code).toBe(0);
  });

  it("runs scripts, passing values between requests (#47)", async () => {
    const scripted: CollectionFolder = {
      id: "c",
      type: "folder",
      name: "Chain",
      scripts: { pre: 'console.log("to", req.url);' },
      children: [
        request("login", {
          url: `${base}/login`,
          scripts: { post: 'vars.set("next", res.json().url.slice(1));' },
        }),
        request("use", {
          url: `${base}/use/{{next}}`,
          assertions: [check("res.body.url", "/use/login")],
        }),
      ],
    };
    const result = await cli("run", await backup([scripted]));
    expect(result.out).toContain(`log: to ${base}/login`);
    expect(result.code).toBe(0);
  });

  it("lets a data row override variables set while running (#104)", async () => {
    const scripted: CollectionFolder = {
      id: "c",
      type: "folder",
      name: "Rows",
      children: [
        request("stale", {
          url: `${base}/stale`,
          scripts: { post: 'vars.set("id", "stale");' },
        }),
        request("use", {
          url: `${base}/x/{{id}}`,
          assertions: [check("res.body.url", "/x/from-data-row")],
        }),
      ],
    };
    const data = await write("ids.csv", "id\nfrom-data-row\n");
    const result = await cli("run", await backup([scripted]), "--data", data);
    expect(result.out).toContain("0 failed");
    expect(result.code).toBe(0);
  });

  it("gets an OAuth token for the run (#52)", async () => {
    const auth = {
      type: "oauth2" as const,
      grant: "client_credentials" as const,
      tokenUrl: `${base}/token`,
      authUrl: "",
      clientId: "ci",
      clientSecret: "{{secret}}",
      scope: "",
      audience: "",
      username: "",
      password: "",
      clientAuth: "basic" as const,
    };
    const file = await backup([
      {
        id: "c",
        type: "folder",
        name: "O",
        auth,
        children: [
          request("r", {
            url: `${base}/r`,
            auth: { type: "inherit" },
            assertions: [check("res.body.auth", "Bearer cli-token")],
          }),
        ],
      },
    ]);
    const result = await cli("run", file, "--var", "secret=s");
    expect(result.code).toBe(0);
  });

  it("starts from the bin script", async () => {
    const bin = path.join(__dirname, "../../bin/echoyard.mjs");
    const run = promisify(execFile);
    const { stdout } = await run(process.execPath, [bin, "run", "--help"]);
    expect(stdout).toContain("Usage: echoyard run");
    const help = await run(process.execPath, [bin, "--help"]);
    expect(help.stdout).toContain("echoyard [start] [options]");
    await expect(run(process.execPath, [bin, "serve"])).rejects.toMatchObject({
      code: 2,
      stderr: expect.stringContaining('Unknown command "serve"'),
    });
  }, 30_000);

  it("runs scripts from the bin script (#47)", async () => {
    const file = await backup([
      {
        id: "c",
        type: "folder",
        name: "C",
        children: [
          request("r", {
            url: `${base}/r`,
            scripts: { pre: 'console.log("from the sandbox");' },
          }),
        ],
      },
    ]);
    const { stdout } = await promisify(execFile)(process.execPath, [
      path.join(__dirname, "../../bin/echoyard.mjs"),
      "run",
      file,
    ]);
    expect(stdout).toContain("log: from the sandbox");
  }, 30_000);
});
