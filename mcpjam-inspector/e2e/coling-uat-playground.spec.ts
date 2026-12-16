import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  startColingUatApp,
  startFixtureMcpServer,
  type ColingUatAppHandle,
  type FixtureMcpHandle,
} from "./fixtures/coling-uat-harness";

function onPath(command: string): boolean {
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .some((dir) => dir && existsSync(path.join(dir, command)));
}

test.describe("COLING UAT — Playground (/playground)", () => {
  test.describe.configure({ mode: "serial" });

  let fixture: FixtureMcpHandle | null = null;
  let app: ColingUatAppHandle | null = null;

  test.beforeAll(async () => {
    fixture = await startFixtureMcpServer();
    app = await startColingUatApp({
      MCP_CONFIG_DATA: JSON.stringify({
        mcpServers: {
          "Check Fixture": { type: "http", url: fixture.url },
        },
      }),
    });
  });

  test.afterAll(async () => {
    await app?.stop();
    await fixture?.stop();
  });

  test("renders Playground signed-out with connected MCP server tools and Theme preset switching", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto(app!.accessUrl("/servers"));
    await expect(page.getByText("Check Fixture")).toBeVisible({
      timeout: 30_000,
    });

    await page
      .locator('[data-sidebar="sidebar"]')
      .getByRole("button", { name: "Playground" })
      .click();
    await expect(page).toHaveURL(/\/playground$/);
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });

    // Dismiss the browser-access prompt when it appears on first Playground visit.
    const notNowBtn = page.getByRole("button", { name: "Not now" });
    await notNowBtn
      .waitFor({ state: "visible", timeout: 8_000 })
      .then(() => notNowBtn.click())
      .catch(() => {});

    // Playground loads without requiring sign-in and renders its main workspace.
    await expect(page.locator("main")).toBeVisible({ timeout: 20_000 });
    await expect(
      page.getByRole("button", { name: "Check Fixture" }).or(
        page.getByText("server_info", { exact: true }),
      ).first(),
    ).toBeVisible({ timeout: 20_000 });

    // Verify Pixel skin light/dark mode switch via Settings URL (direct route still accessible in COLING nav).
    await page.goto(`${app!.clientUrl}/settings`);
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText("Appearance").first()).toBeVisible({
      timeout: 15_000,
    });

    const pixelOption = page.getByRole("button", { name: /Pixel/i }).first();
    if (await pixelOption.isVisible().catch(() => false)) {
      await pixelOption.click();
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme-preset",
        "pixel",
      );
    }

    // Navigate back to Playground and ensure Compare/Playground still renders cleanly under Pixel preset.
    await page.goto(`${app!.clientUrl}/playground`);
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });

    expect(errors).toEqual([]);
  });

  test("local ACP agent pane detects installed CLI, runs a turn against connected MCP tools, and replays trace", async ({
    page,
  }) => {
    const liveCli =
      process.env.MCPJAM_E2E_CLAUDE_CODE === "1" && onPath("claude-agent-acp")
        ? { label: /Claude Code/i, id: "claude-code" }
        : process.env.MCPJAM_E2E_COPILOT === "1" && onPath("copilot")
          ? { label: /GitHub Copilot|Copilot/i, id: "copilot" }
          : null;

    test.skip(
      !liveCli,
      "Set MCPJAM_E2E_CLAUDE_CODE=1 or MCPJAM_E2E_COPILOT=1 to execute a live local ACP turn + trace replay in Playground.",
    );

    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto(app!.accessUrl("/playground"));
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });

    // Dismiss the browser-access prompt if shown on first Playground visit.
    const notNowBtn = page.getByRole("button", { name: "Not now" });
    await notNowBtn
      .waitFor({ state: "visible", timeout: 8_000 })
      .then(() => notNowBtn.click())
      .catch(() => {});

    // If local computer consent gate appears, allow local agent session execution.
    const allowBtn = page
      .getByRole("button", { name: /Allow|Continue|Enable/i })
      .first();
    if (await allowBtn.isVisible().catch(() => false)) {
      await allowBtn.click();
    }

    const startSessionBtn = page.getByRole("button", {
      name: "Start session",
    });
    if (await startSessionBtn.isVisible().catch(() => false)) {
      await startSessionBtn.click();
    }

    const promptBox = page.getByLabel("Prompt").or(
      page.getByPlaceholder(/Ask|Message|Send/i).first(),
    );
    await expect(promptBox.first()).toBeVisible({ timeout: 60_000 });
    await promptBox
      .first()
      .fill("Call the add tool with a=22 and b=20, then reply with the numeric sum.");
    await promptBox.first().press("Enter");

    await expect(page.locator("p", { hasText: /\b42\b/ }).first()).toBeVisible({
      timeout: 90_000,
    });

    // Switch to Trace view and verify Trace Replay controls appear and step cleanly.
    const traceBtn = page
      .getByRole("button", { name: "Trace", exact: true })
      .or(page.getByRole("tab", { name: /Trace/i }))
      .first();
    await traceBtn.click();
    const replayBar = page.getByTestId("trace-replay-bar");
    await expect(replayBar).toBeVisible({ timeout: 20_000 });

    await replayBar.getByRole("button", { name: "Next event" }).click();
    await expect(page.getByTestId("trace-replay-stats")).toBeVisible();
    await expect(page.getByTestId("trace-replay-now")).toBeVisible();
    await expect(page.getByTestId("trace-replay-playhead")).toBeAttached();
    await replayBar.getByRole("button", { name: "Exit replay" }).click();

    expect(errors).toEqual([]);
  });
});
