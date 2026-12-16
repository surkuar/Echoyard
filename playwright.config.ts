import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
export const ECHO_PORT = 4600;
export const SOCKET_PORT = 4601;
export const GRPC_PORT = 4602;
/** A second Echoyard that keeps its data in a workspace folder (#51). */
export const WORKSPACE_PORT = 3101;
export const WORKSPACE_DIR = "test-results/workspace";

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
      command: `node e2e/grpc-server.mjs ${GRPC_PORT}`,
      port: GRPC_PORT,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `node e2e/socket-server.mjs ${SOCKET_PORT}`,
      port: SOCKET_PORT,
      reuseExistingServer: !process.env.CI,
    },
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
    {
      command: `npm run start -- -p ${WORKSPACE_PORT}`,
      port: WORKSPACE_PORT,
      env: {
        ECHOYARD_DATA_DIR: "test-results/data",
        ECHOYARD_WORKSPACE_DIR: WORKSPACE_DIR,
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
