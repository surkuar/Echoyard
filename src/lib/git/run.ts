import { spawn } from "node:child_process";

/** Git refused or failed; the message is its own text. */
export class GitError extends Error {
  constructor(
    message: string,
    /** Set when the program couldn't be started, e.g. "ENOENT". */
    readonly code?: string,
  ) {
    super(message);
  }
}

interface Options {
  /** Written to the program's stdin. */
  input?: string;
  timeoutMs?: number;
  /** Ask for English messages, for text that is matched rather than shown. */
  english?: boolean;
}

/** These would point Git at another repository than the folder's own. */
const REPOSITORY_VARIABLES = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_PREFIX",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_NAMESPACE",
];

function environment(english?: boolean): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of REPOSITORY_VARIABLES) delete env[name];
  // Fail with a message instead of waiting for someone at a terminal.
  env.GIT_TERMINAL_PROMPT = "0";
  if (english) env.LC_ALL = "C";
  return env;
}

/**
 * Run the user's own `git` in `cwd`, without a shell. Paths are taken
 * literally, so a name such as `[a]*.yml` only means that file.
 */
export function runGit(
  cwd: string,
  args: string[],
  { input, timeoutMs = 30_000, english }: Options = {},
): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    // Its own session leaves ssh no terminal to ask for a passphrase on.
    const detached = process.platform !== "win32";
    const child = spawn("git", ["--literal-pathspecs", ...args], {
      cwd,
      env: environment(english),
      detached,
      windowsHide: true,
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        // The whole group, so ssh and hooks stop too.
        if (detached && child.pid) process.kill(-child.pid);
        else if (child.pid)
          // Windows has no groups: stop the process and everything it started.
          spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
            stdio: "ignore",
            windowsHide: true,
          }).on("error", () => child.kill());
        else child.kill();
      } catch {
        // It ended just now.
      }
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => err.push(d));
    // Git may exit without reading its input.
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? "");
    child.on("error", (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new GitError(e.message, e.code));
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      const stdout = Buffer.concat(out);
      const stderr = Buffer.concat(err).toString("utf8");
      if (status === 0) return resolve({ stdout, stderr });
      const text = [stderr, stdout.toString("utf8")]
        .map((s) => s.trim())
        .filter(Boolean)
        .join("\n");
      const late = `Git took longer than ${timeoutMs / 1000} seconds and was stopped.`;
      reject(
        new GitError(
          timedOut
            ? [late, text].filter(Boolean).join("\n")
            : text || `git ${args[0]} failed.`,
        ),
      );
    });
  });
}
