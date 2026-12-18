/**
 * Local GitHub Copilot (`copilot --acp`) in the Playground, end to end:
 * real Chromium UI (`ClientSelector`, `ComparePaneSelect`, `LocalAgentToolsPane`,
 * `LocalAgentPane`, `LocalAgentSettings`, Chat / Trace / Raw), real WebSocket
 * gateway and SQLite store, real `mcp-check-fixture` MCP server, and the
 * user's real `copilot --acp` CLI login.
 *
 * Opt-in because it makes real Copilot CLI calls:
 *   MCPJAM_E2E_COPILOT=1 npm run test:e2e:agent-sessions -w @mcpjam/inspector -- e2e/agent-sessions-copilot.spec.ts
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const UI_PORT = Number(process.env.MCPJAM_E2E_COPILOT_PORT ?? 6392);
const MCP_PORT = Number(process.env.MCPJAM_E2E_COPILOT_MCP_PORT ?? 6393);
const MCP_URL = `http://127.0.0.1:${MCP_PORT}/mcp`;

function onPath(command: string): boolean {
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .some((dir) => dir && existsSync(path.join(dir, command)));
}

test.skip(
  process.env.MCPJAM_E2E_COPILOT !== "1" || !onPath("copilot"),
  "Set MCPJAM_E2E_COPILOT=1 with copilot on PATH to run against real GitHub Copilot CLI.",
);
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 900 } });

let scratch: string;
let mcpServer: ChildProcess | null = null;
let playground: ChildProcess | null = null;

function waitForOutput(
  child: ChildProcess,
  marker: RegExp,
  label: string,
  timeoutMs = 90_000,
): Promise<void> {
  let output = "";
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} did not start:\n${output}`)),
      timeoutMs,
    );
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      if (marker.test(output)) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`${label} exited with ${code}:\n${output}`));
    });
  });
}

async function stopChild(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) =>
    child.once("exit", () => resolve()),
  );
  child.kill("SIGTERM");
  await exited;
}

async function clickAllowIfPrompted(
  pane: Locator,
  page: Page,
  windowMs = 1_200,
): Promise<number> {
  let clicks = 0;
  const deadline = Date.now() + windowMs;
  while (Date.now() < deadline) {
    const allowButton = pane
      .getByRole("button")
      .filter({ hasText: /^Allow/i })
      .first();
    if (await allowButton.isVisible().catch(() => false)) {
      await allowButton.click();
      clicks += 1;
      await page.waitForTimeout(400);
    } else {
      await page.waitForTimeout(250);
    }
  }
  return clicks;
}

test.beforeAll(async () => {
  scratch = realpathSync(
    mkdtempSync(path.join(tmpdir(), "mcpjam-copilot-e2e-")),
  );
  const dbPath = path.join(scratch, "sessions.sqlite");
  const fixtureDir = path.join(
    packageRoot,
    "test-servers",
    "mcp-check-fixture",
  );
  const tsxBin = path.join(packageRoot, "..", "node_modules", ".bin", "tsx");

  mcpServer = spawn(process.execPath, ["dist/server.js"], {
    cwd: fixtureDir,
    env: { ...process.env, PORT: String(MCP_PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await waitForOutput(mcpServer, /listening|running|mcp/i, "mcp-check-fixture");

  playground = spawn(
    tsxBin,
    ["--tsconfig", "server/tsconfig.json", "scripts/dev-local-copilot.mts"],
    {
      cwd: packageRoot,
      env: {
        ...process.env,
        LOCAL_COPILOT_PORT: String(UI_PORT),
        LOCAL_COPILOT_DB_PATH: dbPath,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  await waitForOutput(
    playground,
    /Local GitHub Copilot Playground ready:/,
    "local-copilot-playground",
  );
});

test.afterAll(async () => {
  await stopChild(playground);
  await stopChild(mcpServer);
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

test("runs Copilot Playground E2E: model/mode switches, MCP tool call, Trace/Raw, saved sessions & reload", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);

  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const projectId = `copilot-e2e-${Date.now()}`;
  const url = `http://127.0.0.1:${UI_PORT}/?project=${projectId}&mcpUrl=${encodeURIComponent(MCP_URL)}`;
  await page.goto(url, { waitUntil: "networkidle" });

  await expect(page.getByTestId("toggle-fixture-mcp")).toBeChecked();

  // Select Copilot · This machine from ClientSelector, then Connect and Start.
  await page.getByTestId("client-selector-trigger").click();
  await page.getByTestId("client-row-local-copilot").click();
  await page.keyboard.press("Escape");

  const copilotPane = page.getByRole("region", { name: "Copilot session" });
  await expect(copilotPane).toBeVisible({ timeout: 10_000 });
  await copilotPane.getByRole("button", { name: /^Connect$/ }).click();
  await copilotPane
    .getByRole("button", { name: /^Start$/ })
    .waitFor({ state: "visible", timeout: 15_000 });
  await copilotPane.getByRole("button", { name: /^Start$/ }).click();

  const paneModel = copilotPane.getByTestId("compare-pane-model");
  await expect(paneModel).toContainText(/Mode:\s*Agent/i, { timeout: 30_000 });

  // Switch model via session/set_model (custom id -> Auto) and Mode (Agent -> Plan -> Agent).
  await copilotPane.getByRole("button", { name: /Pane settings/i }).click();
  const customModelInput = page.getByLabel("Custom model id");
  await expect(customModelInput).toBeVisible();
  await customModelInput.fill("claude-sonnet-4.5");
  await page.getByRole("button", { name: /^Apply$/ }).click();
  await expect(paneModel).toContainText("claude-sonnet-4.5", { timeout: 15_000 });

  await page.getByRole("combobox", { name: "Model", exact: true }).click();
  await page.getByRole("option", { name: /Auto \(Copilot default\)/i }).click();
  await expect(paneModel).toContainText(/Auto \(Copilot default\)/i, {
    timeout: 15_000,
  });

  const modeCombo = page.getByRole("combobox", { name: "Mode", exact: true });
  await modeCombo.click();
  await page.getByRole("option", { name: /^Plan$/ }).click();
  await expect(paneModel).toContainText(/Mode:\s*Plan/i, { timeout: 15_000 });

  await modeCombo.click();
  await page.getByRole("option", { name: /^Agent$/ }).click();
  await expect(paneModel).toContainText(/Mode:\s*Agent/i, { timeout: 15_000 });
  await page.keyboard.press("Escape");

  // Switch left rail to LocalAgentToolsPane and confirm MCP server attachment.
  const leftAside = page.locator("aside").first();
  await leftAside.locator("button").first().click();
  await page
    .getByRole("menuitem", { name: /Copilot/i })
    .or(page.getByRole("option", { name: /Copilot/i }))
    .or(page.getByRole("menuitemradio", { name: /Copilot/i }))
    .first()
    .click();
  await expect(leftAside).toContainText("mcp-check-fixture");

  // Execute a real MCP tool call: add(123, 456) -> 579.
  await page
    .getByTestId("shared-composer-input")
    .fill(
      "Use the mcp-check-fixture add tool to compute 123 + 456 and reply with the exact sum.",
    );
  await page.getByTestId("shared-composer-send").click();

  const turnDeadline = Date.now() + 90_000;
  let completed = false;
  while (Date.now() < turnDeadline) {
    await clickAllowIfPrompted(copilotPane, page, 1_200);
    const paneText = await copilotPane.innerText();
    const isRunning = await page
      .getByRole("button", { name: /^Stop turn$/ })
      .isVisible()
      .catch(() => false);
    if (paneText.includes("579") && !isRunning) {
      completed = true;
      break;
    }
    await page.waitForTimeout(400);
  }
  expect(completed).toBe(true);

  await page.waitForTimeout(1_200);
  await expect(leftAside).toContainText(/Last turn:/i);
  await expect(leftAside).toContainText(/mcp-check-fixture-add/i);

  const chatScreenshot = testInfo.outputPath("copilot-playground-chat.png");
  await page.screenshot({ path: chatScreenshot, fullPage: false });

  // Switch to Trace tab and capture the full-height waterfall.
  await page
    .getByRole("button", { name: /^Trace$/ })
    .or(page.getByRole("tab", { name: /^Trace$/ }))
    .first()
    .click();
  await expect(copilotPane).toContainText(/TRACE/i, { timeout: 10_000 });
  await page.waitForTimeout(600);
  const traceScreenshot = testInfo.outputPath("copilot-playground-trace.png");
  await page.screenshot({ path: traceScreenshot, fullPage: false });

  // Switch to Raw tab and confirm structured usage/tool JSON renders.
  await page
    .getByRole("button", { name: /^Raw$/ })
    .or(page.getByRole("tab", { name: /^Raw$/ }))
    .first()
    .click();
  const rawView = copilotPane.getByTestId("copilot-raw-view");
  await expect(rawView).toBeVisible({ timeout: 10_000 });
  await expect(rawView).toContainText(/turn_usage|lastTurnUsage|usage/);
  const rawScreenshot = testInfo.outputPath("copilot-playground-raw.png");
  await page.screenshot({ path: rawScreenshot, fullPage: false });

  await page
    .getByRole("button", { name: /^Chat$/ })
    .or(page.getByRole("tab", { name: /^Chat$/ }))
    .first()
    .click();

  // Start a second session, switch back to Session 1, reload, and Disconnect.
  await copilotPane.getByRole("button", { name: /Pane settings/i }).click();
  await page.getByRole("button", { name: /Start new session/i }).click();
  await expect(page.getByText("Saved sessions (2)")).toBeVisible({
    timeout: 25_000,
  });

  await page
    .locator("button")
    .filter({ hasText: /running|ready|idle|stopped/i })
    .filter({ hasNotText: /active/i })
    .first()
    .click();
  await page.keyboard.press("Escape");
  await expect(copilotPane).toContainText("579", { timeout: 15_000 });

  await page.reload({ waitUntil: "networkidle" });
  await expect(copilotPane).toBeVisible({ timeout: 10_000 });
  await copilotPane.getByRole("button", { name: /^Connect$/ }).click();
  await expect(copilotPane).toContainText("579", { timeout: 15_000 });

  await copilotPane.getByRole("button", { name: /Pane settings/i }).click();
  await expect(page.getByText("Saved sessions (2)")).toBeVisible({
    timeout: 10_000,
  });
  await page.getByRole("button", { name: /^Disconnect$/ }).click();
  await page.keyboard.press("Escape");
  await expect(
    copilotPane.getByRole("button", { name: /^Connect$/ }),
  ).toBeVisible({ timeout: 10_000 });

  expect(pageErrors).toEqual([]);
});
