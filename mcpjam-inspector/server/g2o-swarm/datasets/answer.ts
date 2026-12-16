/**
 * Read-only G2O datasets, graded by the agent's answer instead of an end state:
 * LitSearch (papers to find), PubMedQA (a PMID and a yes/no/maybe decision),
 * SimpleQA and FRAMES (a short factual answer). Rows come from
 * `examples/evals/g2o-bench/data/<source>/tasks.jsonl`, unchanged.
 *
 * Grading follows each source's verifier field: a scripted check first, and for
 * the open-ended answers (PubMedQA's decision, SimpleQA, FRAMES) a model check
 * when the scripted one cannot decide, as the upstream benchmarks do.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { askJson } from "../llm.js";
import type { AnswerTruth, G2OTask, Verification } from "../types.js";
import { benchDir } from "./workbench.js";

export type AnswerDataset = {
  id: string;
  label: string;
  /** Folders under `data/` whose `tasks.jsonl` rows make up the dataset. */
  sources: string[];
  /** Who the simulated user is. */
  userRole: string;
  group(task: G2OTask): { id: string; label: string };
};

const cache = new Map<string, G2OTask[]>();

export function loadAnswerTasks(dataset: AnswerDataset): G2OTask[] {
  const cached = cache.get(dataset.id);
  if (cached) return cached;
  const tasks = dataset.sources.flatMap((source) =>
    readFileSync(join(benchDir(), "data", source, "tasks.jsonl"), "utf8")
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as G2OTask),
  );
  cache.set(dataset.id, tasks);
  return tasks;
}

const str = (value: unknown, fallback: string) =>
  typeof value === "string" && value ? value : fallback;

export const LITERATURE: AnswerDataset = {
  id: "litsearch",
  label: "LitSearch (literature search, 60 tasks)",
  sources: ["litsearch"],
  userRole: "a machine-learning researcher looking for papers",
  group: (task) => {
    const set = str(task.source.query_set, "litsearch");
    return { id: `litsearch-${set}`, label: `LitSearch: ${set.replace(/_/g, " ")}` };
  },
};

export const PUBMEDQA: AnswerDataset = {
  id: "pubmedqa",
  label: "PubMedQA (biomedical questions, 50 tasks, extended split)",
  sources: ["pubmedqa"],
  userRole: "a clinician checking what a study found",
  group: (task) => {
    const truth = task.ground_truth;
    const decision = truth.kind === "exact" ? str(truth.fields?.final_decision, "?") : "?";
    return { id: `pubmedqa-${decision}`, label: `PubMedQA: answer is ${decision}` };
  },
};

export const WEB_SEARCH: AnswerDataset = {
  id: "web-search",
  label: "SimpleQA + FRAMES (web search, 100 tasks)",
  sources: ["simpleqa", "frames"],
  userRole: "someone looking up a fact",
  group: (task) =>
    task.source.benchmark === "FRAMES"
      ? { id: "frames", label: "FRAMES: multi-hop question" }
      : (() => {
          const topic = str(task.source.topic, "Other");
          return { id: `simpleqa-${topic}`, label: `SimpleQA: ${topic}` };
        })(),
};

/** Lower-case, punctuation removed, whitespace collapsed (LitSearch's title match). */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function verification(pass: boolean, missingOrWrong: string[]): Verification {
  return { pass, missingOrWrong, collateral: [], changed: {}, created: [] };
}

