import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  CollectionFolder,
  CollectionNode,
  Environment,
  RequestDraft,
} from "../types";
import { newRequest } from "../utils";
import { readWorkspace, type WorkspaceData, writeWorkspace } from "./files";
import { restoreCollections, restoreEnvironments } from "./secrets";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "echoyard-ws-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const row = (id: string, key: string, value: string) => ({
  id,
  key,
  value,
  enabled: true,
});

const item = (
  id: string,
  name: string,
  partial: Partial<RequestDraft> = {},
): CollectionNode => ({
  id,
  type: "request",
  request: newRequest({
    id: `${id}-draft`,
    name,
    url: "https://example.com/users",
    savedId: id,
    ...partial,
  }),
});

const folder = (
  id: string,
  name: string,
  children: CollectionNode[],
  partial: Partial<CollectionFolder> = {},
): CollectionFolder => ({
  id,
  type: "folder",
  name,
  children,
  ...partial,
});

const environment: Environment = {
  id: "env1",
  name: "Local",
  variables: [
    row("v1", "baseUrl", "http://localhost:4000"),
    { ...row("v2", "token", "s3cret-env"), secret: true },
  ],
  mock: { serverId: "m1", passthrough: true },
};

const sample = (): WorkspaceData => ({
  collections: [
    folder(
      "c1",
      "Shop API",
      [
        folder(
          "f1",
          "Users",
          [
            item("r1", "List users", {
              method: "POST",
              url: "https://example.com/users?page=1",
              params: [
                row("p1", "page", "1"),
                { ...row("p2", "debug", "1"), enabled: false },
              ],
              headers: [
                row("h1", "X-Trace", "abc"),
                row("h2", "Authorization", "Bearer s3cret-header"),
                row("h3", "X-API-Key", "{{apiKey}}"),
              ],
              auth: { type: "bearer", token: "s3cret-token" },
              body: {
                mode: "raw",
                raw: '{\n  "a": 1\n}\n',
                rawLanguage: "json",
                formData: [],
                urlencoded: [],
              },
              followRedirects: false,
              timeoutMs: 5000,
              sendCookies: false,
              skipTlsVerify: true,
              assertions: [
                {
                  id: "a1",
                  enabled: true,
                  target: "res.status",
                  operator: "eq",
                  expected: "200",
                },
              ],
              variables: [{ ...row("rv", "pin", "s3cret-var"), secret: true }],
            }),
          ],
          { auth: { type: "none" } },
        ),
        item("r2", "Query", {
          body: {
            mode: "graphql",
            raw: "",
            rawLanguage: "json",
            formData: [],
            urlencoded: [],
            graphql: {
              query: "query A { a }",
              variables: '{"x": 1}',
              operationName: "A",
            },
          },
        }),
        item("r3", "Upload", {
          body: {
            mode: "form-data",
            raw: "",
            rawLanguage: "json",
            formData: [
              row("fd1", "note", "hi"),
              {
                ...row("fd2", "file", ""),
                type: "file",
                file: { id: "file-1", name: "a.txt", size: 3, type: "text/x" },
              },
            ],
            urlencoded: [],
          },
          auth: {
            type: "awsv4",
            accessKey: "AKIA",
            secretKey: "s3cret-aws",
            sessionToken: "",
            region: "eu-west-1",
            service: "s3",
          },
        }),
      ],
      {
        auth: {
          type: "basic",
          username: "ann",
          password: "s3cret-password",
        },
        variables: [row("cv", "version", "2")],
      },
    ),
  ],
  environments: [environment],
});

async function save(data: WorkspaceData) {
  const { version } = await readWorkspace(root);
  const saved = await writeWorkspace(root, data, version);
  expect(saved).toBeDefined();
  return saved!;
}

async function tree(dir = root, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const rel = `${prefix}${e.name}`;
    if (e.isDirectory())
      out.push(...(await tree(path.join(dir, e.name), `${rel}/`)));
    else out.push(rel);
  }
  return out.sort();
}

const text = (rel: string) => readFile(path.join(root, rel), "utf8");

