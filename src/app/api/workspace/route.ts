import { connection } from "next/server";
import { parseBackup } from "@/lib/formats/backup";
import {
  readWorkspace,
  type WorkspaceData,
  workspaceDir,
  writeWorkspace,
} from "@/lib/workspace/files";

const fail = (error: string, status: number) =>
  Response.json({ error }, { status });

/** The workspace folder's collections and environments, if one is set. */
export async function GET() {
  // Always read the files at request time, never at build time.
  await connection();
  const dir = workspaceDir();
  if (!dir) return Response.json({ enabled: false });
  try {
    return Response.json({
      enabled: true,
      dir,
      ...(await readWorkspace(dir)),
    });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}

/** The same checks a restored backup gets; anything odd refuses the lot. */
function parseData(input: {
  collections?: unknown;
  environments?: unknown;
}): WorkspaceData {
  if (!Array.isArray(input.collections) || !Array.isArray(input.environments))
    throw new Error("Expected collections and environments.");
  const { backup, warnings } = parseBackup({
    app: "echoyard",
    kind: "backup",
    version: 1,
    data: {
      collections: input.collections,
      environments: input.environments,
      history: [],
      mockServers: [],
    },
  });
  if (warnings.length) throw new Error(warnings.join(" "));
  const { collections, environments } = backup.data;
  return { collections, environments };
}

/**
 * Make the folder match what was sent. Answers 409 when the files changed
 * since `baseVersion`, so a `git pull` is never overwritten.
 */
export async function PUT(request: Request) {
  const dir = workspaceDir();
  if (!dir) return fail("No workspace folder is set.", 404);
  let data: WorkspaceData;
  let baseVersion: string;
  try {
    const input = (await request.json()) as Record<string, unknown>;
    if (typeof input?.baseVersion !== "string")
      throw new Error("Expected a baseVersion.");
    baseVersion = input.baseVersion;
    data = parseData(input);
  } catch (err) {
    return fail((err as Error).message, 400);
  }
  try {
    const saved = await writeWorkspace(dir, data, baseVersion);
    return saved
      ? Response.json(saved)
      : fail("The files changed on disk since they were read.", 409);
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