/** Keep the first k recommendations, ignoring intros before a list. */
function rankedTitles(answer: string, k: number): string[] {
  const lines = answer
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const numbered = /^(?:\*\*)?(?:\[(\d+)\]|(\d+)[.)])(?:\*\*)?\s+(.+)$/;
  const bullet = /^[-*•]\s+(.+)$/;
  const ranks = lines
    .map((line) => line.match(numbered))
    .filter((m) => m !== null);
  const bullets = lines
    .map((line) => line.match(bullet)?.[1])
    .filter((s) => s !== undefined);
  const titles = ranks.length
    ? ranks
        .slice(0, k)
        .filter((m) => {
          const rank = Number(m[1] ?? m[2]);
          return rank >= 1 && rank <= k;
        })
        .map((m) => m[3])
    : (bullets.length ? bullets : lines).slice(0, k);
  return titles.map((line) => {
    const title = line
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(
        /\s*(?:[-–—,;|]\s*)?[(\[]?(?:arxiv\s*[:#]?\s*\d{4}\.\d+|\d{4}\.\d{4,5}\b|https?:\/\/arxiv\.org\/).*$/i,
        "",
      )
      .replace(/\s+\(\d{4}\)\s*$/, "");
    return normalize(title);
  });
}

/** LitSearch requires every gold title among the first k results. */
export function gradePaperSet(
  truth: Extract<AnswerTruth, { kind: "set" }>,
  answer: string,
  k = 5,
): Verification {
  const titles = rankedTitles(answer, k);
  const missing = truth.items
    .filter((item) => !titles.includes(item.title_norm))
    .map((item) => `paper not returned: "${item.title}"`);
  return verification(missing.length === 0, missing);
}

const DECISIONS = ["yes", "no", "maybe"] as const;

/** A yes/no/maybe the reply states as its answer, or null when it does not say plainly. */
export function statedDecision(answer: string): string | null {
  const patterns = [
    /\b(?:answer|decision|verdict|conclusion)\b[^a-z]{0,20}\b(yes|no|maybe)\b/gi,
    /\*\*\s*(yes|no|maybe)\s*[.!]?\s*\*\*/gi,
  ];
  let found: string | null = null;
  for (const pattern of patterns) {
    for (const match of answer.matchAll(pattern)) found = match[1].toLowerCase();
    if (found) return found;
  }
  return null;
}

async function modelDecision(model: string, question: string, answer: string): Promise<string | null> {
  const { value } = await askJson({
    model,
    system:
      'You read an assistant\'s reply to a yes/no/maybe research question and report the answer it gives. Return only JSON: {"decision":"yes"|"no"|"maybe"|"none"}. Use "none" when the reply does not commit to one.',
    prompt: `Question: ${question}\n\nReply:\n${answer}`,
    maxOutputTokens: 100,
  });
  const decision = String(value.decision ?? "").toLowerCase();
  return (DECISIONS as readonly string[]).includes(decision) ? decision : null;
}

/** PubMedQA: the reply cites the source PMID and gives the expert decision. */
export async function gradePubmed(
  task: G2OTask,
  truth: Extract<AnswerTruth, { kind: "exact" }>,
  answer: string,
  model: string,
): Promise<Verification> {
  const fields = truth.fields ?? {};
  const missing: string[] = [];
  if (fields.pmid && !new RegExp(`\\b${fields.pmid}\\b`).test(answer)) {
    missing.push(`PMID ${fields.pmid} not cited`);
  }
  if (fields.final_decision) {
    const decision = statedDecision(answer) ?? (await modelDecision(model, task.turns.join(" "), answer));
    if (decision !== fields.final_decision) {
      missing.push(`answer is "${fields.final_decision}", reply said "${decision ?? "nothing definite"}"`);
    }
  }
  return verification(missing.length === 0, missing);
}

/** Defer explanations, alternatives and contradictions to the semantic grader. */
function isDirectAnswer(answer: string, gold: string): boolean {
  const clean = (s: string) =>
    s.trim().toLowerCase().replace(/\s+/g, " ").replace(/\.$/, "");
  const direct = clean(answer.replace(/\*\*/g, "")).replace(
    /^(?:(?:final )?answer:\s*|it (?:is|was) )/,
    "",
  );
  return direct.length > 0 && direct === clean(gold);
}

export async function gradeShortAnswer(
  task: G2OTask,
  gold: string,
  answer: string,
  model: string,
): Promise<Verification> {
  if (isDirectAnswer(answer, gold)) return verification(true, []);
  const { value } = await askJson({
    model,
    system: [
      "You grade an assistant's answer to a factual question against the gold answer.",
      "CORRECT: the answer contains the gold answer's meaning without contradicting it; extra detail, hedging or a different but equivalent form (dates, units, names) is fine.",
      "INCORRECT: the answer states something that contradicts the gold answer, or gives several candidates without settling on the right one.",
      "NOT_ATTEMPTED: the answer does not commit to an answer.",
      'Return only JSON: {"grade":"CORRECT"|"INCORRECT"|"NOT_ATTEMPTED"}.',
    ].join("\n"),
    prompt: `Question: ${task.turns.join(" ")}\nGold answer: ${gold}\n\nAssistant's answer:\n${answer}`,
    maxOutputTokens: 100,
  });
  const grade = String(value.grade ?? "").toUpperCase();
  return grade === "CORRECT"
    ? verification(true, [])
    : verification(false, [`expected "${gold}" (${grade === "NOT_ATTEMPTED" ? "not answered" : "wrong answer"})`]);
}

/** Grades one read-only task from the agent's replies. */
export async function gradeAnswer(task: G2OTask, answer: string, model: string): Promise<Verification> {
  if (!answer.trim()) return verification(false, ["no answer"]);
  const truth = task.ground_truth;
  if (truth.kind === "set") return gradePaperSet(truth, answer, task.verifier?.k);
  if (truth.kind === "exact" && truth.fields) return gradePubmed(task, truth, answer, model);
  if (truth.kind === "exact" && truth.answer) return gradeShortAnswer(task, truth.answer, answer, model);
  throw new Error(`${task.goal_id} has no answer to grade against.`);
}