async function put(rel: string, content: string) {
  const file = path.join(root, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

/** Without row ids, which files don't keep. */
const plain = (value: unknown) =>
  JSON.parse(
    JSON.stringify(value, (_, v) =>
      v && typeof v === "object" && ("key" in v || "target" in v)
        ? { ...v, id: undefined }
        : v,
    ),
  );

const requestsOf = (data: WorkspaceData) =>
  data.collections[0].children.filter((c) => c.type === "request");

describe("writing a workspace", () => {
  it("writes a file per collection, folder, request and environment", async () => {
    await save(sample());
    expect(await tree()).toEqual([
      "collections/Shop API/Query.yml",
      "collections/Shop API/Upload.yml",
      "collections/Shop API/Users/List users.yml",
      "collections/Shop API/Users/folder.yml",
      "collections/Shop API/opencollection.yml",
      "environments/Local.yml",
    ]);
  });

  it("writes OpenCollection YAML with Echoyard's ids in a comment", async () => {
    await save(sample());
    const file = await text("collections/Shop API/Users/List users.yml");
    expect(file.split("\n")[0]).toBe(
      '# echoyard: {"id":"r1","sendCookies":false,"skipTlsVerify":true}',
    );
    const doc = parse(file);
    expect(doc.info).toEqual({ name: "List users", type: "http", seq: 1 });
    expect(doc.http.method).toBe("POST");
    expect(doc.http.body).toEqual({ type: "json", data: '{\n  "a": 1\n}\n' });
    expect(doc.settings).toEqual({ followRedirects: false, timeout: 5000 });
    expect(doc.runtime.assertions).toEqual([
      { expression: "res.status", operator: "eq", value: "200" },
    ]);
    expect(
      parse(await text("collections/Shop API/opencollection.yml")),
    ).toEqual(expect.objectContaining({ opencollection: "1.0.0" }));
  });

  it("never writes secrets, but keeps references to variables", async () => {
    await save(sample());
    let all = "";
    for (const rel of await tree()) all += await text(rel);
    expect(all).not.toContain("s3cret");
    expect(all).toContain("{{apiKey}}");
    expect(all).toContain("secret: true");
  });

  it("reads back what it wrote, with secrets from the browser", async () => {
    const data = sample();
    await save(data);
    const loaded = await readWorkspace(root);
    expect(loaded.warnings).toEqual([]);
    expect(
      plain(restoreCollections(loaded.collections, data.collections)),
    ).toEqual(plain(data.collections));
    expect(
      plain(restoreEnvironments(loaded.environments, data.environments)),
    ).toEqual(plain(data.environments));
  });

  it("leaves secrets empty for someone who never had them", async () => {
    await save(sample());
    const loaded = await readWorkspace(root);
    const teammate = restoreCollections(loaded.collections, []);
    expect(teammate[0].auth).toEqual({
      type: "basic",
      username: "ann",
      password: "",
    });
    expect(loaded.environments[0].variables[1]).toMatchObject({
      key: "token",
      value: "",
      secret: true,
    });
  });

  it("changes nothing when the data hasn't changed", async () => {
    await save(sample());
    const { version } = await readWorkspace(root);
    await save(sample());
    expect((await readWorkspace(root)).version).toBe(version);
  });

  it("refuses to write over files that changed since they were read", async () => {
    const { version } = await readWorkspace(root);
    await put("environments/Theirs.yml", "name: Theirs\n");
    expect(await writeWorkspace(root, sample(), version)).toBeUndefined();
    expect(await tree()).toEqual(["environments/Theirs.yml"]);
  });

  it("moves, renames and deletes files along with the data", async () => {
    await save(sample());
    await put("collections/Shop API/Users/notes.txt", "keep me");
    const next = sample();
    const [users, query] = next.collections[0].children as [
      CollectionFolder,
      CollectionNode,
    ];
    users.name = "People";
    next.collections[0].children = [users, query];
    await save(next);
    expect(await tree()).toEqual([
      "collections/Shop API/People/List users.yml",
      "collections/Shop API/People/folder.yml",
      "collections/Shop API/Query.yml",
      "collections/Shop API/Users/notes.txt",
      "collections/Shop API/opencollection.yml",
      "environments/Local.yml",
    ]);
    await save({ collections: [], environments: [] });
    expect(await tree()).toEqual(["collections/Shop API/Users/notes.txt"]);
  });

  it("keeps the order, changing only the files it must", async () => {
    const data = sample();
    await save(data);
    const before = await text("collections/Shop API/Query.yml");
    data.collections[0].children.push(item("r4", "Another"));
    await save(data);
    expect(await text("collections/Shop API/Query.yml")).toBe(before);
    expect(
      (await readWorkspace(root)).collections[0].children.map((c) => c.id),
    ).toEqual(["f1", "r2", "r3", "r4"]);
    data.collections[0].children.reverse();
    await save(data);
    expect(
      (await readWorkspace(root)).collections[0].children.map((c) => c.id),
    ).toEqual(["r4", "r3", "r2", "f1"]);
  });

  it("gives items with the same or unusable names different files", async () => {
    await save({
      collections: [
        folder("c", "a/b", [
          item("1", "Get"),
          item("2", "get"),
          item("3", "folder"),
          item("4", "CON"),
          item("5", "..."),
        ]),
      ],
      environments: [],
    });
    expect(await tree()).toEqual([
      "collections/a-b/Get.yml",
      "collections/a-b/_CON.yml",
      "collections/a-b/folder 2.yml",
      "collections/a-b/get 2.yml",
      "collections/a-b/opencollection.yml",
      "collections/a-b/untitled.yml",
    ]);
  });

  it("lets two requests swap names", async () => {
    const data = {
      collections: [folder("c", "C", [item("1", "a"), item("2", "b")])],
      environments: [],
    };
    await save(data);
    data.collections[0].children = [item("1", "b"), item("2", "a")];
    await save(data);
    const loaded = await readWorkspace(root);
    expect(requestsOf(loaded).map((r) => [r.id, r.request.name])).toEqual([
      ["1", "b"],
      ["2", "a"],
    ]);
  });
});

describe("WebSocket requests (#57)", () => {
  const socket = (): WorkspaceData => ({
    collections: [
      folder("c", "C", [
        item("w", "Chat", {
          kind: "websocket",
          url: "wss://example.com/chat?room=1",
          params: [
            row("p1", "room", "1"),
            { ...row("p2", "trace", "1"), enabled: false },
          ],
          headers: [row("h", "Authorization", "Bearer s3cret")],
          message: '{"hello": "there"}',
        }),
      ]),
    ],
    environments: [],
  });

  it("are saved as websocket requests and read back", async () => {
    const data = socket();
    await save(data);
    const file = await text("collections/C/Chat.yml");
    expect(file).not.toContain("s3cret");
    const doc = parse(file);
    expect(doc.info.type).toBe("websocket");
    expect(doc.websocket).toMatchObject({
      url: "wss://example.com/chat?room=1",
      message: { type: "json", data: '{"hello": "there"}' },
    });
    expect(doc.websocket).not.toHaveProperty("params");
    expect(doc.http).toBeUndefined();
    const loaded = await readWorkspace(root);
    expect(loaded.warnings).toEqual([]);
    expect(
      plain(restoreCollections(loaded.collections, data.collections)),
    ).toEqual(plain(data.collections));
  });

  it("become HTTP requests, and back, in the same file", async () => {
    const data = socket();
    await save(data);
    const [node] = data.collections[0].children;
    if (node.type !== "request") throw new Error("expected a request");
    delete node.request.kind;
    delete node.request.message;
    await save(data);
    let doc = parse(await text("collections/C/Chat.yml"));
    expect(doc.websocket).toBeUndefined();
    expect(doc.http.method).toBe("GET");
    node.request.kind = "websocket";
    await save(data);
    doc = parse(await text("collections/C/Chat.yml"));
    expect(doc.http).toBeUndefined();
    expect(doc.websocket.message).toBeUndefined();
  });
});

describe("scripts in files (#47)", () => {
  it("are saved for requests and folders, and read back", async () => {
    const data: WorkspaceData = {
      collections: [
        folder("c", "C", [item("r", "R", { scripts: { post: "a()\nb()" } })], {
          scripts: { pre: "c()" },
        }),
      ],
      environments: [],
    };
    await save(data);
    expect(parse(await text("collections/C/R.yml")).runtime.scripts).toEqual([
      { type: "after-response", code: "a()\nb()" },
    ]);
    expect(
      parse(await text("collections/C/opencollection.yml")).request.scripts,
    ).toEqual([{ type: "before-request", code: "c()" }]);
    const loaded = await readWorkspace(root);
    expect(
      plain(restoreCollections(loaded.collections, []))[0].scripts,
    ).toEqual({ pre: "c()" });
    expect(requestsOf(loaded)[0].request.scripts).toEqual({
      post: "a()\nb()",
    });
  });

  it("keep the kinds Echoyard doesn't run", async () => {
    await put(
      "collections/C/t.yml",
      "info: {name: t, type: http}\nhttp: {method: GET, url: https://x.test}\nruntime:\n  scripts:\n    - {type: tests, code: t()}\n",
    );
    const loaded = await readWorkspace(root);
    expect(loaded.warnings[0]).toContain("tests scripts");
    requestsOf(loaded)[0].request.scripts = { pre: "p()" };
    await save(loaded);
    expect(parse(await text("collections/C/t.yml")).runtime.scripts).toEqual([
      { type: "before-request", code: "p()" },
      { type: "tests", code: "t()" },
    ]);
  });
});

describe("OAuth 2.0 in files (#52)", () => {
  const auth = {
    type: "oauth2" as const,
    grant: "password" as const,
    tokenUrl: "https://id.test/token",
    authUrl: "",
    clientId: "app",
    clientSecret: "shh",
    scope: "read",
    audience: "api",
    username: "u",
    password: "{{pw}}",
    clientAuth: "body" as const,
  };

  it("writes the settings without secrets and reads them back", async () => {
    await save({
      collections: [
        folder("c", "C", [item("r", "R", { auth })], {
          auth: { ...auth, grant: "authorization_code", authUrl: "https://a" },
        }),
      ],
      environments: [],
    });
    const written = await text("collections/C/R.yml");
    expect(written).not.toContain("shh");
    expect(parse(written).http.auth).toEqual({
      type: "oauth2",
      flow: "resource_owner_password_credentials",
      accessTokenUrl: "https://id.test/token",
      credentials: { clientId: "app", clientSecret: "", placement: "body" },
      resourceOwner: { username: "u", password: "{{pw}}" },
      scope: "read",
      additionalParameters: {
        accessTokenRequest: [
          { name: "audience", value: "api", placement: "body" },
        ],
      },
    });
    const loaded = await readWorkspace(root);
    expect(requestsOf(loaded)[0].request.auth).toEqual({
      ...auth,
      clientSecret: "",
    });
    expect(loaded.collections[0].auth).toMatchObject({
      grant: "authorization_code",
      authUrl: "https://a",
      audience: "api",
    });
  });

  it("doesn't send a kept secret to a new token URL", () => {
    const at = (tokenUrl: string, clientSecret: string) => [
      folder("c", "C", [], {
        auth: { ...auth, tokenUrl, clientSecret },
      }),
    ];
    const restored = (url: string) =>
      restoreCollections(at(url, ""), at("https://id.test/token", "shh"))[0]
        .auth;
    expect(restored("https://id.test/token")).toMatchObject({
      clientSecret: "shh",
    });
    expect(restored("https://elsewhere.test/token")).toMatchObject({
      clientSecret: "",
    });
  });

  it("keeps settings it doesn't use, and flows it can't", async () => {
    const http = (flow: string) =>
      `{method: GET, url: "https://x.test", auth: {type: oauth2, flow: ${flow}, refreshTokenUrl: "https://r"}}`;
    await put(
      "collections/C/a.yml",
      `info: {name: a, type: http}\nhttp: ${http("client_credentials")}\n`,
    );
    await put(
      "collections/C/b.yml",
      `info: {name: b, type: http}\nhttp: ${http("implicit")}\n`,
    );
    const loaded = await readWorkspace(root);
    expect(loaded.warnings).toEqual([
      expect.stringContaining("b.yml uses oauth2 implicit auth"),
    ]);
    for (const r of requestsOf(loaded)) r.request.url += "/y";
    await save(loaded);
    for (const [name, flow] of [
      ["a", "client_credentials"],
      ["b", "implicit"],
    ])
      expect(
        parse(await text(`collections/C/${name}.yml`)).http.auth,
      ).toMatchObject({ flow, refreshTokenUrl: "https://r" });
  });
});

describe("OAuth 1.0 and NTLM in files (#142)", () => {
  const oauth1 = {
    type: "oauth1" as const,
    consumerKey: "ck",
    consumerSecret: "cs-secret",
    token: "tk",
    tokenSecret: "ts-secret",
    signatureMethod: "HMAC-SHA256" as const,
    callback: "https://app.test/cb",
    verifier: "",
    realm: "Photos",
    addTo: "query" as const,
  };
  const ntlm = {
    type: "ntlm" as const,
    username: "ann",
    password: "nt-secret",
    domain: "CORP",
    workstation: "",
  };

  it("writes them without secrets and reads them back", async () => {
    const data = {
      collections: [
        folder("c", "C", [
          item("r1", "One", { auth: oauth1 }),
          item("r2", "Two", { auth: ntlm }),
        ]),
      ],
      environments: [],
    };
    await save(data);
    const one = await text("collections/C/One.yml");
    const two = await text("collections/C/Two.yml");
    for (const secret of ["cs-secret", "ts-secret", "nt-secret"])
      expect(one + two).not.toContain(secret);
    expect(parse(one).http.auth).toMatchObject({
      type: "oauth1",
      consumerKey: "ck",
      consumerSecret: "",
      signatureMethod: "HMAC-SHA256",
      placement: "query",
    });
    expect(parse(two).http.auth).toEqual({
      type: "ntlm",
      username: "ann",
      password: "",
      domain: "CORP",
    });
    const loaded = await readWorkspace(root);
    const restored = restoreCollections(loaded.collections, data.collections);
    const auths = (restored[0] as CollectionFolder).children.map(
      (n) => n.type === "request" && n.request.auth,
    );
    expect(auths).toEqual([oauth1, ntlm]);
  });
});

describe("files written by hand or by other tools", () => {
  const HAND = `# The list, as the docs describe it
info:
  name: List things
  type: http
  tags: [smoke]
http:
  method: get
  url: https://example.com/things
  params:
    - name: limit
      value: "10"
      type: query
docs: Returns everything.
`;

  it("is read, with ids taken from the path", async () => {
    await put("collections/C/things.yml", HAND);
    const first = await readWorkspace(root);
    const [request] = requestsOf(first);
    expect(first.collections[0].name).toBe("C");
    expect(request.request).toMatchObject({
      name: "List things",
      method: "GET",
      url: "https://example.com/things?limit=10",
    });
    expect((await readWorkspace(root)).collections).toEqual(first.collections);
  });

  it("is left exactly as it was until the request changes", async () => {
    await put("collections/C/things.yml", HAND);
    const loaded = await readWorkspace(root);
    await save(loaded);
    expect(await text("collections/C/things.yml")).toBe(HAND);
  });

  it("keeps what Echoyard doesn't model when it changes", async () => {
    await put("collections/C/things.yml", HAND);
    const loaded = await readWorkspace(root);
    requestsOf(loaded)[0].request.method = "DELETE";
    await save(loaded);
    // The file keeps the name it was given.
    const doc = parse(await text("collections/C/things.yml"));
    expect(doc.http.method).toBe("DELETE");
    expect(doc.info.tags).toEqual(["smoke"]);
    expect(doc.docs).toBe("Returns everything.");
  });

  it("keeps auth Echoyard can't use", async () => {
    await put(
      "collections/C/o.yml",
      "info: {name: o, type: http}\nhttp:\n  method: GET\n  url: https://x.test\n  auth: {type: oauth2, flow: x}\n",
    );
    const loaded = await readWorkspace(root);
    expect(loaded.warnings[0]).toContain("oauth2");
    requestsOf(loaded)[0].request.method = "PUT";
    await save(loaded);
    expect(parse(await text("collections/C/o.yml")).http.auth).toEqual({
      type: "oauth2",
      flow: "x",
    });
  });

  it("is never touched when it can't be read", async () => {
    const broken = "info: [unclosed\n";
    await save(sample());
    await put("collections/Shop API/Query 2.yml", broken);
    await put("collections/Shop API/Users/folder.yml", broken);
    await put("environments/notes.yml", "just: notes\n");
    const loaded = await readWorkspace(root);
    expect(loaded.warnings).toHaveLength(2);
    await save({ collections: [], environments: [] });
    expect(await tree()).toEqual([
      "collections/Shop API/Query 2.yml",
      "collections/Shop API/Users/folder.yml",
      "environments/notes.yml",
    ]);
    expect(await text("collections/Shop API/Users/folder.yml")).toBe(broken);
  });

  it("does not get the name of a file it can't read", async () => {
    await put("environments/Local.yml", "{{{\n");
    await save({ collections: [], environments: [environment] });
    expect(await text("environments/Local.yml")).toBe("{{{\n");
    expect(await tree()).toContain("environments/Local 2.yml");
  });

  it("renames a file only when its request is renamed", async () => {
    await put("collections/C/things.yml", HAND);
    const loaded = await readWorkspace(root);
    requestsOf(loaded)[0].request.name = "Get things";
    await save(loaded);
    expect(await tree()).toContain("collections/C/Get things.yml");
    expect(await tree()).not.toContain("collections/C/things.yml");
  });

  it("warns about kinds of request it doesn't support", async () => {
    await put("collections/C/s.yml", "info: {name: s, type: grpc}\n");
    await put(
      "collections/C/t.yml",
      "info: {name: t, type: http}\nhttp: {method: BREW, url: x}\n",
    );
    const { warnings } = await readWorkspace(root);
    expect(warnings.join(" ")).toContain("grpc");
    expect(warnings.join(" ")).toContain("BREW");
  });

  it("gives a copied file an id of its own", async () => {
    await save(sample());
    const original = await text("collections/Shop API/Query.yml");
    await put("collections/Shop API/Query copy.yml", original);
    const ids = requestsOf(await readWorkspace(root)).map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("r2");
  });

  it("keeps ids when a file is renamed by hand", async () => {
    await save(sample());
    await rename(
      path.join(root, "collections/Shop API/Query.yml"),
      path.join(root, "collections/Shop API/q.yml"),
    );
    const loaded = await readWorkspace(root);
    expect(requestsOf(loaded).map((r) => r.id)).toContain("r2");
  });
});

it("keeps the OpenAPI spec a collection is synced with (#144)", async () => {
  const spec: RequestDraft["spec"] = {
    method: "POST",
    path: "/users/{id}",
    operationId: "addUser",
    query: ["page"],
    headers: ["X-Trace"],
    auth: "bearer",
    body: { type: "application/json", fields: ["/name", "/tags/[]/id"] },
    schema: "2:ab",
  };
  const bare: RequestDraft["spec"] = {
    method: "GET",
    path: "/",
    query: [],
    headers: [],
    auth: "none",
  };
  const source = {
    url: "https://api.test/openapi.json?t={{t}}",
    hash: "1:a",
    operations: ["POST /users/{id}", "GET /"],
    schemaAssertions: true,
  };
  const data: WorkspaceData = {
    collections: [
      folder(
        "c",
        "API",
        [item("r", "Add", { spec }), item("s", "B", { spec: bare })],
        {
          source,
        },
      ),
    ],
    environments: [],
  };
  await writeWorkspace(root, data, (await readWorkspace(root)).version);
  const [c] = (await readWorkspace(root)).collections;
  expect(c.source).toEqual(source);
  expect(c.children.map((n) => n.type === "request" && n.request.spec)).toEqual(
    [spec, bare],
  );
});
