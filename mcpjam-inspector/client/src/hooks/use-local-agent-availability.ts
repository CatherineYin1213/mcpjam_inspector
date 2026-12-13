import { useCallback, useSyncExternalStore } from "react";
import { z } from "zod";
import {
  AgentAvailabilitySchema,
  type AgentAvailability,
} from "@/shared/agent-session-protocol";
import { authFetch } from "@/lib/session-token";

const AvailabilitySchema = z.object({
  agents: z.array(AgentAvailabilitySchema),
});
interface AvailabilitySnapshot {
  data: AgentAvailability[] | undefined;
  error: Error | null;
}
let snapshot: AvailabilitySnapshot = { data: undefined, error: null };
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();
const getSnapshot = () => snapshot;

function refreshInstallations(): Promise<void> {
  if (pending) return pending;
  pending = (async () => {
    try {
      const response = await authFetch("/api/mcp/agent-sessions/agents", {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok)
        throw new Error(
          "Couldn't check installed clients. Reopen the client list to try again.",
        );
      snapshot = {
        data: AvailabilitySchema.parse(await response.json()).agents,
        error: null,
      };
    } catch (error) {
      snapshot = {
        data: undefined,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    } finally {
      pending = null;
      for (const listener of listeners) listener();
    }
  })();
  return pending;
}

/** Shared, read-only detection; opening the client picker refreshes PATH checks. */
export function useLocalAgentAvailability(enabled: boolean) {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!enabled) return () => {};
      listeners.add(listener);
      if (!snapshot.data && !snapshot.error) void refreshInstallations();
      return () => {
        listeners.delete(listener);
      };
    },
    [enabled],
  );
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { ...current, refetch: refreshInstallations };
}
