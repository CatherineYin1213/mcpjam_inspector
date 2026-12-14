/**
 * Whether the Swarms pages show local G2O runs:
 * - Signed-in local builds: enabled when at least one G2O suite is ready or
 *   local runs already exist on disk; otherwise stays on hosted Convex swarms.
 * - Signed-out local builds (`allowUnready: true`): enabled whenever the local
 *   server exposes G2O suites or saved runs, so reviewers can open Swarms
 *   without signing into MCPJam.
 */
import { HOSTED_MODE } from "@/lib/config";
import { fetchRuns, fetchSuites, type G2OSuite } from "./g2o-swarm-api";
import { useG2OQuery } from "./use-g2o-query";

const loadSuites = (_key: string, signal: AbortSignal) => fetchSuites(signal);
const loadRuns = (_key: string, signal: AbortSignal) => fetchRuns(signal);

export function useG2OLocalMode(options?: { allowUnready?: boolean }): {
  enabled: boolean;
  isLoading: boolean;
  suites: G2OSuite[];
} {
  const suitesQuery = useG2OQuery(HOSTED_MODE ? null : "suites", loadSuites);
  const runsQuery = useG2OQuery(HOSTED_MODE ? null : "runs", loadRuns);
  const suites = suitesQuery.data ?? [];
  const runs = runsQuery.data ?? [];
  const isLoading =
    !HOSTED_MODE &&
    ((suitesQuery.loading && suitesQuery.data === null) ||
      (runsQuery.loading && runsQuery.data === null));
  const hasReadyOrSaved =
    suites.some((suite) => suite.ready) || runs.length > 0;
  const enabled =
    !HOSTED_MODE &&
    (hasReadyOrSaved || (options?.allowUnready === true && suites.length > 0));
  return { enabled, isLoading, suites };
}
