import { chai, describe, expect, it } from "vitest";
import { inheritedAuth, withEffectiveAuth } from "../auth";
import { fromPostman, POSTMAN_SCHEMA, toPostman } from "./postman";
import type { Assertion, CollectionFolder, CollectionRequest } from "../types";
import { newAssertion } from "../assertions";
import { newRequest } from "../utils";

const row = (key: string, value: string, enabled = true) => ({
  id: key,
  key,
  value,
  enabled,
});

function sample(): CollectionFolder {
  const base = newRequest();
  return {
    id: "c1",
    type: "folder",
    name: "Demo API",
    children: [
      {
        id: "f1",
        type: "folder",
        name: "Users",
        children: [
          {
            id: "r1",
            type: "request",
            request: newRequest({
              name: "Create user",
              method: "POST",
              url: "{{baseUrl}}/users?notify=true",
              params: [row("notify", "true"), row("debug", "1", false)],
              headers: [row("X-Trace", "abc")],
              auth: { type: "bearer", token: "{{token}}" },
              body: {
                ...base.body,
                mode: "raw",
                raw: '{"name":"Ada"}',
                rawLanguage: "json",
              },
            }),
          },
        ],
      },
      {
        id: "r2",
        type: "request",
        request: newRequest({
          name: "Login",
          method: "POST",
          url: "https://a.test/login",
          auth: { type: "basic", username: "u", password: "p" },
          body: {
            ...base.body,
            mode: "urlencoded",
            urlencoded: [row("remember", "yes")],
          },
        }),
      },
      {
        id: "r3",
        type: "request",
        request: newRequest({
          name: "Upload",
          method: "PUT",
          url: "https://a.test/files",
          auth: { type: "apikey", key: "X-Key", value: "k", addTo: "query" },
          body: {
            ...base.body,
            mode: "form-data",
            formData: [row("title", "doc")],
          },
        }),
      },
    ],
  };
}

describe("toPostman", () => {
  it("writes a v2.1 collection with folders, auth and bodies", () => {
    const pm = toPostman(sample());
    expect(pm.info).toEqual({
      _postman_id: "c1",
      name: "Demo API",
      schema: POSTMAN_SCHEMA,
    });
    const [users, login, upload] = pm.item;
    expect(users.name).toBe("Users");
    const create = users.item![0].request as Record<string, unknown>;
    expect(create).toMatchObject({
      method: "POST",
      header: [{ key: "X-Trace", value: "abc" }],
      url: {
        raw: "{{baseUrl}}/users?notify=true",
        query: [
          { key: "notify", value: "true" },
          { key: "debug", value: "1", disabled: true },
        ],
      },
      auth: {
        type: "bearer",
        bearer: [{ key: "token", value: "{{token}}", type: "string" }],
      },
      body: {
        mode: "raw",
        raw: '{"name":"Ada"}',
        options: { raw: { language: "json" } },
      },
    });
    expect(login.request).toMatchObject({
      auth: { type: "basic" },
      body: {
        mode: "urlencoded",
        urlencoded: [{ key: "remember", value: "yes" }],
      },
    });
    expect(upload.request).toMatchObject({
      auth: {
        type: "apikey",
        apikey: expect.arrayContaining([
          { key: "in", value: "query", type: "string" },
        ]),
      },
      body: {
        mode: "formdata",
        formdata: [{ key: "title", value: "doc", type: "text" }],
      },
    });
  });
});

