import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { TraceEnvelope } from "../../trace-viewer-adapter";
import { TraceReplayButton } from "../trace-replay-dialog";

const viewer = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }));

vi.mock("../../trace-viewer", () => ({
  TraceViewer: (props: Record<string, unknown>) => {
    viewer.props.push(props);
    return (
      <button
        type="button"
        onClick={() =>
          (props.onRevealNavigateToChat as (selection: unknown) => void)({
            focusSourceIndex: 2,
            highlightSourceIndices: [2],
          })
        }
      >
        Reveal in Chat
      </button>
    );
  },
}));

const trace: TraceEnvelope = {
  messages: [
    { role: "user", content: "hi" },
    { role: "assistant", content: "Hello" },
    { role: "user", content: "draw a dog" },
  ],
  spans: [
    { id: "a", name: "LLM", category: "llm", startMs: 0, endMs: 2_000, promptIndex: 0 },
    { id: "b", name: "read_me", category: "tool", startMs: 80_000, endMs: 81_000, promptIndex: 1 },
  ],
};

describe("TraceReplayButton", () => {
  it("opens one agent's latest prompt with replay, and closes on Reveal in Chat", () => {
    const onReveal = vi.fn();
    render(
      <TraceReplayButton
        label="Codex"
        model="6.1 Sol"
        trace={trace}
        viewerProps={{ onRevealNavigateToChat: onReveal }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));

    const dialog = screen.getByRole("dialog", { name: "Codex replay" });
    expect(dialog).toHaveTextContent("6.1 Sol");
    const props = viewer.props.at(-1)!;
    expect(props).toMatchObject({ forcedViewMode: "timeline", traceReplay: "autoplay", traceDetailOnDemand: true });
    expect((props.trace as TraceEnvelope).spans).toEqual([
      expect.objectContaining({ id: "b", startMs: 0, endMs: 1_000 }),
    ]);
    expect(screen.getByRole("combobox", { name: "Prompt to replay" })).toHaveTextContent("Prompt 2: draw a dog");
    expect(screen.getByRole("list", { name: "Bar colors" })).toHaveTextContent("Tool call");

    fireEvent.click(screen.getByRole("button", { name: "Reveal in Chat" }));
    expect(onReveal).toHaveBeenCalledWith({ focusSourceIndex: 2, highlightSourceIndices: [2] });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names no prompt when the run has only one", () => {
    const single: TraceEnvelope = { ...trace, spans: trace.spans!.slice(1) };
    render(<TraceReplayButton label="Codex" trace={single} viewerProps={{}} />);
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    expect(screen.queryByRole("combobox", { name: "Prompt to replay" })).toBeNull();
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Prompt");
  });

  it("shows nothing for a trace without steps", () => {
    const { container } = render(
      <TraceReplayButton label="Codex" trace={{ messages: [] }} viewerProps={{}} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
