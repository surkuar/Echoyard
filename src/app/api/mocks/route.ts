import { listMockServers } from "@/lib/mockStore";

export const dynamic = "force-dynamic";

/** List every mock server (with its routes). */
export async function GET() {
  return Response.json(await listMockServers());
}
