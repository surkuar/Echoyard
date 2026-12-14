#!/usr/bin/env node
// The command-line runner. tsx loads the TypeScript the app is written in.
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";

const { main } = await tsImport("../src/cli/main.ts", {
  parentURL: import.meta.url,
  // For the "@/" imports, wherever the command is run from.
  tsconfig: fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
});
process.exitCode = await main(process.argv.slice(2), {
  out: (text) => console.log(text),
  err: (text) => console.error(text),
});