describe("fromPostman", () => {
  it("round-trips our own export", () => {
    const original = sample();
    const { collection, warnings } = fromPostman(
      JSON.parse(JSON.stringify(toPostman(original))),
    );
    expect(warnings).toEqual([]);
    expect(collection.name).toBe("Demo API");

    const strip = (r: CollectionRequest["request"]) => ({
      name: r.name,
      method: r.method,
      url: r.url,
      params: r.params.map(({ key, value, enabled }) => ({
        key,
        value,
        enabled,
      })),
      headers: r.headers.map(({ key, value, enabled }) => ({
        key,
        value,
        enabled,
      })),
      auth: r.auth,
      body: {
        ...r.body,
        formData: r.body.formData.map(({ key, value }) => ({ key, value })),
        urlencoded: r.body.urlencoded.map(({ key, value }) => ({ key, value })),
      },
    });
    const users = collection.children[0] as CollectionFolder;
    const imported = users.children[0] as CollectionRequest;
    const source = (original.children[0] as CollectionFolder)
      .children[0] as CollectionRequest;
    expect(strip(imported.request)).toEqual(strip(source.request));
    expect(imported.request.savedId).toBe(imported.id);
    for (const i of [1, 2]) {
      expect(
        strip((collection.children[i] as CollectionRequest).request),
      ).toEqual(strip((original.children[i] as CollectionRequest).request));
    }
  });

  it("handles string URLs, URL parts and unsupported features with warnings", () => {
    const { collection, warnings } = fromPostman({
      info: {
        name: "Ext",
        schema:
          "https://schema.getpostman.com/json/collection/v2.0.0/collection.json",
      },
      item: [
        { name: "Plain", request: "https://a.test/ping" },
        {
          name: "Parts",
          request: {
            method: "get",
            url: {
              protocol: "https",
              host: ["api", "test"],
              path: ["v1", "items"],
              query: [{ key: "q", value: "x" }],
            },
            auth: { type: "oauth2" },
            body: { mode: "carrier-pigeon" },
          },
        },
        {
          name: "Files",
          request: {
            method: "POST",
            url: "https://a.test/up",
            body: {
              mode: "formdata",
              formdata: [
                { key: "f", type: "file", src: "/x" },
                { key: "t", value: "1", type: "text" },
              ],
            },
            auth: {
              type: "basic",
              basic: { username: "legacy", password: "pw" },
            },
          },
        },
        { name: "Weird", request: { method: "TRACE", url: "https://a.test" } },
      ],
    });
    const [plain, parts, files, weird] =
      collection.children as CollectionRequest[];
    expect(plain.request).toMatchObject({
      method: "GET",
      url: "https://a.test/ping",
    });
    expect(parts.request.url).toBe("https://api.test/v1/items?q=x");
    expect(parts.request.params.map((p) => p.key)).toEqual(["q"]);
    expect(parts.request.auth).toEqual({ type: "none" });
    // File fields are kept, to be chosen again before sending (#27).
    expect(
      files.request.body.formData.map((f) => [f.key, f.type ?? "text"]),
    ).toEqual([
      ["f", "file"],
      ["t", "text"],
    ]);
    expect(files.request.auth).toEqual({
      type: "basic",
      username: "legacy",
      password: "pw",
    });
    expect(weird.request.method).toBe("GET");
    expect(warnings).toEqual([
      "OAuth 2.0 auth has no token URL, so it was set to No Auth",
      '"Parts": body mode "carrier-pigeon" isn\'t supported, so the body was dropped',
      '"Files": choose the file again for 1 file field(s) in form-data',
      '"Weird": method TRACE isn\'t supported, so it was changed to GET',
    ]);
  });

  it("rejects files that aren't Postman collections", () => {
    expect(() => fromPostman({ hello: "world" })).toThrow(
      /isn't a Postman collection/,
    );
    expect(() =>
      fromPostman({
        info: {
          name: "x",
          schema: "https://schema.getpostman.com/json/collection/v1.0.0/",
        },
        item: [],
      }),
    ).toThrow(/Unsupported Postman schema/);
  });
});

