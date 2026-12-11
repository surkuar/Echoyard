import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Read a test fixture from __fixtures__. */
export const fixture = (name: string): string =>
  readFileSync(join(__dirname, name), "utf8");
