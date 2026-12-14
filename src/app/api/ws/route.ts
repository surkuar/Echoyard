import { openSocket, RelayError } from "@/lib/socketRelay";
import type { SocketRequest } from "@/lib/socketTypes";
import { loadSettings } from "@/lib/settingsStore";

/**
 * Open a WebSocket for the page. The reply stays open, one JSON event per
 * line; closing it closes the socket. Like /api/proxy this connects wherever
 * it is told, so it is behind the same checks.
 */
export async function POST(request: Request) {
  let input: SocketRequest;
  try {
    input = (await request.json()) as SocketRequest;
  } catch {
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  try {
    const events = await openSocket(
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
