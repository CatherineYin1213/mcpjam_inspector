import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  applyAgentTraceEvent,
  emptyAgentSessionView,
} from "@/lib/agent-sessions/agent-session-view";
import { CODEX_AGENT } from "@/lib/agent-sessions/local-agents";
import { LocalAgentTranscript } from "../local-agent-transcript";

const image = { mimeType: "image/png" as const, data: "iVBORw0KGgoAAAAAAAA" };
describe("local agent image rendering", () => {
  it("shows a generated tool image without opening tool details or printing base64", () => {
    let view = applyAgentTraceEvent(emptyAgentSessionView("s"), {
      sessionId: "s",
      seq: 1,
      at: 1,
      type: "tool_call",
      toolCallId: "t",
      title: "Image generation",
    });
    view = applyAgentTraceEvent(view, {
      sessionId: "s",
      seq: 2,
      at: 2,
      type: "tool_call_update",
      toolCallId: "t",
      images: [image],
      status: "completed",
    });
    render(
      <LocalAgentTranscript
        agent={CODEX_AGENT}
        items={view.items}
        onDecide={vi.fn()}
      />,
    );
    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      `data:image/png;base64,${image.data}`,
    );
    expect(
      screen.getByRole("link", { name: "Download image" }),
    ).toHaveAttribute("download", "codex-image.png");
    expect(screen.queryByText(image.data)).toBeNull();
  });

  it("renders native images attached to agent message chunks without dumping placeholder text", () => {
    let view = emptyAgentSessionView("s");
    view = applyAgentTraceEvent(view, {
      sessionId: "s",
      seq: 1,
      at: 1,
      type: "agent_message_chunk",
      text: "Before",
    });
    view = applyAgentTraceEvent(view, {
      sessionId: "s",
      seq: 2,
      at: 2,
      type: "agent_message_chunk",
      text: "",
      contentType: "image",
      images: [image],
    });
    render(
      <LocalAgentTranscript
        agent={CODEX_AGENT}
        items={view.items}
        onDecide={vi.fn()}
      />,
    );
    expect(screen.getByRole("img")).toBeVisible();
    expect(screen.queryByText("[image content]")).toBeNull();
  });

  it("explains old truncated image results instead of dumping broken base64", () => {
    render(
      <LocalAgentTranscript
        agent={CODEX_AGENT}
        items={[
          {
            kind: "tool",
            key: "tool-1",
            toolCallId: "t",
            title: "Image generation",
            status: "completed",
            rawOutput: {
              truncated: true,
              preview: '{"result":"iVBORw0KGgoAAAA',
            },
          },
        ]}
        onDecide={vi.fn()}
      />,
    );
    expect(screen.getByText(/Image data was truncated/)).toBeVisible();
    expect(screen.queryByText(/iVBORw0/)).toBeNull();
  });
});
