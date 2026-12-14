import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Its CommonJS build would load a second copy of `graphql`, which
      // refuses types made by the first. The app is bundled from this one.
      "graphql-language-service": fileURLToPath(
        new URL(
          "./node_modules/graphql-language-service/esm/index.js",
          import.meta.url,
        ),
      ),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    server: { deps: { inline: [/graphql-language-service/] } },
    coverage: {
      provider: "v8",
      include: ["src/lib/**", "src/app/api/**", "src/cli/**"],
      exclude: ["**/*.test.ts", "**/__fixtures__/**", "src/lib/types.ts"],
      reporter: ["text", "lcov"],
      thresholds: { lines: 80, functions: 80, branches: 75, statements: 80 },
    },
  },
});
