/**
 * Orchestrates a G2O swarm run for one suite (dataset × environment): put the
 * environment at its initial state, run each wave's sessions concurrently,
 * verify the end state, reset, then label, judge and report. Runs in the local
 * inspector server; state lives in `store.ts`.
 */
import { randomUUID } from "node:crypto";
import type { ModelMessage, ToolSet } from "ai";
import { normalizeG2OTrials } from "../../shared/g2o-trials.js";
import { runAgentTurn, type AgentTurn } from "./agent.js";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  ANTIGRAVITY_THOUGHT_LEVELS,
  checkAntigravity,
  openAntigravitySession,
  type AntigravitySession,
  type AntigravityThoughtLevel,
} from "./antigravity.js";
import { checkClaudeModel } from "./claude-cli.js";
import { openClaudeCodeSession } from "./claude-code.js";
import { checkCodex, openCodexSession, type CodexSession } from "./codex.js";
import { withEnvironmentHeld } from "./environment-restore.js";
import { DEFAULT_MODEL, modelSetupProblem } from "./llm.js";
import { nextPersonaTurn, personaFor } from "./persona.js";
import { labelAndReport, mapLimit } from "./labelling.js";
import { listRuns, loadRun, saveRun } from "./store.js";
import type { Suite, SuiteSession } from "./suite.js";
import { getSuite } from "./suites.js";
import { logger } from "../utils/logger.js";
import type { RunConfig, RunRecord, SessionRecord } from "./types.js";

const active = new Map<string, AbortController>();

const INTERRUPTED = "The inspector server stopped while this run was in progress.";
/** How long a reset after a stop or failure may take before the run gives up on it. */
const RESET_AFTER_FAILURE_MS = 120_000;
const CLOSE_MS = 30_000;
/** How long stopped sessions get to close their agents before the reset starts anyway. */
const SESSION_WIND_DOWN_MS = 15_000;

/**
 * Rejects once the run is stopped, so a call that hangs cannot hold the run
 * open. `graceMs` gives work that honours the signal time to wind down first
 * (sessions close their CLI processes before the environment is reset).
 */
