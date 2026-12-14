import path from "node:path";

/**
 * Where the server keeps its files: `.echoyard` in the working directory
 * unless ECHOYARD_DATA_DIR says otherwise.
 */
export const dataDir = (): string =>
  process.env.ECHOYARD_DATA_DIR || path.join(process.cwd(), ".echoyard");
