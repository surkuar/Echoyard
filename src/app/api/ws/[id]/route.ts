import { closeSocket, RelayError, sendMessage } from "@/lib/socketRelay";

type Context = { params: Promise<{ id: string }> };

/** Send a text message on an open connection. */
export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  const input = (await request.json().catch(() => null)) as {
    data?: unknown;
  } | null;
  if (typeof input?.data !== "string")
    return Response.json({ error: "Expected {data}." }, { status: 400 });
  try {
    sendMessage(id, input.data);
  } catch (err) {
    const status = err instanceof RelayError ? err.status : 500;
    return Response.json({ error: (err as Error).message }, { status });
  }
  return new Response(null, { status: 204 });
}

export async function DELETE(_request: Request, { params }: Context) {
  closeSocket((await params).id);
  return new Response(null, { status: 204 });
}
