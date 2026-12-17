/**
 * On-disk storage for local evaluation suites and runs under
 * `~/.mcpjam/local-evals/`. Nothing is uploaded to MCPJam cloud.
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  LocalEvalCase,
  LocalEvalRun,
  LocalEvalRunSummary,
  LocalEvalSuite,
} from "./types.js";

function baseDir(): string {
  const dir =
    process.env.LOCAL_EVALS_DIR?.trim() || join(homedir(), ".mcpjam", "local-evals");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function suitesFile(): string {
  return join(baseDir(), "suites.json");
}

function runsDir(): string {
  const dir = join(baseDir(), "runs");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function atomicWriteJson(filePath: string, value: unknown): void {
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 6)}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, filePath);
}

export class LocalEvalSuiteReadError extends Error {
  constructor() {
    super("Could not read local evaluations. Check or restore suites.json and retry.");
  }
}

export function listLocalEvalSuites(): LocalEvalSuite[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(suitesFile(), "utf8"));
  } catch (error) {
    // Every save rewrites the collection. Only a missing file is an empty store.
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    // JSON and filesystem errors can contain parts of prompts or private paths.
    throw new LocalEvalSuiteReadError();
  }
  if (
    !Array.isArray(parsed) ||
    parsed.some(
      (suite: LocalEvalSuite) =>
        typeof suite?.id !== "string" ||
        typeof suite.name !== "string" ||
        !Array.isArray(suite.cases) ||
        suite.cases.some(
          (entry) =>
            typeof entry?.id !== "string" || typeof entry.prompt !== "string",
        ),
    )
  ) {
    throw new LocalEvalSuiteReadError();
  }
  return parsed.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getLocalEvalSuite(id: string): LocalEvalSuite | null {
  return listLocalEvalSuites().find((suite) => suite.id === id) ?? null;
}

function normalizeToolArgs(
  raw: unknown,
): Record<string, Record<string, unknown>> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, Record<string, unknown>> = {};
  for (const [toolName, args] of Object.entries(raw as Record<string, unknown>)) {
    const trimmed = toolName.trim();
    if (trimmed && args && typeof args === "object" && !Array.isArray(args)) {
      out[trimmed] = args as Record<string, unknown>;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function requireCasePrompt(value: unknown, index: number): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Case ${index + 1} needs a prompt.`);
  }
  return value.trim();
}

function normalizeCase(input: Partial<LocalEvalCase>, index: number): LocalEvalCase {
  const prompt = requireCasePrompt(input?.prompt, index);
  const title =
    typeof input.title === "string" && input.title.trim()
      ? input.title.trim()
      : `Case ${index + 1}`;
  const expectedTools = Array.isArray(input.expectedTools)
    ? input.expectedTools
        .filter((tool): tool is string => typeof tool === "string")
        .map((tool) => tool.trim())
        .filter(Boolean)
    : [];
  const forbiddenTools = Array.isArray(input.forbiddenTools)
    ? input.forbiddenTools
        .filter((tool): tool is string => typeof tool === "string")
        .map((tool) => tool.trim())
        .filter(Boolean)
    : [];
  const expectedSubstring =
    typeof input.expectedSubstring === "string" && input.expectedSubstring.trim()
      ? input.expectedSubstring.trim()
      : undefined;
  const polarity =
    input.polarity === "negative" ||
    (input.polarity === undefined && expectedTools.length === 0 && forbiddenTools.length > 0)
      ? "negative"
      : "positive";
  return {
    id:
      typeof input.id === "string" && input.id.trim()
        ? input.id.trim()
        : `case_${randomUUID().slice(0, 8)}`,
    title,
    prompt,
    polarity,
    expectedTools,
    forbiddenTools,
    expectedToolArgs: normalizeToolArgs(input.expectedToolArgs),
    expectedSubstring,
    forbidToolErrors: input.forbidToolErrors !== false,
  };
}

// The runner looks up prompts and grading rules by case ID, including on old suites.
export function assertUniqueCaseIds(cases: readonly LocalEvalCase[]): void {
  const seen = new Set<string>();
  for (const testCase of cases) {
    const id = testCase.id.trim();
    if (!id || seen.has(id)) {
      throw new Error("Use unique case IDs for each test case in this suite.");
    }
    seen.add(id);
  }
}

export function upsertLocalEvalSuite(input: {
  id?: string;
  name: string;
  description?: string;
  serverNames?: string[];
  cases: Array<Partial<LocalEvalCase>>;
}): LocalEvalSuite {
  const name = input.name.trim();
  if (!name) throw new Error("Suite name is required.");
  const cases = input.cases.map(normalizeCase);
  assertUniqueCaseIds(cases);

  const existing = listLocalEvalSuites();
  const now = Date.now();
  const idx = input.id ? existing.findIndex((s) => s.id === input.id) : -1;
  const serverNames = (input.serverNames ?? []).map((s) => s.trim()).filter(Boolean);
  const suite: LocalEvalSuite =
    idx >= 0
      ? {
          ...existing[idx],
          name,
          description: input.description?.trim() || undefined,
          serverNames,
          cases,
          updatedAt: now,
        }
      : {
          id: `lsuite_${now.toString(36)}_${randomUUID().slice(0, 6)}`,
          name,
          description: input.description?.trim() || undefined,
          serverNames,
          cases,
          createdAt: now,
          updatedAt: now,
        };

  const next =
    idx >= 0
      ? existing.map((item, i) => (i === idx ? suite : item))
      : [suite, ...existing];
  atomicWriteJson(suitesFile(), next);
  return suite;
}

export function deleteLocalEvalSuite(id: string): boolean {
  const existing = listLocalEvalSuites();
  const next = existing.filter((s) => s.id !== id);
  if (next.length === existing.length) return false;
  atomicWriteJson(suitesFile(), next);
  return true;
}

export function saveLocalEvalRun(
  run: LocalEvalRun,
  mode: "create" | "update",
): void {
  const path = join(runsDir(), `${run.id}.json`);
  // A reply can arrive after Delete. Only the initial launch may create a file.
  if (mode === "update" && !statSync(path, { throwIfNoEntry: false })) return;
  run.updatedAt = Date.now();
  atomicWriteJson(path, run);
}

export function loadLocalEvalRun(id: string): LocalEvalRun | null {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
  try {
    return JSON.parse(readFileSync(join(runsDir(), `${id}.json`), "utf8")) as LocalEvalRun;
  } catch {
    // Missing or unreadable run file returns null so routes return 404.
    return null;
  }
}

export function deleteLocalEvalRun(id: string): boolean {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return false;
  const path = join(runsDir(), `${id}.json`);
  if (!existsSync(path)) return false;
  unlinkSync(path);
  return true;
}

export function listLocalEvalRuns(): LocalEvalRunSummary[] {
  const out: LocalEvalRunSummary[] = [];
  for (const name of readdirSync(runsDir())) {
    if (!name.endsWith(".json")) continue;
    const run = loadLocalEvalRun(name.slice(0, -5));
    if (!run) continue;
    out.push({
      id: run.id,
      ...(run.launchGroupId ? { launchGroupId: run.launchGroupId } : {}),
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      status: run.status,
      phase: run.phase,
      suiteId: run.suiteId,
      suiteName: run.suiteName,
      harnesses: run.harnesses,
      serverNames: run.serverNames,
      trials: run.trials,
      permissionPolicy: run.permissionPolicy ?? "approve",
      totalCases: run.results.length,
      summaries: run.summaries,
    });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}