function untilStopped<T>(promise: Promise<T>, signal: AbortSignal, graceMs = 0): Promise<T> {
  if (signal.aborted && !graceMs) return Promise.reject(new Error("Stopped."));
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopped = () => reject(new Error("Stopped."));
    const onAbort = () => {
      if (graceMs) timer = setTimeout(stopped, graceMs);
      else stopped();
    };
    if (signal.aborted) onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    const settle = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };
    promise.then(
      (value) => {
        settle();
        resolve(value);
      },
      (error: unknown) => {
        settle();
        reject(error);
      },
    );
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms / 1000}s.`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Marks a saved run that no live process owns as stopped. */
function markInterrupted(id: string): boolean {
  const run = loadRun(id);
  if (!run || run.status !== "running") return false;
  run.status = "stopped";
  run.phase = "Stopped";
  run.error = INTERRUPTED;
  saveRun(run);
  return true;
}

let recovered = false;

/**
 * Runs saved as running when this server started belong to a process that is
 * gone (a restart mid-run); marks them stopped. Only the first call does work.
 */
export function recoverInterruptedRuns(): void {
  if (recovered) return;
  recovered = true;
  for (const run of listRuns()) {
    if (run.status === "running" && !active.has(run.id)) markInterrupted(run.id);
  }
}

export function readiness(suite: Suite, config?: RunConfig): { ready: boolean; reasons: string[] } {
  const reasons = [...suite.readiness()];
  // Codex supplies the only model for a single turn with deterministic grading.
  const codexOnly =
    config?.harness === "codex" && config.maxPersonaTurns === 0 && config.skipJudgeAndClassifier;
  if (!codexOnly) {
    const modelProblem = modelSetupProblem();
    if (modelProblem) reasons.push(modelProblem);
  }
  return { ready: reasons.length === 0, reasons };
}

export function defaultConfig(partial: Partial<RunConfig>): RunConfig {
  const harness = partial.harness ?? "direct";
  if (harness !== "direct" && harness !== "codex" && harness !== "antigravity" && harness !== "claude-code") {
    throw new Error("Choose Direct API, Codex App Server, Antigravity, or Claude Code.");
  }
  const agentModel =
    harness === "codex"
      ? partial.agentModel?.trim().replace(/^openai\//, "")
      : harness === "claude-code"
        ? partial.agentModel?.trim().replace(/^anthropic\//, "")
      : harness === "antigravity"
        ? partial.agentModel === undefined
          ? ANTIGRAVITY_DEFAULT_MODEL
          : partial.agentModel.trim().replace(/^google\//i, "")
        : partial.agentModel || DEFAULT_MODEL;
  if (!agentModel) {
    throw new Error(
      harness === "antigravity"
        ? "Choose an Antigravity model before starting a run."
        : harness === "claude-code"
          ? "Choose a Claude Code model before starting a run."
          : "Choose a Codex model before starting a run.",
    );
  }
  const thoughtLevel =
    harness === "antigravity" && partial.thoughtLevel
      ? (ANTIGRAVITY_THOUGHT_LEVELS as readonly string[]).includes(partial.thoughtLevel)
        ? (partial.thoughtLevel as AntigravityThoughtLevel)
        : undefined
      : undefined;
  const suite = getSuite(partial.suite);
  const runnableIds = new Set(suite.tasks().map((t) => t.goal_id));
  const goalIds = (partial.goalIds?.length ? partial.goalIds : [...runnableIds]).filter(
    (id) => runnableIds.has(id),
  );
  return {
    harness,
    ...(harness === "codex" ? { reasoningEffort: "medium" as const } : {}),
    ...(thoughtLevel ? { thoughtLevel } : {}),
    ...(partial.skipJudgeAndClassifier ? { skipJudgeAndClassifier: true } : {}),
    suite: suite.info.id,
    goalIds,
    trials: normalizeG2OTrials(partial.trials),
    maxPersonaTurns: Math.min(Math.max(partial.maxPersonaTurns ?? 3, 0), 6),
    maxAgentSteps: Math.min(Math.max(partial.maxAgentSteps ?? 20, 4), 40),
    agentModel,
    personaModel: partial.personaModel || DEFAULT_MODEL,
    judgeModel: partial.judgeModel || DEFAULT_MODEL,
  };
}

export function startRun(partial: Partial<RunConfig>): RunRecord {
  const suite = getSuite(partial.suite);
  const config = defaultConfig(partial);
  const check = readiness(suite, config);
  if (!check.ready) throw new Error(check.reasons.join(" "));
  // A stopped run blocks until its reset finishes (bounded below), so two runs never share the environment.
  if (active.size) throw new Error("A G2O swarm run is already in progress.");
  if (!config.goalIds.length) throw new Error("Pick at least one goal.");
  const run: RunRecord = {
    id: newRunId(),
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

function newRunId(): string {
  return `g2o_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
}

/**
 * Re-scores a finished run with another judge model as a new run: the
 * sessions and end-state grades are copied, then labelled and judged again.
 */
