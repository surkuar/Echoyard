import { execFileSync } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describeFile, parseStatus } from "@/lib/git/repository";
import type { GitStatus } from "@/lib/git/types";
import { GET as DIFF } from "./diff/route";
import { GET, POST } from "./route";

vi.mock("next/server", () => ({ connection: async () => {} }));

let base: string;
/** The repository, and the workspace folder inside it. */
let repo: string;
let dir: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

function identify(cwd: string) {
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.test");
  git(cwd, "config", "commit.gpgsign", "false");
}

async function write(rel: string, text: string, root = dir) {
  const file = path.join(root, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

const request = (name: string, method = "GET", url = "https://api.test") =>
  `info:\n  name: ${JSON.stringify(name)}\n  type: http\nhttp:\n  method: ${method}\n  url: ${url}\n`;

const USERS = "collections/Team API/List users.yml";

const status = async () => (await (await GET()).json()) as GitStatus;
const diff = (rel: string) =>
  DIFF(
    new Request(
      `http://localhost/api/git/diff?path=${encodeURIComponent(rel)}`,
    ),
  );
async function post(body: unknown) {
  const res = await POST(
    new Request("http://localhost/api/git", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  const json = (await res.json()) as { output?: string; error?: string };
  return { status: res.status, ...json };
}
const commit = (paths: string[], message = "Update requests") =>
  post({ action: "commit", message, paths });

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "echoyard-git-"));
  repo = path.join(base, "repo");
  dir = path.join(repo, "api", "echoyard");
  await mkdir(dir, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  identify(repo);
  process.env.ECHOYARD_WORKSPACE_DIR = dir;
});
afterEach(async () => {
  delete process.env.ECHOYARD_WORKSPACE_DIR;
  vi.unstubAllEnvs();
  await rm(base, { recursive: true, force: true });
});

describe("/api/git status (#143)", () => {
  it("is off without a workspace folder, a repository or Git", async () => {
    vi.stubEnv("GIT_CEILING_DIRECTORIES", base);
    process.env.ECHOYARD_WORKSPACE_DIR = base;
    expect(await status()).toEqual({ enabled: false });
    process.env.ECHOYARD_WORKSPACE_DIR = path.join(base, "missing");
    expect(await status()).toEqual({ enabled: false });
    process.env.ECHOYARD_WORKSPACE_DIR = dir;
    vi.stubEnv("PATH", base);
    expect(await status()).toEqual({ enabled: false });
    delete process.env.ECHOYARD_WORKSPACE_DIR;
    expect(await status()).toEqual({ enabled: false });
    expect((await post({ action: "pull" })).status).toBe(404);
    expect((await diff("x")).status).toBe(404);
  });

  it("says why Git refuses a repository", async () => {
    await writeFile(path.join(repo, ".git", "config"), "[broken\n");
    const info = await status();
    expect(info).toMatchObject({ enabled: false });
    expect((info as unknown as { error: string }).error).toContain("config");
  });

  it("ignores Git variables meant for another repository", async () => {
    vi.stubEnv("GIT_DIR", path.join(base, "elsewhere"));
    expect(await status()).toMatchObject({ enabled: true, branch: "main" });
  });

  it("lists changes by name, and only the workspace's own", async () => {
    await write("collections/Team API/opencollection.yml", "info: {name: T}\n");
    await write(USERS, request("List all users"));
    await write("collections/Team API/Old.yml", request("Old: one", "DELETE"));
    await write("environments/Local.yml", "name: Local dev\nvariables: []\n");
    expect((await status()).changes).toHaveLength(4);
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "First");
    expect((await status()).changes).toEqual([]);

    await write(USERS, request("List all users", "POST"));
    await unlink(path.join(dir, "collections/Team API/Old.yml"));
    await write("collections/Team API/Ü [new].yml", request("New"));
    await write("src/code.ts", "", repo);
    await write("notes.txt", "");
    expect((await status()).changes).toEqual([
      {
        path: USERS,
        status: "modified",
        kind: "request",
        name: "List all users",
        request: { method: "POST", kind: undefined },
      },
      {
        path: "collections/Team API/Old.yml",
        status: "deleted",
        kind: "request",
        name: "Old: one",
        request: { method: "DELETE", kind: undefined },
      },
      {
        path: "collections/Team API/Ü [new].yml",
        status: "added",
        kind: "request",
        name: "New",
        request: { method: "GET", kind: undefined },
      },
    ]);
  });
});

