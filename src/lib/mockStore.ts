import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { validateMockServer } from "./mock";
import type { MockServer } from "./types";

/**
 * Server-side storage for mock servers. They live on the server (not in the
 * browser's localStorage) so any HTTP client can call them, and survive
 * restarts in `<data dir>/mocks.json`. The data dir is `.echoyard` in the
 * working directory unless ECHOYARD_DATA_DIR says otherwise.
 */

interface Cache {
  file: string;
  servers: MockServer[] | null;
  /** Writes are queued so they never interleave. */
  queue: Promise<void>;
}

const KEY = Symbol.for("echoyard.mockStore");
const g = globalThis as unknown as { [KEY]?: Cache };

function dataFile(): string {
  const dir =
    process.env.ECHOYARD_DATA_DIR || path.join(process.cwd(), ".echoyard");
  return path.join(dir, "mocks.json");
}

function cache(): Cache {
  const file = dataFile();
  // Survive hot reloads, but start over if the data dir changed (tests).
  if (!g[KEY] || g[KEY].file !== file)
    g[KEY] = { file, servers: null, queue: Promise.resolve() };
  return g[KEY];
}

async function load(c: Cache): Promise<MockServer[]> {
  if (c.servers) return c.servers;
  try {
    const raw = JSON.parse(await readFile(c.file, "utf8")) as unknown;
    const list = Array.isArray(raw) ? raw : [];
    const servers: MockServer[] = [];
    for (const item of list) {
      try {
        servers.push(validateMockServer(item));
      } catch {
        // Skip entries that no longer validate rather than losing them all.
      }
    }
    c.servers = servers;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    c.servers = [];
  }
  return c.servers;
}

async function persist(c: Cache, servers: MockServer[]): Promise<void> {
  c.servers = servers;
  const write = async () => {
    await mkdir(path.dirname(c.file), { recursive: true });
    const tmp = `${c.file}.tmp`;
    await writeFile(tmp, JSON.stringify(servers, null, 2));
    await rename(tmp, c.file);
  };
  c.queue = c.queue.then(write, write);
  await c.queue;
}

export async function listMockServers(): Promise<MockServer[]> {
  return load(cache());
}

export async function getMockServerBySlug(
  slug: string,
): Promise<MockServer | undefined> {
  return (await load(cache())).find((s) => s.slug === slug);
}

export class SlugTakenError extends Error {}

/** Create or replace a server (matched by id). Throws if its slug is taken. */
export async function saveMockServer(server: MockServer): Promise<MockServer> {
  const c = cache();
  const servers = await load(c);
  if (servers.some((s) => s.slug === server.slug && s.id !== server.id))
    throw new SlugTakenError(
      `Another mock server already uses the URL name "${server.slug}".`,
    );
  const i = servers.findIndex((s) => s.id === server.id);
  const next =
    i === -1
      ? [...servers, server]
      : servers.map((s, j) => (j === i ? server : s));
  await persist(c, next);
  return server;
}

/** Remove a server. Returns false if there was none with that id. */
export async function deleteMockServer(id: string): Promise<boolean> {
  const c = cache();
  const servers = await load(c);
  if (!servers.some((s) => s.id === id)) return false;
  await persist(
    c,
    servers.filter((s) => s.id !== id),
  );
  return true;
}
