import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MCPClientManager } from "@mcpjam/sdk";
import { makeWorkbenchSuite } from "../datasets/workbench-suite.js";
import { firstName, loadWorkbenchWorld, type WorkbenchWorld } from "../datasets/workbench.js";
import { jiraWb } from "../environments/jira-wb.js";
import { linearWb } from "../environments/linear-wb.js";
import type { SnapRow, Snapshot, WorkbenchBackend } from "../environments/workbench-backend.js";
import { assertToolOk, issueKeysIn, localCredentialProblem, toolResultValue } from "../mcp-util.js";
import type { WbRow } from "../types.js";

function textResult(payload: unknown, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: "text" as const, text: typeof payload === "string" ? payload : JSON.stringify(payload) }],
  };
}

function allFixtureSnapRows(world: WorkbenchWorld): Map<string, SnapRow> {
  const rows = new Map<string, SnapRow>();
  for (const [id, row] of world.fixture) {
    rows.set(id, {
      key: world.idMap.get(id) ?? id,
      task_name: row.task_name,
      owner: firstName(row.assigned_to_email),
      list_name: row.list_name,
      due_date: row.due_date,
      board: row.board,
    });
  }
  return rows;
}

describe("mcp-util, environments, and workbench suite", () => {
  let tempDir: string;
  const savedEnv = { ...process.env };

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "g2o-env-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    process.env = { ...savedEnv };
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("parses tool results, checks assertToolOk, extracts issue keys, and validates local credentials", () => {
    expect(toolResultValue(textResult({ a: 1 }))).toEqual({ a: 1 });
    expect(toolResultValue(textResult("plain text"))).toBe("plain text");
    expect(toolResultValue({ raw: true })).toEqual({ raw: true });
    expect(issueKeysIn(["Moved G2O-12 and WB-4", 42, "G2O-12"])).toEqual(["G2O-12", "WB-4"]);

    const okResult = textResult({ ok: true });
    expect(assertToolOk("save_issue", okResult)).toBe(okResult);
    expect(() => assertToolOk("save_issue", textResult({ message: "permission denied" }, true))).toThrow(
      "save_issue failed: permission denied",
    );

    delete process.env.MCPJAM_LOCAL_SECRETS;
    expect(localCredentialProblem("https://mcp.linear.app/mcp", "Linear")).toContain("npm run dev:eval");

    const secretsPath = join(tempDir, "local-secrets.json");
    writeFileSync(
      secretsPath,
      JSON.stringify({
        servers: [{ url: "https://mcp.linear.app/mcp", headers: { Authorization: "Bearer lin-test" } }],
      }),
    );
    process.env.MCPJAM_LOCAL_SECRETS = "1";
    process.env.MCPJAM_LOCAL_SECRETS_FILE = secretsPath;
    expect(localCredentialProblem("https://mcp.linear.app/mcp", "Linear")).toBeNull();
    expect(localCredentialProblem("https://mcp.atlassian.com/v2/mcp?tools=all", "Atlassian")).toContain(
      "No local Atlassian credential",
    );
  });

  it("snapshots, restores (detecting isError), discards via GraphQL, and supports G2O_LINEAR_WB_API_KEY on linearWb", async () => {
    delete process.env.MCPJAM_LOCAL_SECRETS;
    process.env.G2O_LINEAR_WB_API_KEY = "lin_api_secret";
    expect(linearWb.readiness()).toEqual([]);

    const manager = new MCPClientManager();
    const executeSpy = vi
      .spyOn(manager, "executeTool")
      .mockResolvedValueOnce(
        textResult({
          issues: [
            {
              identifier: "G2O-5",
              title: "Task zero",
              status: { name: "Done" },
              dueDate: "2023-12-01",
              project: { name: "Back end" },
              labels: [{ name: "owner:aisha" }],
            },
          ],
          pageInfo: { hasNextPage: true, endCursor: "c1" },
        }),
      )
      .mockResolvedValueOnce(
        textResult({
          issues: [
            {
              identifier: "G2O-999",
              title: "Created task",
              status: "Backlog",
              dueDate: null,
              project: "Front end",
              labels: ["owner:yuki"],
            },
          ],
          pageInfo: { hasNextPage: false },
        }),
      );

    const world: WorkbenchWorld = {
      fixture: new Map(),
      idMap: new Map([["00000000", "G2O-5"]]),
      keyToId: new Map([["G2O-5", "00000000"]]),
    };

    const snap = await linearWb.snapshot(manager, world);
    expect(executeSpy).toHaveBeenCalledTimes(2);
    expect(snap.rows.get("00000000")).toEqual({
      key: "G2O-5",
      task_name: "Task zero",
      owner: "aisha",
      list_name: "Completed",
      due_date: "2023-12-01",
      board: "Back end",
    });
    expect(snap.extra).toHaveLength(1);
    expect(snap.extra[0].key).toBe("G2O-999");

    const row: WbRow = {
      task_id: "00000000",
      task_name: "Task zero",
      assigned_to_email: "aisha.chen@atlas.com",
      list_name: "Backlog",
      due_date: "2023-12-01",
      board: "Back end",
    };
    executeSpy
      .mockResolvedValueOnce(textResult({ ok: true }))
      .mockResolvedValueOnce(textResult({ message: "cannot update" }, true))
      .mockRejectedValueOnce(new Error("boom"));
    const failed = await linearWb.restore(manager, [
      { key: "G2O-5", row, current: undefined },
      { key: "G2O-6", row, current: undefined },
      { key: "G2O-7", row, current: undefined },
    ]);
    expect(failed).toEqual(["G2O-6", "G2O-7"]);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ json: async () => ({ data: { issueDelete: { success: true } } }) })
      .mockResolvedValueOnce({ json: async () => ({ data: { issueDelete: { success: false } } }) });
    vi.stubGlobal("fetch", fetchMock);
    expect(await linearWb.discard(manager, ["G2O-999", "G2O-1000"])).toEqual(["G2O-1000"]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.linear.app/graphql",
      expect.objectContaining({
        headers: { Authorization: "lin_api_secret", "Content-Type": "application/json" },
      }),
    );

    expect(linearWb.writtenKeys("list_issues", { id: "G2O-5" }, {})).toEqual([]);
    expect(linearWb.writtenKeys("save_issue", { id: "G2O-5" }, textResult({ identifier: "G2O-6" }))).toEqual([
      "G2O-5",
      "G2O-6",
    ]);
  });

  it("handles Atlassian MCP v2 snapshot, WeakMap cloudId cache, restore, discard resilience, and null search guard", async () => {
    const secretsPath = join(tempDir, "local-secrets.json");
    process.env.MCPJAM_LOCAL_SECRETS = "1";
    process.env.MCPJAM_LOCAL_SECRETS_FILE = secretsPath;
    writeFileSync(
      secretsPath,
      JSON.stringify({
        servers: [{ url: "https://mcp.atlassian.com/v2/mcp?tools=all", headers: { Authorization: "Basic v2" } }],
      }),
    );
    expect(jiraWb.readiness()).toEqual([]);

    const manager = new MCPClientManager();
    const executeSpy = vi.spyOn(manager, "executeTool").mockImplementation(async (_sid, tool, args) => {
      if (tool === "getAccessibleAtlassianResources") {
        return textResult({ data: [{ id: "cloud-1", url: "https://xiumiao19.atlassian.net" }] });
      }
      if (tool === "searchJiraIssuesUsingJql") {
        const jql = String((args as { jql?: unknown }).jql ?? "");
        if (jql.startsWith("project = WB")) {
          return textResult({
            data: {
              isLast: true,
              issues: [
                { key: "WB-1", fields: { issuetype: { name: "Epic" }, summary: "Back end", labels: [] } },
                {
                  key: "WB-4",
                  fields: {
                    issuetype: { name: "Task" },
                    summary: "Task zero",
                    status: { name: "Done" },
                    labels: ["owner:aisha"],
                    duedate: "2023-12-01",
                  },
                },
                {
                  key: "WB-500",
                  fields: {
                    issuetype: { name: "Task" },
                    summary: "[g2o discarded] WB-500",
                    status: { name: "Done" },
                    labels: ["g2o-discarded"],
                  },
                },
                {
                  key: "WB-501",
                  fields: {
                    issuetype: { name: "Task" },
                    summary: "Extra created",
                    status: { name: "Backlog" },
                    labels: ["owner:yuki"],
                    duedate: null,
                  },
                },
              ],
            },
          });
        }
        if (jql === "parent = WB-1") return textResult({ data: { isLast: true, issues: [{ key: "WB-4" }] } });
        if (jql === "parent = WB-2") return textResult({ data: { isLast: true, issues: [{ key: "WB-501" }] } });
        return textResult({ data: { isLast: true, issues: [] } });
      }
      if (tool === "listJiraIssueTransitions") {
        return textResult({
          data: {
            transitions: [
              { id: "tr-1", to: { name: "Backlog" } },
              { id: "tr-done", to: { name: "Done" } },
            ],
          },
        });
      }
      if (tool === "editJiraIssue") {
        const key = (args as { issueIdOrKey?: string }).issueIdOrKey;
        if (key === "WB-FAIL") return textResult({ message: "edit failed" }, true);
        return textResult({ data: { ok: true } });
      }
      if (tool === "transitionJiraIssue") {
        const key = (args as { issueIdOrKey?: string }).issueIdOrKey;
        if (key === "WB-501") return textResult({ message: "no Done transition" }, true);
        return textResult({ data: { ok: true } });
      }
      return textResult({});
    });

    const world: WorkbenchWorld = {
      fixture: new Map(),
      idMap: new Map([["00000000", "WB-4"]]),
      keyToId: new Map([["WB-4", "00000000"]]),
    };

    const snap = await jiraWb.snapshot(manager, world);
    expect(snap.rows.get("00000000")).toEqual({
      key: "WB-4",
      task_name: "Task zero",
      owner: "aisha",
      list_name: "Completed",
      due_date: "2023-12-01",
      board: "Back end",
    });
    expect(snap.extra.map((r) => r.key)).toEqual(["WB-501"]);

    // Restore: skips transition when status matches; detects isError on WB-FAIL
    const row: WbRow = {
      task_id: "00000000",
      task_name: "Task zero",
      assigned_to_email: "aisha.chen@atlas.com",
      list_name: "Backlog",
      due_date: "2023-12-01",
      board: "Back end",
    };
    const restoreFailed = await jiraWb.restore(manager, [
      { key: "WB-4", row, current: { ...row, key: "WB-4", owner: "aisha", list_name: "Backlog" } },
      { key: "WB-FAIL", row, current: { ...row, key: "WB-FAIL", owner: "aisha", list_name: "Completed" } },
    ]);
    expect(restoreFailed).toEqual(["WB-FAIL"]);
    expect(executeSpy).not.toHaveBeenCalledWith(
      "jira_wb",
      "transitionJiraIssue",
      expect.objectContaining({ issueIdOrKey: "WB-4" }),
    );
    expect(executeSpy).toHaveBeenCalledWith(
      "jira_wb",
      "editJiraIssue",
      expect.objectContaining({
        cloudId: "cloud-1",
        issueIdOrKey: "WB-4",
        fields: expect.arrayContaining([expect.objectContaining({ id: "summary", value: "Task zero" })]),
      }),
    );

    // Discard: editJiraIssue failure on WB-FAIL does not abort WB-501
    const discarded = await jiraWb.discard(manager, ["WB-FAIL", "WB-501"]);
    expect(discarded).toEqual(["WB-FAIL", "WB-501"]);
    expect(executeSpy).toHaveBeenCalledWith(
      "jira_wb",
      "editJiraIssue",
      expect.objectContaining({ issueIdOrKey: "WB-501" }),
    );

    // Separate manager gets independent cloudIdCache entry (site fallback + null search guard)
    const manager2 = new MCPClientManager();
    const executeSpy2 = vi.spyOn(manager2, "executeTool").mockImplementation(async (_sid, tool) => {
      if (tool === "getAccessibleAtlassianResources") return textResult({ data: [] });
      if (tool === "searchJiraIssuesUsingJql") return textResult({ data: null });
      return textResult({});
    });
    await expect(jiraWb.snapshot(manager2, world)).rejects.toThrow("Unexpected Jira search result");
    expect(executeSpy2).toHaveBeenCalledWith(
      "jira_wb",
      "searchJiraIssuesUsingJql",
      expect.objectContaining({ cloudId: "xiumiao19.atlassian.net" }),
    );

    expect(
      jiraWb.writtenKeys("editJiraIssue", { issueIdOrKey: "WB-4" }, textResult({ data: { key: "WB-5" } })),
    ).toEqual(["WB-4", "WB-5"]);
    expect(jiraWb.writtenKeys("searchJiraIssuesUsingJql", { issueIdOrKey: "WB-4" }, {})).toEqual([]);
  });

  it("checks fixture completeness, extra rows, and reset loops in makeWorkbenchSuite", async () => {
    const manager = new MCPClientManager();
    vi.spyOn(manager, "getToolsForAiSdk").mockResolvedValue({});
    vi.spyOn(manager, "disconnectAllServers").mockResolvedValue(undefined);

    const world = loadWorkbenchWorld("id_map_linear_wb.json");
    const baseRows = allFixtureSnapRows(world);
    const extraRow: SnapRow = {
      key: "G2O-999",
      task_name: "Extra",
      owner: "aisha",
      list_name: "Backlog",
      due_date: "2023-12-01",
      board: "Back end",
    };
    let currentSnap: Snapshot = { rows: new Map(), extra: [] };

    const restoreMock = vi.fn().mockResolvedValue([]);
    const discardMock = vi.fn().mockResolvedValue(["G2O-999"]);
    const backend: WorkbenchBackend = {
      id: "mock-wb",
      label: "Mock WB",
      product: "Mock",
      serverId: "mock_wb",
      idMapFile: "id_map_linear_wb.json",
      mappingText: "mapping",
      readiness: () => [],
      createManager: () => manager,
      snapshot: vi.fn(async () => currentSnap),
      restore: restoreMock,
      discard: discardMock,
      writtenKeys: () => [],
    };

    const suite = makeWorkbenchSuite(backend);
    const session = await suite.open();

    // prepare rejects when fixture rows are missing (e.g., wrong workspace)
    await expect(session.prepare()).rejects.toThrow("shows 0 of 271 fixture issues");

    // prepare rejects when stray extra rows exist
    currentSnap = { rows: new Map(baseRows), extra: [extraRow] };
    await expect(session.prepare()).rejects.toThrow("G2O-999");

    // prepare succeeds cleanly when all 271 rows match fixture
    currentSnap = { rows: new Map(baseRows), extra: [] };
    await session.prepare();

    // reset retries twice and collects leftovers
    currentSnap = { rows: new Map(baseRows), extra: [extraRow] };
    const leftovers = await session.reset();
    expect(discardMock).toHaveBeenCalledTimes(2);
    expect(leftovers).toEqual(["G2O-999"]);

    await session.close();
    expect(manager.disconnectAllServers).toHaveBeenCalledTimes(1);
  });
});
