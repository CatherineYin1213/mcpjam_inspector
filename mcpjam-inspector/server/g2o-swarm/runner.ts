/**
 * Orchestrates a G2O swarm run for one suite (dataset × environment): put the
 * environment at its initial state, run each wave's sessions concurrently,
 * verify the end state, reset, then label, judge and report. Runs in the local
 * inspector server; state lives in `store.ts`.
 */
import { randomUUID } from "node:crypto";
import type { ModelMessage, ToolSet } from "ai";
import { runAgentTurn, type AgentTurn } from "./agent.js";
import { checkCodex, openCodexSession, type CodexSession } from "./codex.js";
import { withEnvironmentHeld } from "./environment-restore.js";
import { judgeSession } from "./judge.js";
import { DEFAULT_MODEL, modelSetupProblem } from "./llm.js";
import { nextPersonaTurn, personaFor } from "./persona.js";
import { buildReport, summarize } from "./report.js";
import { behaviorTags, classifySession, groundTruthOutcome, primaryBehavior } from "./signals.js";
import { saveRun } from "./store.js";
import type { Suite, SuiteSession } from "./suite.js";
import { getSuite } from "./suites.js";
import { logger } from "../utils/logger.js";
import type { RunConfig, RunRecord, SessionRecord } from "./types.js";

const active = new Map<string, AbortController>();

export function readiness(suite: Suite): { ready: boolean; reasons: string[] } {
  const reasons = [...suite.readiness()];
  const modelProblem = modelSetupProblem();
  if (modelProblem) reasons.push(modelProblem);
  return { ready: reasons.length === 0, reasons };
}

