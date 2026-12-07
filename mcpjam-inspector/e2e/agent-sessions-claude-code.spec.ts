/**
 * Claude Code in the Playground's Agents rail, end to end: the real panel in
 * Chromium, the real agent-sessions gateway and runtime (see
 * `fixtures/agent-sessions-harness.ts`), the real `claude-agent-acp` adapter
 * and the user's real Claude Code login. Nothing between the browser and the
 * model is faked.
 *
 * It makes real model calls on the user's Claude subscription, so it runs
 * only when asked: `MCPJAM_E2E_CLAUDE_CODE=1` with `claude-agent-acp` on
 * PATH and `claude` logged in. Run it with
 * `npm run test:e2e:agent-sessions -w @mcpjam/inspector`.
 */
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const PORT = Number(process.env.MCPJAM_E2E_AGENT_PORT ?? 6391);
const BASE = `http://localhost:${PORT}`;

function onPath(command: string): boolean {
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .some((dir) => dir && existsSync(path.join(dir, command)));
}

test.skip(
  process.env.MCPJAM_E2E_CLAUDE_CODE !== "1" || !onPath("claude-agent-acp"),
  "Set MCPJAM_E2E_CLAUDE_CODE=1 with claude-agent-acp on PATH to run against real Claude Code.",
);
test.describe.configure({ mode: "serial" });

let scratch: string;
let workdir: string;
let harness: ChildProcess | null = null;

test.beforeAll(async () => {
  scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "mcpjam-agent-e2e-")));
  workdir = path.join(scratch, "work");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(workdir);
  harness = spawn(
    path.join(packageRoot, "..", "node_modules", ".bin", "tsx"),
    ["e2e/fixtures/agent-sessions-harness.ts", String(PORT), scratch],
    { cwd: packageRoot, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`harness did not start:\n${output}`)),
      90_000,
    );
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes(`READY ${PORT}`)) {
        clearTimeout(timer);
        resolve();
      }
    };
    harness?.stdout?.on("data", onData);
    harness?.stderr?.on("data", onData);
    harness?.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`harness exited with ${code}:\n${output}`));
    });
  });
});

test.afterAll(async () => {
  if (harness && harness.exitCode === null) {
    const exited = new Promise((resolve) => harness?.once("exit", resolve));
    harness.kill("SIGTERM");
    await exited;
  }
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

async function connect(page: Page) {
  await page.goto(BASE);
  await page.getByRole("button", { name: /^(Connect|Reconnect)$/ }).click();
}

async function chooseSetting(page: Page, configId: string, optionName: RegExp) {
  await page.getByTestId(`agent-config-${configId}`).click();
  await page.getByRole("option", { name: optionName }).first().click();
}

test("runs a Claude Code session: settings, approval, edit diff, commands, replay", async ({
  page,
}) => {
  test.setTimeout(360_000);
  await connect(page);

  // The registry found the user's claude-agent-acp.
  const folder = page.getByLabel("Folder");
  await expect(folder).toBeVisible({ timeout: 15_000 });
  await folder.fill(workdir);
  await page.getByRole("button", { name: "Start session" }).click();

  // session/new reported Claude Code's model, effort and permission modes.
  const mode = page.getByTestId("agent-config-mode");
  await expect(mode).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("agent-config-model")).toBeVisible();
  await expect(page.getByTestId("agent-mode-indicator")).toBeVisible();

  // Manual mode so the write below asks first; Haiku keeps the run quick.
  await chooseSetting(page, "mode", /^Manual/);
  await expect(mode).toContainText("Manual", { timeout: 30_000 });
  await expect(page.getByTestId("agent-mode-indicator")).toContainText("manual mode");
  await chooseSetting(page, "model", /^Haiku 5\.5/);
  await expect(page.getByTestId("agent-config-model")).toContainText("Haiku", {
    timeout: 30_000,
  });

  const prompt = page.getByLabel("Prompt");
  await prompt.fill(
    "Use the Write tool to create a file named hello.txt in the current directory containing exactly the text: hi from mcpjam. Do not run any other tool. When it is written, reply with the single word DONE.",
  );
  await prompt.press("Enter");

  // Claude Code asks before writing; the request reaches the browser.
  const approval = page.getByTestId("agent-approval").last();
  await expect(approval).toBeVisible({ timeout: 120_000 });
  await approval.getByRole("button", { name: /^Allow|^Yes/ }).first().click();

  // The Write call renders Claude Code style, with its diff.
  const tool = page.getByTestId("agent-tool-call").filter({ hasText: "Write" });
  await expect(tool.first()).toContainText("hello.txt", { timeout: 120_000 });
  await expect(page.getByTestId("agent-tool-diff").first()).toContainText(
    "hi from mcpjam",
  );
  await expect(page.getByTestId("agent-message").last()).toContainText("DONE", {
    timeout: 120_000,
  });
  await expect(page.getByTestId("agent-usage")).toBeVisible();
  expect(readFileSync(path.join(workdir, "hello.txt"), "utf8").trim()).toBe(
    "hi from mcpjam",
  );

  // Shift+Tab cycles the permission mode through the agent, as in the CLI.
  await prompt.focus();
  await prompt.press("Shift+Tab");
  await expect(page.getByTestId("agent-mode-indicator")).toContainText(
    "accept edits mode",
    { timeout: 30_000 },
  );

  // Typing / lists Claude Code's slash commands.
  await prompt.fill("/");
  await expect(page.getByTestId("agent-command-menu")).toBeVisible();
  await prompt.press("Escape");
  await prompt.fill("");
  await page.screenshot({
    path: test.info().outputPath("claude-code-session.png"),
    fullPage: true,
  });

  // A reload replays the persisted session, settings included.
  await page.reload();
  await connect(page);
  await expect(page.getByTestId("agent-tool-diff").first()).toContainText(
    "hi from mcpjam",
    { timeout: 30_000 },
  );
  await expect(page.getByTestId("agent-mode-indicator")).toContainText(
    "accept edits mode",
  );

  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("Session ended.")).toBeVisible({ timeout: 30_000 });
});
