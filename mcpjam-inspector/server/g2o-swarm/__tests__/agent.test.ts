import { beforeEach, describe, expect, it, vi } from "vitest";

const generateText = vi.fn();
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateText: (...args: unknown[]) => generateText(...args),
}));
vi.mock("../llm.js", () => ({ modelFor: (id: string) => id, outputBudget: (n: number) => n }));

const { runAgentTurn } = await import("../agent.js");

const turn = (text: string, inputTokens: number) => ({
  text,
  steps: [],
  response: { messages: [{ role: "assistant", content: text || "(tool call)" }] },
  totalUsage: { inputTokens, outputTokens: 1 },
});

const args = {
  model: "m",
  systemPrompt: "Use the tools.",
  writtenKeys: () => [],
  tools: {},
  history: [{ role: "user" as const, content: "Find it." }],
  maxSteps: 4,
};

beforeEach(() => generateText.mockReset());

describe("runAgentTurn", () => {
  it("asks for a reply with tools off when the step budget ends on a tool call", async () => {
    generateText.mockResolvedValueOnce(turn("", 10)).mockResolvedValueOnce(turn("Here is what I found.", 5));
    const result = await runAgentTurn(args);
    expect(result.text).toBe("Here is what I found.");
    expect(result.usage).toEqual({ inputTokens: 15, outputTokens: 2 });
    expect(result.responseMessages).toHaveLength(2);
    expect(generateText.mock.calls[1][0]).toMatchObject({ toolChoice: "none" });
  });

  it("makes one call when the loop already replied", async () => {
    generateText.mockResolvedValueOnce(turn("Done.", 10));
    expect((await runAgentTurn(args)).text).toBe("Done.");
    expect(generateText).toHaveBeenCalledTimes(1);
  });
});
