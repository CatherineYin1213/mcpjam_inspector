import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import {
  compareSendTargets,
  useCompareSendScope,
} from "../use-compare-send-scope";
import { createCompareBroadcast } from "../compare-broadcast";

const lanes = [
  { id: "local:codex", label: "Codex" },
  { id: "host:claude", label: "Claude" },
  { id: "model:test", label: "Test model" },
];

it("defaults to exactly the active client, including mixed local and hosted panes", () => {
  for (const lane of lanes) {
    expect(compareSendTargets(lanes, lane.id, false)).toEqual([lane]);
  }
});

it("falls back to the first pane when the active pane is removed", () => {
  expect(compareSendTargets(lanes, "removed", false)).toEqual([lanes[0]]);
  expect(compareSendTargets([], null, false)).toEqual([]);
});

it("requires an explicit toggle to send to all selected clients", () => {
  const { result } = renderHook(() =>
    useCompareSendScope("one", lanes, lanes[0].id),
  );
  expect(result.current.broadcast).toBe(false);
  expect(result.current.sendLabel).toBe("Send to Codex");
  expect(result.current.targets).toHaveLength(1);
  act(() => result.current.setBroadcast(true));
  expect(result.current.targets).toEqual(lanes);
  expect(result.current.sendLabel).toBe("Send to all selected (3)");
  act(() => result.current.setBroadcast(false));
  expect(result.current.targets).toEqual([lanes[0]]);
});

it("opening more panes does not enable broadcasting, and a new conversation defaults off", () => {
  const { result, rerender } = renderHook(
    ({ conversation, lineup }) =>
      useCompareSendScope(conversation, lineup, null),
    {
      initialProps: { conversation: "one", lineup: lanes.slice(0, 1) },
    },
  );
  rerender({ conversation: "one", lineup: lanes });
  expect(result.current.targets).toEqual([lanes[0]]);
  act(() => result.current.setBroadcast(true));
  rerender({ conversation: "two", lineup: lanes });
  expect(result.current.broadcast).toBe(false);
  expect(result.current.targets).toHaveLength(1);
});

it("does not let inactive hosted cards claim a single-client turn", () => {
  const targets = compareSendTargets(lanes, "host:claude", false);
  const request = { id: 1, text: "hello", prependMessages: [] };
  const delivery = createCompareBroadcast(
    request,
    targets.map((target) => target.id),
  );
  expect(delivery.claim(request, "model:test")).toBe(false);
  expect(delivery.claim(request, "host:claude")).toBe(true);
  expect(delivery.claim(request, "host:claude")).toBe(false);
});

it("sends to every lane when the composer always sends to all", () => {
  const two = lanes.slice(0, 2);
  const { result, rerender } = renderHook(
    ({ open }) =>
      useCompareSendScope("all", open, two[0].id, { sendToAll: true }),
    { initialProps: { open: two } },
  );
  expect(result.current.broadcast).toBe(true);
  expect(result.current.targets).toEqual(two);
  expect(result.current.sendLabel).toBe("Send to 2 agents");
  rerender({ open: [lanes[0]] });
  expect(result.current.targets).toEqual([lanes[0]]);
  expect(result.current.sendLabel).toBe("Send to Codex");
});
