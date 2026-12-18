import { expect, it } from "vitest";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import { searchTrace } from "../trace-search";
import type { TraceEnvelope } from "../trace-viewer-adapter";

const span = (id: string, patch: Partial<EvalTraceSpan> = {}): EvalTraceSpan => ({
  id,
  name: id,
  category: "tool",
  startMs: 0,
  endMs: 1,
  ...patch,
});

const envelope: TraceEnvelope = {
  messages: [
    { role: "user", content: "Draw the release flow" },
    { role: "assistant", content: [{ type: "tool-call", toolName: "create_view", input: { label: "Rollback" } }] },
    { role: "tool", content: [{ type: "tool-result", output: "Created 9 elements" }] },
  ],
  spans: [
    span("turn", { category: "step", name: "Agent", messageStartIndex: 0, messageEndIndex: 2 }),
    span("read", { parentId: "turn", toolName: "read_me", messageStartIndex: 0, messageEndIndex: 0 }),
    span("draw", { parentId: "turn", toolName: "create_view", messageStartIndex: 1, messageEndIndex: 2 }),
  ],
};

it("keeps matching spans and their ancestors, and leaves messages alone", () => {
  const result = searchTrace(envelope, "rollback");
  expect(result.envelope.spans?.map((s) => s.id)).toEqual(["turn", "draw"]);
  expect(result.matches).toBe(2);
  expect(result.envelope.messages).toBe(envelope.messages);
});

it("matches tool names case-insensitively and returns everything for an empty query", () => {
  expect(searchTrace(envelope, "READ_ME").envelope.spans?.map((s) => s.id)).toEqual(["turn", "read"]);
  expect(searchTrace(envelope, "   ")).toEqual({ envelope, matches: 3 });
  expect(searchTrace(envelope, "nothing like this").envelope.spans).toEqual([]);
});
