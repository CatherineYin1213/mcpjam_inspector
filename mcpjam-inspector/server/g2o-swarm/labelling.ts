/**
 * The post-run step shared by a swarm run and a re-score: label each session
 * (behaviour, ground-truth outcome, sentiment), run the LLM judge, then write
 * the report. The end-state grade is not touched; it comes from the run.
 */
import { judgeSession } from "./judge.js";
import { buildReport, summarize } from "./report.js";
import { behaviorTags, classifySession, groundTruthOutcome, primaryBehavior } from "./signals.js";
import type { Suite } from "./suite.js";
import type { RunRecord } from "./types.js";

export async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

/**
 * Labels every session and, unless the run skips them, classifies and judges
 * it with `run.config.judgeModel`; then writes the report. `step` bounds each
 * long call so a stop is not held up.
 */
export async function labelAndReport(args: {
  run: RunRecord;
  suite: Suite;
  signal: AbortSignal;
  save: () => void;
  step: <T>(promise: Promise<T>) => Promise<T>;
  concurrency: number;
}): Promise<void> {
  const { run, suite, signal, save, step } = args;
  const skip = run.config.skipJudgeAndClassifier;
  run.phase = skip ? "Recording deterministic signals" : "Labelling sessions and running the judge";
  save();
  await step(
    mapLimit(run.sessions, args.concurrency, async (s) => {
      if (signal.aborted) return;
      const task = suite.task(s.goalId)!;
      const tags = behaviorTags(s);
      s.signals = {
        goal: suite.group(task).label,
        behaviorTags: tags,
        primaryBehavior: primaryBehavior(tags),
        outcome: groundTruthOutcome(task, s),
      };
      if (s.messages.length && !skip) {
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
          // The session's first message is the opening it was actually sent.
          opening: s.messages.find((m) => m.role === "user")?.text ?? suite.openingMessage(task),
        });
      }
      save();
    }),
  );

  signal.throwIfAborted();
  run.phase = "Writing the report";
  save();
  const report = buildReport(run);
  run.report = {
    ...report,
    summary: skip
      ? `${report.metrics.sessions} sessions graded deterministically (${Math.round(report.metrics.statePassRate * 100)}% end-state pass rate; LLM judge skipped).`
      : await step(summarize(run.config.judgeModel, report)),
  };
}
