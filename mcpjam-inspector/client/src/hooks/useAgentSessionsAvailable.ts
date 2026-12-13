import { HOSTED_MODE } from "@/lib/config";
import { useComputersDataPlaneConfig } from "@/hooks/useProjectComputer";

/**
 * Whether this inspector can run local coding-agent sessions: never hosted,
 * and the local server reports the capability
 * (an available local engine, unless `MCPJAM_LOCAL_AGENT_SESSIONS_ENABLED=false`).
 */
export function useAgentSessionsAvailable(): boolean {
  const config = useComputersDataPlaneConfig();
  return !HOSTED_MODE && config?.engines.local.agentSessionsAvailable === true;
}
