import { connection } from "next/server";
import { parseSettings, publicSettings } from "@/lib/networkSettings";
import { loadSettings, saveSettings } from "@/lib/settingsStore";

const fail = (err: unknown, status: number) =>
  Response.json({ error: (err as Error).message }, { status });

/** The network settings, without passwords or passphrases. */
export async function GET() {
  // Always read the current file at request time, never at build time.
  await connection();
  try {
    return Response.json(publicSettings(await loadSettings()));
  } catch (err) {
    return fail(err, 500);
  }
}

export async function PUT(request: Request) {
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  // A damaged file can still be replaced; its secrets are lost either way.
  const previous = await loadSettings().catch(() => undefined);
  let settings;
  try {
    settings = parseSettings(input, previous);
  } catch (err) {
    return fail(err, 400);
  }
  try {
    await saveSettings(settings);
  } catch (err) {
    return fail(err, 500);
  }
  return Response.json(publicSettings(settings));
}