export function rejudgeRun(id: string, judgeModel: string): RunRecord {
  const source = loadRun(id);
  if (!source) throw new Error("Run not found.");
  if (source.status !== "done") throw new Error("Only a finished run can be re-scored.");
  const model = judgeModel.trim();
  if (!model) throw new Error("Enter a judge model.");
  if (active.size) throw new Error("A G2O swarm run is already in progress.");
  const suite = getSuite(source.config.suite);
  const copy: RunRecord = structuredClone(source);
  const { skipJudgeAndClassifier: _skip, ...config } = copy.config;
  const run: RunRecord = {
    ...copy,
    id: newRunId(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    status: "running",
    phase: `Re-scoring with ${model}`,
    error: undefined,
    config: { ...config, judgeModel: model },
    rescoredFrom: source.id,
    report: undefined,
    sessions: copy.sessions.map(({ judge: _judge, signals: _signals, ...session }) => session),
  };
  saveRun(run);
  const handle = new AbortController();
  active.set(run.id, handle);
  void rescore(run, suite, handle.signal).finally(() => active.delete(run.id));
  return run;
}

async function rescore(run: RunRecord, suite: Suite, signal: AbortSignal): Promise<void> {
  const save = () => saveRun(run);
  try {
    await labelAndReport({
      run, suite, signal, save, concurrency: 3,
      step: (promise) => untilStopped(promise, signal),
    });
    signal.throwIfAborted();
    run.status = "done";
    run.phase = "Done";
  } catch (error) {
    run.status = signal.aborted ? "stopped" : "errored";
    run.error = error instanceof Error ? error.message : String(error);
    run.phase = run.status === "stopped" ? "Stopped" : "Failed";
  } finally {
    save();
  }
}

/** Stops a live run at once, or marks a run left over from an earlier server as stopped. */
export function stopRun(id: string): boolean {
  const handle = active.get(id);
  if (!handle) return markInterrupted(id);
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
  save();
  const history: ModelMessage[] = [{ role: "user", content: opening }];
  let nativeSession: CodexSession | AntigravitySession | undefined;
  try {
    ctx.signal.throwIfAborted();
    if (config.harness === "codex") {
      nativeSession = await openCodexSession({
        model: config.agentModel, systemPrompt: suite.agentSystemPrompt,
        writtenKeys: env.writtenKeys, tools, maxSteps: config.maxAgentSteps,
        calls: session.toolCalls, signal: ctx.signal,
      });
    } else if (config.harness === "claude-code") {
      nativeSession = await openClaudeCodeSession({
        model: config.agentModel, systemPrompt: suite.agentSystemPrompt,
        writtenKeys: env.writtenKeys, tools, maxSteps: config.maxAgentSteps,
        calls: session.toolCalls, signal: ctx.signal,
      });
    } else if (config.harness === "antigravity") {
      nativeSession = await openAntigravitySession({
        model: config.agentModel, systemPrompt: suite.agentSystemPrompt,
        thoughtLevel: config.thoughtLevel,
        writtenKeys: env.writtenKeys, tools, maxSteps: config.maxAgentSteps,
        calls: session.toolCalls, signal: ctx.signal,
      });
    }
    let message = opening;
    for (let turn = 0; turn <= config.maxPersonaTurns; turn++) {
      ctx.signal.throwIfAborted();
      let agent: Pick<AgentTurn, "text" | "usage">;
      if (nativeSession) {
        agent = await nativeSession.turn(message, history);
        // The native CLI owns the full thread. The local history supplies tool execution context.
        history.push({ role: "assistant", content: agent.text });
      } else {
        const direct = await runAgentTurn({
          model: config.agentModel, systemPrompt: suite.agentSystemPrompt,
          writtenKeys: env.writtenKeys, tools, history, maxSteps: config.maxAgentSteps,
          abortSignal: ctx.signal,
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
      if (config.skipJudgeAndClassifier && turn >= config.maxPersonaTurns) {
        session.endReason = "max_turns";
        break;
      }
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
    await nativeSession?.close().catch((error: unknown) => {
      logger.warn("[g2o-swarm] native harness shutdown failed", {
        harness: config.harness,
        error: String(error),
      });
    });
  }
  session.latencyMs = Date.now() - startedAt;
  save();
}

async function execute(run: RunRecord, suite: Suite, signal: AbortSignal): Promise<void> {
  const save = () => saveRun(run);
  const step = <T>(promise: Promise<T>) => untilStopped(promise, signal);
  let env: SuiteSession | null = null;
  let needsReset = false;
  try {
    if (run.config.harness === "codex") {
      run.phase = "Checking the local Codex model";
      save();
      await checkCodex(run.config.agentModel, signal);
    } else if (run.config.harness === "claude-code") {
      run.phase = "Checking the local Claude Code model";
      save();
      await checkClaudeModel(run.config.agentModel, signal);
    } else if (run.config.harness === "antigravity") {
      run.phase = "Checking the local Antigravity model";
      save();
      await checkAntigravity(run.config.agentModel, signal);
    }
    signal.throwIfAborted();
    env = await step(suite.open());
    run.phase = "Checking the environment matches its initial state";
    save();
    await step(env.prepare());
    const ctx: SessionContext = {
      suite,
      env,
      tools: await step(env.tools()),
      config: run.config,
      save,
      signal,
    };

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
            persona: { ...personaFor(personaIndex++), role: suite.info.userRole },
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
        if (env.prepareWave) {
          await step(env.prepareWave(sessions.map((s) => suite.task(s.goalId)!)));
          ctx.tools = await step(env.tools());
        }
        // Serialize local Antigravity ACP processes by default to stay well within system RAM.
        const limit =
          run.config.harness === "antigravity"
            ? Math.max(1, Number(process.env.G2O_ANTIGRAVITY_CONCURRENCY) || 1)
            : run.config.harness === "codex" || run.config.harness === "claude-code"
              ? 2
              : sessions.length;
        await untilStopped(
          mapLimit(sessions, limit, async (s) => {
            if (signal.aborted) return;
            const task = suite.task(s.goalId)!;
            const opening = ctx.env.openingMessage?.(task) ?? suite.openingMessage(task);
            await runSession(s, opening, ctx);
          }),
          signal,
          SESSION_WIND_DOWN_MS,
        );
        signal.throwIfAborted();
        run.phase = `${run.phase}: verifying and resetting`;
        save();
        // A session that errored before touching any tool never attempted the
        // goal; grading its end state would count no-op goals as passes.
        const graded = sessions.filter((s) => !(s.status === "errored" && s.toolCalls.length === 0));
        const { verifications, unattributed } = await step(env.verifyWave(
          graded.map((s) => ({
            task: suite.task(s.goalId)!,
            wroteKeys: new Set(s.toolCalls.flatMap((c) => c.wroteKeys)),
            answer: s.messages
              .filter((m) => m.role === "assistant")
              .map((m) => m.text)
              .join("\n\n"),
            toolCalls: s.toolCalls,
          })),
          { judgeModel: run.config.judgeModel },
        ));
        graded.forEach((s, i) => {
          s.verification = verifications[i];
        });
        if (unattributed.length) run.unattributed.push({ wave: w + 1, trial, keys: unattributed });
        await step(resetEnvironment(env, run));
        needsReset = false;
        save();
      }
    }

    await labelAndReport({
      run, suite, signal, save, step,
      concurrency: run.config.harness === "antigravity" ? 1 : 3,
    });
    signal.throwIfAborted();
    run.status = "done";
    run.phase = "Done";
  } catch (error) {
    run.status = signal.aborted ? "stopped" : "errored";
    run.error = error instanceof Error ? error.message : String(error);
    run.phase = run.status === "stopped" ? "Stopped" : "Failed";
    if (env && needsReset) {
      save();
      try {
        await withTimeout(resetEnvironment(env, run), RESET_AFTER_FAILURE_MS, "Resetting the environment");
      } catch (resetError) {
        run.error += ` Reset after the failure also failed: ${
          resetError instanceof Error ? resetError.message : String(resetError)
        }`;
      }
    }
  } finally {
    save();
    if (env) {
      await withTimeout(env.close(), CLOSE_MS, "Closing the connection").catch((error: unknown) => {
        logger.warn("[g2o-swarm] disconnect failed", { error: String(error) });
      });
    }
  }
}
