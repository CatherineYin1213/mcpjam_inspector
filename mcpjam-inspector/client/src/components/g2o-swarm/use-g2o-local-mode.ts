/**
 * Whether the Swarms pages show local G2O runs: a local build whose server has
 * at least one G2O suite ready to run (model and credentials set up). Otherwise
 * the Swarms pages stay on MCPJam's hosted swarm data, which a packaged
 * desktop build reaches through the production backend.
 */
import { HOSTED_MODE } from "@/lib/config";
import { fetchSuites, type G2OSuite } from "./g2o-swarm-api";
import { useG2OQuery } from "./use-g2o-query";

const loadSuites = (_key: string, signal: AbortSignal) => fetchSuites(signal);

export function useG2OLocalMode(): { enabled: boolean; suites: G2OSuite[] } {
  const query = useG2OQuery(HOSTED_MODE ? null : "suites", loadSuites);
  const suites = query.data ?? [];
  return { enabled: suites.some((suite) => suite.ready), suites };
}
