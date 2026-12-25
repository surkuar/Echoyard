import { connection } from "next/server";
import {
  gitCommit,
  gitPull,
  gitPush,
  gitStatus,
  StaleError,
} from "@/lib/git/repository";
import type { GitAction } from "@/lib/git/types";
import { workspaceDir } from "@/lib/workspace/files";

const fail = (err: unknown, status: number) =>
  Response.json({ error: (err as Error).message }, { status });

/** The workspace folder's branch and changes, if it is in a repository. */
export async function GET() {
  await connection();
  const dir = workspaceDir();
  if (!dir) return Response.json({ enabled: false });
  try {
    return Response.json(await gitStatus(dir));
  } catch (err) {
    return fail(err, 500);
  }
}

function parseAction(input: unknown): GitAction {
  const { action, message, paths } = (input ?? {}) as Record<string, unknown>;
  if (action === "pull" || action === "push") return { action };
  if (action !== "commit")
    throw new Error("Expected an action: commit, pull or push.");
  if (typeof message !== "string" || !message.trim())
    throw new Error("Write a commit message.");
  if (
    !Array.isArray(paths) ||
    !paths.length ||
    !paths.every((p) => typeof p === "string" && p !== "")
  )
    throw new Error("Choose at least one change to commit.");
  return { action, message, paths };
}

/** Commit, pull or push. Git's own text comes back either way. */
export async function POST(request: Request) {
  const dir = workspaceDir();
  if (!dir) return fail(new Error("No workspace folder is set."), 404);
  let input: GitAction;
  try {
    input = parseAction(await request.json());
  } catch (err) {
    return fail(err, 400);
  }
  try {
    const output =
      input.action === "commit"
        ? await gitCommit(dir, input.message, input.paths)
        : input.action === "pull"
          ? await gitPull(dir)
          : await gitPush(dir);
    return Response.json({ output });
  } catch (err) {
    return fail(err, err instanceof StaleError ? 409 : 500);
  }
}