describe("fromPostman inherited auth, variables and scripts (#18)", () => {
  const issueSample = {
    info: { name: "c", schema: POSTMAN_SCHEMA },
    auth: { type: "bearer", bearer: [{ key: "token", value: "T" }] },
    variable: [
      { key: "baseUrl", value: "https://api.example.com" },
      { key: "", value: "ignored" },
    ],
    item: [
      {
        name: "r",
        event: [{ listen: "test", script: { exec: ["pm.test()"] } }],
        request: {
          method: "GET",
          url: "{{baseUrl}}/u",
          auth: { type: "inherit" },
        },
      },
    ],
  };

  const requests = (folder: CollectionFolder): CollectionRequest[] =>
    folder.children.flatMap((c) => (c.type === "request" ? [c] : requests(c)));

  it("imports the example from the issue", () => {
    const { collection, warnings } = fromPostman(issueSample);
    const [r] = requests(collection);
    // The auth stays on the collection; the request inherits it (#54).
    expect(collection.auth).toEqual({ type: "bearer", token: "T" });
    expect(r.request.auth).toEqual({ type: "inherit" });
    expect(inheritedAuth([collection], r.id).auth).toEqual({
      type: "bearer",
      token: "T",
    });
    expect(collection.variables).toEqual([
      expect.objectContaining({
        key: "baseUrl",
        value: "https://api.example.com",
        enabled: true,
      }),
    ]);
    expect(warnings).toEqual([
      "1 script(s) were imported. They run when you send, so read them first",
    ]);
  });

  it("keeps variables of the collection, folders and requests (#55)", () => {
    const row = (key: string, extra = {}) => ({
      id: key,
      key,
      value: "v",
      enabled: true,
      ...extra,
    });
    const { collection } = fromPostman({
      info: { name: "c", schema: POSTMAN_SCHEMA },
      variable: [{ key: "" }, { key: "tok", value: "v", type: "secret" }],
      item: [
        {
          name: "F",
          variable: [{ key: "off", value: "v", disabled: true }],
          item: [
            {
              name: "R",
              request: "https://x.test",
              variable: [{ key: "own", value: "v" }],
            },
          ],
        },
      ],
    });
    const folder = collection.children[0] as CollectionFolder;
    const [r] = requests(folder);
    expect(collection.variables).toEqual([
      expect.objectContaining({ key: "tok", value: "v", secret: true }),
    ]);
    expect(folder.variables?.[0]).toMatchObject({ key: "off", enabled: false });
    expect(r.request.variables?.[0]).toMatchObject({ key: "own" });

    // Exported back, without the secret's value.
    const out = toPostman({
      ...collection,
      variables: [row("tok", { secret: true, description: "d" })],
      children: [{ ...folder, variables: [row("off", { enabled: false })] }],
    });
    expect(out.variable).toEqual([
      { key: "tok", value: "", type: "secret", description: "d" },
    ]);
    expect(out.item[0].variable).toEqual([
      { key: "off", value: "v", disabled: true },
    ]);
    expect(out.item[0].item?.[0].variable).toEqual([
      { key: "own", value: "v" },
    ]);
  });

  it("uses the nearest folder's auth, and keeps a request's own or noauth", () => {
    const { collection } = fromPostman({
      info: { name: "c", schema: POSTMAN_SCHEMA },
      auth: { type: "bearer", bearer: [{ key: "token", value: "outer" }] },
      item: [
        {
          name: "F",
          auth: {
            type: "basic",
            basic: [
              { key: "username", value: "u" },
              { key: "password", value: "p" },
            ],
          },
          event: [{ listen: "prerequest", script: { exec: [""] } }],
          item: [
            { name: "missing", request: { url: "a" } },
            {
              name: "own",
              request: {
                url: "b",
                auth: {
                  type: "bearer",
                  bearer: [{ key: "token", value: "own" }],
                },
              },
            },
            { name: "none", request: { url: "c", auth: { type: "noauth" } } },
          ],
        },
        { name: "top", request: { url: "d" } },
      ],
    });
    const own = Object.fromEntries(
      requests(collection).map((r) => [r.request.name, r.request.auth.type]),
    );
    expect(own).toEqual({
      missing: "inherit",
      own: "bearer",
      none: "none",
      top: "inherit",
    });
    const auths = Object.fromEntries(
      requests(collection).map((r) => [
        r.request.name,
        withEffectiveAuth(r.request, [collection]).auth,
      ]),
    );
    expect(auths).toEqual({
      missing: { type: "basic", username: "u", password: "p" },
      own: { type: "bearer", token: "own" },
      none: { type: "none" },
      top: { type: "bearer", token: "outer" },
    });
  });

  it("round-trips folder and collection auth through export", () => {
    const { collection } = fromPostman(issueSample);
    const pm = JSON.parse(JSON.stringify(toPostman(collection)));
    expect(pm.auth).toEqual({
      type: "bearer",
      bearer: [{ key: "token", value: "T", type: "string" }],
    });
    // Postman reads a request without auth as inheriting.
    expect(pm.item[0].request).not.toHaveProperty("auth");
    const again = fromPostman(pm);
    expect(again.collection.auth).toEqual({ type: "bearer", token: "T" });
    expect(requests(again.collection)[0].request.auth).toEqual({
      type: "inherit",
    });

    const folder: CollectionFolder = {
      id: "f",
      type: "folder",
      name: "F",
      auth: { type: "basic", username: "u", password: "p" },
      children: [],
    };
    const passThrough: CollectionFolder = {
      ...folder,
      id: "g",
      auth: { type: "inherit" },
    };
    const out = toPostman({
      id: "c",
      type: "folder",
      name: "C",
      children: [folder, passThrough],
    });
    expect(out).not.toHaveProperty("auth");
    expect(out.item[0].auth?.type).toBe("basic");
    expect(out.item[1]).not.toHaveProperty("auth");
    const back = fromPostman(JSON.parse(JSON.stringify(out)));
    const [f, g] = back.collection.children as CollectionFolder[];
    expect(f.auth).toEqual({ type: "basic", username: "u", password: "p" });
    expect(g).not.toHaveProperty("auth");
  });
});

