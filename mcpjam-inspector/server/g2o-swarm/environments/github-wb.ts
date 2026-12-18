/**
 * GitHub WB: the WorkBench rows loaded as issues in `Xiumiao19/g2o-workbench`
 * (see `data/workbench/id_map_github.json`). Uses the GitHub remote MCP with
 * the developer's local credential (`MCPJAM_LOCAL_SECRETS=1`).
 *
 * Mapping: title = task_name, labels owner:<first>, board:back-end|front-end|design,
 * status:backlog|in-progress|in-review when open, state closed (= Completed, no
 * status label), body "WorkBench ID: <id> | Due: YYYY-MM-DD | Assignee: <email>".
 *
 * Note: `eval:setup` stores `X-MCP-Readonly: true` on the GitHub MCP entry;
 * `createManager()` strips that header so G2O swarm runs can mutate and reset
 * the dedicated test repo. GitHub MCP cannot delete issues, so created issues
 * are closed, relabelled `g2o-discarded`, and hidden from later snapshots.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MCPClientManager } from "@mcpjam/sdk";
import { BenchMcpClientManager } from "./bench-mcp-client.js";
import { benchDir, firstName, type WorkbenchWorld } from "../datasets/workbench.js";
import {
  assertToolOk,
  localAuthHeaders,
  localCredentialProblem,
  toolResultValue,
} from "../mcp-util.js";
import { logger } from "../../utils/logger.js";
import type { SnapRow, Snapshot, WorkbenchBackend } from "./workbench-backend.js";

const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/";
const SERVER_ID = "github_wb";
const ID_MAP_FILE = "id_map_github.json";
const DISCARDED = "g2o-discarded";
const WRITE_TOOL =
  /^(issue_write|create_issue|update_issue|sub_issue_write|add_.*label|remove_.*label|set_.*label)/i;
const DUE_RE = /\bDue:\s*(\d{4}-\d{2}-\d{2})\b/i;
const ISSUE_URL_RE = /\/issues\/(\d+)\b/g;

const TO_STATUS_LABEL: Record<string, string> = {
  Backlog: "status:backlog",
  "In Progress": "status:in-progress",
  "In Review": "status:in-review",
};

const FROM_STATUS_LABEL: Record<string, string> = {
  "status:backlog": "Backlog",
  "status:in-progress": "In Progress",
  "status:in-review": "In Review",
};

const TO_BOARD_LABEL: Record<string, string> = {
  "Back end": "board:back-end",
  "Front end": "board:front-end",
  Design: "board:design",
};

const FROM_BOARD_LABEL: Record<string, string> = {
  "board:back-end": "Back end",
  "board:front-end": "Front end",
  "board:design": "Design",
};

type RepoInfo = { owner: string; repo: string };

let repoInfoCache: RepoInfo | null = null;
function targetRepo(): RepoInfo {
  if (repoInfoCache) return repoInfoCache;
  const file = JSON.parse(
    readFileSync(join(benchDir(), "data", "workbench", ID_MAP_FILE), "utf8"),
  ) as { repo?: string };
  const slug = String(file.repo ?? "").trim().split(/\s+/)[0] ?? "";
  const [owner, repo] = slug.split("/");
  if (!owner || !repo) {
    throw new Error(`Invalid repo "${String(file.repo)}" in ${ID_MAP_FILE}.`);
  }
  repoInfoCache = { owner, repo };
  return repoInfoCache;
}

/** Strips `X-MCP-Readonly` so G2O swarm runs can write and reset issues. */
export function writableGitHubHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== "x-mcp-readonly") out[key] = value;
  }
  return out;
}

function extractNames(list: unknown[]): string[] {
  return list
    .map((item) =>
      typeof item === "string"
        ? item
        : (item as { name?: unknown } | null)?.name,
    )
    .filter((name): name is string => typeof name === "string");
}

function labelNames(raw: unknown): string[] {
  if (Array.isArray(raw)) return extractNames(raw);
  const nodes = (raw as { nodes?: unknown } | null)?.nodes;
  return Array.isArray(nodes) ? extractNames(nodes) : [];
}

