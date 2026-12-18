import { routeTasks, splits, taskServer } from "./matrix.js";
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import {
  AgentCliIdSchema,
  AGENT_CLI_IDS,
} from "../../../shared/agent-session-protocol.js";
import { getSuite, listSuites } from "../../g2o-swarm/suites.js";
import type { G2OTask } from "../../g2o-swarm/types.js";

export const help = `Local G2O-Bench on MCPJam Evaluate. One fixed request per fresh session.
  npm run g2o:eval -w @mcpjam/inspector -- --list
  npm run g2o:eval -w @mcpjam/inspector -- --suite litsearch-arxiv --harness codex --model MODEL --limit 1

  --suite ID          main (default), extended, authored, all, or one suite from --list
  --all-servers       Expand every goal to all its published server combinations
  --prefer ID         Pick a suite for its dataset, e.g. --prefer web-search-tavily
  --server NAME       Only this dataset server (e.g. gmail, gcalendar or gmail+gcalendar)
  --check             Check local setup without contacting any agent or test server
  --harness ID        ${AGENT_CLI_IDS.join(", ")} (default codex)
  --model ID          Installed harness model, required for an actual run
  --effort VALUE      ACP reasoning_effort (default medium on Codex, otherwise client default)
  --dataset NAME      Filter a combined suite, e.g. SimpleQA or FRAMES
  --goal ID           Select one goal, repeat for more (default all eligible goals)
  --limit N           First N selected goals in dataset order
  --trials N          Independent trials per goal, 1–5 (default 1)
  --out DIR           New private results directory, relative to the invoking directory
  --resume            Continue the same plan in --out, skipping finished trials
  --judge-model ID    Local Codex model for ambiguous answers (default defer for review)
  --allow-writes      Use dedicated disposable test accounts. Some discarded records remain archived.
  --dry-run           Print the plan without opening clients, models or test accounts
  --list              Show suites, eligible counts and registered harness IDs`;

function count(value: string | undefined, label: string, max: number) {
  if (!value || !/^[1-9]\d*$/.test(value) || Number(value) > max) {
    throw new Error(`${label} must be a whole number from 1 to ${max}.`);
  }
  return Number(value);
}

export function inventory() {
  return listSuites().map((suite) => {
    const tasks = suite.tasks();
    return {
      suite: suite.info.id,
      split: suite.info.split,
      total: tasks.length,
      datasets: [...new Set(tasks.map((t) => t.source.benchmark))].join(", "),
    };
  });
}

