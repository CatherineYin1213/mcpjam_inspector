import { defineConfig, devices } from "@playwright/test";

/**
 * Local coding-agent sessions against real agent CLIs (Claude Code and GitHub
 * Copilot). Each spec boots its own local harness server and skips unless its
 * opt-in env flag (`MCPJAM_E2E_CLAUDE_CODE=1` or `MCPJAM_E2E_COPILOT=1`) is set.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: /agent-sessions-(claude-code|copilot)\.spec\.ts/,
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
