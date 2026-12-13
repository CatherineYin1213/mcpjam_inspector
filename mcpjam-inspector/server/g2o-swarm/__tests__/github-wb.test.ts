import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MCPClientManager } from "@mcpjam/sdk";
import { loadWorkbenchWorld } from "../datasets/workbench.js";
import { githubWb, writableGitHubHeaders } from "../environments/github-wb.js";
import { getSuite, listSuites } from "../suites.js";
import type { WbRow } from "../types.js";

function textResult(payload: unknown, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [
      {
        type: "text" as const,
        text: typeof payload === "string" ? payload : JSON.stringify(payload),
      },
    ],
  };
}

describe("githubWb environment and suite registration", () => {
  let tempDir: string;
  const savedEnv = { ...process.env };

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "g2o-github-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...savedEnv };
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("checks readiness and strips X-MCP-Readonly in writableGitHubHeaders", () => {
    delete process.env.MCPJAM_LOCAL_SECRETS;
    expect(githubWb.readiness()[0]).toContain("npm run dev:eval");

    const secretsPath = join(tempDir, "local-secrets.json");
    writeFileSync(
      secretsPath,
      JSON.stringify({
        servers: [
          {
            url: "https://api.githubcopilot.com/mcp/",
            headers: {
              Authorization: "Bearer gh-pat",
              "X-MCP-Readonly": "true",
            },
          },
        ],
      }),
    );
    process.env.MCPJAM_LOCAL_SECRETS = "1";
    process.env.MCPJAM_LOCAL_SECRETS_FILE = secretsPath;

    expect(githubWb.readiness()).toEqual([]);
    expect(
      writableGitHubHeaders({
        Authorization: "Bearer gh-pat",
        "x-mcp-readonly": "true",
      }),
    ).toEqual({ Authorization: "Bearer gh-pat" });
    expect(githubWb.createManager()).toBeInstanceOf(MCPClientManager);
  });

  it("snapshots paginated GitHub issues, skips PRs and discarded rows, and parses fields", async () => {
    const manager = new MCPClientManager();
    const executeSpy = vi
      .spyOn(manager, "executeTool")
      .mockResolvedValueOnce(
        textResult({
          issues: [
            {
              number: 1,
              title: "Fix backend auth",
              state: "open",
              labels: [
                { name: "owner:aisha" },
                { name: "board:back-end" },
                { name: "status:in-progress" },
              ],
              body: "WorkBench ID: 00000000 | Due: 2023-12-01 | Assignee: aisha.chen@atlas.com",
            },
            {
              number: 2,
              title: "Pull request item",
              state: "open",
              pull_request: { url: "https://api.github.com/pulls/2" },
              labels: ["owner:yuki"],
              body: "",
            },
          ],
          pageInfo: { hasNextPage: true, endCursor: "cursor-1" },
        }),
      )
      .mockResolvedValueOnce(
        textResult({
          issues: [
            {
              number: 3,
              title: "Closed completed task",
              state: "closed",
              labels: { nodes: [{ name: "owner:yuki" }, { name: "board:front-end" }] },
              body: "WorkBench ID: 00000002\nDue: 2023-12-05",
            },
            {
              number: 998,
              title: "[g2o discarded] #998",
              state: "closed",
              labels: ["g2o-discarded"],
              body: "",
            },
            {
              number: 999,
              title: "Agent created task",
              state: "open",
              labels: ["owner:carlos", "board:design", "status:backlog"],
              body: "Due: 2023-12-10",
            },
          ],
          pageInfo: { hasNextPage: false },
        }),
      );

    const world = loadWorkbenchWorld("id_map_github.json");
    const snap = await githubWb.snapshot(manager, world);

    expect(executeSpy).toHaveBeenCalledTimes(2);
    expect(executeSpy).toHaveBeenNthCalledWith(1, "github_wb", "list_issues", {
      owner: "Xiumiao19",
      repo: "g2o-workbench",
      perPage: 100,
    });
    expect(executeSpy).toHaveBeenNthCalledWith(2, "github_wb", "list_issues", {
      owner: "Xiumiao19",
      repo: "g2o-workbench",
      perPage: 100,
      after: "cursor-1",
    });

    expect(snap.rows.get("00000000")).toEqual({
      key: "#1",
      task_name: "Fix backend auth",
      owner: "aisha",
      list_name: "In Progress",
      due_date: "2023-12-01",
      board: "Back end",
    });
    expect(snap.rows.get("00000002")).toEqual({
      key: "#3",
      task_name: "Closed completed task",
      owner: "yuki",
      list_name: "Completed",
      due_date: "2023-12-05",
      board: "Front end",
    });
    expect(snap.rows.has("00000001")).toBe(false);
    expect(snap.extra).toEqual([
      {
        key: "#999",
        task_name: "Agent created task",
        owner: "carlos",
        list_name: "Backlog",
        due_date: "2023-12-10",
        board: "Design",
      },
    ]);
  });

  it("restores open and completed issues, handles invalid or failing restores, and isolates discard errors", async () => {
    const manager = new MCPClientManager();
    const executeSpy = vi
      .spyOn(manager, "executeTool")
      .mockResolvedValueOnce(textResult({ number: 1 }))
      .mockResolvedValueOnce(textResult({ number: 3 }))
      .mockResolvedValueOnce(textResult({ message: "forbidden" }, true))
      .mockRejectedValueOnce(new Error("rate limited"));

    const openRow: WbRow = {
      task_id: "00000000",
      task_name: "Open task",
      assigned_to_email: "aisha.chen@atlas.com",
      list_name: "In Review",
      due_date: "2023-12-01",
      board: "Back end",
    };
    const closedRow: WbRow = {
      task_id: "00000002",
      task_name: "Done task",
      assigned_to_email: "yuki.tanaka@atlas.com",
      list_name: "Completed",
      due_date: "2023-12-05",
      board: "Design",
    };

    const failed = await githubWb.restore(manager, [
      { key: "#1", row: openRow, current: undefined },
      { key: "#3", row: closedRow, current: undefined },
      { key: "bad-key", row: openRow, current: undefined },
      { key: "#4", row: openRow, current: undefined },
      { key: "#5", row: openRow, current: undefined },
    ]);

    expect(failed).toEqual(["bad-key", "#4", "#5"]);
    expect(executeSpy).toHaveBeenNthCalledWith(1, "github_wb", "issue_write", {
      method: "update",
      owner: "Xiumiao19",
      repo: "g2o-workbench",
      issue_number: 1,
      title: "Open task",
      body: "WorkBench ID: 00000000 | Due: 2023-12-01 | Assignee: aisha.chen@atlas.com",
      state: "open",
      labels: ["owner:aisha", "board:back-end", "status:in-review"],
    });
    expect(executeSpy).toHaveBeenNthCalledWith(2, "github_wb", "issue_write", {
      method: "update",
      owner: "Xiumiao19",
      repo: "g2o-workbench",
      issue_number: 3,
      title: "Done task",
      body: "WorkBench ID: 00000002 | Due: 2023-12-05 | Assignee: yuki.tanaka@atlas.com",
      state: "closed",
      state_reason: "completed",
      labels: ["owner:yuki", "board:design"],
    });

    executeSpy.mockReset();
    executeSpy
      .mockResolvedValueOnce(textResult({ message: "cannot close #50" }, true))
      .mockResolvedValueOnce(textResult({ number: 51 }));

    const leftover = await githubWb.discard(manager, ["#50", "#51"]);
    expect(leftover).toEqual(["#50", "#51"]);
    expect(executeSpy).toHaveBeenCalledTimes(2);
    expect(executeSpy).toHaveBeenNthCalledWith(2, "github_wb", "issue_write", {
      method: "update",
      owner: "Xiumiao19",
      repo: "g2o-workbench",
      issue_number: 51,
      title: "[g2o discarded] #51",
      state: "closed",
      state_reason: "not_planned",
      labels: ["g2o-discarded"],
    });

    executeSpy.mockReset();
    executeSpy.mockResolvedValueOnce(textResult({ message: "bad credentials" }, true));
    await expect(githubWb.snapshot(manager, loadWorkbenchWorld("id_map_github.json"))).rejects.toThrow(
      "list_issues failed: bad credentials",
    );
  });

  it("extracts writtenKeys from write tool args and results and ignores read tools", () => {
    expect(githubWb.writtenKeys("list_issues", { issue_number: 1 }, {})).toEqual([]);
    expect(
      githubWb.writtenKeys(
        "issue_write",
        { method: "update", issue_number: 12 },
        textResult({ number: 12 }),
      ),
    ).toEqual(["#12"]);
    expect(
      githubWb.writtenKeys(
        "issue_write",
        { method: "create" },
        textResult({ html_url: "https://github.com/Xiumiao19/g2o-workbench/issues/272" }),
      ),
    ).toEqual(["#272"]);
    expect(
      githubWb.writtenKeys(
        "create_issue",
        {},
        textResult("Created https://github.com/Xiumiao19/g2o-workbench/issues/273"),
      ),
    ).toEqual(["#273"]);
  });

  it("registers workbench-github in suites.ts with 50 tasks and 271 fixture rows", () => {
    expect(listSuites().map((s) => s.info.id)).toContain("workbench-github");
    const suite = getSuite("workbench-github");
    expect(suite.tasks()).toHaveLength(50);
    expect(loadWorkbenchWorld(githubWb.idMapFile).fixture.size).toBe(271);
  });
});
