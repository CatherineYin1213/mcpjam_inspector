import { useState } from "react";

export interface SendLane {
  id: string;
  label: string;
}

export function compareSendTargets(
  lanes: readonly SendLane[],
  selectedId: string | null,
  broadcast: boolean,
): readonly SendLane[] {
  if (broadcast) return lanes;
  const active = lanes.find((lane) => lane.id === selectedId) ?? lanes[0];
  return active ? [active] : [];
}

/** New conversations default to the active client, independently of open panes. */
export function useCompareSendScope(
  conversationId: string,
  lanes: readonly SendLane[],
  selectedId: string | null,
) {
  const [choice, setChoice] = useState({ conversationId, broadcast: false });
  const broadcast =
    choice.conversationId === conversationId && choice.broadcast;
  const targets = compareSendTargets(lanes, selectedId, broadcast);
  return {
    targets,
    broadcast,
    setBroadcast: (next: boolean) =>
      setChoice({ conversationId, broadcast: next }),
    count: lanes.length,
    sendLabel: broadcast
      ? `Send to all selected (${lanes.length})`
      : `Send to ${targets[0]?.label ?? "selected client"}`,
  };
}
