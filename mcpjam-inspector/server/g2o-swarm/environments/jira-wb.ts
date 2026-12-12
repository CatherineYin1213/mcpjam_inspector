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
import { MCPClientManager } from "@mcpjam/sdk";
import { benchDir, firstName, type WorkbenchWorld } from "../datasets/workbench.js";
import {
  issueKeysIn,
  localAuthHeaders,
  localCredentialProblem,
  toolResultValue,
} from "../mcp-util.js";
import type { SnapRow, Snapshot, WorkbenchBackend } from "./workbench-backend.js";
import type { WbRow } from "../types.js";
import { logger } from "../../utils/logger.js";

const ATLASSIAN_MCP_URL = "https://mcp.atlassian.com/v1/mcp";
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

let cloudIdCache: string | null = null;

/** The site's cloud id, from `getAccessibleAtlassianResources`. */
async function cloudId(manager: MCPClientManager): Promise<string> {
  if (cloudIdCache) return cloudIdCache;
  const site = port().site;
  const value = toolResultValue(
    await manager.executeTool(SERVER_ID, "getAccessibleAtlassianResources", {}),
  );
  const resources = (Array.isArray(value) ? value : []) as Array<{ id?: string; url?: string }>;
  const match = resources.find((r) => r.url?.includes(site)) ?? null;
  if (!match?.id) {
    throw new Error(
      `The Atlassian credential has no access to ${site}. Sign in to the Atlassian MCP with the account that owns the WB project.`,
    );
  }
  cloudIdCache = match.id;
  return match.id;
}

type JiraIssue = { key?: string; fields?: Record<string, unknown> };

function nameOf(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  const name = (raw as { name?: unknown } | null)?.name;
  return typeof name === "string" ? name : null;
}

function toSnapRow(issue: JiraIssue): SnapRow {
  const fields = issue.fields ?? {};
  const labels = (Array.isArray(fields.labels) ? fields.labels : []).filter(
    (label): label is string => typeof label === "string",
  );
  const parent = fields.parent as { key?: string; fields?: { summary?: string } } | undefined;
  const epicBoard = Object.entries(port().epics).find(([, key]) => key === parent?.key)?.[0];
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
    board: epicBoard ?? parent?.fields?.summary ?? null,
  };
}

function isSkipped(issue: JiraIssue): boolean {
  const fields = issue.fields ?? {};
  const labels = Array.isArray(fields.labels) ? fields.labels : [];
  return nameOf(fields.issuetype) === "Epic" || labels.includes(DISCARDED);
}

async function snapshot(manager: MCPClientManager, world: WorkbenchWorld): Promise<Snapshot> {
  const id = await cloudId(manager);
  const issues: JiraIssue[] = [];
  let nextPageToken: string | undefined;
  for (let page = 0; page < 20; page++) {
    const args: Record<string, unknown> = {
      cloudId: id,
      jql: `project = ${PROJECT} ORDER BY key ASC`,
      fields: SNAPSHOT_FIELDS,
      maxResults: 100,
    };
    if (nextPageToken) args.nextPageToken = nextPageToken;
    const value = toolResultValue(
      await manager.executeTool(SERVER_ID, "searchJiraIssuesUsingJql", args),
    ) as { issues?: JiraIssue[]; nextPageToken?: string; isLast?: boolean } | string;
    if (typeof value !== "object" || !Array.isArray(value.issues)) {
      throw new Error(`Unexpected Jira search result: ${String(value).slice(0, 200)}`);
    }
    issues.push(...value.issues);
    if (value.isLast || !value.nextPageToken || value.issues.length === 0) break;
    nextPageToken = value.nextPageToken;
  }
  const rows = new Map<string, SnapRow>();
  const extra: SnapRow[] = [];
  for (const issue of issues) {
    if (isSkipped(issue)) continue;
    const row = toSnapRow(issue);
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
  const value = toolResultValue(
    await manager.executeTool(SERVER_ID, "getTransitionsForJiraIssue", {
      cloudId: id,
      issueIdOrKey: key,
    }),
  ) as { transitions?: Array<{ id?: string; name?: string; to?: { name?: string } }> };
  const transition = (value?.transitions ?? []).find(
    (t) => t.to?.name === status || t.name === status,
  );
  if (!transition?.id) throw new Error(`${key}: no transition to ${status}`);
  await manager.executeTool(SERVER_ID, "transitionJiraIssue", {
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
  const epic = port().epics[row.board];
  await manager.executeTool(SERVER_ID, "editJiraIssue", {
    cloudId: id,
    issueIdOrKey: key,
    fields: {
      summary: row.task_name,
      labels: [`owner:${firstName(row.assigned_to_email)}`],
      duedate: row.due_date,
      ...(epic ? { parent: { key: epic } } : {}),
    },
  });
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
    return new MCPClientManager({
      [SERVER_ID]: {
        url: ATLASSIAN_MCP_URL,
        requestInit: { headers: localAuthHeaders(ATLASSIAN_MCP_URL) },
      },
    });
  },

  snapshot,

  async restore(manager, rows) {
    const id = await cloudId(manager);
    const failed: string[] = [];
    for (const { key, row, current } of rows) {
      try {
        await restoreOne(manager, id, key, row, current);
      } catch {
        failed.push(key);
      }
    }
    return failed;
  },

  async discard(manager, keys) {
    const id = await cloudId(manager);
    for (const key of keys) {
      // Hidden from later snapshots even if the transition fails.
      await manager.executeTool(SERVER_ID, "editJiraIssue", {
        cloudId: id,
        issueIdOrKey: key,
        fields: { labels: [DISCARDED], summary: `[g2o discarded] ${key}` },
      });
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
    const value = toolResultValue(output);
    const result = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    return issueKeysIn([record.issueIdOrKey, record.issueKey, result.key]).filter((key) =>
      key.startsWith(`${PROJECT}-`),
    );
  },
};