describe("/api/git/diff (#143)", () => {
  it("returns a changed file as committed and as it is", async () => {
    await write(USERS, "a: é\n");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "First");
    await write(USERS, "a: 2\n");
    const both = async (rel: string) => (await diff(rel)).json();
    expect(await both(USERS)).toEqual({ before: "a: é\n", after: "a: 2\n" });
    await unlink(path.join(dir, USERS));
    expect(await both(USERS)).toEqual({ before: "a: é\n", after: "" });
    await write("environments/New.yml", "name: N\n");
    expect(await both("environments/New.yml")).toEqual({
      before: "",
      after: "name: N\n",
    });
  });

  it("reads nothing but changed workspace files", async () => {
    await write("secret.txt", "s", repo);
    for (const rel of ["../../secret.txt", "secret.txt", "/etc/hosts", USERS])
      expect((await diff(rel)).status).toBe(404);
  });
});

describe("/api/git and links (#143)", () => {
  it("never reads what a link points to", async () => {
    await write("secret.txt", "info: {name: Leaked, type: http}\n", repo);
    await mkdir(path.join(dir, "collections/Team API"), { recursive: true });
    await symlink(path.join(repo, "secret.txt"), path.join(dir, USERS));
    expect((await status()).changes).toMatchObject([{ name: "List users" }]);
    const res = await diff(USERS);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("is a link");
  });
});

describe("/api/git commit (#143)", () => {
  it("commits the chosen files and leaves other staged work alone", async () => {
    await write(USERS, request("List users"));
    await write("collections/Team API/Gone.yml", request("Gone"));
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "First");
    await write(USERS, request("List users", "PUT"));
    await unlink(path.join(dir, "collections/Team API/Gone.yml"));
    await write("collections/Team API/[a]*.yml", request("Odd"));
    await write("environments/Local.yml", "name: Local\n");
    await write("src/code.ts", "", repo);
    git(repo, "add", "src/code.ts");

    const res = await commit(
      [USERS, "collections/Team API/Gone.yml", "collections/Team API/[a]*.yml"],
      "--amend\n\n# not a comment",
    );
    expect(res).toMatchObject({ status: 200 });
    expect(git(repo, "log", "-1", "--format=%B")).toBe(
      "--amend\n\n# not a comment",
    );
    expect(
      git(
        repo,
        "show",
        "--name-status",
        "--no-renames",
        "--format=",
        "HEAD",
      ).split("\n"),
    ).toEqual([
      "D\tapi/echoyard/collections/Team API/Gone.yml",
      "M\tapi/echoyard/collections/Team API/List users.yml",
      "A\tapi/echoyard/collections/Team API/[a]*.yml",
    ]);
    expect(git(repo, "diff", "--cached", "--name-only")).toBe("src/code.ts");
    expect((await status()).changes.map((c) => c.name)).toEqual(["Local"]);
  });

  it("commits a deletion that was already staged", async () => {
    await write(USERS, request("List users"));
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "First");
    git(repo, "rm", "-q", path.join(dir, USERS));
    await mkdir(dir, { recursive: true });
    expect(await commit([USERS])).toMatchObject({ status: 200 });
    expect((await status()).changes).toEqual([]);
  });

  it("refuses bad input and files that aren't changes", async () => {
    await write("src/code.ts", "", repo);
    for (const body of [
      "{",
      null,
      { action: "reset" },
      { action: "commit", message: " ", paths: [USERS] },
      { action: "commit", message: "m", paths: [] },
      { action: "commit", message: "m", paths: [1] },
    ])
      expect((await post(body)).status).toBe(400);
    for (const rel of [USERS, "../../src/code.ts", "."])
      expect((await commit([rel])).status).toBe(409);
  });

  it("shows a hook's own words when it refuses", async () => {
    const hook = path.join(repo, ".git", "hooks", "pre-commit");
    await writeFile(hook, "#!/bin/sh\necho 'No commits today' >&2\nexit 1\n");
    await chmod(hook, 0o755);
    await write(USERS, request("List users"));
    expect(await commit([USERS])).toMatchObject({
      status: 500,
      error: "No commits today",
    });
    expect((await status()).changes).toHaveLength(1);
  });
});

