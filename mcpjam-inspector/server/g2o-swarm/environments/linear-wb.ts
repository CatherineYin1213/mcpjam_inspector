/**
 * Linear WB: the WorkBench rows loaded into the Linear team "G2O WorkBench".
 * Connects with `G2O_LINEAR_WB_API_KEY` (an API key from that workspace) or,
 * without it, the developer's local credential (`MCPJAM_LOCAL_SECRETS=1`).
 * Linear's MCP has no delete tool, so created issues are deleted through
 * Linear's GraphQL API with the same credential.
 */
import type { MCPClientManager } from "@mcpjam/sdk";
import { BenchMcpClientManager } from "./bench-mcp-client.js";
import { firstName, type WorkbenchWorld } from "../datasets/workbench.js";
import {
  assertToolOk,
  issueKeysIn,
  localAuthHeaders,
  localCredentialProblem,
  toolResultValue,
} from "../mcp-util.js";
import type { SnapRow, Snapshot, WorkbenchBackend } from "./workbench-backend.js";

const LINEAR_MCP_URL = "https://mcp.linear.app/mcp";
/**
 * The shared eval Linear server has the same URL but a different workspace,
 * and local credentials are keyed by URL. A Linear WB API key, when set, wins.
 */
const WB_KEY_ENV = "G2O_LINEAR_WB_API_KEY";

function wbHeaders(): Record<string, string> {
  const key = process.env[WB_KEY_ENV]?.trim();
  return key ? { Authorization: `Bearer ${key}` } : localAuthHeaders(LINEAR_MCP_URL);
}
const LINEAR_TEAM = "G2O WorkBench";
const SERVER_ID = "linear_wb";
const WRITE_TOOL = /^(save|create|update|delete|archive)_/;

const TO_LINEAR_STATUS: Record<string, string> = {
  Backlog: "Backlog",
  "In Progress": "In Progress",
  "In Review": "In Review",
  Completed: "Done",
};
const FROM_LINEAR_STATUS: Record<string, string> = {
  Backlog: "Backlog",
  "In Progress": "In Progress",
  "In Review": "In Review",
  Done: "Completed",
};

function labelNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((label) =>
      typeof label === "string" ? label : (label as { name?: string })?.name,
    )
    .filter((name): name is string => typeof name === "string");
}

function nameOf(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  const name = (raw as { name?: unknown } | null)?.name;
  return typeof name === "string" ? name : null;
}

function toSnapRow(issue: Record<string, unknown>): SnapRow {
  const owner = labelNames(issue.labels)
    .filter((name) => name.startsWith("owner:"))
    .map((name) => name.slice("owner:".length))
    .sort()
    .join(",");
  const status = nameOf(issue.status) ?? nameOf(issue.state) ?? "";
  return {
    key: String(issue.identifier ?? issue.id),
    task_name: String(issue.title ?? ""),
    owner,
    list_name: FROM_LINEAR_STATUS[status] ?? status,
    due_date: (issue.dueDate as string | null | undefined) ?? null,
    board: nameOf(issue.project),
  };
}

async function snapshot(
  manager: MCPClientManager,
  world: WorkbenchWorld,
): Promise<Snapshot> {
  const issues: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const args: Record<string, unknown> = {
      team: LINEAR_TEAM,
      limit: 250,
      includeArchived: false,
    };
    if (cursor) args.cursor = cursor;
    const value = toolResultValue(
      await manager.executeTool(SERVER_ID, "list_issues", args),
    ) as Record<string, unknown>;
    const items = (value?.issues ?? value?.nodes ?? []) as Record<
      string,
      unknown
    >[];
    issues.push(...items);
    const pageInfo = value?.pageInfo as
      | { hasNextPage?: boolean; endCursor?: string }
      | undefined;
    const next =
      (value?.nextCursor as string | undefined) ??
      (pageInfo?.hasNextPage ? pageInfo.endCursor : undefined) ??
      (value?.hasNextPage ? (value?.cursor as string | undefined) : undefined);
    if (!next || items.length === 0) break;
    cursor = next;
  }
  const rows = new Map<string, SnapRow>();
  const extra: SnapRow[] = [];
  for (const issue of issues) {
    const row = toSnapRow(issue);
    const id = world.keyToId.get(row.key);
    if (id) rows.set(id, row);
    else extra.push(row);
  }
  return { rows, extra };
}

export const linearWb: WorkbenchBackend = {
  id: "linear-wb",
  label: "Linear WB",
  product: "Linear",
  serverId: SERVER_ID,
  idMapFile: "id_map_linear_wb.json",
  mappingText:
    "You manage the Linear team G2O WorkBench. " +
    "Each issue is a project task. The task owner is the owner:<first name> label " +
    "(the description also has an Assignee: <email> line; keep both in sync when reassigning). " +
    "The board (Back end / Front end / Design) is the Linear project. " +
    "Lists map to statuses: Backlog, In Progress, In Review, Completed = Done.",

  readiness() {
    if (process.env[WB_KEY_ENV]?.trim()) return [];
    const problem = localCredentialProblem(LINEAR_MCP_URL, "Linear");
    return problem ? [problem] : [];
  },

  createManager() {
    return new BenchMcpClientManager({
      [SERVER_ID]: {
        url: LINEAR_MCP_URL,
        requestInit: { headers: wbHeaders() },
      },
    });
  },

  snapshot,

  async restore(manager, rows) {
    const failed: string[] = [];
    for (const { key, row } of rows) {
      try {
        const result = await manager.executeTool(SERVER_ID, "save_issue", {
          id: key,
          title: row.task_name,
          description: `WorkBench ID: ${row.task_id} | Assignee: ${row.assigned_to_email}`,
          project: row.board,
          state: TO_LINEAR_STATUS[row.list_name] ?? row.list_name,
          labels: [`owner:${firstName(row.assigned_to_email)}`],
          dueDate: row.due_date,
        });
        assertToolOk("save_issue", result);
      } catch {
        failed.push(key);
      }
    }
    return failed;
  },

  async discard(_manager, keys) {
    const headers = wbHeaders();
    // Linear's GraphQL API takes a personal API key without the Bearer prefix
    // (the MCP server accepts both), and OAuth tokens with it.
    const auth = headers.Authorization ?? "";
    const graphqlAuth = /^Bearer lin_api_/.test(auth) ? auth.slice("Bearer ".length) : auth;
    const leftovers: string[] = [];
    for (const key of keys) {
      try {
        const response = await fetch("https://api.linear.app/graphql", {
          method: "POST",
          headers: { Authorization: graphqlAuth, "Content-Type": "application/json" },
          body: JSON.stringify({
            query: "mutation($id: String!) { issueDelete(id: $id) { success } }",
            variables: { id: key },
          }),
        });
        const body = (await response.json()) as {
          data?: { issueDelete?: { success?: boolean } };
        };
        if (!body.data?.issueDelete?.success) leftovers.push(key);
      } catch {
        leftovers.push(key);
      }
    }
    return leftovers;
  },

  writtenKeys(toolName, args, output) {
    if (!WRITE_TOOL.test(toolName)) return [];
    const keys = new Set<string>();
    const id = (args as { id?: unknown } | null)?.id;
    if (typeof id === "string") keys.add(id);
    const value = toolResultValue(output);
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      issueKeysIn([record.identifier, record.id]).forEach((key) => keys.add(key));
    }
    return [...keys];
  },
};
