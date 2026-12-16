import { openStream } from "@/lib/grpc/call";
import type { GrpcCall } from "@/lib/grpc/types";
import { loadSettings } from "@/lib/settingsStore";
import { RelayError } from "@/lib/socketRelay";

/**
 * Start a streaming gRPC call. As for /api/ws, the reply stays open with one
 * JSON event per line, and closing it cancels the call.
 */
export async function POST(request: Request) {
  const input = (await request.json().catch(() => null)) as GrpcCall | null;
  if (!input)
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  try {
    const events = await openStream(
      input,
      await loadSettings(),
      request.signal,
    );
    return new Response(events, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        // no-transform: compression would hold events back.
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    const status = err instanceof RelayError ? err.status : 500;
    return Response.json({ error: (err as Error).message }, { status });
  }
}
