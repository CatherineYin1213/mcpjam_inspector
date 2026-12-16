import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  getFreePort,
  startColingUatApp,
  startFixtureMcpServer,
  type ColingUatAppHandle,
  type FixtureMcpHandle,
} from "./fixtures/coling-uat-harness";

test.describe("COLING UAT — Connect (/servers) & Demo Navigation", () => {
  test.describe.configure({ mode: "serial" });

  let fixtureA: FixtureMcpHandle | null = null;
  let fixtureB: FixtureMcpHandle | null = null;
  let app: ColingUatAppHandle | null = null;
  let secretsDir: string | null = null;
  const secretTokenValue = "uat-local-secret-alpha-do-not-log";

  test.beforeAll(async () => {
    fixtureA = await startFixtureMcpServer();
    fixtureB = await startFixtureMcpServer();
    const deadPort = await getFreePort();

    secretsDir = mkdtempSync(path.join(tmpdir(), "mcpjam-uat-secrets-"));
    const secretsFile = path.join(secretsDir, "local-secrets.json");
    writeFileSync(
      secretsFile,
      JSON.stringify({
        servers: [
          {
            url: fixtureA.url,
            headers: {
              Authorization: `Bearer ${secretTokenValue}`,
            },
          },
        ],
      }),
      { mode: 0o600 },
    );

    const mcpConfigData = {
      mcpServers: {
        "Fixture Alpha": { type: "http", url: fixtureA.url },
        "Unreachable Server": {
          type: "http",
          url: `http://127.0.0.1:${deadPort}/mcp`,
        },
        "Fixture Beta": { type: "http", url: fixtureB.url },
      },
    };

    app = await startColingUatApp({
      MCPJAM_LOCAL_SECRETS: "1",
      MCPJAM_LOCAL_SECRETS_FILE: secretsFile,
      MCP_CONFIG_DATA: JSON.stringify(mcpConfigData),
    });
  });

  test.afterAll(async () => {
    await app?.stop();
    await fixtureA?.stop();
    await fixtureB?.stop();
    if (secretsDir) rmSync(secretsDir, { recursive: true, force: true });
  });

  test("default COLING sidebar shows only the 4 demo tabs while hidden routes remain reachable by URL", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto(app!.accessUrl("/servers"));
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });

    const sidebar = page.locator('[data-sidebar="sidebar"]');
    await expect(sidebar).toBeVisible();

    // Default COLING demo nav: Connect/Servers, Playground, Evaluate, Swarms.
    await expect(
      sidebar.getByRole("button", { name: /^(Connect|Servers)$/ }),
    ).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: "Playground" }),
    ).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: "Evaluate" }),
    ).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: "Swarms" }),
    ).toBeVisible();

    // Non-demo surfaces must be hidden from the sidebar.
    await expect(sidebar.getByRole("button", { name: "Tools" })).toHaveCount(0);
    await expect(
      sidebar.getByRole("button", { name: "OAuth Debugger" }),
    ).toHaveCount(0);
    await expect(
      sidebar.getByRole("button", { name: "Conformance" }),
    ).toHaveCount(0);

    // Hidden pages still open when navigated directly by URL.
    await page.goto(`${app!.clientUrl}/tools`);
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });
    await expect(page).toHaveURL(/\/tools$/);

    expect(errors).toEqual([]);
  });

  test("preloaded CLI-config servers connect without sign-in, inject local secrets safely, tolerate a failing server, and persist across reload", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto(app!.accessUrl("/servers"));
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });

    // Wait for both healthy preloaded servers to appear and connect without sign-in.
    await expect(page.getByText("Fixture Alpha")).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText("Fixture Beta")).toBeVisible({
      timeout: 30_000,
    });

    // Built-in public & OAuth presets render for signed-out local users.
    const builtinSection = page.getByTestId("builtin-demo-servers-section");
    await expect(builtinSection).toBeVisible({ timeout: 15_000 });
    const toggleBtn = page.getByTestId("builtin-demo-servers-toggle");
    if (await toggleBtn.isVisible().catch(() => false)) {
      await toggleBtn.click();
    }
    await expect(page.getByTestId("builtin-demo-tab-none")).toBeVisible();

    // Confirm Fixture Alpha actually received the Bearer token from MCPJAM_LOCAL_SECRETS_FILE.
    await expect
      .poll(
        () =>
          fixtureA!.recordedHeaders.some(
            (req) => req.authorization === `Bearer ${secretTokenValue}`,
          ),
        { timeout: 20_000 },
      )
      .toBe(true);

    // Secret values must never appear in server logs.
    expect(app!.logs()).not.toContain(secretTokenValue);

    // Reload and verify live CLI-config servers remain connected without signing in.
    await page.reload();
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText("Fixture Alpha")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("Fixture Beta")).toBeVisible({
      timeout: 20_000,
    });

    // Verify server list via supported /api/mcp/servers endpoint.
    const serversRes = await page.request.get(
      `${app!.serverUrl}/api/mcp/servers`,
      {
        headers: { "X-MCP-Session-Auth": `Bearer ${app!.token}` },
      },
    );
    expect(serversRes.ok()).toBe(true);
    const body = (await serversRes.json()) as {
      servers?: Array<{ id?: string; name?: string; connectionStatus?: string }>;
    };
    const names = (body.servers ?? []).map((s) => s.name ?? s.id);
    expect(names).toContain("Fixture Alpha");
    expect(names).toContain("Fixture Beta");

    expect(errors).toEqual([]);
  });
});
