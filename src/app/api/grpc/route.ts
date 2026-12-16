import { callUnary } from "@/lib/grpc/call";
import type { GrpcCall } from "@/lib/grpc/types";
import { loadSettings } from "@/lib/settingsStore";

/** Make a unary gRPC call for the page (#98). */
export async function POST(request: Request) {
  const input = (await request.json().catch(() => null)) as GrpcCall | null;
  if (!input)
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  try {
    return Response.json(
      await callUnary(input, await loadSettings(), request.signal),
    );
  } catch (err) {
    return Response.json(
      { ok: false, error: (err as Error).message, timeMs: 0 },
      { status: 500 },
    );
  }
}
