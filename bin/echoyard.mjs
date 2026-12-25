#!/usr/bin/env node
// `echoyard` (or `echoyard start`) serves the app; `echoyard run` is the
// command-line collection runner, and `echoyard sync` updates collections from
// their OpenAPI specs.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("..", import.meta.url));
const { version } = JSON.parse(
  readFileSync(path.join(root, "package.json"), "utf8"),
);

const HELP = `Echoyard ${version}

Usage:
  echoyard [start] [options]   Serve the app (default http://localhost:3000)
  echoyard run <collection>    Run a collection's requests and assertions
                               (echoyard run --help lists its options)
  echoyard sync <workspace>    Update collections from their OpenAPI specs
                               (echoyard sync --help lists its options)

Options for start:
  -p, --port <n>    Port to listen on (default: PORT or 3000)
  -H, --host <ip>   Address to listen on (default 127.0.0.1, this machine only)
  -h, --help        Show this help
  -v, --version     Show the version

Mock servers and settings are kept in ./.echoyard (ECHOYARD_DATA_DIR changes
it). Answering a host name other than localhost needs ECHOYARD_ALLOWED_HOSTS.`;

/** The compiled runner, or the TypeScript source in a checkout without a build. */
async function runner() {
  const built = path.join(root, "dist", "cli.mjs");
  if (existsSync(built)) return import(pathToFileURL(built).href);
  const { tsImport } = await import("tsx/esm/api");
  return tsImport("../src/cli/main.ts", {
    parentURL: import.meta.url,
    // For the "@/" imports, wherever the command is run from.
    tsconfig: path.join(root, "tsconfig.json"),
  });
}

async function start(args) {
  const { values } = parseArgs({
    args,
    options: {
      port: { type: "string", short: "p" },
      host: { type: "string", short: "H" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return void console.log(HELP);

  const server = path.join(root, ".next", "standalone", "server.js");
  if (!existsSync(server)) {
    console.error("Echoyard isn't built yet. Run `npm run build` first.");
    return void (process.exitCode = 2);
  }
  const port = values.port ?? process.env.PORT ?? "3000";
  if (!/^\d+$/.test(port) || Number(port) > 65535) {
    console.error(`--port needs a port number, not "${port}".`);
    return void (process.exitCode = 2);
  }
  process.env.PORT = port;
  // Not HOSTNAME from the environment: shells and containers set it to the
  // machine's name. Only --host opens the server to other machines.
  process.env.HOSTNAME = values.host ?? "127.0.0.1";

  // server.js moves into its own folder. Stay in this one, so .echoyard and
  // relative paths (workspace, certificates, .proto files) mean what they
  // mean with `npm start`.
  const chdir = process.chdir;
  process.chdir = () => {};
  try {
    await import(pathToFileURL(server).href);
  } finally {
    process.chdir = chdir;
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command === "run" || command === "sync") {
  const { main } = await runner();
  process.exitCode = await main(process.argv.slice(2), {
    out: (text) => console.log(text),
    err: (text) => console.error(text),
  });
} else if (command === "-h" || command === "--help" || command === "help") {
  console.log(HELP);
} else if (command === "-v" || command === "--version") {
  console.log(version);
} else if (command === "start") {
  await start(rest);
} else if (command === undefined || command.startsWith("-")) {
  await start(process.argv.slice(2));
} else {
  console.error(`Unknown command "${command}".\n\n${HELP}`);
  process.exitCode = 2;
}
