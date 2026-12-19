import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CompareSendScope } from "../chat-input/compare-send-scope";

it("shows the single recipient and an explicitly off broadcast toggle", () => {
  const change = vi.fn();
  render(
    <CompareSendScope
      broadcast={false}
      count={3}
      sendLabel="Send to Codex"
      onBroadcastChange={change}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Send to Codex");
  const toggle = screen.getByRole("button", {
    name: "Send to all selected clients",
  });
  expect(toggle).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(toggle);
  expect(change).toHaveBeenCalledWith(true);
});

it("makes broadcast mode visible and allows switching back", () => {
  const change = vi.fn();
  render(
    <CompareSendScope
      broadcast
      count={3}
      sendLabel="Send to all selected (3)"
      onBroadcastChange={change}
    />,
  );
  expect(screen.getByRole("button")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("status")).toHaveTextContent(
    "Send to all selected (3)",
  );
  fireEvent.click(screen.getByRole("button"));
  expect(change).toHaveBeenCalledWith(false);
});

it("shows nothing but a screen-reader status when every agent that is on gets the message", () => {
  render(
    <CompareSendScope
      broadcast
      count={2}
      sendLabel="Send to 2 agents"
      onBroadcastChange={vi.fn()}
      fixed
    />,
  );
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent("Send to 2 agents");
  expect(status).toHaveClass("sr-only");
  expect(screen.queryByRole("button")).toBeNull();
});