describe("file bodies (#27)", () => {
  it("exports and re-imports file fields and binary bodies by file name", () => {
    const file = { id: "f", name: "me.png", size: 3, type: "image/png" };
    const req = (body: Partial<ReturnType<typeof newRequest>["body"]>) => ({
      id: "r",
      type: "request" as const,
      request: newRequest({
        method: "POST",
        body: { ...newRequest().body, ...body },
      }),
    });
    const collection: CollectionFolder = {
      id: "c",
      type: "folder",
      name: "Files",
      children: [
        req({
          mode: "form-data",
          formData: [
            { ...row("avatar", ""), type: "file", file },
            row("n", "1"),
          ],
        }),
        req({ mode: "binary", binary: file }),
      ],
    };
    const pm = JSON.parse(JSON.stringify(toPostman(collection)));
    expect(pm.item[0].request.body.formdata[0]).toMatchObject({
      key: "avatar",
      type: "file",
      src: "me.png",
    });
    expect(pm.item[1].request.body).toEqual({
      mode: "file",
      file: { src: "me.png" },
    });
    const back = fromPostman(pm);
    const [form, bin] = back.collection.children as CollectionRequest[];
    expect(form.request.body.formData[0]).toMatchObject({
      key: "avatar",
      type: "file",
      file: { name: "me.png" },
    });
    expect(bin.request.body).toMatchObject({
      mode: "binary",
      binary: { name: "me.png" },
    });
  });
});

describe("Digest and AWS auth (#53)", () => {
  it("round-trips through a Postman collection", () => {
    const auths = [
      { type: "digest" as const, username: "ada", password: "pw" },
      {
        type: "awsv4" as const,
        accessKey: "AK",
        secretKey: "SK",
        sessionToken: "ST",
        region: "eu-west-1",
        service: "s3",
      },
    ];
    for (const auth of auths) {
      const pm = toPostman({
        id: "c",
        type: "folder",
        name: "C",
        auth,
        children: [],
      });
      expect(
        fromPostman(JSON.parse(JSON.stringify(pm))).collection.auth,
      ).toEqual(auth);
    }
  });
});

