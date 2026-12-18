/**
 * Jira WB: the WorkBench rows in the team-managed Jira project WB on the test
 * site (see `data/workbench/id_map_jira.json`). Uses the Atlassian remote MCP
 * with the developer's local credential (`MCPJAM_LOCAL_SECRETS=1`).
 *
 * Mapping: summary = task_name, label owner:<first>, duedate, parent epic =
 * board, status Backlog / In Progress / In Review / Done (= Completed).
 *
 * The Atlassian MCP cannot delete issues, so a created issue is "discarded":
 * labelled `g2o-discarded`, renamed, moved to Done, and left out of every
 * later snapshot. Discarded keys are reported so they can be deleted by hand.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MCPClientManager } from "@mcpjam/sdk";
import { BenchMcpClientManager } from "./bench-mcp-client.js";
import { benchDir, firstName, type WorkbenchWorld } from "../datasets/workbench.js";
import {
  assertToolOk,
  issueKeysIn,
  localAuthHeaders,
  localCredentialProblem,
  toolResultValue,
} from "../mcp-util.js";
import type { SnapRow, Snapshot, WorkbenchBackend } from "./workbench-backend.js";
import type { WbRow } from "../types.js";
import { logger } from "../../utils/logger.js";

// Must match eval-servers.json exactly so the local credential applies.
const ATLASSIAN_MCP_URL = "https://mcp.atlassian.com/v2/mcp?tools=all";
const SERVER_ID = "jira_wb";
const PROJECT = "WB";
const DISCARDED = "g2o-discarded";
const ID_MAP_FILE = "id_map_jira.json";
const WRITE_TOOL = /^(edit|create|transition|update|delete|add)\w*Jira/i;
const SNAPSHOT_FIELDS = ["summary", "status", "labels", "duedate", "parent", "issuetype"];

type PortInfo = { site: string; epics: Record<string, string> };

let portInfo: PortInfo | null = null;
function port(): PortInfo {
  if (portInfo) return portInfo;
  const file = JSON.parse(
    readFileSync(join(benchDir(), "data", "workbench", ID_MAP_FILE), "utf8"),
  ) as { site: string; epics: Record<string, string> };
  portInfo = { site: file.site, epics: file.epics };
  return portInfo;
}

const TO_JIRA_STATUS: Record<string, string> = {
  Backlog: "Backlog",
  "In Progress": "In Progress",
  "In Review": "In Review",
  Completed: "Done",
};
const FROM_JIRA_STATUS: Record<string, string> = {
  Backlog: "Backlog",
  "In Progress": "In Progress",
  "In Review": "In Review",
  Done: "Completed",
};

const cloudIdCache = new WeakMap<MCPClientManager, string>();

/** A tool result's value; the v2 Atlassian MCP wraps results in `{ data }`. */
function jiraValue(result: unknown): unknown {
  const value = toolResultValue(result);
  const data = (value as { data?: unknown } | null)?.data;
  return data !== undefined && value !== null && typeof value === "object" ? data : value;
}

/**
 * The Atlassian MCP stops honouring a session after about 20 minutes and then
 * answers every call with this error; a new connection works again.
 */
const EXPIRED_SESSION = /isn't explicitly granted by the user/i;

function serverConfig() {
  return { url: ATLASSIAN_MCP_URL, requestInit: { headers: localAuthHeaders(ATLASSIAN_MCP_URL) } };
}

async function reconnect(manager: MCPClientManager): Promise<void> {
  await manager.disconnectServer(SERVER_ID);
  await manager.connectToServer(SERVER_ID, serverConfig());
}

/** Calls an Atlassian tool, throwing on an error result; returns the unwrapped value. */
async function callJira(
  manager: MCPClientManager,
  tool: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const call = async () => jiraValue(assertToolOk(tool, await manager.executeTool(SERVER_ID, tool, args)));
  try {
    return await call();
  } catch (error) {
    if (!EXPIRED_SESSION.test(error instanceof Error ? error.message : String(error))) throw error;
    // The rejected call changed nothing, so it is safe to send again on a fresh session.
    await reconnect(manager);
    return call();
  }
}

