/**
 * The G2O swarm launch form: goals, agent harness and models, trials, and the
 * simulated user and judge, for one suite. G2OSwarmPanel renders it above the
 * run report.
 */
import { isLocalDemo } from "@/lib/runtime-config";
import { useMemo, useState } from "react";
import { Button } from "@mcpjam/design-system/button";
import { Input } from "@mcpjam/design-system/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import { normalizeG2OTrials } from "@/shared/g2o-trials";
import {
  fetchAntigravityModels,
  fetchPlan,
  startRun,
  type G2OAntigravityModels,
  type G2ORunConfig,
  type G2OSuite,
  type G2OTaskRow,
} from "./g2o-swarm-api";
import { useG2OQuery } from "./use-g2o-query";

/** Named goal selections per dataset: one task per template, including a no-op. */
const PRESETS: Record<string, Array<{ label: string; goalIds: string[] }>> = {
  workbench: [{ label: "5-task trial", goalIds: ["wb-pm-003", "wb-pm-043", "wb-pm-072", "wb-pm-033", "wb-pm-021"] }],
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const ANTIGRAVITY_FALLBACK_MODELS: G2OAntigravityModels["options"] = [
  { value: "gemini-4-neon", name: "Gemini 4 Neon" },
  { value: "gemini-4-carbon", name: "Gemini 4 Carbon" },
  { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
  { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
  { value: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
];

const THOUGHT_LEVELS: ReadonlyArray<{
  value: NonNullable<G2ORunConfig["thoughtLevel"]>;
  label: string;
}> = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
];


const loadAntigravityModels = (_key: string, signal: AbortSignal) => fetchAntigravityModels(signal);
const loadPlan = (key: string, signal: AbortSignal) => {
  const { suite, goalIds } = JSON.parse(key.slice("plan:".length)) as { suite: string; goalIds: string[] };
  return fetchPlan(suite, goalIds, signal);
};

export function LaunchForm({
  suite,
  tasks,
  defaults,
  localOnly,
  onLaunched,
}: {
  suite: G2OSuite;
  tasks: G2OTaskRow[];
  defaults: G2ORunConfig | null;
  localOnly: boolean;
  onLaunched: (id: string) => void;
}) {
  const presets = PRESETS[suite.dataset.id] ?? [];
  const [selected, setSelected] = useState<Set<string>>(new Set(presets[0]?.goalIds ?? []));
  const [trials, setTrials] = useState(1);
  const [chosenHarness, setChosenHarness] = useState<NonNullable<G2ORunConfig["harness"]> | null>(null);
  const [codexModel, setCodexModel] = useState("gpt-6.1-terra");
  const [antigravityModel, setAntigravityModel] = useState("gemini-4-neon");
  const [thoughtLevel, setThoughtLevel] =
    useState<NonNullable<G2ORunConfig["thoughtLevel"]>>("high");
  const [skipJudgeAndClassifier, setSkipJudgeAndClassifier] = useState(false);
  const [claudeModel, setClaudeModel] = useState("claude-sonnet-5-5");
  const [modelInput, setModelInput] = useState<string | null>(null);
  const [personaInput, setPersonaInput] = useState<string | null>(null);
  const [judgeInput, setJudgeInput] = useState<string | null>(null);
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
  const missingModel = isLocalHarness
    ? !cliModel.trim() ||
      (!codexOnly && !personaModel.trim()) ||
      (!codexOnly && !skipJudgeAndClassifier && !judgeModel.trim())
    : false;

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

  return (
    <div className="space-y-4">
      {!suite.ready ? (
        <div className="space-y-1 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <div className="font-medium">Finish setup to run this suite</div>
          {suite.reasons.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </div>
      ) : null}
      <div className="grid grid-cols-3 gap-3">
        <label className="col-span-2 space-y-1 text-sm">
          <span className="text-xs text-muted-foreground">{demo ? "Local client" : "Harness"}</span>
          <Select
            disabled={codexOnly}
            value={harness}
            onValueChange={(value) => {
              if (
                value === "direct" ||
                value === "codex" ||
                value === "antigravity" ||
                value === "claude-code"
              ) {
                setChosenHarness(value);
              }
            }}
          >
            <SelectTrigger className="w-full" aria-label={demo ? "Local client" : "Harness"}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {!demo && <SelectItem value="direct">Direct API</SelectItem>}
              <SelectItem value="codex">Codex App Server</SelectItem>
              <SelectItem value="antigravity">Antigravity (agy acp)</SelectItem>
              <SelectItem value="claude-code">Claude Code</SelectItem>
            </SelectContent>
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-xs text-muted-foreground">Trials per goal</span>
          <Input
            type="number"
            min={1}
            max={5}
            value={trials}
            onChange={(e) => setTrials(normalizeG2OTrials(e.target.valueAsNumber))}
          />
        </label>
      </div>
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
      <div className="max-h-72 space-y-3 overflow-y-auto rounded-lg border border-border p-3">
        {groups.map(([template, rows]) => (
          <div key={template}>
            <div className="mb-1 text-xs font-medium text-muted-foreground">{template}</div>
            {rows.map((task) => (
              <label key={task.goalId} className="flex cursor-pointer items-start gap-2 py-0.5 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={selected.has(task.goalId)}
                  onChange={() => toggle(task.goalId)}
                />
                <span>
                  <span className="font-mono text-xs text-muted-foreground">{task.goalId}</span> {task.text}
                  {task.type === "negative_noop" ? <span className="text-xs text-muted-foreground"> (no change expected)</span> : null}
                </span>
              </label>
            ))}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {isCodex ? (
          <label className="col-span-3 space-y-1 text-sm">
            <span className="text-xs text-muted-foreground">Codex agent model</span>
            <Input value={codexModel} onChange={(e) => setCodexModel(e.target.value)} required />
          </label>
        ) : null}
        {isAntigravity ? (
          <>
            <label className="col-span-2 space-y-1 text-sm">
              <span className="text-xs text-muted-foreground">Antigravity Gemini model</span>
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
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-xs text-muted-foreground">Thought level</span>
              <Select
                value={thoughtLevel}
                onValueChange={(value) => {
                  if (value === "low" || value === "medium" || value === "high" || value === "xhigh") {
                    setThoughtLevel(value);
                  }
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
            </label>
          </>
        ) : null}
        {isClaudeCode ? (
          <label className="col-span-3 space-y-1 text-sm">
            <span className="text-xs text-muted-foreground">Claude Code agent model</span>
            <Input value={claudeModel} onChange={(e) => setClaudeModel(e.target.value)} required />
          </label>
        ) : null}
        {isLocalHarness ? null : (
          <label className="col-span-3 space-y-1 text-sm">
            <span className="text-xs text-muted-foreground">Agent model</span>
            <Input value={apiModel} onChange={(e) => setModelInput(e.target.value)} />
          </label>
        )}
        {codexOnly ? null : localOnly && isLocalHarness ? (
          <label className="col-span-3 space-y-1 text-sm">
            <span className="text-xs text-muted-foreground">
              Local Gemini model (simulated user and judge)
            </span>
            <Select value={apiModel} onValueChange={setModelInput}>
              <SelectTrigger
                className="w-full"
                aria-label="Local Gemini model (simulated user and judge)"
              >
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
          </label>
        ) : (
          <>
            <label className="col-span-3 space-y-1 text-sm">
              <span className="text-xs text-muted-foreground">Simulated user model</span>
              <Input
                value={personaModel}
                onChange={(e) => setPersonaInput(e.target.value)}
                required={isLocalHarness}
              />
            </label>
            <label className="col-span-3 space-y-1 text-sm">
              <span className="text-xs text-muted-foreground">Judge model (also labels sentiment)</span>
              <Input
                value={judgeModel}
                onChange={(e) => setJudgeInput(e.target.value)}
                required={isLocalHarness && !skipJudgeAndClassifier}
              />
            </label>
          </>
        )}
        {isClaudeCode ? (
          <p className="col-span-3 text-xs text-muted-foreground">
            Runs your local Claude Code on its own sign-in, with only the benchmark tools. A
            claude-code/ simulated user model uses the same CLI; the judge needs an API connection.
          </p>
        ) : null}
        {isCodex ? (
          <p className="col-span-3 text-xs text-muted-foreground">
            {codexOnly
              ? "Codex runs one turn per session. Only the final state is graded. There is no simulated user or AI judge."
              : localOnly
                ? "Sign in to the local Codex CLI to run the agent with Medium reasoning. The simulated user and judge run locally through Antigravity (agy) with no API key."
                : "Sign in to the local Codex CLI to run the agent with Medium reasoning. The simulated user and judge still need an API connection."}
          </p>
        ) : null}
        {isAntigravity ? (
          <p className="col-span-3 text-xs text-muted-foreground">
            {localOnly
              ? "Pure local mode: runs the agent, simulated user, and judge through your local Antigravity CLI (agy) using your Google sign-in. No API key required."
              : "Runs the local Antigravity CLI (agy acp) with your local Google sign-in. The simulated user and judge use your configured API key."}
          </p>
        ) : null}
        {directNeedsApiKey ? (
          <p role="alert" className="col-span-3 text-xs text-destructive">
            Direct API needs ANTHROPIC_API_KEY, GEMINI_API_KEY, or G2O_SWARM_BASE_URL. Switch to
            Antigravity (agy acp) to run locally without an API key.
          </p>
        ) : null}
        {antigravityMissingCli ? (
          <p role="alert" className="col-span-3 text-xs text-destructive">
            Antigravity CLI (agy) was not found. {antigravityModels.data?.installHint}
          </p>
        ) : null}
        {missingModel ? (
          <p role="alert" className="col-span-3 text-xs text-destructive">
            Enter all three model names to start the run.
          </p>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {selected.size} goals × {trials} trials = {selected.size * trials} sessions
        {waves !== null ? ` in ${waves} waves (a goal that changes data runs alone)` : ""}. The run
        resets {suite.environment.label} after every wave.
      </p>
      {!codexOnly && (
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={skipJudgeAndClassifier}
            onChange={(e) => setSkipJudgeAndClassifier(e.target.checked)}
          />
          <span>Skip LLM judge and classifier (end-state grading only)</span>
        </label>
      )}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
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
  );
}
