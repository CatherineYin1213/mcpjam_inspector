/**
 * Session-flow analyses on disk (`<runs>/flow/<runId>.json`) and the
 * in-process jobs that produce them. One job per run at a time.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askJson, DEFAULT_MODEL, modelSetupProblem } from "../llm.js";
import { loadRun, runsDir } from "../store.js";
import { getSuite, suiteIdOf } from "../suites.js";
import { runFlowAnalysis, type FlowOptions } from "./pipeline.js";
import type { AskJson, FlowJobStatus, FlowReport } from "./types.js";

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

function flowDir(): string {
  const dir = join(runsDir(), "flow");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function loadFlow(runId: string): FlowReport | null {
  if (!SAFE_ID.test(runId)) return null;
  try {
    return JSON.parse(readFileSync(join(flowDir(), `${runId}.json`), "utf8")) as FlowReport;
  } catch {
    return null;
  }
}

export function saveFlow(report: FlowReport): void {
  const file = join(flowDir(), `${report.runId}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify(report, null, 2));
  renameSync(`${file}.tmp`, file);
}

/** The model that writes taxonomies: an explicit choice, `G2O_SWARM_FLOW_MODEL`, or the swarm default. */
export function flowModel(requested?: string): string {
  return requested?.trim() || process.env.G2O_SWARM_FLOW_MODEL?.trim() || DEFAULT_MODEL;
}

export function askWith(model: string): AskJson {
  return (args) => askJson({ model, ...args });
}

const jobs = new Map<string, FlowJobStatus>();

export function flowStatus(runId: string): FlowJobStatus {
  return jobs.get(runId) ?? (loadFlow(runId) ? { state: "done" } : { state: "idle" });
}

export type FlowRequest = Partial<Omit<FlowOptions, "product">>;

/** Starts an analysis in the background; throws when one cannot start. */
export function startFlow(runId: string, request: FlowRequest = {}, ask?: AskJson): FlowJobStatus {
  const run = loadRun(runId);
  if (!run) throw new Error("Run not found.");
  if (run.status === "running") throw new Error("Wait for the run to finish before analyzing it.");
  if (jobs.get(runId)?.state === "running") return jobs.get(runId)!;
  if (!ask) {
    const problem = modelSetupProblem();
    if (problem) throw new Error(problem);
  }
  const model = flowModel(request.model);
  const product = getSuite(suiteIdOf(run.config)).info.product;
  const startedAt = Date.now();
  const status: FlowJobStatus = { state: "running", phase: "Starting", done: 0, total: 0, startedAt, updatedAt: startedAt };
  jobs.set(runId, status);
  void runFlowAnalysis(run, ask ?? askWith(model), { ...request, model, product }, (phase, done, total) => {
    jobs.set(runId, { state: "running", phase, done, total, startedAt, updatedAt: Date.now() });
  })
    .then((report) => {
      saveFlow(report);
      jobs.set(runId, { state: "done" });
    })
    .catch((error: unknown) => {
      jobs.set(runId, { state: "error", error: error instanceof Error ? error.message : String(error) });
    });
  return status;
}