export function parsePlan(args: string[]) {
  const { values: v, tokens } = parseArgs({
    args,
    tokens: true,
    strict: true,
    allowPositionals: false,
    options: {
      help: { type: "boolean", short: "h" },
      list: { type: "boolean" },
      suite: { type: "string", default: "main" },
      "all-servers": { type: "boolean" },
      prefer: { type: "string", multiple: true },
      server: { type: "string" },
      check: { type: "boolean" },
      harness: { type: "string", default: "codex" },
      model: { type: "string" },
      effort: { type: "string" },
      dataset: { type: "string" },
      goal: { type: "string", multiple: true },
      trials: { type: "string", default: "1" },
      limit: { type: "string" },
      out: { type: "string" },
      resume: { type: "boolean" },
      "allow-writes": { type: "boolean" },
      "dry-run": { type: "boolean" },
      "judge-model": { type: "string" },
    },
  });
  if (v.help || !args.length) return { kind: "help" } as const;
  if (v.list) return { kind: "list" } as const;
  const seen = new Set<string>();
  for (const token of tokens) {
    if (
      token.kind !== "option" ||
      token.name === "goal" ||
      token.name === "prefer"
    )
      continue;
    if (seen.has(token.name))
      throw new Error(`Pass --${token.name} once per batch.`);
    seen.add(token.name);
  }

  const choice = AgentCliIdSchema.safeParse(v.harness);
  if (!choice.success)
    throw new Error(`Use --harness with one of ${AGENT_CLI_IDS.join(", ")}.`);
  const harness = choice.data;
  const model = v.model?.trim();
  const judge = v["judge-model"]?.trim();
  const effort =
    v.effort?.trim() ?? (harness === "codex" ? "medium" : undefined);
  for (const value of [model, judge, effort]) {
    if (value !== undefined && (!value || /^-|[\r\n]/.test(value))) {
      throw new Error("Specify a nonempty model, effort or judge identifier.");
    }
  }
  if (v.out !== undefined && !v.out.trim())
    throw new Error("Specify a directory for --out.");
  if (v.resume && v["dry-run"])
    throw new Error("--resume requires an actual run.");
  if (!model && !v["dry-run"] && !v.check)
    throw new Error("Specify --model. No model was started.");
  if (v.check && (v.resume || v["dry-run"]))
    throw new Error("Use --check on its own.");
  if (v.resume && !v.out) throw new Error("--resume requires --out.");
  if (v.dataset !== undefined && !v.dataset.trim())
    throw new Error("Specify a dataset.");
  const trials = count(v.trials, "--trials", 5);
  const selected = new Set(v.goal);
  const split = v.suite;
  const out = v.out
    ? resolve(process.env.INIT_CWD || process.cwd(), v.out)
    : undefined;
  function batch(suite: ReturnType<typeof getSuite>, tasks: G2OTask[]) {
    const writable = !["litsearch", "web-search", "pubmedqa"].includes(
      suite.info.dataset.id,
    );
    if (writable && !v["dry-run"] && !v.check && !v["allow-writes"]) {
      throw new Error(
        "Reserve disposable test environments and pass --allow-writes. Use --dry-run to preview.",
      );
    }
    return {
      kind: "plan",
      suite,
      goals: tasks,
      writable,
      trials,
      model,
      harness,
      effort,
      judge,
      out,
      resume: !!v.resume,
      dry: !!v["dry-run"],
      check: !!v.check,
    } as const;
  }
  const limited = <T>(items: T[]) =>
    v.limit === undefined
      ? items
      : items.slice(0, count(v.limit, "--limit", items.length));
  if (splits.includes(split)) {
    const rows = limited(
      routeTasks({
        split,
        prefer: v.prefer ?? [],
        allServers: !!v["all-servers"],
        dataset: v.dataset?.trim(),
        server: v.server,
        goals: selected,
      }),
    );
    const groups = new Map<ReturnType<typeof getSuite>, G2OTask[]>();
    for (const { suite, task } of rows) {
      if (!groups.has(suite)) groups.set(suite, []);
      groups.get(suite)?.push(task);
    }
    const batches = [...groups].map(([suite, tasks]) => batch(suite, tasks));
    return {
      kind: "matrix",
      split,
      batches,
      out,
      resume: !!v.resume,
      check: !!v.check,
      dry: !!v["dry-run"],
      allServers: !!v["all-servers"],
      trials,
      harness,
      model,
    } as const;
  }
  if (v.prefer || v["all-servers"])
    throw new Error(
      "Choose --suite main, extended, authored or all for server selection.",
    );
  const suite = getSuite(split);
  const all = suite.tasks();
  if (new Set(all.map((t) => t.goal_id)).size !== all.length)
    throw new Error("Duplicate goal in suite.");
  const filtered = all.filter(
    (t) =>
      (!selected.size || selected.has(t.goal_id)) &&
      (!v.server || taskServer(suite, t) === v.server) &&
      (!v.dataset ||
        t.source.benchmark.toLowerCase() === v.dataset.trim().toLowerCase()),
  );
  if (
    !filtered.length ||
    (selected.size && selected.size !== filtered.length)
  ) {
    throw new Error("The selected goals and dataset do not match this suite.");
  }
  return batch(suite, limited(filtered));
}

export type Plan = Extract<ReturnType<typeof parsePlan>, { kind: "plan" }>;
export type Matrix = Extract<ReturnType<typeof parsePlan>, { kind: "matrix" }>;
