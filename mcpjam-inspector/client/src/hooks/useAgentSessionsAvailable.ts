import { HOSTED_MODE } from "@/lib/config";
import { useLocalComputerEnabled } from "@/hooks/useComputersEnabled";
import { useComputersDataPlaneConfig } from "@/hooks/useProjectComputer";

/**
 * Whether this inspector can run local coding-agent sessions: never hosted,
 * the local computer flag is on, and the server reports the capability
 * (`MCPJAM_LOCAL_AGENT_SESSIONS_ENABLED` and an available local engine).
 */
export function useAgentSessionsAvailable(): boolean {
  const config = useComputersDataPlaneConfig();
  const localFlagEnabled = useLocalComputerEnabled();
  return (
    !HOSTED_MODE &&
    localFlagEnabled &&
    config?.engines.local.agentSessionsAvailable === true
  );
}
