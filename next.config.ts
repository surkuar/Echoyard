import type { NextConfig } from "next";
import { version } from "./package.json";

const nextConfig: NextConfig = {
  // A self-contained server (.next/standalone) for the npm package and the
  // Docker image. scripts/package.mjs adds the static files to it.
  output: "standalone",
  // Inlined into the client bundle at build time and shown next to the app name.
  env: { NEXT_PUBLIC_APP_VERSION: version },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
