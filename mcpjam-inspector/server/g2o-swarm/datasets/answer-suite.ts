/**
 * A read-only dataset on a read-only server, as a `Suite`: the opening message
 * is the benchmark question verbatim after the dataset's context line, and
 * grading checks the agent's replies against the expected answer. Nothing is
 * written, so there is no prepare or reset work and sessions never conflict.
 */
import type { ToolSet } from "ai";
import type { AnswerServer } from "../environments/answer-servers.js";
import type { Suite, SuiteSession } from "../suite.js";
import type { G2OTask } from "../types.js";
import { gradeAnswer, loadAnswerTasks, type AnswerDataset } from "./answer.js";

/** Sessions per wave: they share nothing, so this only caps load on the server and the model. */
const WAVE_SIZE = 5;

export function planAnswerWaves(tasks: G2OTask[]): string[][] {
  const ids = tasks.map((task) => task.goal_id).sort();
  const waves: string[][] = [];
  for (let i = 0; i < ids.length; i += WAVE_SIZE) waves.push(ids.slice(i, i + WAVE_SIZE));
  return waves;
}

export function makeAnswerSuite(dataset: AnswerDataset, server: AnswerServer): Suite {
  const byId = () => new Map(loadAnswerTasks(dataset).map((task) => [task.goal_id, task]));
  return {
    info: {
      id: `${dataset.id}-${server.id}`,
      label: `${dataset.label.split(" (")[0]} on ${server.label}`,
      dataset: { id: dataset.id, label: dataset.label },
      environment: { id: server.id, label: server.label },
      product: server.product,
      userRole: dataset.userRole,
    },
    readiness: () => server.readiness(),
    tasks: () => loadAnswerTasks(dataset),
    task: (goalId) => byId().get(goalId),
    group: dataset.group,
    planWaves: planAnswerWaves,
    openingMessage: (task) =>
      `${task.context ? `Context: ${task.context}\n\n` : ""}Request: ${task.turns.join(" ")}`,
    agentSystemPrompt:
      `You are a helpful assistant with access to ${server.product} through tools. ` +
      "Use the tools to answer the user's question.",
    async open(): Promise<SuiteSession> {
      const manager = server.createManager();
      return {
        async tools() {
          return (await manager.getToolsForAiSdk([server.serverId])) as ToolSet;
        },
        async prepare() {},
        writtenKeys: () => [],
        async verifyWave(sessions, { judgeModel }) {
          // The judge model grades open-ended answers, as SimpleQA's and FRAMES' raters do.
          const verifications = await Promise.all(
            sessions.map(({ task, answer }) => gradeAnswer(task, answer, judgeModel)),
          );
          return { verifications, unattributed: [] };
        },
        async reset() {
          return [];
        },
        async close() {
          await manager.disconnectAllServers();
        },
      };
    },
  };
}
