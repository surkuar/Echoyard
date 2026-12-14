import { connection } from "next/server";
import { readWorkspace, workspaceDir } from "@/lib/workspace/files";

/** A short answer to "did the files change?", asked every few seconds. */
export async function GET() {
  await connection();
  const dir = workspaceDir();
  if (!dir) return Response.json({ version: null });
  try {
    return Response.json({ version: (await readWorkspace(dir)).version });
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 500 });
  }
}
