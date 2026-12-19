/**
 * The New run sheet's goals and agent steps, and its footer with the session
 * count and Start run. The suite step comes in as `intro`, so the whole form
 * scrolls as one column above a fixed footer.
 */
import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import { cn } from "@mcpjam/design-system/cn";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@mcpjam/design-system/collapsible";
import { Input } from "@mcpjam/design-system/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import { ToggleGroup, ToggleGroupItem } from "@mcpjam/design-system/toggle-group";
import { isLocalDemo } from "@/lib/runtime-config";
import { normalizeG2OTrials } from "@/shared/g2o-trials";
import {
  fetchAntigravityModels,
  fetchPlan,
  HARNESS_SHORT_LABELS,
  startRun,
  type G2OAntigravityModels,
  type G2ORunConfig,
  type G2OSuite,
  type G2OTaskRow,
} from "./g2o-swarm-api";
import { useG2OQuery } from "./use-g2o-query";

type Harness = NonNullable<G2ORunConfig["harness"]>;
type ThoughtLevel = NonNullable<G2ORunConfig["thoughtLevel"]>;

/** Named goal selections per dataset: one task per template, including a no-op. */
const PRESETS: Record<string, Array<{ label: string; goalIds: string[] }>> = {
  workbench: [{ label: "5-task trial", goalIds: ["wb-pm-003", "wb-pm-043", "wb-pm-072", "wb-pm-033", "wb-pm-021"] }],
};