describe("/api/git pull and push (#143)", () => {
  /** Another clone of the same remote. */
  let other: string;
  beforeEach(async () => {
    const remote = path.join(base, "remote.git");
    git(base, "init", "-q", "--bare", "-b", "main", remote);
    git(repo, "remote", "add", "origin", remote);
    git(repo, "config", "pull.rebase", "false");
    await write(USERS, request("List users"));
    expect(await commit([USERS])).toMatchObject({ status: 200 });
    expect(await status()).toMatchObject({
      upstream: null,
      publishTo: "origin",
    });
    expect(await post({ action: "push" })).toMatchObject({ status: 200 });
    other = path.join(base, "other");
    git(base, "clone", "-q", remote, other);
    identify(other);
  });
  const theirs = (text: string) => {
    return write(`api/echoyard/${USERS}`, text, other).then(() => {
      git(other, "commit", "-qam", "Theirs");
      git(other, "push", "-q");
    });
  };

  it("publishes a branch, then pushes and pulls", async () => {
    expect(await status()).toMatchObject({
      upstream: "origin/main",
      publishTo: null,
      ahead: 0,
    });
    await theirs(request("Renamed"));
    expect(await post({ action: "pull" })).toMatchObject({ status: 200 });
    expect(await readFile(path.join(dir, USERS), "utf8")).toContain("Renamed");

    await write("environments/Local.yml", "name: Local\n");
    await commit(["environments/Local.yml"]);
    expect(await status()).toMatchObject({ ahead: 1, behind: 0 });
    expect(await post({ action: "push" })).toMatchObject({ status: 200 });
    expect(await status()).toMatchObject({ ahead: 0 });
  });

  it("reports a refused push and a conflict, and commits neither", async () => {
    await theirs(request("Theirs"));
    await write(USERS, request("Mine"));
    await commit([USERS]);
    const pushed = await post({ action: "push" });
    expect(pushed.status).toBe(500);
    expect(pushed.error).toContain("rejected");

    const pulled = await post({ action: "pull" });
    expect(pulled.status).toBe(500);
    expect(pulled.error).toContain("CONFLICT");
    expect((await status()).changes).toMatchObject([
      { path: USERS, status: "conflict", name: "List users" },
    ]);
    expect(await commit([USERS])).toMatchObject({ status: 500 });
  });
});

describe("parseStatus (#143)", () => {
  const one = (xy: string, file: string) =>
    `1 ${xy} N... 100644 100644 100644 a b ${file}`;

  it("tells what happened to each file", () => {
    const { files, untracked, ...rest } = parseStatus(
      [
        "# branch.oid (initial)",
        "# branch.head (detached)",
        one("AD", "gone"),
        one("A.", "staged new"),
        one(".A", "intended"),
        one("D.", "removed"),
        one("D.", "back"),
        one("MM", "both"),
        "? back",
        "? nested repo/",
        "",
      ].join("\0"),
    );
    expect(rest).toEqual({ branch: null, upstream: null, ahead: 0, behind: 0 });
    expect(Object.fromEntries(files)).toEqual({
      "staged new": "added",
      intended: "added",
      removed: "deleted",
      back: "modified",
      both: "modified",
    });
    expect([...untracked]).toEqual(["back"]);
  });
});

describe("describeFile (#143)", () => {
  it("names folders after their file, or their directory", () => {
    const folder = "collections/Shop/Cart/folder.yml";
    expect(describeFile(folder, "info: {name: My cart}")).toEqual({
      kind: "folder",
      name: "My cart",
    });
    expect(describeFile(folder, "[broken")).toEqual({
      kind: "folder",
      name: "Cart",
    });
    expect(
      describeFile("collections/Shop/opencollection.yml", undefined),
    ).toEqual({ kind: "collection", name: "Shop" });
  });

  it("calls anything else a file", () => {
    expect(describeFile("collections/Shop/README.md", "hi")).toEqual({
      kind: "file",
      name: "README.md",
    });
    expect(describeFile("collections/Shop/x.yml", "a: 1")).toEqual({
      kind: "file",
      name: "x.yml",
    });
  });
});
