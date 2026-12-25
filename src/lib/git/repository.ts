import { constants } from "node:fs";
import { type FileHandle, lstat, open } from "node:fs/promises";
import path from "node:path";
import { exclusive } from "../workspace/files";
import {
  environmentFromContent,
  folderFromContent,
  isRequestDoc,
  readContent,
  requestFromContent,
} from "../workspace/format";
import { GitError, runGit } from "./run";
import type { ChangeStatus, GitChange, GitDiff, GitInfo } from "./types";

/**
 * Git for the workspace folder (#143), which may be a folder inside a larger
 * repository. Only `collections` and `environments` are ever listed or
 * committed, so the code next to them, staged or not, is left alone.
 */

const SCOPE = ["collections", "environments"];
const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Hooks and the network can be slow. */
const SLOW_MS = 120_000;

/** The change list no longer matches the folder. */
export class StaleError extends Error {}

export interface ParsedStatus {
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** By path from the repository's root. */
  files: Map<string, ChangeStatus>;
  /** Files Git doesn't know yet. */
  untracked: Set<string>;
}

/** Read `git status --porcelain=v2 --branch -z --no-renames`. */
export function parseStatus(text: string): ParsedStatus {
  const out: ParsedStatus = {
    branch: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    files: new Map(),
    untracked: new Set(),
  };
  /** What follows the first `n` space-separated fields. */
  const after = (line: string, n: number) => line.split(" ").slice(n).join(" ");
  for (const line of text.split("\0")) {
    if (line.startsWith("# branch.head ")) {
      const name = after(line, 2);
      out.branch = name === "(detached)" ? null : name;
    } else if (line.startsWith("# branch.upstream ")) {
      out.upstream = after(line, 2);
    } else if (line.startsWith("# branch.ab ")) {
      const [ahead, behind] = after(line, 2).split(" ");
      out.ahead = Math.abs(Number(ahead));
      out.behind = Math.abs(Number(behind));
    } else if (line.startsWith("1 ")) {
      const [index, tree] = line.split(" ")[1];
      // Staged as new, then deleted: nothing is left of it.
      if (index === "A" && tree === "D") continue;
      out.files.set(
        after(line, 8),
        tree === "D" || (index === "D" && tree === ".")
          ? "deleted"
          : index === "A" || tree === "A"
            ? "added"
            : "modified",
      );
    } else if (line.startsWith("u ")) {
      out.files.set(after(line, 10), "conflict");
    } else if (line.startsWith("? ")) {
      const file = after(line, 1);
      // Another repository inside this one.
      if (file.endsWith("/")) continue;
      out.untracked.add(file);
      // A staged deletion whose file is back is listed twice.
      out.files.set(file, out.files.has(file) ? "modified" : "added");
    }
  }
  return out;
}

/** The last committed text of files (paths from the repository's root). */
async function committed(
  dir: string,
  files: string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  // One name per line is all the command takes.
  const asked = files.filter((f) => !f.includes("\n"));
  if (!asked.length) return found;
  const { stdout } = await runGit(dir, ["cat-file", "--batch"], {
    input: asked.map((f) => `HEAD:${f}\n`).join(""),
  });
  let at = 0;
  for (const file of asked) {
    const end = stdout.indexOf("\n", at);
    if (end === -1) break;
    // "<id> blob <size>", or "<name> missing".
    const head = stdout.toString("utf8", at, end).match(/ blob (\d+)$/);
    at = end + 1;
    if (!head) continue;
    const size = Number(head[1]);
    found.set(file, stdout.toString("utf8", at, at + size));
    at += size + 1;
  }
  return found;
}

/** Open the file itself, not what a link points to; never wait on a pipe. */
const READ_FLAGS =
  constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** A file's text now; undefined if it's gone, a link or too big. */
async function current(dir: string, rel: string): Promise<string | undefined> {
  const full = path.join(/* turbopackIgnore: true */ dir, rel);
  let file: FileHandle | undefined;
  try {
    // Opened once, so what is checked is what is read.
    file = await open(full, READ_FLAGS);
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return undefined;
    // Windows has no O_NOFOLLOW.
    if ((await lstat(full)).isSymbolicLink()) return undefined;
    return await file.readFile("utf8");
  } catch {
    return undefined;
  } finally {
    await file?.close();
  }
}

/** What a file is in the app, from where it is and what it says. */
export function describeFile(
  rel: string,
  text: string | undefined,
): Pick<GitChange, "kind" | "name" | "request"> {
  const parts = rel.split("/");
  const file = parts[parts.length - 1];
  const stem = file.replace(/\.yml$/, "");
  const parent = parts[parts.length - 2] ?? "";
  const kind =
    stem === file
      ? "file"
      : parts[0] === "environments"
        ? "environment"
        : file === "opencollection.yml"
          ? "collection"
          : file === "folder.yml"
            ? "folder"
            : "request";
  const isFolder = kind === "collection" || kind === "folder";
  const fallback = { kind, name: isFolder ? parent : stem } as const;
  if (kind === "file" || text === undefined) return fallback;
  try {
    const content = readContent(text);
    if (kind === "environment")
      return { kind, name: environmentFromContent("", content, stem).name };
    if (isFolder)
      return { kind, name: folderFromContent("", content, parent).name };
    if (!isRequestDoc(content.doc)) return { kind: "file", name: file };
    const request = requestFromContent("", content, stem);
    return {
      kind,
      name: request.name,
      request: { method: request.method, kind: request.kind },
    };
  } catch {
    return fallback;
  }
}

