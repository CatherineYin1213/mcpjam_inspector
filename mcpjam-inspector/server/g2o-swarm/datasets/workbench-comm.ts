/**
 * WorkBench Communication suite (`workbench-comm`: 75 goals spanning Gmail,
 * Google Calendar, and combined Gmail + Calendar) with deterministic end-state
 * and collateral verification against `data/workbench_comm/fixture.json`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolSet } from "ai";
import {
  commBackend,
  type CommEmailRow,
  type CommEventRow,
  type CommSnapshot,
} from "../environments/comm-backend.js";
import type { Suite, SuiteSession } from "../suite.js";
import type { CommStateDiffTruth, G2OTask, Verification } from "../types.js";
import { benchDir, loadArchivedGoal } from "./workbench.js";

export type CommFixture = {
  emails: Map<string, CommEmailRow>;
  events: Map<string, CommEventRow>;
};

export function loadCommTasks(): G2OTask[] {
  return readFileSync(join(benchDir(), "data", "workbench_comm", "tasks_75.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as G2OTask);
}

export function loadCommFixture(): CommFixture {
  const parsed = JSON.parse(
    readFileSync(join(benchDir(), "data", "workbench_comm", "fixture.json"), "utf8"),
  ) as { emails: CommEmailRow[]; events: CommEventRow[] };
  return {
    emails: new Map(parsed.emails.map((e) => [e.email_id, e])),
    events: new Map(parsed.events.map((e) => [e.event_id, e])),
  };
}

function norm(v: unknown): string {
  return String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function emailCreatedMatches(actual: Partial<CommEmailRow>, exp: Record<string, string>): boolean {
  if (exp["sender/recipient"] && !norm(actual["sender/recipient"]).includes(norm(exp["sender/recipient"]))) {
    return false;
  }
  if (exp.subject && !norm(actual.subject).includes(norm(exp.subject))) return false;
  if (exp.body && !norm(actual.body).includes(norm(exp.body))) return false;
  return true;
}

function eventCreatedMatches(actual: Partial<CommEventRow>, exp: Record<string, string>): boolean {
  if (exp.event_name && norm(actual.event_name) !== norm(exp.event_name)) return false;
  if (exp.participant_email && norm(actual.participant_email) !== norm(exp.participant_email)) {
    return false;
  }
  if (exp.event_start && norm(actual.event_start) !== norm(exp.event_start)) return false;
  if (exp.duration && norm(actual.duration) !== norm(exp.duration)) return false;
  return true;
}

export function verifyCommSession(args: {
  task: G2OTask;
  fixture: CommFixture;
  snapshot: CommSnapshot;
}): Verification {
  const { task, fixture, snapshot } = args;
  const truth = task.ground_truth as CommStateDiffTruth;
  const missingOrWrong: string[] = [];
  const collateral: string[] = [];
  const changed: Record<string, Record<string, [unknown, unknown]>> = {};

  // Emails
  for (const id of truth.emails.deleted) {
    if (snapshot.emails.has(id)) missingOrWrong.push(`email ${id} should be deleted`);
  }
  for (const [id] of fixture.emails) {
    if (!snapshot.emails.has(id) && !truth.emails.deleted.includes(id)) {
      collateral.push(`email ${id} deleted unexpectedly`);
    }
  }
  const unmatchedEmails = [...snapshot.extraEmails];
  for (const exp of truth.emails.created) {
    const idx = unmatchedEmails.findIndex((e) => emailCreatedMatches(e, exp));
    if (idx >= 0) unmatchedEmails.splice(idx, 1);
    else missingOrWrong.push(`send/draft email "${exp.subject ?? exp["sender/recipient"] ?? "email"}"`);
  }
  for (const extra of unmatchedEmails) collateral.push(`unexpected email "${extra.subject ?? extra.key}"`);

  // Events
  const eventFields = ["event_name", "participant_email", "event_start", "duration"] as const;
  for (const [id, expected] of Object.entries(truth.events.changed)) {
    const cur = snapshot.events.get(id);
    for (const [field, want] of Object.entries(expected)) {
      const got = cur ? (cur as Record<string, unknown>)[field] : undefined;
      if (norm(got) !== norm(want)) {
        missingOrWrong.push(`event ${id}.${field}: expected "${want}", got "${String(got ?? "")}"`);
      }
    }
  }
  for (const [id, base] of fixture.events) {
    const cur = snapshot.events.get(id);
    if (!cur) {
      if (!truth.events.deleted.includes(id)) collateral.push(`event ${id} deleted unexpectedly`);
      continue;
    }
    const diff: Record<string, [unknown, unknown]> = {};
    const allowed = Object.keys(truth.events.changed[id] ?? {});
    for (const field of eventFields) {
      if (norm(cur[field]) !== norm(base[field])) {
        diff[field] = [base[field], cur[field]];
        if (!allowed.includes(field)) {
          collateral.push(`event ${id}.${field}: "${base[field]}" -> "${cur[field]}"`);
        }
      }
    }
    if (Object.keys(diff).length > 0) changed[`event:${id}`] = diff;
  }
  for (const id of truth.events.deleted) {
    if (snapshot.events.has(id)) missingOrWrong.push(`event ${id} should be deleted`);
  }
  const unmatchedEvents = [...snapshot.extraEvents];
  for (const exp of truth.events.created) {
    const idx = unmatchedEvents.findIndex((e) => eventCreatedMatches(e, exp));
    if (idx >= 0) unmatchedEvents.splice(idx, 1);
    else missingOrWrong.push(`create event "${exp.event_name ?? "meeting"}" at ${exp.event_start ?? ""}`);
  }
  for (const extra of unmatchedEvents) collateral.push(`unexpected event "${extra.event_name ?? extra.key}"`);

  return {
    pass: missingOrWrong.length === 0 && collateral.length === 0,
    missingOrWrong,
    collateral,
    changed,
    created: [
      ...snapshot.extraEmails.map((e) => e.key),
      ...snapshot.extraEvents.map((e) => e.key),
    ],
  };
}

export function makeCommSuite(): Suite {
  const byId = () => new Map(loadCommTasks().map((t) => [t.goal_id, t]));
  return {
    info: {
      id: commBackend.suiteId,
      label: `WorkBench Communication on ${commBackend.label}`,
      split: "main",
      dataset: { id: "workbench_comm", label: "WorkBench Communication (9 tasks)" },
      environment: { id: commBackend.id, label: commBackend.label },
      product: commBackend.product,
      userRole: "an employee named Sam at Atlas",
    },
    readiness: () => commBackend.readiness(),
    tasks: loadCommTasks,
    task: (goalId) => byId().get(goalId) ?? loadArchivedGoal(goalId, "communication"),
    group: (task) => {
      const id = task.source.template_id ?? task.goal_id;
      const split = String(task.source.split ?? "comm");
      return { id, label: `${split}: ${task.source.base_template ?? id}` };
    },
    planWaves: (tasks) => [...tasks].sort((a, b) => a.goal_id.localeCompare(b.goal_id)).map((t) => [t.goal_id]),
    openingMessage: (task) =>
      `Context: ${task.context ?? "Today is Thursday, 2023-11-30."}\n\nRequest: ${task.turns.join(" ")}`,
    agentSystemPrompt:
      "You are a helpful assistant with access to Gmail and Google Calendar MCP tools. " +
      "Use them to complete Sam's email and calendar requests accurately.",
    async open(): Promise<SuiteSession> {
      const fixture = loadCommFixture();
      const manager = commBackend.createManager();
      return {
        async tools() {
          return (await manager.getToolsForAiSdk([...commBackend.serverIds])) as ToolSet;
        },
        async prepare() {
          await commBackend.reset();
        },
        writtenKeys: commBackend.writtenKeys,
        async verifyWave(sessions) {
          const snapshot = await commBackend.snapshot(fixture.emails);
          return {
            verifications: sessions.map(({ task }) => verifyCommSession({ task, fixture, snapshot })),
            unattributed: [],
          };
        },
        reset: () => commBackend.reset(),
        async close() {
          await manager.disconnectAllServers();
        },
      };
    },
  };
}
