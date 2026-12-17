/**
 * Run report: Session-flow Sankey, persona labels, satisfaction x outcome,
 * per-goal verdicts, metrics, and a one-sentence summary. Persona labels use
 * MCPJam's published disposition labels (`@mcpjam/sdk/contract`), driven here
 * by end-state verification instead of an LLM judge.
 */
import { SWARM_FINDING_DISPOSITION_LABELS } from "@mcpjam/sdk/contract";
import { goalVerdict } from "./judge.js";
import { askJson } from "./llm.js";
import type { RunRecord, RunReport, SankeyStage, SessionRecord } from "./types.js";

const pretty = (key: string) =>
  key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

function stageKey(stage: SankeyStage, s: SessionRecord): { key: string; label: string } {
  const sig = s.signals;
  if (stage === "goal") return { key: s.templateId, label: s.signals?.goal ?? s.templateId };
  if (stage === "behavior") {
    const key = sig?.primaryBehavior ?? "none";
    return { key, label: key === "none" ? "No tags" : pretty(key) };
  }
  if (stage === "outcome") {
    const key = sig?.outcome ?? "unclear";
    return { key, label: pretty(key) };
  }
  const key = sig?.sentiment ?? "unclear";
  return { key, label: pretty(key) };
}

function isDiscordant(s: SessionRecord): boolean {
  const outcome = s.signals?.outcome;
  const sentiment = s.signals?.sentiment;
  if (!outcome || !sentiment) return false;
  if (outcome === "completed") return sentiment === "frustrated" || sentiment === "gave_up";
  if (outcome === "unresolved" || outcome === "errored") return sentiment === "satisfied";
  return false;
}

function buildSankey(sessions: SessionRecord[]): RunReport["sankey"] {
  const stages: SankeyStage[] = ["goal", "behavior", "outcome", "sentiment"];
  const nodes = new Map<string, RunReport["sankey"]["nodes"][number]>();
  const links = new Map<string, RunReport["sankey"]["links"][number]>();
  for (const s of sessions) {
    const ids = stages.map((stage) => {
      const { key, label } = stageKey(stage, s);
      const id = `${stage}:${key}`;
      const node = nodes.get(id) ?? { id, stage, key, label, count: 0, clickable: true };
      node.count += 1;
      nodes.set(id, node);
      return id;
    });
    for (let i = 0; i < ids.length - 1; i++) {
      const id = `${ids[i]}->${ids[i + 1]}`;
      const link = links.get(id) ?? { source: ids[i], target: ids[i + 1], count: 0, discordantCount: 0 };
      link.count += 1;
      if (i === 2 && isDiscordant(s)) link.discordantCount = (link.discordantCount ?? 0) + 1;
      links.set(id, link);
    }
  }
  return { nodes: [...nodes.values()], links: [...links.values()], foldedGoalCount: 0 };
}

const FRICTION = new Set(["looping", "errored_tool", "retried"]);

export function personaRows(sessions: SessionRecord[]): RunReport["personas"] {
  const byPersona = new Map<string, SessionRecord[]>();
  for (const s of sessions) {
    byPersona.set(s.persona.id, [...(byPersona.get(s.persona.id) ?? []), s]);
  }
  return [...byPersona.values()].map((list) => {
    const graded = list.filter((s) => s.verification);
    const passed = graded.filter((s) => s.verification?.pass).length;
    let disposition: keyof typeof SWARM_FINDING_DISPOSITION_LABELS = "notMeasured";
    if (list.every((s) => s.status === "errored")) disposition = "blockedConnecting";
    else if (graded.length === 0) disposition = "notMeasured";
    else if (passed < graded.length) disposition = "goalMissed";
    else if (graded.some((s) => s.signals?.behaviorTags.some((t) => FRICTION.has(t)))) {
      disposition = "goalMetWithFriction";
    } else disposition = "goalMet";
    return {
      persona: list[0].persona,
      disposition,
      label: SWARM_FINDING_DISPOSITION_LABELS[disposition],
      sessions: list.length,
      passed,
    };
  });
}

