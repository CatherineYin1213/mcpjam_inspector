/** Run from the repository root with npm run g2o:eval -w @mcpjam/inspector -- --help. */
import { AGENT_CLI_IDS } from "../shared/agent-session-protocol.js";
import { runBatch } from "../server/local-evals/g2o/batch.js";
import {
  describe,
  preflight,
  runCampaign,
} from "../server/local-evals/g2o/campaign.js";
import { supported } from "../server/local-evals/g2o/execute.js";
import { help, inventory, parsePlan } from "../server/local-evals/g2o/plan.js";

function quantity(value: number, noun: string) {
  return `${value} ${noun}${value === 1 ? "" : "s"}`;
}

async function main() {
  process.umask(0o077);
  const plan = parsePlan(process.argv.slice(2));
  if (plan.kind === "help") return console.log(help);
  if (plan.kind === "list") {
    console.log("Registered local harnesses", AGENT_CLI_IDS.join(", "));
    console.log("This list does not check client sign-in or server access.");
    console.table(
      inventory().map((item) => ({
        ...item,
        adapter: supported(item.suite) ? "supported" : "not enabled",
      })),
    );
    return;
  }
  const batches = plan.kind === "matrix" ? plan.batches : [plan];
  const unique = new Set(batches.flatMap((b) => b.goals.map((t) => t.goal_id)))
    .size;
  const tasks = batches.reduce((sum, b) => sum + b.goals.length, 0);
  console.log(
    [
      plan.harness,
      plan.model ?? "model not selected",
      quantity(unique, "goal"),
      quantity(tasks, "task"),
      quantity(plan.trials, "trial"),
      quantity(tasks * plan.trials, "session"),
    ].join(" · "),
  );
  console.table(batches.flatMap(describe));
  if (batches.some((b) => b.writable))
    console.log(
      "Use dedicated test accounts only. Resets can prune data. Discarded issues and archived customers may remain.",
    );
  if (plan.dry) {
    if (plan.kind === "plan")
      console.log(plan.goals.map((t) => t.goal_id).join(" "));
    return;
  }
  if (plan.check) {
    const problems = preflight(batches);
    if (problems.length) throw new Error(problems.join("\n"));
    console.log(
      "Local setup checks passed. Remote access and model availability have not been tested.",
    );
    return;
  }
  const stop = new AbortController();
  function cancel() {
    console.log("Finishing the current trial and its reset before stopping.");
    stop.abort(new Error("Stopped after current trial."));
  }
  process.on("SIGINT", cancel);
  process.on("SIGTERM", cancel);
  try {
    if (plan.kind === "matrix") {
      const summary = await runCampaign(plan, console.log, stop.signal);
      console.table(summary.splits);
      if (summary.splits.some((s) => s.pending || s.remaining))
        process.exitCode = 2;
      return;
    }
    const summary = await runBatch(plan, console.log, stop.signal);
    console.log(
      `Passed ${summary.passed}/${summary.scored} scored, ${summary.pending} pending review, ${summary.infrastructure} infrastructure attempts.`,
    );
    if (summary.pending) process.exitCode = 2;
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}

main()
  .catch((error) => {
    console.error(
      error instanceof Error ? error.message : "Local benchmark failed.",
    );
    process.exitCode = 1;
  })
  .finally(() => {
    // All sessions, tool calls and fixture resets have settled. An ACP adapter
    // may leave an idle timer outstanding after its process has terminated.
    setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
  });
