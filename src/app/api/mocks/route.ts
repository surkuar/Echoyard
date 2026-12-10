import { connection } from "next/server";
import { listMockServers } from "@/lib/mockStore";

/** List every mock server (with its routes). */
export async function GET() {
  // Always read the current list at request time, never at build time.
  await connection();
  return Response.json(await listMockServers());
}
