import { describe, expect, it } from "vitest";
import { normalizeSessionUpdate } from "../trace-normalizer.js";
import { AgentTraceEventSchema } from "../../../../shared/agent-session-trace.js";
import {
  MAX_AGENT_IMAGE_CHARS,
  parseAgentImage,
} from "../../../../shared/agent-session-image.js";

const data = "iVBORw0KGgo" + "A".repeat(50_000);

describe("local agent images", () => {
  it("keeps images alongside Claude tool details through the shared trace schema", () => {
    const event = normalizeSessionUpdate({
      sessionUpdate: "tool_call_update",
      toolCallId: "mixed",
      status: "completed",
      _meta: { claudeCode: { toolName: "Edit" } },
      rawInput: { path: "/work/image.txt" },
      locations: [{ path: "/work/image.txt" }],
      content: [
        {
          type: "content",
          content: { type: "image", data, mimeType: "image/png" },
        },
        {
          type: "diff",
          path: "/work/image.txt",
          oldText: "before",
          newText: "after",
        },
      ],
    });
    const restored = AgentTraceEventSchema.parse({
      ...event,
      seq: 1,
      sessionId: "s1",
      at: 1,
    });
    expect(restored).toMatchObject({
      images: [{ data, mimeType: "image/png" }],
      toolName: "Edit",
      rawInput: { path: "/work/image.txt" },
      locations: ["/work/image.txt"],
      diffs: [{ path: "/work/image.txt", oldText: "before", newText: "after" }],
    });
  });

  it("extracts generated image data before the JSON truncation limit and survives replay validation", () => {
    const event = normalizeSessionUpdate({
      sessionUpdate: "tool_call_update",
      toolCallId: "image1",
      status: "completed",
      rawOutput: { status: "completed", revisedPrompt: "a dog", result: data },
    });
    expect(event).toMatchObject({
      images: [{ mimeType: "image/png", data }],
      rawOutput: {
        revisedPrompt: "a dog",
        result: { type: "image", mimeType: "image/png" },
      },
    });
    const restored = AgentTraceEventSchema.parse(
      JSON.parse(JSON.stringify({ ...event, seq: 1, sessionId: "s1", at: 1 })),
    );
    expect(restored).toMatchObject({ images: [{ data }] });
    expect(
      JSON.stringify(event && "rawOutput" in event ? event.rawOutput : null),
    ).not.toContain(data);
  });

  it("preserves native ACP image messages and tool content", () => {
    const content = { type: "image" as const, data, mimeType: "image/png" };
    expect(
      normalizeSessionUpdate({ sessionUpdate: "agent_message_chunk", content }),
    ).toMatchObject({
      images: [content].map(({ data, mimeType }) => ({ data, mimeType })),
    });
    for (const sessionUpdate of ["tool_call", "tool_call_update"] as const) {
      expect(
        normalizeSessionUpdate({
          sessionUpdate,
          toolCallId: "t",
          title: "Image",
          content: [{ type: "content", content }],
        }),
      ).toMatchObject({ images: [{ data, mimeType: "image/png" }] });
    }
  });

  it("does not promote arbitrary strings, SVG, mismatched types, or oversized payloads to images", () => {
    expect(parseAgentImage("hello world")).toBeNull();
    expect(parseAgentImage(data, "image/svg+xml")).toBeNull();
    expect(parseAgentImage(data, "image/jpeg")).toBeNull();
    expect(
      parseAgentImage("iVBORw0KGgo" + "A".repeat(MAX_AGENT_IMAGE_CHARS)),
    ).toBeNull();
    expect(parseAgentImage("iVBORw0KGgo<script>")).toBeNull();
  });
});
