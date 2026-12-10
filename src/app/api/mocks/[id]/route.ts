import { validateMockServer } from "@/lib/mock";
import {
  SlugTakenError,
  deleteMockServer,
  saveMockServer,
} from "@/lib/mockStore";

/** Create or replace one mock server. */
export async function PUT(
  request: Request,
  ctx: RouteContext<"/api/mocks/[id]">,
) {
  const { id } = await ctx.params;
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  let server;
  try {
    server = validateMockServer(input);
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
  if (server.id !== id)
    return Response.json(
      { error: "The id in the body doesn't match the URL." },
      { status: 400 },
    );
  try {
    return Response.json(await saveMockServer(server));
  } catch (err) {
    if (err instanceof SlugTakenError)
      return Response.json({ error: err.message }, { status: 409 });
    throw err;
  }
}

/** Delete one mock server. */
export async function DELETE(
  _request: Request,
  ctx: RouteContext<"/api/mocks/[id]">,
) {
  const { id } = await ctx.params;
  return (await deleteMockServer(id))
    ? new Response(null, { status: 204 })
    : Response.json({ error: "No such mock server." }, { status: 404 });
}
