/**
 * Run the TNT-LLM Session-flow analysis on saved G2O swarm runs.
 *
 * Usage: npm run g2o:flow -w @mcpjam/inspector -- <runId>... [--model <id>] [--label-limit <n>] [--batch <n>]
 *
 * Reads `G2O_SWARM_RUNS_DIR` (default `~/.mcpjam/g2o-swarm/runs`), needs the
 * same model key as the swarm, and writes `<runs>/flow/<runId>.json`. Run
 * files are never edited.
 */
import { modelSetupProblem } from "../server/g2o-swarm/llm.js";
import { loadRun } from "../server/g2o-swarm/store.js";
import { getSuite, suiteIdOf } from "../server/g2o-swarm/suites.js";
import { runFlowAnalysis } from "../server/g2o-swarm/flow/pipeline.js";
import { askWith, flowModel, saveFlow } from "../server/g2o-swarm/flow/store.js";

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const model = flowModel(option("--model"));
const labelLimit = option("--label-limit");
const batch = option("--batch");
const write = (line: string) => process.stdout.write(`${line}\n`);

async function main(): Promise<number> {
  if (!args.length) {
    write("Usage: npm run g2o:flow -w @mcpjam/inspector -- <runId>... [--model <id>] [--label-limit <n>] [--batch <n>]");
    return 2;
  }
  const problem = modelSetupProblem();
  if (problem) {
    write(problem);
    return 2;
  }
  for (const id of args) {
    const run = loadRun(id);
    if (!run) {
      write(`${id}: run not found`);
      return 1;
    }
    const started = Date.now();
    let last = "";
    const report = await runFlowAnalysis(
      run,
      askWith(model),
      {
        model,
        product: getSuite(suiteIdOf(run.config)).info.product,
        ...(labelLimit ? { llmLabelLimit: Number(labelLimit) } : {}),
        ...(batch ? { batchSize: Number(batch) } : {}),
      },
      (phase, done, total) => {
        const line = `${id}: ${phase} ${done}/${total}`;
        if (line !== last) write(line);
        last = line;
      },
    );
    saveFlow(report);
    const m = report.metrics;
    write(
      `${id}: ${m.sessions} sessions, ${m.passed}/${m.verified} passed, ${m.positiveOnFailed} positive on failed, ` +
        `${report.usage.calls} calls in ${Math.round((Date.now() - started) / 1000)}s`,
    );
    for (const axis of ["goal", "behavior", "outcome", "sentiment"] as const) {
      write(`  ${axis}: ${report.taxonomies[axis].categories.map((c) => c.name).join(" | ")}`);
    }
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    write(error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
