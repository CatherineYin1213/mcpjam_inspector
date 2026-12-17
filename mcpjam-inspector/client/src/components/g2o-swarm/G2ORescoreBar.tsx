/**
 * Re-scores a finished G2O run with another judge model. The new run reuses the
 * transcripts and end-state grades; only labels, judge verdicts and the report
 * are redone.
 */
import { useState } from "react";
import { Button } from "@mcpjam/design-system/button";
import { Input } from "@mcpjam/design-system/input";
import { rescoreRun, type G2ORun } from "./g2o-swarm-api";

export function G2ORescoreBar({ run, onRescored }: { run: G2ORun; onRescored: (id: string) => void }) {
  const [model, setModel] = useState(run.config.judgeModel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rescore = async () => {
    setBusy(true);
    setError(null);
    try {
      onRescored(await rescoreRun(run.id, model.trim()));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-4 space-y-1">
      <div className="flex items-end gap-2">
        <label className="flex-1 space-y-1 text-sm">
          <span className="text-xs text-muted-foreground">
            {run.rescoredFrom ? `Re-scored from ${run.rescoredFrom}. ` : ""}Re-score this run with judge model
          </span>
          <Input value={model} onChange={(e) => setModel(e.target.value)} />
        </label>
        <Button variant="outline" disabled={busy || !model.trim()} onClick={() => void rescore()}>
          {busy ? "Starting…" : "Re-score"}
        </Button>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