interface Scan extends ParsedStatus {
  /** The workspace folder's path from the repository's root, "" or "a/b/". */
  prefix: string;
}

async function scan(dir: string, prefix: string): Promise<Scan> {
  const { stdout } = await runGit(dir, [
    // Looking mustn't get in the way of the user's own Git commands.
    "--no-optional-locks",
    "status",
    "--porcelain=v2",
    "--branch",
    "--untracked-files=all",
    "--no-renames",
    "-z",
    "--",
    ...SCOPE,
  ]);
  return { ...parseStatus(stdout.toString("utf8")), prefix };
}

async function findPrefix(dir: string): Promise<string> {
  const { stdout } = await runGit(dir, ["rev-parse", "--show-prefix"], {
    english: true,
  });
  return stdout.toString("utf8").replace(/\r?\n$/, "");
}

/** The remote a new branch goes to: origin, or the only one there is. */
async function publishRemote(dir: string): Promise<string | null> {
  const { stdout } = await runGit(dir, ["remote"]);
  const remotes = stdout.toString("utf8").split(/\r?\n/).filter(Boolean);
  if (remotes.includes("origin")) return "origin";
  return remotes.length === 1 ? remotes[0] : null;
}

const byPath = (a: GitChange, b: GitChange) =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

/** The branch and what changed since the last commit. */
export async function gitStatus(dir: string): Promise<GitInfo> {
  let prefix: string;
  try {
    prefix = await findPrefix(dir);
  } catch (err) {
    const { code, message } = err as GitError;
    // No Git, no folder yet, or no repository: nothing to show.
    if (code || /not a git repository/i.test(message))
      return { enabled: false };
    return { enabled: false, error: message };
  }
  const state = await scan(dir, prefix);
  const deleted = [...state.files].filter(([, s]) => s === "deleted");
  const [old, publishTo] = await Promise.all([
    committed(
      dir,
      deleted.map(([file]) => file),
    ),
    state.upstream || !state.branch ? null : publishRemote(dir),
  ]);
  const changes = await Promise.all(
    [...state.files].map(async ([file, status]): Promise<GitChange> => {
      const rel = file.slice(prefix.length);
      const text =
        status === "deleted" ? old.get(file) : await current(dir, rel);
      return { path: rel, status, ...describeFile(rel, text) };
    }),
  );
  return {
    enabled: true,
    branch: state.branch,
    upstream: state.upstream,
    ahead: state.ahead,
    behind: state.behind,
    publishTo,
    changes: changes.sort(byPath),
  };
}

/** A changed file's committed and current text. */
export async function gitDiff(dir: string, rel: string): Promise<GitDiff> {
  const state = await scan(dir, await findPrefix(dir));
  const file = state.prefix + rel;
  // Only listed files, so this can't be used to read others.
  const status = state.files.get(file);
  if (!status) throw new StaleError(`${rel} has no changes any more.`);
  const [old, now] = await Promise.all([
    committed(dir, [file]),
    status === "deleted" ? "" : current(dir, rel),
  ]);
  if (now === undefined)
    throw new GitError(`${rel} is a link or larger than 5 MB.`);
  return { before: old.get(file) ?? "", after: now };
}

const output = (r: { stdout: Buffer; stderr: string }) =>
  [r.stdout.toString("utf8").trim(), r.stderr.trim()]
    .filter(Boolean)
    .join("\n");

const PATHS_FROM_STDIN = ["--pathspec-from-file=-", "--pathspec-file-nul"];

/**
 * Commit the listed files as they are on disk. Anything else the user has
 * staged stays staged and out of the commit.
 */
export function gitCommit(
  dir: string,
  message: string,
  paths: string[],
): Promise<string> {
  // Not while Echoyard is halfway through writing the files.
  return exclusive(async () => {
    const state = await scan(dir, await findPrefix(dir));
    for (const rel of paths) {
      const status = state.files.get(state.prefix + rel);
      if (!status)
        throw new StaleError(`${rel} has no changes any more. Try again.`);
      if (status === "conflict")
        throw new GitError(`${rel} has a conflict. Resolve it first.`);
    }
    const fresh = paths.filter((p) => state.untracked.has(state.prefix + p));
    if (fresh.length)
      await runGit(dir, ["add", ...PATHS_FROM_STDIN], {
        input: fresh.join("\0"),
      });
    return output(
      await runGit(
        dir,
        ["commit", "--only", `--message=${message}`, ...PATHS_FROM_STDIN],
        { input: paths.join("\0"), timeoutMs: SLOW_MS },
      ),
    );
  });
}

/** Pull the way the user's Git is set up to (merge, rebase or neither). */
export const gitPull = (dir: string): Promise<string> =>
  exclusive(async () =>
    output(await runGit(dir, ["pull", "--no-edit"], { timeoutMs: SLOW_MS })),
  );

/** Push the branch; one without an upstream is published and gets one. */
export async function gitPush(dir: string): Promise<string> {
  const { branch, upstream } = await scan(dir, await findPrefix(dir));
  const remote = branch && !upstream ? await publishRemote(dir) : null;
  return output(
    await runGit(
      dir,
      remote ? ["push", "--set-upstream", remote, "HEAD"] : ["push"],
      { timeoutMs: SLOW_MS },
    ),
  );
}
