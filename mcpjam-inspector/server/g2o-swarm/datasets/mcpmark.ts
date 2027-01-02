/**
 * MCPMark G2O suites: Docs (Notion, 38 tasks), Repo (GitHub, 33 tasks), and
 * Databases PostgreSQL (Neon & Supabase, 31 tasks each). Runs one task per wave
 * and grades end state via MCPMark's upstream deterministic `verify.py`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolSet } from "ai";
import type { McpmarkBackend, McpmarkPreparedState } from "../environments/mcpmark-backends.js";
import type { Suite, SuiteSession } from "../suite.js";
import type { G2OTask, Verification } from "../types.js";
import { benchDir, loadArchivedGoal } from "./workbench.js";

function formatMcpmarkOpeningMessage(
  task: G2OTask,
  serverId: string,
  prepared?: McpmarkPreparedState,
): string {
  const note = task.server_notes?.[serverId] ?? "";
  const ctx = [task.context, note].filter(Boolean).join("\n");
  let prompt = ctx ? `Context: ${ctx}\n\nRequest: ${task.turns.join(" ")}` : task.turns.join(" ");
  if (prepared?.repositoryUrl) {
    const cleanUrl = prepared.repositoryUrl.replace(/\.git$/i, "").replace(/\/+$/, "");
    const parts = cleanUrl.split("/");
    const owner = prepared.evalOrg || parts[parts.length - 2] || "";
    const repo = prepared.repoName || parts[parts.length - 1] || "";
    if (owner && repo) {
      if (owner !== "mcpmark-eval") {
        prompt = prompt.replaceAll(`mcpmark-eval/${repo}`, `${owner}/${repo}`);
      }
      prompt = `Please execute the following task in my repository ${owner}/${repo} (${prepared.repositoryUrl}):\n\n${prompt}`;
    } else {
      prompt = `Target repository URL: ${prepared.repositoryUrl}\n\n${prompt}`;
    }
  }
  return prompt;
}

export function loadMcpmarkTasks(backend: McpmarkBackend): G2OTask[] {
  const rows = readFileSync(join(benchDir(), "data", backend.datasetSubdir, "tasks.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as G2OTask);
  if (!backend.serviceFilter) return rows;
  return rows.filter((t) => t.source.service === backend.serviceFilter);
}

export function makeMcpmarkSuite(backend: McpmarkBackend): Suite {
  const byId = () => new Map(loadMcpmarkTasks(backend).map((t) => [t.goal_id, t]));
  return {
    info: {
      id: backend.suiteId,
      label: `MCPMark ${backend.product} on ${backend.label}`,
      split: "main",
      dataset: {
        id: backend.serviceFilter ? `mcpmark-${backend.serviceFilter}` : "mcpmark-postgres",
        label:
          backend.serviceFilter === "notion"
            ? "MCPMark Notion (38 tasks)"
            : backend.serviceFilter === "github"
              ? "MCPMark GitHub (33 tasks)"
              : `MCPMark PostgreSQL (${backend.label}, 14 tasks)`,
      },
      environment: { id: backend.id, label: backend.label },
      product: backend.product,
      userRole: "an engineer working in " + backend.product,
    },
    readiness: () => backend.readiness(),
    tasks: () => loadMcpmarkTasks(backend),
    task: (goalId) => byId().get(goalId) ?? loadArchivedGoal(goalId, "databases"),
    group: (task) => {
      const level = String(task.source.level ?? "standard");
      const db = String(task.source.initial_state ?? "");
      return {
        id: `${backend.suiteId}-${level}`,
        label: db ? `${level}: ${db}` : level,
      };
    },
    planWaves: (tasks) => [...tasks].sort((a, b) => a.goal_id.localeCompare(b.goal_id)).map((t) => [t.goal_id]),
    openingMessage: (task) => formatMcpmarkOpeningMessage(task, backend.serverId),
    agentSystemPrompt:
      `You are a helpful assistant with access to ${backend.product} through MCP tools. ` +
      "Complete the requested repository, document, or database task accurately.",
    async open(): Promise<SuiteSession> {
      const manager = backend.createManager();
      let lastTask: G2OTask | undefined;
      const preparedStates = new Map<string, McpmarkPreparedState>();
      return {
        async tools() {
          return (await manager.getToolsForAiSdk([backend.serverId])) as ToolSet;
        },
        openingMessage(task) {
          return formatMcpmarkOpeningMessage(task, backend.serverId, preparedStates.get(task.goal_id));
        },
        async prepare() {},
        async prepareWave(tasks) {
          for (const task of tasks) {
            lastTask = task;
            const prepared = await backend.prepareTask?.(task);
            if (prepared) {
              preparedStates.set(task.goal_id, prepared);
            }
          }
        },
        writtenKeys: () => [],
        async verifyWave(sessions) {
          const verifications: Verification[] = [];
          for (const { task } of sessions) {
            lastTask = task;
            const outcome = await backend.verifyTask(task, preparedStates.get(task.goal_id));
            verifications.push({
              pass: outcome.pass,
              missingOrWrong: outcome.pass ? [] : [outcome.details || "MCPMark verify.py failed"],
              collateral: [],
              changed: {},
              created: [],
            });
          }
          return { verifications, unattributed: [] };
        },
        async reset() {
          const prepared = lastTask ? preparedStates.get(lastTask.goal_id) : undefined;
          const leftovers = await backend.resetTask(lastTask, prepared);
          if (lastTask) preparedStates.delete(lastTask.goal_id);
          return leftovers;
        },
        async close() {
          await manager.disconnectAllServers();
        },
      };
    },
  };
}