function parseIssueNumber(key: string): number | null {
  const match = /^#?(\d+)$/.exec(key.trim());
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function toSnapRow(issue: Record<string, unknown>, labels: string[]): SnapRow {
  const owner = labels
    .filter((name) => name.startsWith("owner:"))
    .map((name) => name.slice("owner:".length))
    .sort()
    .join(",");
  const state = String(issue.state ?? "").toLowerCase();
  const statusLabel = labels.find((name) => name in FROM_STATUS_LABEL);
  const listName =
    state === "closed"
      ? "Completed"
      : statusLabel
        ? FROM_STATUS_LABEL[statusLabel]
        : "";
  const boardLabel = labels.find((name) => name in FROM_BOARD_LABEL);
  const body = typeof issue.body === "string" ? issue.body : "";
  const dueMatch = DUE_RE.exec(body);
  const key =
    issue.number !== undefined && issue.number !== null
      ? `#${String(issue.number)}`
      : String(issue.id ?? "");
  return {
    key,
    task_name: String(issue.title ?? ""),
    owner,
    list_name: listName,
    due_date: dueMatch ? dueMatch[1] : null,
    board: boardLabel ? FROM_BOARD_LABEL[boardLabel] : null,
  };
}

async function snapshot(
  manager: MCPClientManager,
  world: WorkbenchWorld,
): Promise<Snapshot> {
  const { owner, repo } = targetRepo();
  const issues: Record<string, unknown>[] = [];
  let after: string | undefined;
  for (let page = 0; page < 10; page++) {
    const args: Record<string, unknown> = {
      owner,
      repo,
      perPage: 100,
      ...(after ? { after } : {}),
    };
    const value = toolResultValue(
      assertToolOk(
        "list_issues",
        await manager.executeTool(SERVER_ID, "list_issues", args),
      ),
    );
    const record =
      value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    const items = Array.isArray(value)
      ? (value as Record<string, unknown>[])
      : Array.isArray(record?.issues)
        ? (record.issues as Record<string, unknown>[])
        : null;
    if (!items) {
      throw new Error(
        `Unexpected GitHub list_issues result: ${String(value).slice(0, 200)}`,
      );
    }
    issues.push(...items);
    const pageInfo = record?.pageInfo as
      | { hasNextPage?: boolean; endCursor?: string }
      | undefined;
    const next =
      (record?.nextCursor as string | undefined) ??
      (pageInfo?.hasNextPage ? pageInfo.endCursor : undefined);
    if (!next || items.length === 0) break;
    after = next;
  }

  const rows = new Map<string, SnapRow>();
  const extra: SnapRow[] = [];
  for (const issue of issues) {
    if (issue.pull_request != null) continue;
    const labels = labelNames(issue.labels);
    if (labels.includes(DISCARDED)) continue;
    const row = toSnapRow(issue, labels);
    const id = world.keyToId.get(row.key);
    if (id) rows.set(id, row);
    else extra.push(row);
  }
  return { rows, extra };
}

function addIssueKey(keys: Set<string>, raw: unknown): void {
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0) {
    keys.add(`#${raw}`);
    return;
  }
  if (typeof raw === "string") {
    const num = parseIssueNumber(raw);
    if (num !== null) keys.add(`#${num}`);
  }
}

function addIssueKeysFromUrl(keys: Set<string>, raw: unknown): void {
  if (typeof raw !== "string") return;
  for (const match of raw.matchAll(ISSUE_URL_RE)) {
    const num = Number(match[1]);
    if (Number.isSafeInteger(num) && num > 0) keys.add(`#${num}`);
  }
}

