import { defineConfig, devices } from "@playwright/test";

/**
 * Local coding-agent sessions against a real agent CLI. The spec boots its
 * own harness server (e2e/fixtures/agent-sessions-harness.ts), so there is no
 * webServer here, and it is skipped unless MCPJAM_E2E_CLAUDE_CODE=1.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: /agent-sessions-claude-code\.spec\.ts/,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report/agent-sessions" }]],
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    viewport: { width: 560, height: 960 },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 560, height: 960 } } }],
});
