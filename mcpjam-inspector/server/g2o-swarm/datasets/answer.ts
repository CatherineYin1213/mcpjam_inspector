/**
 * Read-only G2O datasets, graded deterministically by the agent's answer
 * instead of an LLM opinion: LitSearch (papers to find), PubMedQA (a PMID and
 * a yes/no/maybe decision), SimpleQA and FRAMES (exact/normalized standard
 * answer comparison with contradiction and numeric-boundary guards). Rows come
 * from `examples/evals/g2o-bench/data/<source>/tasks.jsonl`, unchanged.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
    const decision =
      truth?.kind === "exact" && "fields" in truth
        ? str(truth.fields?.final_decision, "?")
        : "?";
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
  const trailingCommentary =
    /^(?:[\s.,;]*$|(?:\s*[—–|]|\s+-\s+|\s*,\s*(?:by\b|et\s+al\.?|arxiv\b|\d{4}\b|https?:\/\/)|\s+by\s+|\s*[(\[](?:[^)\]]*(?:\d{4}|et\s+al\.?|arxiv|https?:\/\/)[^)\]]*)[)\]])[\s\S]*)$/i;
  return titles.map((line) => {
    const unlinked = line.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    // When the model wraps the paper title in bold or quotes before inline
    // commentary or metadata (e.g. `1. **Title** — short explanation`), grade
    // the delimited title. Keep the full line when the suffix looks like part
    // of the title itself (e.g. `1. **BERT**: Pre-training...` or `**Title** Revisited`).
    const delimited =
      unlinked.match(/^\*\*([^*]+)\*\*(.*)$/) ??
      unlinked.match(/^["“]([^"”]+)["”](.*)$/);
    const useDelimited = delimited !== null && trailingCommentary.test(delimited[2]);
    const title = (useDelimited ? delimited[1] : unlinked)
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

/** A yes/no/maybe the reply states deterministically, or null when unclear or conflicted. */
export function statedDecision(answer: string): string | null {
  const patterns = [
    /\b(?:final\s+)?(?:answer|decision|verdict|conclusion)\b\s*(?:is|:|-|—)?\s*\*{0,2}(yes|no|maybe)\b/gi,
    /\*\*\s*(yes|no|maybe)\s*[.!]?\s*\*\*/gi,
    /^\s*(yes|no|maybe)\b(?=[.,!:;\s]|$)/i,
  ];
  const found = new Set<string>();
  for (const pattern of patterns) {
    if (pattern.global) {
      let last: string | null = null;
      for (const match of answer.matchAll(pattern)) last = match[1].toLowerCase();
      if (last) found.add(last);
    } else {
      const m = answer.match(pattern);
      if (m) found.add(m[1].toLowerCase());
    }
  }
  if (found.size === 1) return [...found][0];
  return null;
}

/** PubMedQA: the reply cites the source PMID and states the expert decision deterministically. */
export function gradePubmed(
  truth: Extract<AnswerTruth, { kind: "exact" }>,
  answer: string,
): Verification {
  const fields = truth.fields ?? {};
  const missing: string[] = [];
  if (fields.pmid && !new RegExp(`\\b${fields.pmid}\\b`).test(answer)) {
    missing.push(`PMID ${fields.pmid} not cited`);
  }
  if (fields.final_decision) {
    const decision = statedDecision(answer);
    if (!decision) {
      missing.push(
        `answer is "${fields.final_decision}", reply did not state a clear decision (${DECISIONS.join("/")})`,
      );
    } else if (decision !== fields.final_decision) {
      missing.push(`answer is "${fields.final_decision}", reply said "${decision}"`);
    }
  }
  return verification(missing.length === 0, missing);
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractCandidateAnswer(raw: string): string {
  const stripped = raw.replace(/\*\*|\*/g, "").trim();
  const lines = stripped.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const tagged = /^(?:the\s+)?(?:final\s+)?(?:short\s+)?answer\s*(?:is|:)\s*(.+)$/i.exec(line);
    if (tagged?.[1]) return tagged[1].trim();
  }
  return stripped;
}

function cleanScalar(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\*\*|\*/g, "")
    .replace(/["'`]/g, "")
    .replace(/^(?:the\s+)?(?:(?:final|short)\s+)?answer\s*(?:is|:)\s*/i, "")
    .replace(/^(?:it\s+(?:is|was)\s+)/i, "")
    .replace(/[.!]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Deterministic standard-answer matcher: accepts direct normalized matches or
 * unambiguous whole-token mentions while rejecting negations ("Not 9"),
 * disjunctions ("9 or 10"), negative numbers ("-9"), and decimals ("9.5").
 */
export function matchesStandardAnswer(rawAnswer: string, gold: string): boolean {
  const candidate = extractCandidateAnswer(rawAnswer);
  const goldClean = cleanScalar(gold);
  const candClean = cleanScalar(candidate);
  if (!goldClean || !candClean) return false;
  if (candClean === goldClean) return true;

  // Multi-word factual sentence with trailing parenthetical or attribution:
  // require whole-phrase boundaries and guard against hedging/negation/numeric modifiers.
  const goldTokens = goldClean.split(" ").filter(Boolean);
  const pattern = new RegExp(`(^|[^a-z0-9.-])${goldTokens.map(escapeRegex).join("\\s+")}(?=$|[^a-z0-9.-])`, "g");
  let match: RegExpExecArray | null;
  let validMatch = false;
  while ((match = pattern.exec(candClean)) !== null) {
    const start = match.index + match[1].length;
    const before = candClean.slice(Math.max(0, start - 24), start);
    const after = candClean.slice(start + match[0].length - match[1].length, start + match[0].length - match[1].length + 12);
    if (/(?:^|\b)(?:not|isn t|wasn t|neither|except|versus|vs)\s+$/i.test(before)) continue;
    if (/^\s*(?:or|\/)\b/i.test(after) || /\b(?:or|between)\s+$/.test(before)) continue;
    validMatch = true;
    break;
  }
  return validMatch;
}

export function gradeShortAnswer(gold: string, answer: string): Verification {
  if (matchesStandardAnswer(answer, gold)) return verification(true, []);
  return verification(false, [`expected "${gold}" (did not match standard answer)`]);
}

/** Grades one read-only task deterministically from the agent's replies. */
export function gradeAnswer(task: G2OTask, answer: string): Verification {
  if (!answer.trim()) return verification(false, ["no answer"]);
  const truth = task.ground_truth as AnswerTruth | undefined;
  if (!truth) throw new Error(`${task.goal_id} has no answer to grade against.`);
  if (truth.kind === "set") return gradePaperSet(truth, answer, task.verifier?.k);
  if (truth.kind === "exact" && truth.fields) return gradePubmed(truth, answer);
  if (truth.kind === "exact" && truth.answer) return gradeShortAnswer(truth.answer, answer);
  throw new Error(`${task.goal_id} has no answer to grade against.`);
}
