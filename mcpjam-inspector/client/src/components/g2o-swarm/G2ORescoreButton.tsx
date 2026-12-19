/**
 * Re-scores a finished G2O run with another judge model. The new run reuses the
 * transcripts and end-state grades; only labels, judge verdicts and the report
 * are redone.
 */
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import { Input } from "@mcpjam/design-system/input";
import { Popover, PopoverContent, PopoverTrigger } from "@mcpjam/design-system/popover";
import { rescoreRun, type G2ORun } from "./g2o-swarm-api";

export function G2ORescoreButton({ run, onRescored }: { run: G2ORun; onRescored: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [model, setModel] = useState(run.config.judgeModel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rescore = async () => {
    setBusy(true);
    setError(null);
    try {
      const id = await rescoreRun(run.id, model.trim());
      setOpen(false);
      onRescored(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          Re-score
          <ChevronDown aria-hidden="true" className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        <label className="block space-y-1 text-sm">
          <span className="text-xs text-muted-foreground">
            {run.rescoredFrom ? `Re-scored from ${run.rescoredFrom}. ` : ""}Judge model
          </span>
          <Input value={model} onChange={(e) => setModel(e.target.value)} />
        </label>
        <p className="text-xs text-muted-foreground">
          Makes a new run that reuses these transcripts and end-state grades. Only the judge, labels and report
          are redone.
        </p>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <Button className="w-full" disabled={busy || !model.trim()} onClick={() => void rescore()}>
          {busy ? "Starting…" : "Re-score"}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