describe("OAuth 1.0 and NTLM auth (#142)", () => {
  const auths = [
    {
      type: "oauth1" as const,
      consumerKey: "ck",
      consumerSecret: "cs",
      token: "tk",
      tokenSecret: "ts",
      signatureMethod: "HMAC-SHA256" as const,
      callback: "https://app.test/cb",
      verifier: "v",
      realm: "R",
      addTo: "query" as const,
    },
    {
      type: "ntlm" as const,
      username: "ann",
      password: "pw",
      domain: "CORP",
      workstation: "PC1",
    },
  ];

  it("round-trips through a Postman collection", () => {
    for (const auth of auths) {
      const pm = toPostman({
        id: "c",
        type: "folder",
        name: "C",
        auth,
        children: [],
      });
      const { collection, warnings } = fromPostman(
        JSON.parse(JSON.stringify(pm)),
      );
      expect(collection.auth).toEqual(auth);
      expect(warnings).toEqual([]);
    }
  });

  it("reads Postman's own OAuth 1.0 settings", () => {
    const { collection, warnings } = fromPostman({
      info: {
        name: "C",
        schema:
          "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
      },
      item: [],
      auth: {
        type: "oauth1",
        oauth1: [
          { key: "consumerKey", value: "ck" },
          { key: "signatureMethod", value: "RSA-SHA1" },
          { key: "addParamsToHeader", value: true },
        ],
      },
    });
    expect(collection.auth).toMatchObject({
      type: "oauth1",
      consumerKey: "ck",
      signatureMethod: "HMAC-SHA1",
      addTo: "header",
    });
    expect(warnings).toEqual([
      "OAuth 1.0 signature method RSA-SHA1 isn't supported, so HMAC-SHA1 is used",
    ]);
  });
});

describe("Postman OAuth 2.0 (#52)", () => {
  const collection = (auth: object) => ({
    info: { name: "c", schema: POSTMAN_SCHEMA },
    auth,
    item: [],
  });
  const oauth = (values: Record<string, string>) => ({
    type: "oauth2",
    oauth2: Object.entries(values).map(([key, value]) => ({ key, value })),
  });

  it("imports the settings and exports them without tokens", () => {
    const { collection: c, warnings } = fromPostman(
      collection(
        oauth({
          grant_type: "password_credentials",
          accessTokenUrl: "https://id/token",
          clientId: "a",
          clientSecret: "s",
          username: "u",
          password: "p",
          client_authentication: "body",
          accessToken: "stale",
        }),
      ),
    );
    expect(warnings).toEqual([]);
    expect(c.auth).toMatchObject({
      type: "oauth2",
      grant: "password",
      tokenUrl: "https://id/token",
      clientAuth: "body",
    });
    const out = JSON.stringify(toPostman(c));
    expect(out).not.toContain("stale");
    expect(fromPostman(JSON.parse(out)).collection.auth).toEqual(c.auth);
  });

  it("keeps a bare token as Bearer, and warns about the rest", () => {
    const bare = fromPostman(collection(oauth({ accessToken: "T" })));
    expect(bare.collection.auth).toEqual({ type: "bearer", token: "T" });
    const implicit = fromPostman(collection(oauth({ grant_type: "implicit" })));
    expect(implicit.collection.auth).toEqual({ type: "none" });
    expect(implicit.warnings[0]).toContain("implicit");
  });
});

