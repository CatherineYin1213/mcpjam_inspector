/**
 * Run one task through an agent CLI headlessly and write its trace.
 *
 * Usage: npm run agent-session:run -w @mcpjam/inspector -- <task.json> <outDir>
 *
 * The task file is a `HeadlessTask` (see server/utils/agent-sessions/headless-run.ts)
 * as JSON, except that `cwd` may be left out, which uses `<outDir>/workspace`.
 * Writes `<outDir>/trajectory.jsonl` (one trace event per line) and
 * `<outDir>/summary.json`, and prints the summary. Exits 0 only when the
 * task completed. The agent runs as you, with your own login.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createAgentSessionRuntime } from "../server/utils/agent-sessions/runtime.js";
import {
  runHeadlessTask,
  type HeadlessTask,
} from "../server/utils/agent-sessions/headless-run.js";

const [taskFile, outArg] = process.argv.slice(2);
if (!taskFile || !outArg) {
  process.stderr.write("usage: agent-session-run <task.json> <outDir>\n");
  process.exit(2);
}
const outDir = path.resolve(outArg);
mkdirSync(outDir, { recursive: true });

const spec = JSON.parse(readFileSync(taskFile, "utf8")) as Omit<HeadlessTask, "cwd"> & {
  cwd?: string;
};
const cwd = spec.cwd ?? path.join(outDir, "workspace");
mkdirSync(cwd, { recursive: true });

const runtime = await createAgentSessionRuntime(path.join(outDir, "sessions.sqlite"));
let exitCode = 1;
try {
  const result = await runHeadlessTask(runtime.manager, { ...spec, cwd });
  writeFileSync(
    path.join(outDir, "trajectory.jsonl"),
    result.events.map((event) => JSON.stringify(event)).join("\n") + "\n",
  );
  const summary = {
    sessionId: result.sessionId,
    outcome: result.outcome,
    stopReason: result.stopReason,
    ...result.summary,
  };
  writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  exitCode = result.outcome === "completed" ? 0 : 1;
} finally {
  await runtime.shutdown();
}
process.exit(exitCode);