/** Every issue a JQL query matches, across pages. */
async function searchAll(manager: MCPClientManager, id: string, jql: string): Promise<JiraIssue[]> {
  const issues: JiraIssue[] = [];
  let nextPageToken: string | undefined;
  for (let page = 0; page < 20; page++) {
    const args: Record<string, unknown> = { cloudId: id, jql, fields: SNAPSHOT_FIELDS, maxResults: 100 };
    if (nextPageToken) args.nextPageToken = nextPageToken;
    const value = (await callJira(manager, "searchJiraIssuesUsingJql", args)) as
      | { issues?: JiraIssue[]; nextPageToken?: string; isLast?: boolean }
      | string;
    if (!value || typeof value !== "object" || !Array.isArray(value.issues)) {
      throw new Error(
        `Unexpected Jira search result: ${(JSON.stringify(value) ?? String(value)).slice(0, 400)}`,
      );
    }
    issues.push(...value.issues);
    if (value.isLast || !value.nextPageToken || value.issues.length === 0) break;
    nextPageToken = value.nextPageToken;
  }
  return issues;
}

/** The site's cloud id, from `getAccessibleAtlassianResources`. */
async function cloudId(manager: MCPClientManager): Promise<string> {
  const cached = cloudIdCache.get(manager);
  if (cached) return cached;
  const site = port().site;
  const value = await callJira(manager, "getAccessibleAtlassianResources", {});
  const list = Array.isArray(value)
    ? value
    : ((value as { resources?: unknown } | null)?.resources ?? []);
  const resources = (Array.isArray(list) ? list : []) as Array<{ id?: string; url?: string }>;
  const match = resources.find((r) => r.url?.includes(site)) ?? null;
  // With an API token (Basic auth) the resource list can come back empty;
  // the tools also take the site address as the cloud id, and the fixture
  // check at run start stops the run if this is the wrong site.
  const id = match?.id ?? site;
  if (!match?.id) {
    logger.info("[g2o-swarm] Atlassian resources did not list the site; using its address", {
      site,
      listed: resources.map((r) => r.url).filter(Boolean),
    });
  }
  cloudIdCache.set(manager, id);
  return id;
}

type JiraIssue = { key?: string; fields?: Record<string, unknown> };

function nameOf(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  const name = (raw as { name?: unknown } | null)?.name;
  return typeof name === "string" ? name : null;
}

function toSnapRow(issue: JiraIssue, boardByKey: Map<string, string>): SnapRow {
  const fields = issue.fields ?? {};
  const labels = (Array.isArray(fields.labels) ? fields.labels : []).filter(
    (label): label is string => typeof label === "string",
  );
  const status = nameOf(fields.status) ?? "";
  return {
    key: String(issue.key ?? ""),
    task_name: String(fields.summary ?? ""),
    owner: labels
      .filter((label) => label.startsWith("owner:"))
      .map((label) => label.slice("owner:".length))
      .sort()
      .join(","),
    list_name: FROM_JIRA_STATUS[status] ?? status,
    due_date: (fields.duedate as string | null | undefined) ?? null,
    board: boardByKey.get(String(issue.key ?? "")) ?? null,
  };
}

function isSkipped(issue: JiraIssue): boolean {
  const fields = issue.fields ?? {};
  const labels = Array.isArray(fields.labels) ? fields.labels : [];
  return nameOf(fields.issuetype) === "Epic" || labels.includes(DISCARDED);
}

async function snapshot(manager: MCPClientManager, world: WorkbenchWorld): Promise<Snapshot> {
  const id = await cloudId(manager);
  const issues = await searchAll(manager, id, `project = ${PROJECT} ORDER BY key ASC`);
  // The v2 search does not return the parent field, so boards come from one
  // query per epic.
  const boardByKey = new Map<string, string>();
  for (const [board, epicKey] of Object.entries(port().epics)) {
    for (const child of await searchAll(manager, id, `parent = ${epicKey}`)) {
      if (child.key) boardByKey.set(child.key, board);
    }
  }
  const rows = new Map<string, SnapRow>();
  const extra: SnapRow[] = [];
  for (const issue of issues) {
    if (isSkipped(issue)) continue;
    const row = toSnapRow(issue, boardByKey);
    const wbId = world.keyToId.get(row.key);
    if (wbId) rows.set(wbId, row);
    else extra.push(row);
  }
  return { rows, extra };
}

