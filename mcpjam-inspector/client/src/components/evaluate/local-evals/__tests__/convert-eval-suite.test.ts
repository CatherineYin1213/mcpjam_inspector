import { describe, expect, it } from "vitest";
import type { EvalCase } from "@/components/evals/types";
import { convertEvalCaseToLocal, convertEvalCasesToLocal } from "../convert-eval-suite";

function makeCase(overrides: Partial<EvalCase>): EvalCase {
  return {
    _id: "case_1",
    testSuiteId: "suite_1",
    createdBy: "user_1",
    title: "Add numbers",
    query: "Compute 17 + 25 using add.",
    models: [],
    runs: 1,
    expectedToolCalls: [],
    ...overrides,
  };
}

describe("convertEvalCaseToLocal", () => {
  it("converts positive cases with expected tool calls and partial args", () => {
    const result = convertEvalCaseToLocal(
      makeCase({
        expectedToolCalls: [{ toolName: "add", arguments: { a: 17, b: 25 } }],
      }),
    );

    expect(result).toEqual({
      id: "case_1",
      title: "Add numbers",
      prompt: "Compute 17 + 25 using add.",
      polarity: "positive",
      expectedTools: ["add"],
      forbiddenTools: [],
      expectedToolArgs: { add: { a: 17, b: 25 } },
      expectedSubstring: undefined,
      forbidToolErrors: true,
    });
  });

  it("extracts prompts and predicates from unified TestStep arrays", () => {
    const result = convertEvalCaseToLocal(
      makeCase({
        query: "",
        steps: [
          { kind: "prompt", prompt: "Add 3 and 4." },
          {
            kind: "assert",
            assertion: {
              type: "toolCalledWith",
              toolName: "add",
              args: { args: { a: 3, b: 4 }, argumentMatching: "partial" },
            },
          },
          {
            kind: "assert",
            assertion: {
              type: "responseContains",
              needle: "7",
            },
          },
          {
            kind: "assert",
            assertion: {
              type: "toolNeverCalled",
              toolName: "delete_all",
            },
          },
        ],
      }),
    );

    expect(result?.prompt).toBe("Add 3 and 4.");
    expect(result?.expectedTools).toEqual(["add"]);
    expect(result?.expectedToolArgs).toEqual({ add: { a: 3, b: 4 } });
    expect(result?.forbiddenTools).toEqual(["delete_all"]);
    expect(result?.expectedSubstring).toBe("7");
  });

  it("maps negative tests and skips prompt-less model-free cases", () => {
    const { runnable, skippedCount } = convertEvalCasesToLocal([
      makeCase({
        _id: "neg_1",
        title: "No-op guard",
        query: "Explain addition without calling tools.",
        isNegativeTest: true,
      }),
      makeCase({
        _id: "probe_1",
        title: "Model-free probe",
        query: "",
        steps: [{ kind: "toolCall", toolName: "server_info", args: {} }],
      }),
    ]);

    expect(skippedCount).toBe(1);
    expect(runnable).toHaveLength(1);
    expect(runnable[0]).toMatchObject({
      id: "neg_1",
      polarity: "negative",
      expectedTools: [],
      forbiddenTools: [],
    });
  });
});
