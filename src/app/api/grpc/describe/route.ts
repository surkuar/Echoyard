import { describeGrpc } from "@/lib/grpc/call";
import type { GrpcTarget } from "@/lib/grpc/types";
import { loadSettings } from "@/lib/settingsStore";

/** The services and methods of a .proto file or a reflecting server. */
export async function POST(request: Request) {
  const input = (await request.json().catch(() => null)) as GrpcTarget | null;
  if (!input)
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  try {
    const services = await describeGrpc(input, await loadSettings());
    return Response.json({ services });
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
}
