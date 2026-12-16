import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end UAT suite for hanxu12/inspector's default COLING demo
 * configuration (Connect, Playground, Evaluate, Swarms).
 *
 * Each spec launches an isolated local `dev:worktree` instance (Vite dev +
 * Hono server, signed-out local mode) with isolated temp directories and a
 * local `mcp-check-fixture` streamable-HTTP MCP server.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: /coling-uat-.*\.spec\.ts/,
  globalSetup: "./e2e/fixtures/coling-uat-setup.ts",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 120_000,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report/coling-uat" }],
  ],
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],
});
