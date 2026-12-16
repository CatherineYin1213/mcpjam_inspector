/**
 * Native single-run detail page for a local ACP harness run (`/evaluate/suite/:id/runs/leval_...`).
 * Uses the suite's native breadcrumb chrome and displays client identity,
 * Local badge, metrics strip, expandable case results, Stop/Delete, CSV/JSON
 * export, and an on-demand Compare picker for sibling bulk runs or other local
 * runs of the same suite.
 */
import { useState } from "react";
import { ArrowLeft, GitCompare, Laptop, Trash2 } from "lucide-react";
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import { HostChipLogo } from "@/components/hosts/host-chip";
import { resolveHostLogo } from "@/lib/host-logo";
import { useG2OQuery } from "@/components/g2o-swarm/use-g2o-query";
import { LocalEvalRunReport } from "./LocalEvalRunReport";
import {
  deleteLocalEvalRun,
  fetchLocalEvalRun,
  fetchLocalEvalRuns,
  stopLocalEvalRun,
  type LocalEvalRun,
} from "./local-evals-api";
import { harnessDisplayName, harnessLogoName } from "./suite-local-harness-prefs";

const NO_COMPARE = "__none__";

const loadRun = (key: string, signal: AbortSignal, prev: LocalEvalRun | null) =>
  fetchLocalEvalRun(key.slice("local-detail-run:".length), prev?.updatedAt, signal);

const loadSuiteRuns = (key: string, signal: AbortSignal) =>
  fetchLocalEvalRuns(signal, key.slice("local-detail-siblings:".length));

const isRunActive = (run: LocalEvalRun) => run.status === "running";

export function LocalRunDetailPage({
  suiteId,
  runId,
  onBack,
}: {
  suiteId: string;
  runId: string;
  onBack: () => void;
}) {
  const [compareRunId, setCompareRunId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const runQuery = useG2OQuery(`local-detail-run:${runId}`, loadRun, isRunActive);
  const siblingsQuery = useG2OQuery(`local-detail-siblings:${suiteId}`, loadSuiteRuns);
  const compareQuery = useG2OQuery(
    compareRunId ? `local-detail-run:${compareRunId}` : null,
    loadRun,
    isRunActive,
  );

  const run = runQuery.data;
  const comparableRuns = (siblingsQuery.data ?? [])
    .filter((candidate) => candidate.id !== runId)
    .sort((a, b) => {
      const aSameGroup =
        Boolean(run?.launchGroupId) && a.launchGroupId === run?.launchGroupId ? 1 : 0;
      const bSameGroup =
        Boolean(run?.launchGroupId) && b.launchGroupId === run?.launchGroupId ? 1 : 0;
      if (aSameGroup !== bSameGroup) return bSameGroup - aSameGroup;
      return b.createdAt - a.createdAt;
    });

  const handleStop = async () => {
    setActionError(null);
    try {
      await stopLocalEvalRun(runId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async () => {
    setActionError(null);
    setDeleting(true);
    try {
      await deleteLocalEvalRun(runId);
      onBack();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      setDeleting(false);
    }
  };

  if (runQuery.loading && !run) {
    return (
      <div className="flex min-h-[280px] items-center justify-center text-sm text-muted-foreground">
        Loading local run...
      </div>
    );
  }

  if (!run) {
    return (
      <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 text-center">
        <p className="text-sm font-medium">Local run not found</p>
        <p className="text-xs text-muted-foreground">
          This run may have been deleted from local storage.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft className="size-3.5" />
          Back to suite
        </Button>
      </div>
    );
  }

  const primaryHarness = run.harnesses[0];
  const clientLabel = run.harnesses.map((id) => harnessDisplayName(id)).join(", ");
  const logoName = primaryHarness ? harnessLogoName(primaryHarness) : null;
  const comparison = compareQuery.error ? undefined : compareQuery.data ?? undefined;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pb-8"
      data-testid="local-run-detail-page"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 px-2 text-muted-foreground hover:text-foreground"
            onClick={onBack}
          >
            <ArrowLeft className="size-3.5" />
            Runs
          </Button>
          {logoName ? (
            <HostChipLogo
              logoSrc={resolveHostLogo({ name: logoName })}
              name={clientLabel}
              size="sm"
            />
          ) : null}
          <span className="text-base font-semibold text-foreground">
            {clientLabel}
          </span>
          <Badge variant="outline" className="gap-1 text-xs">
            <Laptop className="size-3" aria-hidden />
            Local
          </Badge>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {comparableRuns.length > 0 ? (
            <div className="flex min-w-0 max-w-full items-center gap-1.5">
              <GitCompare className="size-3.5 text-muted-foreground" aria-hidden />
              <Select
                value={compareRunId ?? NO_COMPARE}
                onValueChange={(value) =>
                  setCompareRunId(value === NO_COMPARE ? null : value)
                }
              >
                <SelectTrigger
                  className="h-8 min-w-0 text-xs"
                  aria-label="Compare with another local run"
                  data-testid="local-run-compare-select"
                >
                  <SelectValue placeholder="Compare run..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_COMPARE}>Single run view</SelectItem>
                  {comparableRuns.map((candidate) => {
                    const sameGroup =
                      Boolean(run.launchGroupId) &&
                      candidate.launchGroupId === run.launchGroupId;
                    const label = candidate.harnesses
                      .map((id) => harnessDisplayName(id))
                      .join(", ");
                    const model = candidate.summaries[0]?.model;
                    return (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {new Date(candidate.createdAt).toLocaleString()} · {label}
                        {model ? ` · ${model}` : ""}
                        {sameGroup ? " (same launch)" : ""}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-destructive hover:text-destructive"
            disabled={deleting}
            data-testid="local-run-delete-button"
            onClick={() => void handleDelete()}
          >
            <Trash2 className="size-3.5" aria-hidden />
            {deleting ? "Deleting..." : comparison ? "Delete current run" : "Delete"}
          </Button>
        </div>
      </div>

      {actionError ? <p className="text-xs text-destructive">{actionError}</p> : null}

      {compareQuery.error ? (
        <p role="alert" className="text-sm text-destructive">
          Couldn't load the comparison run. Choose another run or return to
          Single run view.
        </p>
      ) : compareQuery.loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading comparison run…
        </p>
      ) : null}

      <LocalEvalRunReport
        run={run}
        comparison={comparison}
        onStop={() => void handleStop()}
      />
    </div>
  );
}