describe("dynamic variables on import (#141)", () => {
  const collection = (raw: string) => ({
    info: {
      name: "Fake data",
      schema:
        "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    item: [
      {
        name: "Create user",
        request: {
          method: "POST",
          url: "https://api.test/users",
          body: { mode: "raw", raw },
        },
      },
    ],
  });

  it("doesn't warn about built-in fake-data variables", () => {
    const { warnings } = fromPostman(
      collection('{"email":"{{$randomEmail}}","id":"{{$guid}}"}'),
    );
    expect(warnings).toEqual([]);
  });

  it("lists the ones Echoyard doesn't have", () => {
    const { warnings } = fromPostman(
      collection('{"a":"{{$randomCatsImage}}","b":"{{ $randomFoo }}"}'),
    );
    expect(warnings).toEqual([
      "Dynamic variables Echoyard doesn't have are sent as text: {{$randomCatsImage}}, {{$randomFoo}}",
    ]);
  });
});

describe("assertions and capture rules on export (#111)", () => {
  it("exports enabled assertions and captures as Postman test scripts", () => {
    const col: CollectionFolder = {
      id: "c1",
      type: "folder",
      name: "Rules",
      children: [
        {
          id: "r1",
          type: "request",
          request: newRequest({
            name: "Get user",
            url: "https://api.test/users/1",
            scripts: { pre: "", post: 'console.log("done");' },
            assertions: [
              {
                id: "a1",
                enabled: true,
                target: "res.status",
                operator: "eq",
                expected: "200",
              },
              {
                id: "a2",
                enabled: false,
                target: "res.status",
                operator: "eq",
                expected: "404",
              },
              {
                id: "a3",
                enabled: true,
                target: "res.headers.content-type",
                operator: "contains",
                expected: "json",
              },
              {
                id: "a4",
                enabled: true,
                target: "res.body.data.id",
                operator: "isDefined",
                expected: "",
              },
              {
                id: "a5",
                enabled: true,
                target: "res.body",
                operator: "matchesSchema",
                expected: '{"type":"object"}',
              },
            ],
            captures: [
              {
                id: "k1",
                enabled: true,
                name: "token",
                target: "res.body.data.token",
                scope: "environment",
              },
              {
                id: "k2",
                enabled: true,
                name: "reqId",
                target: "res.headers.x-request-id",
                scope: "collection",
              },
              {
                id: "k3",
                enabled: true,
                name: "tmp",
                target: "res.responseTime",
                scope: "runtime",
              },
              {
                id: "k4",
                enabled: false,
                name: "ignored",
                target: "res.body.ignored",
                scope: "environment",
              },
            ],
          }),
        },
      ],
    };
    const pm = toPostman(col);
    const events = pm.item[0].event ?? [];
    expect(events).toHaveLength(1);
    expect(events[0].listen).toBe("test");
    const exec = events[0].script?.exec;
    const script = Array.isArray(exec) ? exec.join("\n") : (exec ?? "");
    expect(script).toContain('console.log("done");');
    expect(script).toContain('pm.test("res.status eq 200"');
    expect(script).toContain("pm.expect(pm.response.code).to.eql(200)");
    expect(script).not.toContain("404");
    expect(script).toContain('pm.response.headers.get("content-type")');
    expect(script).toContain('.to.include("json")');
    expect(script).toContain('pm.response.json()?.["data"]?.["id"]');
    expect(script).toContain("to.not.be.undefined");
    expect(script).toContain("matchesSchema");
    expect(script).toContain(
      'pm.environment.set("token", pm.response.json()?.["data"]?.["token"])',
    );
    expect(script).toContain(
      'pm.collectionVariables.set("reqId", pm.response.headers.get("x-request-id"))',
    );
    expect(script).toContain(
      'pm.variables.set("tmp", pm.response.responseTime)',
    );
    expect(script).not.toContain("ignored");
  });

  it("omits event when a request has no scripts, assertions, or captures", () => {
    const col: CollectionFolder = {
      id: "c2",
      type: "folder",
      name: "Plain",
      children: [
        {
          id: "r1",
          type: "request",
          request: newRequest({ url: "https://api.test" }),
        },
      ],
    };
    expect(toPostman(col).item[0].event).toBeUndefined();
  });
});

