/**
 * A suite is one dataset run against one environment (for example WorkBench on
 * Linear WB). The runner only talks to this interface, so adding a dataset or
 * a server family means adding an adapter, not changing the runner. See
 * `examples/evals/g2o-bench/ADDING_A_SOURCE.md`.
 */
import type { ToolSet } from "ai";
import type { G2OTask, ToolCallRecord, Verification } from "./types.js";

export type G2OSplit = "main" | "extended" | "authored";

export type SuiteInfo = {
  /** Stable id stored on runs, e.g. `workbench-linear`. */
  id: string;
  label: string;
  /** Benchmark split so extended and authored results never blend into main scores. */
  split: G2OSplit;
  dataset: { id: string; label: string };
  environment: { id: string; label: string };
  /** The product the simulated user works in, e.g. "Linear". */
  product: string;
  /** Who the simulated user is, e.g. "a project manager at Atlas". */
  userRole: string;
};

/** A connection to the suite's environment for the length of one run. */
export interface SuiteSession {
  tools(): Promise<ToolSet>;
  /** Fails if the environment is not at its initial state and cannot be put back. */
  prepare(): Promise<void>;
  /** Optional per-wave setup (e.g. restoring a database snapshot for that wave's task). */
  prepareWave?(tasks: G2OTask[]): Promise<void>;
  /** Optional session-aware opening message (e.g. injecting a freshly provisioned repo URL). */
  openingMessage?(task: G2OTask): string;
  /** Keys a successful tool call wrote to, used to attribute changes. */
  writtenKeys(toolName: string, args: unknown, output: unknown): string[];
  /**
   * Verifies every session of a finished wave: against one end-state snapshot
   * for tasks that change data, or against the agent's replies (`answer`) for
   * read-only tasks, where `judgeModel` grades open-ended answers.
   */
  verifyWave(
    sessions: Array<{
      task: G2OTask;
      wroteKeys: Set<string>;
      answer: string;
      toolCalls?: ToolCallRecord[];
    }>,
    options: { judgeModel: string },
  ): Promise<{ verifications: Verification[]; unattributed: string[] }>;
  /** Puts the environment back to its initial state; returns what it could not clean up. */
  reset(): Promise<string[]>;
  close(): Promise<void>;
}

export interface Suite {
  info: SuiteInfo;
  /** Problems that block a run, in words the developer can act on. */
  readiness(): string[];
  tasks(): G2OTask[];
  task(goalId: string): G2OTask | undefined;
  /** The fixed goal group of a task (its benchmark template), id and label. */
  group(task: G2OTask): { id: string; label: string };
  /** Groups of tasks that can safely share the environment at the same time. */
  planWaves(tasks: G2OTask[]): string[][];
  /** The simulated user's first message. */
  openingMessage(task: G2OTask): string;
  agentSystemPrompt: string;
  open(): Promise<SuiteSession>;
}
