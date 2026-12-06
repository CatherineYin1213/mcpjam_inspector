import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { applyAgentEvent, emptyAgentView } from "@/lib/agent-session-view";
import { AgentSessionTranscript } from "../agent-session-transcript";

const image = { mimeType: "image/png" as const, data: "iVBORw0KGgoAAAAAAAA" };
describe("local agent image rendering", () => {
  it("shows a generated tool image without opening tool details or printing base64", () => {
    let view = applyAgentEvent(emptyAgentView(), {
      sessionId: "s",
      seq: 1,
      at: 1,
      type: "tool_call",
      toolCallId: "t",
      title: "Image generation",
    });
    view = applyAgentEvent(view, {
      sessionId: "s",
      seq: 2,
      at: 2,
      type: "tool_call_update",
      toolCallId: "t",
      images: [image],
      status: "completed",
    });
    render(<AgentSessionTranscript agentName="Codex" items={view.items} />);
    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      `data:image/png;base64,${image.data}`,
    );
    expect(
      screen.getByRole("link", { name: "Download image" }),
    ).toHaveAttribute("download", "codex-image.png");
    expect(screen.queryByText(image.data)).toBeNull();
  });
  it("preserves the order of text, native images, and following text", () => {
    let view = emptyAgentView();
    view = applyAgentEvent(view, {
      sessionId: "s",
      seq: 1,
      at: 1,
      type: "agent_message_chunk",
      text: "Before",
    });
    view = applyAgentEvent(view, {
      sessionId: "s",
      seq: 2,
      at: 2,
      type: "agent_message_chunk",
      text: "",
      contentType: "image",
      images: [image],
    });
    view = applyAgentEvent(view, {
      sessionId: "s",
      seq: 3,
      at: 3,
      type: "agent_message_chunk",
      text: "After",
    });
    expect(view.items.map((item) => item.type)).toEqual([
      "assistant",
      "image",
      "assistant",
    ]);
    render(<AgentSessionTranscript agentName="Codex" items={view.items} />);
    expect(screen.getByRole("img")).toBeVisible();
    expect(screen.queryByText("[image content]")).toBeNull();
  });
  it("explains old truncated image results instead of dumping broken base64", () => {
    render(
      <AgentSessionTranscript agentName="Codex"
        items={[
          {
            id: 1,
            type: "tool",
            toolCallId: "t",
            title: "Image generation",
            status: "completed",
            output: { truncated: true, preview: '{"result":"iVBORw0KGgoAAAA' },
          },
        ]}
      />,
    );
    expect(screen.getByText(/saved image was truncated/)).toBeVisible();
    expect(screen.queryByText(/iVBORw0/)).toBeNull();
  });
});
