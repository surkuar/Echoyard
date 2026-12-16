import { finishStream, sendStreamMessage } from "@/lib/grpc/call";
import { RelayError } from "@/lib/socketRelay";

type Context = { params: Promise<{ id: string }> };

/** Send a message on an open call, or with {end: true} finish sending. */
export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  const input = (await request.json().catch(() => null)) as {
    data?: unknown;
    end?: unknown;
  } | null;
  try {
    if (input?.end === true) finishStream(id);
    else if (typeof input?.data === "string") sendStreamMessage(id, input.data);
    else
      return Response.json(
        { error: "Expected {data} or {end}." },
        { status: 400 },
      );
  } catch (err) {
    const status = err instanceof RelayError ? err.status : 500;
    return Response.json({ error: (err as Error).message }, { status });
  }
  return new Response(null, { status: 204 });
}
