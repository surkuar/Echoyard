import { gitDiff, StaleError } from "@/lib/git/repository";
import { workspaceDir } from "@/lib/workspace/files";

/** One changed file's committed and current text: ?path=collections/... */
export async function GET(request: Request) {
  const dir = workspaceDir();
  const path = new URL(request.url).searchParams.get("path");
  if (!dir || !path)
    return Response.json({ error: "Not found." }, { status: 404 });
  try {
    return Response.json(await gitDiff(dir, path));
  } catch (err) {
    return Response.json(
      { error: (err as Error).message },
      { status: err instanceof StaleError ? 404 : 500 },
    );
  }
}
