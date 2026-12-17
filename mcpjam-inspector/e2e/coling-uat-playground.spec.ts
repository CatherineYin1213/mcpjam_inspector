import { expect, test, type Page } from "@playwright/test";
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

async function dismissBrowserPrompt(page: Page) {
  await page.addLocatorHandler(
    page.getByRole("dialog", { name: "Let agents use your browser?" }),
    async (dialog) => {
      await dialog.getByRole("button", { name: "Not now" }).click();
    },
  );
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

    await dismissBrowserPrompt(page);

    // Playground loads without requiring sign-in and renders its main workspace.
    await expect(page.locator("main")).toBeVisible({ timeout: 20_000 });
    await expect(
      page.getByRole("button", { name: "Check Fixture" }).or(
        page.getByText("server_info", { exact: true }),
      ).first(),
    ).toBeVisible({ timeout: 20_000 });

    await page.goto(`${app!.clientUrl}/settings`);
    await page.getByRole("button", { name: "Appearance", exact: true }).click();

    // The native radio is visually hidden. Click its visible label.
    await page.getByText("Pixel", { exact: true }).click();
    await expect(page.getByRole("radio", { name: "Pixel" })).toBeChecked();
    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-theme-preset", "pixel");

    await page.goto(`${app!.clientUrl}/playground`);
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });
    await expect(html).toHaveAttribute("data-theme-preset", "pixel");

    expect(errors).toEqual([]);
  });

  test("local ACP agent pane detects installed CLI, runs a turn against connected MCP tools, and replays trace", async ({
    page,
  }) => {
    const liveCli =
      process.env.MCPJAM_E2E_COPILOT === "1"
        ? { label: "Copilot", command: "copilot" }
        : process.env.MCPJAM_E2E_CLAUDE_CODE === "1"
          ? { label: "Claude Code", command: "claude-agent-acp" }
          : null;
    if (!liveCli) {
      test.skip(true, "Set MCPJAM_E2E_CLAUDE_CODE=1 or MCPJAM_E2E_COPILOT=1.");
      return;
    }
    test.skip(!onPath(liveCli.command), `Missing ${liveCli.command} on PATH`);
    test.setTimeout(180_000);

    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto(app!.accessUrl("/playground"));
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });

    await dismissBrowserPrompt(page);
    // Compare switches from columns to tabs when the selected clients do not fit.
    const pane = page.getByRole("region", { name: `${liveCli.label} session` });
    const target = { name: liveCli.label, exact: true };
    const tab = page.getByRole("tablist", { name: "Clients" }).getByRole("tab", target);
    await tab.or(pane.getByRole("heading", target)).first().click();
    const tools = page.getByRole("region", { name: `${liveCli.label} tools` });
    const checkAttachedServer = async () => {
      const select = page.getByRole("combobox", { name: "Pane", exact: true });
      if (await select.isVisible()) {
        await select.click();
        const option = page
          .getByRole("option")
          .filter({ hasText: liveCli.label });
        await expect(option).toContainText("1 server");
        await option.click();
      }
      await expect(tools).toContainText("Attached MCP servers (1)");
      await expect(
        tools.getByText("Check_Fixture", { exact: true }),
      ).toBeVisible();
    };
    await checkAttachedServer();
    const prompt = page.getByRole("textbox", { name: /^Ask something/ });
    await prompt.fill(
      "Call the add tool with a=22 and b=20, then reply with the numeric sum.",
    );
    const send = page.getByRole("button", {
      name: `Send to ${liveCli.label}`,
      exact: true,
    });
    const firstCall = fixture!.toolCalls.length;
    await send.click();

    await expect
      .poll(() => fixture!.toolCalls.slice(firstCall), { timeout: 90_000 })
      .toContainEqual(
        expect.objectContaining({
          name: "add",
          arguments: { a: 22, b: 20 },
        }),
      );
    await expect(
      pane.locator("p:visible", { hasText: /\b42\b/ }).first(),
    ).toBeVisible({ timeout: 60_000 });

    // Switch to Trace view and verify Trace Replay controls appear and step cleanly.
    const traceBtn = page
      .getByRole("button", { name: "Trace", exact: true })
      .or(page.getByRole("tab", { name: /Trace/i }))
      .first();
    await traceBtn.click();
    const sharedBar = page.getByTestId("compare-replay-bar");
    const replayBar = sharedBar.or(pane.getByTestId("trace-replay-bar"));
    await expect(replayBar).toBeVisible({ timeout: 20_000 });

    await replayBar.getByRole("button", { name: "Next event" }).click();
    if (await sharedBar.isVisible()) {
      await expect(sharedBar.getByTestId("compare-replay-time")).toBeVisible();
      await expect(pane.getByTestId("compare-trace-card")).toBeVisible();
      await expect(
        pane.getByTestId("compare-trace-playhead").first(),
      ).toBeAttached();
    } else {
      await expect(pane.getByTestId("trace-replay-stats")).toBeVisible();
      await expect(pane.getByTestId("trace-replay-now")).toBeVisible();
      await expect(pane.getByTestId("trace-replay-playhead")).toBeAttached();
      await replayBar.getByRole("button", { name: "Exit replay" }).click();
    }

    // Changing Inspector connections affects the next ACP session only.
    const sidebar = page.locator('[data-sidebar="sidebar"]');
    await sidebar.getByRole("button", { name: /^(Connect|Servers)$/ }).click();
    await page.getByRole("switch").uncheck();
    await expect(page.getByText("Disconnected", { exact: true })).toBeVisible();
    await sidebar.getByRole("button", { name: "Playground" }).click();
    await tab.or(pane.getByRole("heading", target)).first().click();
    await checkAttachedServer();
    await expect(tools).toContainText("Start a new session");

    expect(errors).toEqual([]);
  });
});