export const githubWb: WorkbenchBackend = {
  id: "github-wb",
  label: "GitHub WB",
  product: "GitHub",
  serverId: SERVER_ID,
  idMapFile: ID_MAP_FILE,
  mappingText:
    "You manage GitHub issues in repository Xiumiao19/g2o-workbench. " +
    "Each issue is a project task (title = task name). " +
    "The task owner is the owner:<first name> label (the body also has an Assignee: <email> line; keep both in sync when reassigning). " +
    "The board is a label: board:back-end, board:front-end, or board:design. " +
    "Lists map to open issues with labels status:backlog, status:in-progress, or status:in-review, and Completed maps to closed issues (with no status label). " +
    "The due date is in the issue body as Due: YYYY-MM-DD (alongside WorkBench ID: <id>).",

  readiness() {
    const problem = localCredentialProblem(GITHUB_MCP_URL, "GitHub");
    return problem ? [problem] : [];
  },

  createManager() {
    return new BenchMcpClientManager({
      [SERVER_ID]: {
        url: GITHUB_MCP_URL,
        requestInit: {
          headers: writableGitHubHeaders(localAuthHeaders(GITHUB_MCP_URL)),
        },
      },
    });
  },

  snapshot,

  async restore(manager, rows) {
    const { owner, repo } = targetRepo();
    const failed: string[] = [];
    for (const { key, row } of rows) {
      const issueNumber = parseIssueNumber(key);
      if (issueNumber === null) {
        failed.push(key);
        continue;
      }
      const isCompleted = row.list_name === "Completed";
      const boardLabel = TO_BOARD_LABEL[row.board];
      const statusLabel = isCompleted ? undefined : TO_STATUS_LABEL[row.list_name];
      const labels = [
        `owner:${firstName(row.assigned_to_email)}`,
        ...(boardLabel ? [boardLabel] : []),
        ...(statusLabel ? [statusLabel] : []),
      ];
      try {
        assertToolOk(
          "issue_write",
          await manager.executeTool(SERVER_ID, "issue_write", {
            method: "update",
            owner,
            repo,
            issue_number: issueNumber,
            title: row.task_name,
            body: `WorkBench ID: ${row.task_id} | Due: ${row.due_date} | Assignee: ${row.assigned_to_email}`,
            state: isCompleted ? "closed" : "open",
            ...(isCompleted ? { state_reason: "completed" } : {}),
            labels,
          }),
        );
      } catch (error) {
        logger.warn("[g2o-swarm] could not restore a GitHub issue", {
          key,
          error: String(error),
        });
        failed.push(key);
      }
    }
    return failed;
  },

  async discard(manager, keys) {
    const { owner, repo } = targetRepo();
    for (const key of keys) {
      const issueNumber = parseIssueNumber(key);
      if (issueNumber === null) {
        logger.warn("[g2o-swarm] skipping non-numeric GitHub issue key on discard", {
          key,
        });
        continue;
      }
      try {
        assertToolOk(
          "issue_write",
          await manager.executeTool(SERVER_ID, "issue_write", {
            method: "update",
            owner,
            repo,
            issue_number: issueNumber,
            title: `[g2o discarded] ${key}`,
            state: "closed",
            state_reason: "not_planned",
            labels: [DISCARDED],
          }),
        );
      } catch (error) {
        logger.warn("[g2o-swarm] could not close a discarded GitHub issue", {
          key,
          error: String(error),
        });
      }
    }
    // Still present in GitHub: listed so they can be deleted by hand.
    return keys;
  },

  writtenKeys(toolName, args, output) {
    if (!WRITE_TOOL.test(toolName)) return [];
    const keys = new Set<string>();
    const argRecord = (args ?? {}) as Record<string, unknown>;
    addIssueKey(keys, argRecord.issue_number);
    addIssueKey(keys, argRecord.number);

    const value = toolResultValue(output);
    if (typeof value === "string") {
      addIssueKeysFromUrl(keys, value);
    } else if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      const nested =
        record.issue && typeof record.issue === "object"
          ? (record.issue as Record<string, unknown>)
          : undefined;
      addIssueKey(keys, record.number);
      addIssueKey(keys, record.issue_number);
      addIssueKey(keys, nested?.number);
      addIssueKey(keys, nested?.issue_number);
      addIssueKeysFromUrl(keys, record.url);
      addIssueKeysFromUrl(keys, record.html_url);
      addIssueKeysFromUrl(keys, nested?.url);
      addIssueKeysFromUrl(keys, nested?.html_url);
    }
    return [...keys];
  },
};
