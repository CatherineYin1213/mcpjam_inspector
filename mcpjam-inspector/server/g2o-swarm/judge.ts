/**
 * The LLM goal judge, kept as a comparison to end-state verification. It uses
 * MCPJam's published goal-completion contract from `@mcpjam/sdk/contract`
 * (same system prompt, request format, 0.7 threshold and score bands), so its
 * verdicts line up with what the hosted judge would compute.
 */
import {
  buildGoalJudgeRequest,
  interpretGoalJudgeOutput,
  GOAL_JUDGE_THRESHOLD,
} from "@mcpjam/sdk/contract";
import { generateAuxiliaryText, parseJsonObject } from "./llm.js";
import type { G2OTask, JudgeResult, SessionRecord } from "./types.js";

export const JUDGE_RESULT_LIMIT = 400;

export async function judgeSession(args: {
  model: string;
  task: G2OTask;
  session: SessionRecord;
  opening: string;
}): Promise<JudgeResult> {
  const { task, session } = args;
  try {
    const request = buildGoalJudgeRequest({
      caseKey: task.goal_id,
      gradingKey: `${task.goal_id}#${session.id}`,
      title: task.goal_id,
      query: args.opening,
      ...(task.expected_outcome ? { expectedOutput: task.expected_outcome } : {}),
      rubricSource: task.expected_outcome ? "expected_output" : undefined,
      evidence: {
        version: 1,
        trace: {
          traceComplete: true,
          messages: session.messages.map((m) => ({ role: m.role, content: m.text })),
          toolCalls: session.toolCalls.map((c) => ({
            toolName: c.name,
            input: c.args,
            ok: c.ok,
            // Carbon stores longer results for audit; the judge reads the same
            // 400 characters every other model was judged on.
            output: c.resultPreview.slice(0, JUDGE_RESULT_LIMIT),
          })),
        },
        toolDefinitions: [...new Set(session.toolCalls.map((c) => c.name))],
      },
    });
    const result = await generateAuxiliaryText({
      model: args.model,
      system: request.system,
      prompt: request.prompt,
      maxOutputTokens: 800,
    });
    const value = parseJsonObject(result.text);
    const graded = interpretGoalJudgeOutput(value, request.hasRubric, GOAL_JUDGE_THRESHOLD);
    return {
      status: "graded",
      score: graded.score,
      verdict: graded.verdict,
      passed: graded.passed,
      reason: graded.reason,
    };
  } catch (error) {
    return {
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * A goal's verdict across its trials, following the shape of MCPJam's policy:
 * no gradeable trial is inconclusive; otherwise it passes when the pass rate
 * reaches the 0.7 threshold.
 */
export function goalVerdict(passed: number, gradeable: number): "passed" | "failed" | "inconclusive" {
  if (gradeable === 0) return "inconclusive";
  return passed / gradeable >= GOAL_JUDGE_THRESHOLD ? "passed" : "failed";
}
