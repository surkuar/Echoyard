import { describe, expect, it } from "vitest";
import { fixture } from "./__fixtures__/read";
import {
  BACKUP_VERSION,
  backupFilename,
  type BackupData,
  countNodes,
  createBackup,
  mergeBackup,
  parseBackup,
} from "./backup";

const load = (name = "backup-v1.json") =>
  parseBackup(JSON.parse(fixture(name)));

const empty = (): BackupData => ({
  globals: [],
  collections: [],
  environments: [],
  history: [],
  mockServers: [],
});

describe("backups", () => {
  it("creates a versioned backup that parses back", () => {
    const data = load().backup.data;
    const now = new Date("2026-12-10T12:00:00Z");
    const backup = createBackup(data, now);
    expect(backup).toMatchObject({
      app: "echoyard",
      kind: "backup",
      version: BACKUP_VERSION,
      exportedAt: "2026-12-10T12:00:00.000Z",
    });
    expect(backup.data).not.toBe(data);
    expect(parseBackup(JSON.parse(JSON.stringify(backup))).backup.data).toEqual(
      data,
    );
    expect(backupFilename(now)).toBe("echoyard-backup-2026-12-10.json");
  });

  it("blanks secret values unless asked to keep them (#28)", () => {
    const data = {
      ...empty(),
      environments: [
        {
          id: "e",
          name: "Dev",
          variables: [
            {
              id: "1",
              key: "token",
              value: "s3cret",
              enabled: true,
              secret: true,
            },
            { id: "2", key: "host", value: "x.test", enabled: true },
          ],
        },
      ],
    };
    const values = (b: ReturnType<typeof createBackup>) =>
      b.data.environments[0].variables.map((v) => [v.key, v.value, v.secret]);
    expect(values(createBackup(data))).toEqual([
      ["token", "", true],
      ["host", "x.test", undefined],
    ]);
    expect(
      values(createBackup(data, new Date(), { includeSecrets: true }))[0],
    ).toEqual(["token", "s3cret", true]);
    // The data itself is untouched.
    expect(data.environments[0].variables[0].value).toBe("s3cret");
  });

  it("blanks secrets in every other scope too, and restores globals (#55)", () => {
    const rows = [
      { id: "1", key: "k", value: "s3cret", enabled: true, secret: true },
    ];
    const request = { ...load().backup.data.history[0].request };
    request.variables = rows;
    const data: BackupData = {
      ...empty(),
      globals: rows,
      collections: [
        {
          id: "c",
          type: "folder",
          name: "C",
          variables: rows,
          children: [{ id: "r", type: "request", request }],
        },
      ],
      history: [{ ...load().backup.data.history[0], request }],
    };
    expect(JSON.stringify(createBackup(data))).not.toContain("s3cret");
    const full = createBackup(data, new Date(), { includeSecrets: true });
    expect(JSON.stringify(full).match(/s3cret/g)).toHaveLength(4);

    // Globals are added by name; one you already have keeps its value.
    const current = empty();
    current.globals = [{ id: "g", key: "k", value: "mine", enabled: true }];
    full.data.globals = [...rows, { ...rows[0], key: "other" }];
    const result = mergeBackup(current, parseBackup(full).backup, 100);
    expect(result.globals.map((v) => [v.key, v.value])).toEqual([
      ["k", "mine"],
      ["other", "s3cret"],
    ]);
    expect(result.added.globals).toBe(1);
  });

  it("skips items it can't read and says so", () => {
    const { backup, warnings } = load();
    expect(backup.data.collections).toHaveLength(1);
    expect(backup.data.history).toHaveLength(1);
    expect(warnings).toEqual([
      "1 collection(s) couldn't be read and were skipped.",
      "1 history entries couldn't be read and were skipped.",
    ]);
    expect(countNodes(backup.data.collections)).toEqual({
      requests: 2,
      folders: 2,
    });
  });

  it("rejects files that aren't backups, or are too new", () => {
    expect(() => parseBackup({ info: {} })).toThrow("isn't an Echoyard backup");
    expect(() =>
      parseBackup(JSON.parse(fixture("backup-future.json"))),
    ).toThrow("newer version");
    expect(() =>
      parseBackup({ app: "echoyard", kind: "backup", version: "1" }),
    ).toThrow("version");
    expect(() =>
      parseBackup({ app: "echoyard", kind: "backup", version: 1 }),
    ).toThrow("no data");
    const partial = parseBackup({
      app: "echoyard",
      kind: "backup",
      version: 1,
      data: { collections: "nope" },
    });
    expect(partial.backup.data.collections).toEqual([]);
    expect(partial.backup.exportedAt).toBe("");
  });

  it("restores by adding, never replacing", () => {
    const { backup } = load();
    const current = empty();
    current.environments = [{ id: "e1", name: "Development", variables: [] }];
    current.mockServers = [
      { id: "m1", name: "Mine", slug: "users", routes: [] },
    ];
    current.history = [
      { ...backup.data.history[0] },
      {
        ...backup.data.history[0],
        id: "h-new",
        sentAt: "2026-12-05T00:00:00.000Z",
      },
    ];
    const result = mergeBackup(current, backup, 100);

    // Existing items are untouched and still first.
    expect(result.environments[0]).toBe(current.environments[0]);
    expect(result.mockServers[0]).toBe(current.mockServers[0]);

    // Restored items get new ids, unique names and slugs.
    const env = result.environments[1];
    expect(env.id).not.toBe("e1");
    expect(env.name).toBe("Development (2)");
    expect(result.environments[2].name).toBe("Other");
    const server = result.addedMockServers[0];
    expect(server.id).not.toBe("m1");
    expect(server.slug).toBe("users-2");
    expect(server.routes[0].id).not.toBe("rt1");
    // The environment points at the restored mock server.
    expect(env.mock).toEqual({ serverId: server.id, passthrough: true });
    expect(result.environments[2].mock?.serverId).toBeNull();

    const col = result.collections[0];
    expect(col.id).not.toBe("c1");
    const req = col.children[1];
    expect(req.type === "request" && req.request.savedId).toBe(req.id);

    // History already present is skipped; the rest is newest first.
    expect(result.history.map((h) => h.id)).toEqual(["h-new", "h1"]);
    expect(result.added).toEqual({
      globals: 0,
      collections: 1,
      environments: 2,
      history: 0,
      mockServers: 1,
    });
  });

  it("merges history newest first, up to the limit", () => {
    const { backup } = load();
    const current = empty();
    current.history = [
      {
        ...backup.data.history[0],
        id: "old",
        sentAt: "2020-01-01T00:00:00.000Z",
      },
    ];
    const result = mergeBackup(current, backup, 1);
    expect(result.history.map((h) => h.id)).toEqual(["h1"]);
    expect(result.added.history).toBe(1);
    const env = mergeBackup(
      empty(),
      {
        ...backup,
        data: {
          ...empty(),
          environments: [{ id: "x", name: "", variables: [] }],
        },
      },
      10,
    ).environments[0];
    expect(env.name).toBe("Restored");
    expect(env.mock).toBeUndefined();
  });
});
