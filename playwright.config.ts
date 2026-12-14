import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
export const ECHO_PORT = 4600;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      // Local echo server so tests never depend on the public internet.
      command: `node e2e/echo-server.mjs ${ECHO_PORT}`,
      port: ECHO_PORT,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `npm run start -- -p ${PORT}`,
      port: PORT,
      // Keep what tests save (mocks, settings) away from your own.
      env: { ECHOYARD_DATA_DIR: "test-results/data" },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