/** Moves an issue to a status by name through its available transitions. */
async function transitionTo(
  manager: MCPClientManager,
  id: string,
  key: string,
  status: string,
): Promise<void> {
  const value = (await callJira(manager, "listJiraIssueTransitions", {
    cloudId: id,
    issueIdOrKey: key,
  })) as { transitions?: Array<{ id?: string; name?: string; to?: { name?: string } }> };
  const transition = (value?.transitions ?? []).find(
    (t) => t.to?.name === status || t.name === status,
  );
  if (!transition?.id) throw new Error(`${key}: no transition to ${status}`);
  await callJira(manager, "transitionJiraIssue", {
    cloudId: id,
    issueIdOrKey: key,
    transition: { id: transition.id },
  });
}

async function restoreOne(
  manager: MCPClientManager,
  id: string,
  key: string,
  row: WbRow,
  current: SnapRow | undefined,
): Promise<void> {
  // The v2 editJiraIssue takes fields as a list of { id, value }.
  const fields: Array<{ id: string; value: unknown }> = [
    { id: "summary", value: row.task_name },
    { id: "labels", value: [`owner:${firstName(row.assigned_to_email)}`] },
    { id: "description", value: `WorkBench ID: ${row.task_id} | Assignee: ${row.assigned_to_email}` },
  ];
  if (row.due_date) fields.push({ id: "duedate", value: row.due_date });
  const epic = port().epics[row.board];
  if (epic && current?.board !== row.board) fields.push({ id: "parent", value: { key: epic } });
  await callJira(manager, "editJiraIssue", { cloudId: id, issueIdOrKey: key, fields });
  if (current?.list_name !== row.list_name) {
    await transitionTo(manager, id, key, TO_JIRA_STATUS[row.list_name] ?? row.list_name);
  }
}

export const jiraWb: WorkbenchBackend = {
  id: "jira-wb",
  label: "Jira WB",
  product: "Jira",
  serverId: SERVER_ID,
  idMapFile: ID_MAP_FILE,
  mappingText:
    "You manage the Jira project WB (G2O WorkBench). " +
    "Each issue is a project task. The task owner is the owner:<first name> label " +
    "(the description also has an Assignee: <email> line; keep both in sync when reassigning). " +
    "The board (Back end / Front end / Design) is the parent epic. " +
    "Lists map to statuses: Backlog, In Progress, In Review, Completed = Done.",

  readiness() {
    const problem = localCredentialProblem(ATLASSIAN_MCP_URL, "Atlassian");
    return problem ? [problem] : [];
  },

  createManager() {
    return new BenchMcpClientManager({ [SERVER_ID]: serverConfig() });
  },

  reconnect,

  snapshot,

  async restore(manager, rows) {
    const id = await cloudId(manager);
    const failed: string[] = [];
    for (const { key, row, current } of rows) {
      try {
        await restoreOne(manager, id, key, row, current);
      } catch (error) {
        logger.warn("[g2o-swarm] could not restore a Jira WB issue", { key, error: String(error) });
        failed.push(key);
      }
    }
    return failed;
  },

  async discard(manager, keys) {
    const id = await cloudId(manager);
    for (const key of keys) {
      // Hidden from later snapshots even if the transition fails.
      try {
        await callJira(manager, "editJiraIssue", {
          cloudId: id,
          issueIdOrKey: key,
          fields: [
            { id: "labels", value: [DISCARDED] },
            { id: "summary", value: `[g2o discarded] ${key}` },
          ],
        });
      } catch (error) {
        logger.warn("[g2o-swarm] could not label a discarded Jira issue", {
          key,
          error: String(error),
        });
        continue;
      }
      try {
        await transitionTo(manager, id, key, "Done");
      } catch (error) {
        logger.warn("[g2o-swarm] could not close a discarded Jira issue", {
          key,
          error: String(error),
        });
      }
    }
    // Still present in Jira: listed so they can be deleted by hand.
    return keys;
  },

  writtenKeys(toolName, args, output) {
    if (!WRITE_TOOL.test(toolName)) return [];
    const record = (args ?? {}) as Record<string, unknown>;
    const value = jiraValue(output);
    const result = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    return issueKeysIn([record.issueIdOrKey, record.issueKey, result.key]).filter((key) =>
      key.startsWith(`${PROJECT}-`),
    );
  },
};