export function defaultConfig(partial: Partial<RunConfig>): RunConfig {
  const harness = partial.harness ?? "direct";
  if (harness !== "direct" && harness !== "codex") {
    throw new Error("Choose Direct API or Codex App Server.");
  }
  const agentModel = harness === "codex"
    ? partial.agentModel?.trim().replace(/^openai\//, "")
    : partial.agentModel || DEFAULT_MODEL;
  if (!agentModel) throw new Error("Choose a Codex model before starting a run.");
  const suite = getSuite(partial.suite);
  const goalIds = (partial.goalIds?.length ? partial.goalIds : suite.tasks().map((t) => t.goal_id)).filter(
    (id) => suite.task(id) !== undefined,
  );
  return {
    harness,
    ...(harness === "codex" ? { reasoningEffort: "medium" as const } : {}),
    suite: suite.info.id,
    goalIds,
    trials: Math.min(Math.max(partial.trials ?? 1, 1), 5),
    maxPersonaTurns: Math.min(Math.max(partial.maxPersonaTurns ?? 3, 1), 6),
    maxAgentSteps: Math.min(Math.max(partial.maxAgentSteps ?? 20, 4), 40),
    agentModel,
    personaModel: partial.personaModel || DEFAULT_MODEL,
    judgeModel: partial.judgeModel || DEFAULT_MODEL,
  };
}

export function startRun(partial: Partial<RunConfig>): RunRecord {
  const suite = getSuite(partial.suite);
  const check = readiness(suite);
  if (!check.ready) throw new Error(check.reasons.join(" "));
  if (active.size) throw new Error("A G2O swarm run is already in progress.");
  const config = defaultConfig(partial);
  if (!config.goalIds.length) throw new Error("Pick at least one goal.");
  const run: RunRecord = {
    id: `g2o_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    status: "running",
    phase: `Connecting to ${suite.info.environment.label}`,
    config,
    waves: suite.planWaves(config.goalIds.map((id) => suite.task(id)!)),
    sessions: [],
    unattributed: [],
    leftovers: [],
  };
  saveRun(run);
  const handle = new AbortController();
  active.set(run.id, handle);
  // Evaluate iterations on the same environment wait until this run resets it.
  void withEnvironmentHeld(suite.info.environment.id, () => execute(run, suite, handle.signal)).finally(() =>
    active.delete(run.id),
  );
  return run;
}

export function stopRun(id: string): boolean {
  const handle = active.get(id);
  if (!handle) return false;
  handle.abort(new Error("Stopped."));
  return true;
}

async function resetEnvironment(env: SuiteSession, run: RunRecord): Promise<void> {
  const leftovers = await env.reset();
  run.leftovers = [...new Set([...run.leftovers, ...leftovers])];
}

type SessionContext = {
  suite: Suite;
  env: SuiteSession;
  tools: ToolSet;
  config: RunConfig;
  signal: AbortSignal;
  save: () => void;
};

async function runSession(session: SessionRecord, opening: string, ctx: SessionContext): Promise<void> {
  const { suite, env, tools, config, save } = ctx;
  const startedAt = Date.now();
  session.status = "running";
  session.messages.push({ role: "user", text: opening, at: Date.now() });
  const history: ModelMessage[] = [{ role: "user", content: opening }];
  let codex: CodexSession | undefined;
  try {
    ctx.signal.throwIfAborted();
    if (config.harness === "codex") {
      codex = await openCodexSession({
        model: config.agentModel, systemPrompt: suite.agentSystemPrompt,
        writtenKeys: env.writtenKeys, tools, maxSteps: config.maxAgentSteps,
        calls: session.toolCalls, signal: ctx.signal,
      });
    }
    let message = opening;
    for (let turn = 0; turn <= config.maxPersonaTurns; turn++) {
      ctx.signal.throwIfAborted();
      let agent: Pick<AgentTurn, "text" | "usage">;
      if (codex) {
        agent = await codex.turn(message, history);
        // Codex owns the full thread. The local history supplies tool execution context.
        history.push({ role: "assistant", content: agent.text });
      } else {
        const direct = await runAgentTurn({
          model: config.agentModel, systemPrompt: suite.agentSystemPrompt,
          writtenKeys: env.writtenKeys, tools, history, maxSteps: config.maxAgentSteps,
        });
        session.toolCalls.push(...direct.toolCalls);
        history.push(...direct.responseMessages);
        agent = direct;
      }
      session.usage.inputTokens += agent.usage.inputTokens;
      session.usage.outputTokens += agent.usage.outputTokens;
      session.messages.push({ role: "assistant", text: agent.text || "(no reply)", at: Date.now() });
      save();
      ctx.signal.throwIfAborted();
      let persona: Awaited<ReturnType<typeof nextPersonaTurn>>;
      try {
        persona = await nextPersonaTurn({
          model: config.personaModel,
          persona: session.persona,
          world: { userRole: suite.info.userRole, product: suite.info.product },
          opening,
          messages: session.messages,
          forceEnd: turn === config.maxPersonaTurns,
        });
      } catch (error) {
        // The simulated user failed, not the agent: keep the session gradeable.
        session.endReason = "persona_error";
        session.error = `Simulated user failed: ${error instanceof Error ? error.message : String(error)}`;
        break;
      }
      session.messages.push({ role: "user", text: persona.message, at: Date.now() });
      if (persona.action === "end") {
        session.selfReport = persona.selfReport;
        session.endReason = turn === config.maxPersonaTurns ? "max_turns" : "persona_ended";
        break;
      }
      message = persona.message;
      history.push({ role: "user", content: message });
    }
    session.status = "done";
  } catch (error) {
    session.status = "errored";
    session.endReason = "agent_error";
    session.error = error instanceof Error ? error.message : String(error);
  } finally {
    await codex?.close().catch((error: unknown) => {
      logger.warn("[g2o-swarm] Codex shutdown failed", { error: String(error) });
    });
  }
  session.latencyMs = Date.now() - startedAt;
  save();
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

async function execute(run: RunRecord, suite: Suite, signal: AbortSignal): Promise<void> {
  const save = () => saveRun(run);
  let env: SuiteSession | null = null;
  let needsReset = false;
  try {
    if (run.config.harness === "codex") {
      run.phase = "Checking the local Codex model";
      save();
      await checkCodex(run.config.agentModel, signal);
    }
    signal.throwIfAborted();
    env = await suite.open();
    const tools = await env.tools();
    run.phase = "Checking the environment matches its initial state";
    save();
    await env.prepare();
    const ctx: SessionContext = { suite, env, tools, config: run.config, save, signal };

    let personaIndex = 0;
    for (let trial = 1; trial <= run.config.trials; trial++) {
      for (let w = 0; w < run.waves.length; w++) {
        signal.throwIfAborted();
        run.phase = `Trial ${trial}/${run.config.trials}, wave ${w + 1}/${run.waves.length}`;
        const sessions = run.waves[w].map((goalId) => {
          const task = suite.task(goalId)!;
          const session: SessionRecord = {
            id: `${goalId}-t${trial}`,
            goalId,
            templateId: suite.group(task).id,
            wave: w + 1,
            trial,
            persona: personaFor(personaIndex++),
            status: "queued",
            messages: [],
            toolCalls: [],
            usage: { inputTokens: 0, outputTokens: 0 },
            latencyMs: 0,
          };
          run.sessions.push(session);
          return session;
        });
        save();
        needsReset = true;
        // Each native session owns a CLI process. Bound local memory even for a 50-goal wave.
        const limit = run.config.harness === "codex" ? 2 : sessions.length;
        await mapLimit(sessions, limit, async (s) => {
          if (!signal.aborted) await runSession(s, suite.openingMessage(suite.task(s.goalId)!), ctx);
        });
        signal.throwIfAborted();
        run.phase = `${run.phase}: verifying and resetting`;
        save();
        // A session that errored before touching any tool never attempted the
        // goal; grading its end state would count no-op goals as passes.
        const graded = sessions.filter((s) => !(s.status === "errored" && s.toolCalls.length === 0));
        const { verifications, unattributed } = await env.verifyWave(
          graded.map((s) => ({
            task: suite.task(s.goalId)!,
            wroteKeys: new Set(s.toolCalls.flatMap((c) => c.wroteKeys)),
            answer: s.messages
              .filter((m) => m.role === "assistant")
              .map((m) => m.text)
              .join("\n\n"),
          })),
          { judgeModel: run.config.judgeModel },
        );
        graded.forEach((s, i) => {
          s.verification = verifications[i];
        });
        if (unattributed.length) run.unattributed.push({ wave: w + 1, trial, keys: unattributed });
        await resetEnvironment(env, run);
        needsReset = false;
        save();
      }
    }

    run.phase = "Labelling sessions and running the judge";
    save();
    await mapLimit(run.sessions, 3, async (s) => {
      if (signal.aborted) return;
      const task = suite.task(s.goalId)!;
      const tags = behaviorTags(s);
      s.signals = {
        goal: suite.group(task).label,
        behaviorTags: tags,
        primaryBehavior: primaryBehavior(tags),
        outcome: groundTruthOutcome(task, s),
      };
      if (s.messages.length) {
        try {
          Object.assign(
            s.signals,
            await classifySession({ model: run.config.judgeModel, product: suite.info.product, session: s }),
          );
        } catch (error) {
          s.signals.sentimentReason = `classifier failed: ${error instanceof Error ? error.message : String(error)}`;
        }
        s.judge = await judgeSession({
          model: run.config.judgeModel,
          task,
          session: s,
          opening: suite.openingMessage(task),
        });
      }
      save();
    });

    signal.throwIfAborted();
    run.phase = "Writing the report";
    save();
    const report = buildReport(run);
    run.report = { ...report, summary: await summarize(run.config.judgeModel, report) };
    signal.throwIfAborted();
    run.status = "done";
    run.phase = "Done";
  } catch (error) {
    run.status = signal.aborted ? "stopped" : "errored";
    run.error = error instanceof Error ? error.message : String(error);
    run.phase = run.status === "stopped" ? "Stopped" : "Failed";
    if (env && needsReset) {
      try {
        await resetEnvironment(env, run);
      } catch (resetError) {
        run.error += ` Reset after the failure also failed: ${
          resetError instanceof Error ? resetError.message : String(resetError)
        }`;
      }
    }
  } finally {
    save();
    await env?.close().catch((error: unknown) => {
      logger.warn("[g2o-swarm] disconnect failed", { error: String(error) });
    });
  }
}
