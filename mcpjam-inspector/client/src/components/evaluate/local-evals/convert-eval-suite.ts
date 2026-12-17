/**
 * Pure converter from existing Evaluate (`EvalCase[]`) rows to `LocalEvalCase[]`
 * so any existing suite in Evaluate -> Suites can be executed directly on local
 * ACP coding-agent harnesses without duplicating or modifying Convex storage.
 */
import type { EvalCase } from "@/components/evals/types";
import { isAssertStep, isPromptStep, isWidgetAssertion } from "@/shared/steps";
import { failsOnToolError } from "@/shared/tool-error-policy";
import type { LocalEvalCase } from "./local-evals-api";

function extractPrompt(testCase: EvalCase): string {
  if (Array.isArray(testCase.steps) && testCase.steps.length > 0) {
    const prompts = testCase.steps
      .filter(isPromptStep)
      .map((step) => step.prompt.trim())
      .filter(Boolean);
    if (prompts.length > 0) return prompts.join("\n\n");
  }
  if (Array.isArray(testCase.promptTurns) && testCase.promptTurns.length > 0) {
    const prompts = testCase.promptTurns
      .map((turn) => turn.prompt.trim())
      .filter(Boolean);
    if (prompts.length > 0) return prompts.join("\n\n");
  }
  return (testCase.query ?? "").trim();
}

function addUnique(target: string[], name: string) {
  const clean = name.trim();
  if (clean && !target.includes(clean)) {
    target.push(clean);
  }
}

export function convertEvalCaseToLocal(testCase: EvalCase): LocalEvalCase | null {
  const prompt = extractPrompt(testCase);
  if (!prompt) return null;

  const polarity: "positive" | "negative" = testCase.isNegativeTest
    ? "negative"
    : "positive";
  const expectedTools: string[] = [];
  const forbiddenTools: string[] = [];
  const expectedToolArgs: Record<string, Record<string, unknown>> = {};
  let expectedSubstring: string | undefined;

  // Read legacy / top-level expectedToolCalls + promptTurns tool calls
  const rawExpectedCalls = [
    ...(Array.isArray(testCase.expectedToolCalls) ? testCase.expectedToolCalls : []),
    ...(Array.isArray(testCase.promptTurns)
      ? testCase.promptTurns.flatMap((turn) => turn.expectedToolCalls ?? [])
      : []),
  ];
  for (const call of rawExpectedCalls) {
    if (!call.toolName?.trim()) continue;
    if (polarity === "negative") {
      addUnique(forbiddenTools, call.toolName);
    } else {
      addUnique(expectedTools, call.toolName);
      if (
        call.arguments &&
        typeof call.arguments === "object" &&
        !Array.isArray(call.arguments) &&
        Object.keys(call.arguments).length > 0
      ) {
        expectedToolArgs[call.toolName.trim()] = call.arguments as Record<string, unknown>;
      }
    }
  }

  // Extract deterministic predicates from unified steps or case-level predicates
  const predicates = [
    ...(Array.isArray(testCase.predicates?.list) ? testCase.predicates.list : []),
    ...(Array.isArray(testCase.steps)
      ? testCase.steps
          .filter(isAssertStep)
          .map((step) => step.assertion)
          .filter((assertion) => !isWidgetAssertion(assertion))
      : []),
  ];

  for (const predicate of predicates) {
    switch (predicate.type) {
      case "toolCalledAtLeastOnce":
        addUnique(expectedTools, predicate.toolName);
        break;
      case "toolCalledWith":
        addUnique(expectedTools, predicate.toolName);
        if (
          predicate.args?.args &&
          typeof predicate.args.args === "object" &&
          !Array.isArray(predicate.args.args) &&
          Object.keys(predicate.args.args).length > 0
        ) {
          expectedToolArgs[predicate.toolName.trim()] = predicate.args.args as Record<
            string,
            unknown
          >;
        }
        break;
      case "toolNeverCalled":
        addUnique(forbiddenTools, predicate.toolName);
        break;
      case "responseContains":
        if (!expectedSubstring && predicate.needle?.trim()) {
          expectedSubstring = predicate.needle.trim();
        }
        break;
      default:
        break;
    }
  }

  return {
    id: testCase._id,
    title: testCase.title?.trim() || "Untitled case",
    prompt,
    polarity: testCase.localPolarity ?? polarity,
    expectedTools: polarity === "negative" ? [] : expectedTools,
    forbiddenTools,
    expectedToolArgs:
      polarity === "positive" && Object.keys(expectedToolArgs).length > 0
        ? expectedToolArgs
        : undefined,
    // Only local suites use the outcome field for a literal substring.
    expectedSubstring:
      expectedSubstring ??
      (testCase.localPolarity
        ? testCase.expectedOutput?.trim() || undefined
        : undefined),
    forbidToolErrors: failsOnToolError(testCase.advancedConfig),
  };
}

export function convertEvalCasesToLocal(cases: readonly EvalCase[]): {
  runnable: LocalEvalCase[];
  skippedCount: number;
} {
  const runnable: LocalEvalCase[] = [];
  let skippedCount = 0;
  for (const testCase of cases) {
    const converted = convertEvalCaseToLocal(testCase);
    if (converted) runnable.push(converted);
    else skippedCount += 1;
  }
  return { runnable, skippedCount };
}