describe("exported assertion scripts (#111)", () => {
  const script = (assertion: Partial<Assertion>): string => {
    const col: CollectionFolder = {
      id: "c",
      type: "folder",
      name: "C",
      children: [
        {
          id: "r",
          type: "request",
          request: newRequest({
            url: "https://api.test",
            assertions: [newAssertion({ target: "res.body.v", ...assertion })],
          }),
        },
      ],
    };
    const exec = toPostman(col).item[0].event?.[0].script?.exec;
    return Array.isArray(exec) ? exec.join("\n") : (exec ?? "");
  };

  /** Runs the script against a body of {"v": value}; throws if it fails. */
  const run = (assertion: Partial<Assertion>, value: unknown) => {
    const pm = {
      expect: chai.expect,
      test: (_name: string, body: () => void) => body(),
      response: { json: () => ({ v: value }) },
    };
    new Function("pm", `"use strict";\n${script(assertion)}`)(pm);
  };

  it.each([
    "res.body[0].id",
    "res.body[0]['id']",
    "body[0].id",
    'res.body[1]["a.b"]',
    'res.body[1].data["content type"]',
    "res.body[1].list[0]",
    "res.body[1].list.0",
  ])("reads %s from the body as the app does", (target) => {
    const body = [
      { id: "x" },
      { "a.b": "x", data: { "content type": "x" }, list: ["x"] },
    ];
    const pm = {
      expect: chai.expect,
      test: (_name: string, check: () => void) => check(),
      response: { json: () => body },
    };
    const exported = (operator: "eq" | "neq") =>
      new Function("pm", script({ target, operator, expected: "x" }));
    expect(() => exported("eq")(pm)).not.toThrow();
    expect(() => exported("neq")(pm)).toThrow();
  });

  it("reads status, time and headers without the res. prefix", () => {
    expect(script({ target: "status", expected: "200" })).toContain(
      "pm.expect(pm.response.code)",
    );
    expect(script({ target: "responseTime", operator: "lt" })).toContain(
      "pm.response.responseTime",
    );
    expect(script({ target: "headers.x-id", expected: "a" })).toContain(
      'pm.response.headers.get("x-id")',
    );
  });

  it.each(["\n", "\r", "\u2028", "\u2029"])(
    "keeps a schema target containing %j inside its comment",
    (end) => {
      const code = script({
        target: `res.body${end}throw new Error("injected")//`,
        operator: "matchesSchema",
      });
      expect(() => new Function(code)()).not.toThrow();
    },
  );

  it("compares a number with leading zeros by the value's type", () => {
    expect(() => run({ expected: "007" }, "007")).not.toThrow();
    expect(() => run({ expected: "007" }, 7)).not.toThrow();
    expect(() => run({ expected: "007" }, "7")).toThrow();
    expect(() => run({ operator: "neq", expected: "007" }, 7)).toThrow();
    expect(() => run({ expected: "09" }, "09")).not.toThrow();
  });

  it.each([
    ["200", "200", 200],
    ["1.50", "1.50", 1.5],
    ["true", "true", true],
    ["false", "false", false],
    ["null", "null", null],
  ])("matches %s as text or as a value", (expected, text, value) => {
    for (const actual of [text, value]) {
      expect(() => run({ expected }, actual)).not.toThrow();
      expect(() => run({ operator: "neq", expected }, actual)).toThrow();
    }
  });

  it("does not round integers past the safe range", () => {
    const expected = "9007199254740993";
    expect(() => run({ expected }, expected)).not.toThrow();
    expect(() => run({ expected }, "9007199254740992")).toThrow();
    // Parsed JSON has already rounded these, so neither operator may pass.
    const rounded = Number(expected);
    expect(() => run({ expected }, rounded)).toThrow("too large");
    expect(() => run({ operator: "neq", expected }, rounded)).toThrow(
      "too large",
    );
  });
});
