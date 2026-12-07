import { HOSTED_MODE } from "@/lib/config";
import { useComputersDataPlaneConfig } from "@/hooks/useProjectComputer";

/**
 * Whether this inspector can run local coding-agent sessions: never hosted,
 * and the local server reports the capability
 * (`MCPJAM_LOCAL_AGENT_SESSIONS_ENABLED=true` and an available local engine).
 */
export function useAgentSessionsAvailable(): boolean {
  const config = useComputersDataPlaneConfig();
  return !HOSTED_MODE && config?.engines.local.agentSessionsAvailable === true;
}
