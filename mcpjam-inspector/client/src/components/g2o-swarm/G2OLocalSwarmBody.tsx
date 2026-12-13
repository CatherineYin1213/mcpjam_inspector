/** The Swarms page body when it shows local G2O runs (see `useG2OLocalMode`). */
import type { SwarmViewMode } from "@/components/swarms/swarms-tab-header";
import type { G2OSuite } from "./g2o-swarm-api";
import { G2OPersonasView } from "./G2OPersonasView";
import { G2OSessionsView } from "./G2OSessionsView";
import { G2OSwarmPanel } from "./G2OSwarmPanel";

export const G2O_LOCAL_VIEW_OPTIONS = [
  { value: "overview" as const, label: "Overview" },
  { value: "journeys" as const, label: "Personas" },
  { value: "sessions" as const, label: "Sessions" },
];

export function G2OLocalSwarmBody({ viewMode, suites }: { viewMode: SwarmViewMode; suites: G2OSuite[] }) {
  return (
    <main className="min-w-0 flex-1 overflow-hidden">
      {viewMode === "journeys" ? (
        <G2OPersonasView suites={suites} />
      ) : viewMode === "sessions" ? (
        <G2OSessionsView suites={suites} />
      ) : (
        <G2OSwarmPanel />
      )}
    </main>
  );
}
