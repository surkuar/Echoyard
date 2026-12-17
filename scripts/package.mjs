// Runs after `next build`: completes .next/standalone (the server the npm
// package and the Docker image run) and compiles the command-line runner to
// dist/cli.mjs. Neither keeps source maps, so the published code is only the
// compiled output.
import { cp, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
const standalone = path.join(root, ".next", "standalone");

// server.js serves .next/static from here; Next.js leaves the copy to us.
await cp(
  path.join(root, ".next", "static"),
  path.join(standalone, ".next", "static"),
  { recursive: true },
);

/** Delete *.map files, and .env copies, outside node_modules. */
async function strip(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") await strip(full);
    } else if (entry.name.endsWith(".map") || entry.name.startsWith(".env")) {
      await rm(full);
    }
  }
}
await strip(standalone);

// One file with every dependency inlined, so `echoyard run` needs nothing
// installed beyond Node.js.
await rm(path.join(root, "dist"), { recursive: true, force: true });
await build({
  entryPoints: [path.join(root, "src", "cli", "main.ts")],
  outfile: path.join(root, "dist", "cli.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  minify: true,
  legalComments: "none",
  tsconfig: path.join(root, "tsconfig.json"),
  // Some dependencies are CommonJS and call require() for Node built-ins.
  banner: {
    js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);',
  },
  logLevel: "warning",
});