const ANTIGRAVITY_FALLBACK_MODELS: G2OAntigravityModels["options"] = [
  { value: "gemini-4-neon", name: "Gemini 4 Neon" },
  { value: "gemini-4-carbon", name: "Gemini 4 Carbon" },
  { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
  { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
  { value: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
];

const THOUGHT_LEVELS: ReadonlyArray<{ value: ThoughtLevel; label: string }> = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
];

const HARNESSES: readonly Harness[] = ["codex", "claude-code", "antigravity", "direct"];
const isHarness = (value: string): value is Harness => (HARNESSES as readonly string[]).includes(value);
const isThoughtLevel = (value: string): value is ThoughtLevel =>
  THOUGHT_LEVELS.some((level) => level.value === value);

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const loadAntigravityModels = (_key: string, signal: AbortSignal) => fetchAntigravityModels(signal);
const loadPlan = (key: string, signal: AbortSignal) => {
  const { suite, goalIds } = JSON.parse(key.slice("plan:".length)) as { suite: string; goalIds: string[] };
  return fetchPlan(suite, goalIds, signal);
};

/** A numbered step title for the New run sheet. */
export function StepLegend({ step, title, note }: { step: number; title: string; note?: string }) {
  return (
    <legend className="mb-3 flex w-full items-center gap-2">
      <span
        aria-hidden="true"
        className="grid size-5 place-items-center rounded-sm bg-foreground text-[11px] font-semibold text-background"
      >
        {step}
      </span>
      <span className="text-sm font-semibold">{title}</span>
      {note ? <span className="text-sm text-muted-foreground">· {note}</span> : null}
    </legend>
  );
}

function Field({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <label className={cn("space-y-1 text-sm", className)}>
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function LaunchForm({
  suite,
  tasks,
  defaults,
  localOnly,
  initial,
  intro,
  onCancel,
  onLaunched,
}: {
  suite: G2OSuite;
  tasks: G2OTaskRow[];
  defaults: G2ORunConfig | null;
  localOnly: boolean;
  /** A finished run's settings, for Run again. */
  initial?: G2ORunConfig;
  intro: ReactNode;
  onCancel: () => void;
  onLaunched: (id: string) => void;
}) {
  const presets = PRESETS[suite.dataset.id] ?? [];
  const initialHarness = initial?.harness ?? "direct";
  const initialAgent = (harness: Harness, fallback: string) =>
    initial && initialHarness === harness ? initial.agentModel : fallback;
  const [selected, setSelected] = useState<Set<string>>(
    new Set(initial?.goalIds ?? presets[0]?.goalIds ?? []),
  );
  const [trials, setTrials] = useState(initial?.trials ?? 1);
  const [chosenHarness, setChosenHarness] = useState<Harness | null>(initial ? initialHarness : null);
  const [codexModel, setCodexModel] = useState(initialAgent("codex", "gpt-6.1-terra"));
  const [antigravityModel, setAntigravityModel] = useState(initialAgent("antigravity", "gemini-4-neon"));
  const [thoughtLevel, setThoughtLevel] = useState<ThoughtLevel>(initial?.thoughtLevel ?? "high");
  const [skipJudgeAndClassifier, setSkipJudgeAndClassifier] = useState(initial?.skipJudgeAndClassifier ?? false);
  const [claudeModel, setClaudeModel] = useState(initialAgent("claude-code", "claude-sonnet-5-5"));
  const [modelInput, setModelInput] = useState<string | null>(
    initial ? (initialHarness === "direct" ? initial.agentModel : initial.personaModel) : null,
  );
  const [personaInput, setPersonaInput] = useState<string | null>(initial?.personaModel ?? null);
  const [judgeInput, setJudgeInput] = useState<string | null>(initial?.judgeModel ?? null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const demo = isLocalDemo();
  const codexOnly = demo && import.meta.env.VITE_DEMO_CODEX_ONLY === "true";
  const harness = codexOnly ? "codex" : chosenHarness ?? (demo || localOnly ? "antigravity" : "direct");
  const apiModel = modelInput ?? defaults?.personaModel ?? defaults?.agentModel ?? "";
  const isCodex = harness === "codex";
  const isAntigravity = harness === "antigravity";
  const isClaudeCode = harness === "claude-code";
  const isLocalHarness = isCodex || isAntigravity || isClaudeCode;
  const directNeedsApiKey = localOnly && harness === "direct";
  const antigravityModels = useG2OQuery(
    isAntigravity || (localOnly && !codexOnly) ? "antigravity-models" : null,
    loadAntigravityModels,
  );
  const antigravityOptions = useMemo(() => {
    const live = antigravityModels.data?.options;
    const base = live && live.length > 0 ? live : ANTIGRAVITY_FALLBACK_MODELS;
    const extras: G2OAntigravityModels["options"] = [];
    for (const current of [antigravityModel, localOnly ? apiModel : ""]) {
      if (
        current &&
        !base.some((option) => option.value === current) &&
        !extras.some((option) => option.value === current)
      ) {
        extras.push({ value: current, name: current });
      }
    }
    return [...extras, ...base];
  }, [antigravityModels.data?.options, antigravityModel, localOnly, apiModel]);
  const antigravityMissingCli =
    (isAntigravity || (localOnly && !codexOnly)) && antigravityModels.data?.installed === false;
  // Pure local mode runs the simulated user and judge on one local Gemini model.
  const localPersonaAndJudge = localOnly && isLocalHarness;
  // A Claude Code run defaults to Claude as the simulated user, through the same CLI.
  const personaModel = localPersonaAndJudge
    ? apiModel
    : (personaInput ?? (isClaudeCode ? "claude-code/claude-haiku-5-5" : apiModel));
  const judgeModel = localPersonaAndJudge ? apiModel : (judgeInput ?? apiModel);
  const cliModel = isCodex ? codexModel : isAntigravity ? antigravityModel : claudeModel;
  const missingAdvancedModel =
    isLocalHarness &&
    !codexOnly &&
    (!personaModel.trim() || (!skipJudgeAndClassifier && !judgeModel.trim()));
  const missingModel = isLocalHarness && (!cliModel.trim() || missingAdvancedModel);

  const goalIds = useMemo(() => [...selected].sort(), [selected]);
  const plan = useG2OQuery(
    goalIds.length ? `plan:${JSON.stringify({ suite: suite.id, goalIds })}` : null,
    loadPlan,
  );
  const waves = goalIds.length ? (plan.data?.length ?? null) : 0;

  const groups = useMemo(() => {
    const byTemplate = new Map<string, G2OTaskRow[]>();
    for (const task of tasks) byTemplate.set(task.template, [...(byTemplate.get(task.template) ?? []), task]);
    return [...byTemplate.entries()];
  }, [tasks]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const launch = async () => {
    setBusy(true);
    setError(null);
    try {
      const id = await startRun({
        suite: suite.id,
        goalIds,
        trials,
        harness,
        ...(isAntigravity ? { thoughtLevel } : {}),
        ...(codexOnly ? { maxPersonaTurns: 0 } : {}),
        ...(codexOnly || skipJudgeAndClassifier ? { skipJudgeAndClassifier: true } : {}),
        agentModel: isLocalHarness ? cliModel.trim() : apiModel || undefined,
        personaModel: personaModel.trim() || undefined,
        judgeModel: judgeModel.trim() || undefined,
      });
      onLaunched(id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const sessions = selected.size * trials;
  const harnessLabel = demo ? "Local client" : "Harness";

  return (
    <>
      <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-6 py-5">
        {intro}
        {!suite.ready ? (
          <div className="space-y-1 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            <div className="font-medium">Finish setup to run this suite</div>
            {suite.reasons.map((reason) => (
              <p key={reason}>{reason}</p>
            ))}
          </div>
        ) : null}

        <fieldset className="min-w-0 space-y-3">
          <StepLegend step={2} title="Goals" note={`${selected.size} of ${tasks.length} picked`} />
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => (
              <Button key={preset.label} variant="outline" size="sm" onClick={() => setSelected(new Set(preset.goalIds))}>
                {preset.label}
              </Button>
            ))}
            <Button variant="outline" size="sm" onClick={() => setSelected(new Set(tasks.map((t) => t.goalId)))}>
              All {tasks.length}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
          <div className="max-h-80 space-y-3 overflow-y-auto rounded-lg border border-border bg-card p-3">
            {groups.map(([template, rows]) => (
              <div key={template}>
                <div data-slot="section-label" className="mb-1 text-xs font-medium text-muted-foreground">
                  {template}
                </div>
                {rows.map((task) => (
                  <label key={task.goalId} className="flex cursor-pointer items-start gap-2 py-1 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={selected.has(task.goalId)}
                      onChange={() => toggle(task.goalId)}
                    />
                    <span>
                      <span className="font-mono text-xs text-muted-foreground">{task.goalId}</span> {task.text}
                      {task.type === "negative_noop" ? (
                        <span className="text-xs text-muted-foreground"> (no change expected)</span>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
            ))}
          </div>
        </fieldset>

        <fieldset className="min-w-0 space-y-3">
          <StepLegend step={3} title="Agent" />
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label={harnessLabel}
            className="w-full"
            disabled={codexOnly}
            value={harness}
            onValueChange={(value) => {
              if (isHarness(value)) setChosenHarness(value);
            }}
          >
            {HARNESSES.filter((h) => !(demo && h === "direct")).map((h) => (
              <ToggleGroupItem key={h} value={h} className="h-9">
                {HARNESS_SHORT_LABELS[h]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="grid grid-cols-3 gap-3">
            {isCodex ? (
              <Field label="Codex agent model" className="col-span-2">
                <Input value={codexModel} onChange={(e) => setCodexModel(e.target.value)} required />
              </Field>
            ) : null}
            {isAntigravity ? (
              <Field label="Antigravity Gemini model" className="col-span-2">
                <Select value={antigravityModel} onValueChange={setAntigravityModel}>
                  <SelectTrigger className="w-full" aria-label="Antigravity Gemini model">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {antigravityOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : null}
            {isClaudeCode ? (
              <Field label="Claude Code agent model" className="col-span-2">
                <Input value={claudeModel} onChange={(e) => setClaudeModel(e.target.value)} required />
              </Field>
            ) : null}
            {isLocalHarness ? null : (
              <Field label="Agent model" className="col-span-2">
                <Input value={apiModel} onChange={(e) => setModelInput(e.target.value)} />
              </Field>
            )}
            <Field label="Trials per goal">
              <Input
                type="number"
                min={1}
                max={5}
                value={trials}
                onChange={(e) => setTrials(normalizeG2OTrials(e.target.valueAsNumber))}
              />
            </Field>
            {isAntigravity ? (
              <Field label="Thought level">
                <Select
                  value={thoughtLevel}
                  onValueChange={(value) => {
                    if (isThoughtLevel(value)) setThoughtLevel(value);
                  }}
                >
                  <SelectTrigger className="w-full" aria-label="Thought level">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {THOUGHT_LEVELS.map((level) => (
                      <SelectItem key={level.value} value={level.value}>
                        {level.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : null}
          </div>
          <HarnessNote harness={harness} codexOnly={codexOnly} localOnly={localOnly} />
          {codexOnly ? null : (
            <Collapsible
              open={advancedOpen || missingAdvancedModel}
              onOpenChange={setAdvancedOpen}
              className="rounded-lg border border-border bg-card"
            >
              <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm font-medium">
                Advanced: simulated user and judge
                <ChevronDown
                  aria-hidden="true"
                  className={cn("size-4 transition-transform", (advancedOpen || missingAdvancedModel) && "rotate-180")}
                />
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-3 border-t border-border p-3">
                {localPersonaAndJudge ? (
                  <Field label="Local Gemini model (simulated user and judge)" className="block">
                    <Select value={apiModel} onValueChange={setModelInput}>
                      <SelectTrigger className="w-full" aria-label="Local Gemini model (simulated user and judge)">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {antigravityOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                ) : (
                  <>
                    <Field label="Simulated user model" className="block">
                      <Input
                        value={personaModel}
                        onChange={(e) => setPersonaInput(e.target.value)}
                        required={isLocalHarness}
                      />
                    </Field>
                    <Field label="Judge model (also labels sentiment)" className="block">
                      <Input
                        value={judgeModel}
                        onChange={(e) => setJudgeInput(e.target.value)}
                        required={isLocalHarness && !skipJudgeAndClassifier}
                      />
                    </Field>
                  </>
                )}
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={skipJudgeAndClassifier}
                    onChange={(e) => setSkipJudgeAndClassifier(e.target.checked)}
                  />
                  <span>Skip LLM judge and classifier (end-state grading only)</span>
                </label>
              </CollapsibleContent>
            </Collapsible>
          )}
          {directNeedsApiKey ? (
            <p role="alert" className="text-xs text-destructive">
              Direct API needs ANTHROPIC_API_KEY, GEMINI_API_KEY, or G2O_SWARM_BASE_URL. Switch to
              Antigravity to run locally without an API key.
            </p>
          ) : null}
          {antigravityMissingCli ? (
            <p role="alert" className="text-xs text-destructive">
              Antigravity CLI (agy) was not found. {antigravityModels.data?.installHint}
            </p>
          ) : null}
          {missingModel ? (
            <p role="alert" className="text-xs text-destructive">
              Enter all three model names to start the run.
            </p>
          ) : null}
        </fieldset>
      </div>

      <footer className="space-y-2 border-t border-border bg-muted px-6 py-4">
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <div data-slot="stat-value" className="text-sm font-semibold tabular-nums">
              {plural(selected.size, "goal")} × {plural(trials, "trial")} = {plural(sessions, "session")}
            </div>
            <p className="text-xs text-muted-foreground">
              {waves !== null ? `${plural(waves, "wave")}; a goal that changes data runs alone. ` : ""}
              The run resets {suite.environment.label} after every wave.
            </p>
          </div>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            disabled={
              !suite.ready ||
              busy ||
              selected.size === 0 ||
              missingModel ||
              antigravityMissingCli ||
              directNeedsApiKey
            }
            onClick={() => void launch()}
          >
            {busy ? "Starting…" : "Start run"}
          </Button>
        </div>
      </footer>
    </>
  );
}

function HarnessNote({ harness, codexOnly, localOnly }: { harness: Harness; codexOnly: boolean; localOnly: boolean }) {
  const text =
    harness === "claude-code"
      ? "Runs your local Claude Code on its own sign-in, with only the benchmark tools. A claude-code/ simulated user model uses the same CLI; the judge needs an API connection."
      : harness === "codex"
        ? codexOnly
          ? "Codex runs one turn per session. Only the final state is graded. There is no simulated user or AI judge."
          : localOnly
            ? "Sign in to the local Codex CLI to run the agent with Medium reasoning. The simulated user and judge run locally through Antigravity (agy) with no API key."
            : "Sign in to the local Codex CLI to run the agent with Medium reasoning. The simulated user and judge still need an API connection."
        : harness === "antigravity"
          ? localOnly
            ? "Pure local mode: runs the agent, simulated user, and judge through your local Antigravity CLI (agy) using your Google sign-in. No API key required."
            : "Runs the local Antigravity CLI (agy acp) with your local Google sign-in. The simulated user and judge use your configured API key."
          : null;
  return text ? <p className="text-xs text-muted-foreground">{text}</p> : null;
}