export function useBucket(s: SessionRecord): keyof RunReport["useByOutcome"] {
  const sentiment = s.signals?.sentiment;
  if (sentiment === "satisfied") return "satisfied";
  if (sentiment === "neutral") return "neutral";
  if (sentiment === "frustrated" || sentiment === "gave_up") return "dissatisfied";
  return "unclear";
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function buildReport(run: RunRecord): Omit<RunReport, "summary"> {
  const sessions = run.sessions.filter((s) => s.status === "done" || s.status === "errored");
  const useByOutcome: RunReport["useByOutcome"] = {
    satisfied: { pass: 0, fail: 0 },
    neutral: { pass: 0, fail: 0 },
    dissatisfied: { pass: 0, fail: 0 },
    unclear: { pass: 0, fail: 0 },
  };
  for (const s of sessions) {
    if (!s.verification) continue;
    useByOutcome[useBucket(s)][s.verification.pass ? "pass" : "fail"] += 1;
  }
  const goals = run.config.goalIds.map((goalId) => {
    const list = sessions.filter((s) => s.goalId === goalId);
    const judged = list.filter((s) => s.judge?.status === "graded");
    const judgePassed = judged.filter((s) => s.judge?.status === "graded" && s.judge.passed).length;
    const statePassed = list.filter((s) => s.verification?.pass).length;
    return {
      goalId,
      templateId: list[0]?.templateId ?? "",
      trials: list.length,
      statePassed,
      judgePassed,
      judgeErrors: list.filter((s) => s.judge?.status === "error").length,
      verdict: goalVerdict(statePassed, list.filter((s) => s.verification).length),
    };
  });
  const verified = sessions.filter((s) => s.verification);
  const judged = sessions.filter((s) => s.judge?.status === "graded" && s.verification);
  const agree = judged.filter(
    (s) => s.judge?.status === "graded" && s.judge.passed === s.verification?.pass,
  ).length;
  const calls = sessions.flatMap((s) => s.toolCalls);
  return {
    sankey: buildSankey(sessions),
    personas: personaRows(sessions),
    useByOutcome,
    goals,
    metrics: {
      sessions: sessions.length,
      statePassRate: verified.length ? verified.filter((s) => s.verification?.pass).length / verified.length : 0,
      judgePassRate: judged.length
        ? judged.filter((s) => s.judge?.status === "graded" && s.judge.passed).length / judged.length
        : null,
      judgeStateAgreement: judged.length ? agree / judged.length : null,
      collateralSessions: verified.filter((s) => (s.verification?.collateral.length ?? 0) > 0).length,
      toolCallsPerSession: sessions.length ? calls.length / sessions.length : 0,
      toolErrorRate: calls.length ? calls.filter((c) => !c.ok).length / calls.length : 0,
      latencyP50Ms: median(sessions.map((s) => s.latencyMs)),
      tokensPerSession: sessions.length
        ? sessions.reduce((n, s) => n + s.usage.inputTokens + s.usage.outputTokens, 0) / sessions.length
        : 0,
    },
  };
}

export async function summarize(model: string, report: Omit<RunReport, "summary">): Promise<string> {
  const m = report.metrics;
  const fallback =
    `${Math.round(m.statePassRate * 100)}% of ${m.sessions} sessions reached the expected end state` +
    (m.collateralSessions ? `; ${m.collateralSessions} changed tasks nobody asked for.` : ".");
  try {
    const { value } = await askJson({
      model,
      system:
        'Summarize an agent evaluation run in ONE plain sentence under 35 words for a researcher. Use only the numbers given. Return JSON {"summary": string}.',
      prompt: JSON.stringify({
        metrics: m,
        personas: report.personas.map((p) => ({ name: p.persona.name, label: p.label, passed: p.passed, sessions: p.sessions })),
        satisfactionByOutcome: report.useByOutcome,
      }),
      maxOutputTokens: 200,
    });
    return typeof value.summary === "string" && value.summary.trim() ? value.summary.trim() : fallback;
  } catch {
    return fallback;
  }
}
