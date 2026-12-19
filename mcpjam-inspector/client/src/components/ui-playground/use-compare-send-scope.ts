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

function sendToAllLabel(lanes: readonly SendLane[]): string {
  if (lanes.length === 1) return `Send to ${lanes[0].label}`;
  return `Send to ${lanes.length} agents`;
}

/**
 * New conversations default to the active client, independently of open panes.
 * With `sendToAll` (the local agent bar) every open lane gets the message.
 */
export function useCompareSendScope(
  conversationId: string,
  lanes: readonly SendLane[],
  selectedId: string | null,
  options: { sendToAll?: boolean } = {},
) {
  const [choice, setChoice] = useState({ conversationId, broadcast: false });
  const broadcast =
    options.sendToAll === true ||
    (choice.conversationId === conversationId && choice.broadcast);
  const targets = compareSendTargets(lanes, selectedId, broadcast);
  return {
    targets,
    broadcast,
    setBroadcast: (next: boolean) =>
      setChoice({ conversationId, broadcast: next }),
    count: lanes.length,
    sendLabel: options.sendToAll
      ? sendToAllLabel(lanes)
      : broadcast
      ? `Send to all selected (${lanes.length})`
      : `Send to ${targets[0]?.label ?? "selected client"}`,
  };
}
