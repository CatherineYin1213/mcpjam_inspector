/**
 * New run: a sheet with three steps (suite, goals, agent). Suites that can run
 * come first; the ones that still need setup fold away below them. Run again
 * opens it with a finished run's suite and settings.
 */
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@mcpjam/design-system/cn";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@mcpjam/design-system/collapsible";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@mcpjam/design-system/sheet";
import { isLocalDemo } from "@/lib/runtime-config";
import { fetchTasks, type G2ORunConfig, type G2OSuite } from "./g2o-swarm-api";
import { LaunchForm, StepLegend } from "./g2o-launch-form";
import { useG2OQuery } from "./use-g2o-query";

const loadTasks = (key: string, signal: AbortSignal) => fetchTasks(key.slice("tasks:".length), signal);

function SuiteOption({ suite, checked, onPick }: { suite: G2OSuite; checked: boolean; onPick: () => void }) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm",
        checked ? "border-foreground bg-accent" : "border-border bg-card hover:bg-muted",
      )}
    >
      <input type="radio" name="g2o-suite" checked={checked} onChange={onPick} />
      <span className="min-w-0 flex-1">
        <span className="font-medium">{suite.dataset.label}</span> · {suite.environment.label}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {suite.ready ? (suite.split ?? "main") : "needs setup"}
      </span>
    </label>
  );
}

function SuiteStep({
  suites,
  value,
  onChange,
}: {
  suites: G2OSuite[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  const ready = suites.filter((s) => s.ready);
  const notReady = suites.filter((s) => !s.ready);
  const [showSetup, setShowSetup] = useState(false);
  const pickedNotReady = notReady.some((s) => s.id === value);
  return (
    <fieldset className="min-w-0 space-y-2">
      <StepLegend step={1} title="Suite" note="dataset and environment" />
      {suites.length === 0 ? <p className="text-sm text-muted-foreground">Loading suites…</p> : null}
      {ready.map((suite) => (
        <SuiteOption key={suite.id} suite={suite} checked={suite.id === value} onPick={() => onChange(suite.id)} />
      ))}
      {notReady.length ? (
        <Collapsible open={showSetup || pickedNotReady} onOpenChange={setShowSetup}>
          <CollapsibleTrigger className="flex items-center gap-1 py-1 text-sm text-muted-foreground hover:text-foreground">
            {notReady.length} {notReady.length === 1 ? "suite needs" : "suites need"} setup
            <ChevronDown
              aria-hidden="true"
              className={cn("size-4 transition-transform", (showSetup || pickedNotReady) && "rotate-180")}
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-2 pt-1">
            {notReady.map((suite) => (
              <SuiteOption key={suite.id} suite={suite} checked={suite.id === value} onPick={() => onChange(suite.id)} />
            ))}
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </fieldset>
  );
}

export function G2ONewRunSheet({
  open,
  onOpenChange,
  suites,
  initial,
  onLaunched,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  suites: G2OSuite[];
  /** Set by Run again: the run's suite, goals and settings. */
  initial?: G2ORunConfig;
  onLaunched: (id: string) => void;
}) {
  const [chosenSuiteId, setChosenSuiteId] = useState<string | null>(initial?.suite ?? null);
  const suiteId = chosenSuiteId ?? suites.find((s) => s.ready)?.id ?? suites[0]?.id ?? null;
  const suite = suites.find((s) => s.id === suiteId) ?? null;
  const tasksQuery = useG2OQuery(open && suiteId ? `tasks:${suiteId}` : null, loadTasks);
  const keepsInitial = initial !== undefined && initial.suite === suiteId;
  const codexOnly = isLocalDemo() && import.meta.env.VITE_DEMO_CODEX_ONLY === "true";

  const suiteStep = <SuiteStep suites={suites} value={suiteId} onChange={setChosenSuiteId} />;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-xl">
        <SheetHeader className="border-b border-border px-6 py-4 pr-12">
          <SheetTitle>{initial ? "Run again" : "New run"}</SheetTitle>
          <SheetDescription>
            {codexOnly
              ? "Benchmark goals on a live MCP server. Each session is graded by its final state."
              : "Benchmark goals on a live MCP server. Graded by end state; the LLM judge runs beside it for comparison."}
          </SheetDescription>
        </SheetHeader>
        {tasksQuery.error ? <p className="px-6 pt-3 text-sm text-destructive">{tasksQuery.error}</p> : null}
        {suite ? (
          <LaunchForm
            key={suite.id}
            suite={suite}
            tasks={tasksQuery.data?.tasks ?? []}
            defaults={tasksQuery.data?.defaults ?? null}
            localOnly={tasksQuery.data?.localOnly ?? false}
            initial={keepsInitial ? initial : undefined}
            intro={suiteStep}
            onCancel={() => onOpenChange(false)}
            onLaunched={(id) => {
              onOpenChange(false);
              onLaunched(id);
            }}
          />
        ) : (
          <div className="flex-1 overflow-y-auto px-6 py-5">{suiteStep}</div>
        )}
      </SheetContent>
    </Sheet>
  );
}
