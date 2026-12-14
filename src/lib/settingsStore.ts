import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "./dataDir";
import {
  defaultSettings,
  type NetworkSettings,
  parseSettings,
} from "./networkSettings";

/**
 * Server-side storage for the network settings, in `<data dir>/settings.json`.
 * It holds the proxy password and certificate passphrases in plain text, so
 * it is written for the owner only.
 */

const settingsFile = () => path.join(dataDir(), "settings.json");

/**
 * The saved settings, read afresh so hand edits apply at once. A file that
 * can't be read is an error: ignoring it could bypass a required proxy.
 */
export async function loadSettings(): Promise<NetworkSettings> {
  const file = settingsFile();
  try {
    return parseSettings(JSON.parse(await readFile(file, "utf8")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT")
      return defaultSettings();
    throw new Error(
      `Couldn't read the network settings in ${file}: ${(err as Error).message}`,
    );
  }
}

export async function saveSettings(settings: NetworkSettings): Promise<void> {
  const file = settingsFile();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 });
  await rename(tmp, file);
}
