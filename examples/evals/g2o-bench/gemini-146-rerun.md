# Gemini 4 Hydrogen and Neon: regrade and rerun of #146

#146 published Hydrogen at 1,372/1,458 · 77.6% and Neon at 1,178/1,458 · 69.7%, against GPT-6.3 Astra at 1,401/1,458 · 87.1%. Most of the gap is setup, not the model:
- 180-second turns cut off trials that were still working.
- Trial 1 came from #130's older harness.
- Exa rate limits left Neon with 22 SimpleQA and 6 FRAMES trials.
- PostgreSQL ran on an unscoped Neon connection.

This file fixes what can be fixed offline, then reruns the rest through the local Antigravity harness with its built-in Gemini models, as #146 ran. Every step ends with a check. Stop at the first check that fails.

## Pick up here

- **Progress lives in PR #159.** Its step log lists what is done. After every step you take, add a PR comment right away with what you ran, the run id and the check result. Never paste a key into the PR.
- **Done:** the LitSearch regrade (#6), the judge decision (#8), the rerun queue and these commands. No queue item has a scored rerun yet.
- **Next:** finish Setup below, then run the queue in order, starting with the arXiv and Hugging Face timeouts. Linear is blocked (see Known blockers).
- **You need:** `main` once #159 merges (until then, branch `jieshuh2/agy-146-rerun-main`), an `agy` signed in to an account with Antigravity quota for `gemini-4-hydrogen` and `gemini-4-neon` (about 900 trials), a paid Exa key, Neon and Google access as in [carbon-run.md](carbon-run.md).

## Rules

- Judge every answer that needs a semantic grade with `moonshotai/kimi-k3.1-pro` at `reasoning_effort: "high"`, blind to the model.
- A trial cut off by a local turn limit, a rate limit or another setup failure is rerun, not scored.
- Rerun a whole cell when its original trials ran on a different harness. Never keep the better of two attempts.
- Keep #146's rows as published. Report reruns in a separate table next to them.

## Roadmap

Fixes in priority order, largest expected gain first. Gains are overall percentage points.

| # | Fix | How | Trials (H / N) | Est. Hydrogen | Est. Neon | Status |
|---|---|---|---:|---:|---:|---|
| 1 | Turn timeouts on arXiv, Hugging Face, Paddle and Linear | Rerun | 32 / 153 | +1.4 | +8.5 | Queued |
| 2 | Sheets trial 1: older harness, confirmation-blocked writes and timeouts | Rerun the cell | 80 / 80 | +2.0 | +3.3 | Queued |
| 3 | Exa rate limits (plus 1 / 8 Linear and Jira service errors) | Rerun | 86 / 280 | +1.0 | +4.2 | Queued |
| 4 | PostgreSQL on an unscoped Neon connection | Rerun all three trials | 42 / 42 | +0.3 to +0.7 | +0.4 to +1.1 | Queued |
| 5 | Calendar trial 1: an automatic invitation email was graded as collateral | Rerun the cell | 9 / 9 | +0.7 | +0.6 | Queued |
| 6 | LitSearch answers the exact title check cannot settle | Judge offline | 0 | **+0.4 (done)** | **+0.9 (done)** | [regrade/litsearch-kimi.jsonl](../../../experiment/agy/regrade/litsearch-kimi.jsonl) |
| 7 | Jira trial 1: older harness | Rerun the cell | 43 / 43 | +0.4 | +0.6 | Queued |
| 8 | SimpleQA and FRAMES judge | None: #146 already used `kimi-k3.1-pro` | 0 | 0 | 0 | Done |
| 9 | #146 README: turn limits per trial, and the PostgreSQL project | Docs | 0 | 0 | 0 | Open |

Expected cells after the reruns, against GPT-6.3 Astra. Cells show scored/planned trials and pass rates, as in the GPT tables. "Now" is #146 as published, with the LitSearch regrade applied. A target assumes every planned trial is scored once its setup problem is fixed.

| Subset | MCP server | GPT-6.3 Astra | Hydrogen now | Hydrogen rerun target | Neon now | Neon rerun target | Fixes |
|---|---|---:|---:|---:|---:|---:|---|
| **Overall** | **All servers** | **1,401/1,458 · 87.1%** | **1,372/1,458 · 78.1%** | **1,458/1,458 · 83.5%–83.9%** | **1,178/1,458 · 70.6%** | **1,458/1,458 · 85.5%–86.1%** |  |
| LitSearch | arXiv | 174/180 · 75.9% | 180/180 · 57.8% | 180/180 · 64.4% | 180/180 · 29.4% | 180/180 · 64.4% | 1, 6 |
| LitSearch | Hugging Face | 179/180 · 53.1% | 180/180 · 30.6% | 180/180 · 34.4% | 180/180 · 47.2% | 180/180 · 56.1% | 1, 6 |
| WorkBench Issues | Linear WB | 145/150 · 89.0% | 149/150 · 91.3% | 150/150 · 91.3% | 143/150 · 87.4% | 150/150 · 89.3% | 1, 3 |
| WorkBench Issues | Jira | 128/129 · 94.5% | 129/129 · 87.6% | 129/129 · 91.5% | 128/129 · 85.2% | 129/129 · 90.7% | 7, 3 |
| WorkBench CRM | Google Sheets | 240/240 · 99.6% | 240/240 · 86.7% | 240/240 · 98.3% | 240/240 · 82.5% | 240/240 · 98.8% | 2 |
| WorkBench CRM | Paddle | 210/210 · 97.1% | 210/210 · 96.7% | 210/210 · 96.7% | 210/210 · 90.5% | 210/210 · 99.0% | 1 |
| WorkBench Calendar | Google Calendar | 27/27 · 100.0% | 27/27 · 66.7% | 27/27 · 100.0% | 27/27 · 74.1% | 27/27 · 100.0% | 5 |
| SimpleQA | Exa | 142/180 · 97.2% | 135/180 · 99.3% | 180/180 · 99.4% | 22/180 · 100.0% | 180/180 · 97.2% | 3 |
| FRAMES | Exa | 115/120 · 85.2% | 80/120 · 88.8% | 120/120 · 89.2% | 6/120 · 83.3% | 120/120 · 85.0% | 3 |
| MCPMark PostgreSQL | Neon | 41/42 · 90.2% | 42/42 · 69.0% | 42/42 · 78.6%–90.5% | 42/42 · 59.5% | 42/42 · 71.4%–90.5% | 4 |

How the targets are estimated:
- A rerun passes at the rate the same model shows in that cell on trials that did not time out.
- LitSearch timeouts pass at 3 in 5, the rate from the API pilot.
- Trial-1 cells take the model's trial 2–3 rate.
- PostgreSQL is a range, from the model's own trial 2–3 rate up to Astra's.
- Most of Neon's Exa gain comes from scoring 158 SimpleQA and 114 FRAMES trials that #146 lost to rate limits.

The rerun list is [rerun-queue.json](../../../experiment/agy/rerun-queue.json): goal ids per model, suite, trial and reason, 292 Hydrogen and 607 Neon trials. Its `kept` table is each published cell minus the original outcome of every queued trial. Kept plus queued is 1,458 per model.

## Local Antigravity with built-in Gemini

Run the real `agy` signed in to an account with Antigravity quota, and pick the model by id. This is how #146 ran, so the transport matches the published rows. Leave `G2O_AGY_BIN` unset, or point it at the real `agy`.

1. `agy` is signed in and its model list includes `gemini-4-hydrogen` and `gemini-4-neon`.
2. Start the app: `npm run dev:worktree -w @mcpjam/inspector -- <N>`. Set `API` and `TOKEN` from the printed access link, as in [carbon-run.md](carbon-run.md).
3. `rerun` below sends `thoughtLevel: "medium"`. The swarm refuses a level the CLI does not offer, so a wrong level fails at once instead of running another one. After the first run, `jq -e '.config.thoughtLevel == "medium"' ~/.mcpjam/g2o-swarm/runs/<id>.json` passes.
4. One app instance runs one swarm run at a time (a second POST answers "A G2O swarm run is already in progress"). To run two lanes, start a second instance on another `<N>`, give each its own `API`, `TOKEN` and `runs.tsv` suffix, and merge the files before scoring. Two lanes fit in 8 GB of RAM; check `memory_pressure` before adding a third.

### Known blockers (Dec 18 trial)

- **Linear WB:** the run stops at preflight with "Linear WB shows 0 of 271 fixture issues". The `G2O_LINEAR_WB_API_KEY` workspace needs the WorkBench fixture seeded before Linear items run. An older key in `eval.env` returned 429 and then 401.
- **Dependencies:** a partial `node_modules` (missing `.d.ts` files for `ai` and `ajv`) breaks the SDK build that `dev:worktree` runs. Fix it with a clean `npm install --legacy-peer-deps`.
- **Time:** `litsearch-054` (Hydrogen arXiv trial 3) finished in 199 s, past #146's 180 s limit. At 4–5 minutes per goal, the 164 arXiv and Hugging Face goals take about 11–13 hours in one lane, 6–7 in two.

## Remote Gemini gateway (not used)

The gateway path below was tried on Dec 18 and is no longer the plan: the timing could not be told apart from gateway overhead (the call log has no latency or token counts), and it changes the transport #146 ran on. It stays here for reference.

[agy-gemini-gateway.mjs](../../../mcpjam-inspector/scripts/agy-gemini-gateway.mjs) runs the real `agy acp` and sends its model calls to an OpenAI-compatible Gemini gateway. The prompts, tools and permission handling stay Antigravity's; only the model transport changes. The CLI sees a one-time local token, never the gateway key.

1. Create `~/.mcpjam/gemini-api.env` with mode 600. Use a placeholder in shared notes, never the real key:

   ```sh
   G2O_GEMINI_BASE_URL=https://gemini.hanxu.dev/v1
   G2O_GEMINI_API_KEY=<gateway key>
   G2O_GEMINI_REASONING_EFFORT=medium
   ```

2. Pin the level here. In this API-key mode `agy` offers only low and high thought levels, and a bare model id runs at low. The swarm now refuses a thought level that is not offered, so leave `thoughtLevel` unset on reruns.
3. Check the wrapper: `node --test mcpjam-inspector/scripts/__tests__/agy-gemini-gateway.test.mjs` passes.
4. Start the app with the wrapper as the CLI: `G2O_AGY_BIN=$PWD/mcpjam-inspector/scripts/agy-gemini-gateway.mjs npm run dev:worktree -w @mcpjam/inspector -- <N>`. Set `API` and `TOKEN` from the printed access link, as in [carbon-run.md](carbon-run.md).
5. Each gateway call is logged to `~/.mcpjam/agy-gemini-gateway/requests.jsonl` as model, level and status, without content. After the first run, this prints only `medium`:

   ```sh
   jq -r 'select(.model | startswith("gemini-4-")) | .effort' ~/.mcpjam/agy-gemini-gateway/requests.jsonl | sort -u
   ```

   `agy` also asks for `gemini-3.1-flash-lite` for its own housekeeping. The gateway answers 400 within seconds and the turn continues.

Turn and tool limits come from #156: 1,200 s per turn and 300 s per MCP request. #146 ran at 180 s (240 s on PostgreSQL), so report passes within 180 s next to each rerun cell. `maxAgentSteps` stays at #146's 20, and 25 on PostgreSQL.

## Run the queue

Setup steps 1–5 of [carbon-run.md](carbon-run.md) apply as written: disk, `NEON_PROJECT_ID`, Exa key, Google, and a clean commit. The Exa key must be on a paid plan; #146's free tier is what emptied the Exa cells.

```sh
B=examples/evals/g2o-bench Q=experiment/agy/rerun-queue.json C=~/.mcpjam/gemini-146-rerun
mkdir -p $C && touch $C/runs.tsv && git rev-parse HEAD > $C/commit
rerun() { # rerun <model> <suite> <trial> <reason> <goal ...>; one queue item as one run
  local model=$1 suite=$2 trial=$3 reason=$4; shift 4
  local steps=20; [ "$suite" = mcpmark-postgres-neon ] && steps=25
  printf '%s\n' "$@" | jq -R . | jq -sc . | jq -c --arg s "$suite" --arg m "$model" --argjson n "$steps" \
    '{suite:$s, goalIds:., trials:1, harness:"antigravity", agentModel:$m, thoughtLevel:"medium",
      maxPersonaTurns:0, maxAgentSteps:$n, skipJudgeAndClassifier:true}' |
  curl -s -H "X-MCP-Session-Auth: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d @- "$API/api/mcp/g2o-swarm/runs" | jq -r '.id // error(.error)' |
  while read -r id; do printf '%s\t%s\t%s\t%s\t%s\n' "$model" "$suite" "$trial" "$reason" "$id" | tee -a $C/runs.tsv; done
}
# Queue items in priority order: timeouts, Sheets trial 1, service errors, PostgreSQL, Calendar trial 1, Jira trial 1.
items() {
  jq -c 'def pri: if .reason == "turn timeout" then 1 elif .suite == "workbench-crm-gsheets" then 2
      elif .reason == "service error" then 3 elif .reason == "unscoped Neon connection" then 4
      elif .suite == "workbench-comm" then 5 else 6 end;
    [.models | to_entries[] | .key as $m | .value[] | . + {model: $m}] | sort_by([pri, .model, .suite, .trial])' $Q
}
queue() { items | jq -r 'to_entries[] | [.key + 1, .value.model, .value.suite, .value.trial, .value.reason, (.value.goals | length)] | @tsv'; }
run_item() { # run_item <n>: start queue item n
  local line; line=$(items | jq -r --argjson n "$1" '.[$n - 1] | [.model, .suite, (.trial | tostring), .reason] + .goals | @tsv')
  rerun $(printf '%s' "$line" | cut -f1-3) "$(printf '%s' "$line" | cut -f4)" $(printf '%s' "$line" | cut -f5-)
}
```

`queue` prints 34 numbered items with their trial counts. Start them one at a time with `run_item 1`, `run_item 2`, and so on. Only one run goes at a time per app instance. A run is finished when `jq -r .status ~/.mcpjam/g2o-swarm/runs/<id>.json` prints `done`.

While a run is going, the watch check from [carbon-run.md](carbon-run.md) prints any setup failure (auth, rate limit, confirmation, Neon scope, tool timeout, harness, stalled). Stop the run at the first line, fix the cause, then rerun the labeled goals with the same model, suite, trial and reason.

After each run, post its result to PR #159 as one line:

```sh
jq -r --arg item "<n>" '"Item \($item) · \(.config.agentModel) · \(.config.suite) · run \(.id) · \(.status) · " +
  "\([.sessions[] | select(.verification.pass == true)] | length)/\(.sessions | length) passed"' ~/.mcpjam/g2o-swarm/runs/<id>.json
```

Add the watch check's labels to that comment, and say what you fixed if a label appeared.

## Score

Collect every finished rerun into one row per model, goal and trial. A clean rerun replaces a labeled one:

```sh
while IFS=$'\t' read -r model suite trial reason id; do
  jq -c -L $B --arg m "$model" --arg s "$suite" --argjson t "$trial" --arg p "$NEON_PROJECT_ID" \
    'include "carbon-triage"; .sessions[] | select(.status == "done" or .status == "errored") | row($s; $t; $p) + {model: $m}' \
    ~/.mcpjam/g2o-swarm/runs/"$id".json
done < $C/runs.tsv | jq -sc 'group_by([.model, .suite, .goalId, .trial])[] | (map(select(.setup == null)) | last) // last' > $C/reruns.jsonl
jq -se 'group_by(.model) | map({(.[0].model): length}) | add == {"gemini-4-hydrogen": 292, "gemini-4-neon": 607}' $C/reruns.jsonl
```

Each cell is the kept count plus the rerun. Every kept trial ran under 180 s, so the 180-second column adds them too:

```sh
jq -sr -L $B --slurpfile q $Q 'include "carbon-triage"; . as $rows | $q[0].kept | to_entries[] | .key as $m
  | ([$rows[] | select(.model == $m)] | [score] | map({(.subset): .}) | add // {}) as $r
  | [.value | to_entries[] | .key as $s | .value as $k
     | ($r[$s] // {passed: 0, scored: 0, passed_within_180s: 0, setup_excluded: 0}) as $x
     | {s: $s, p: ($k[0] + $x.passed), n: ($k[1] + $x.scored), p180: ($k[0] + $x.passed_within_180s), setup: $x.setup_excluded}] as $cells
  | ($cells[] | "\($m)\t\(.s)\t\(.p)/\(.n)\t\(if .n > 0 then (.p / .n * 1000 | round) / 10 else 0 end)%\t180s=\(.p180)\tsetup=\(.setup)\tastra=\(astra[.s] * 100)%"),
    "\($m)\toverall\t\($cells | map(.p) | add)/\($cells | map(.n) | add)\t\(($cells | map(.p) | add) / ($cells | map(.n) | add) * 1000 | round / 10)%\tastra=87.1%"' $C/reruns.jsonl
```

Publish the reruns under `experiment/agy/` as a separate table next to #146's, with `reruns.jsonl`, the commit and `runs.tsv`. Rerun LitSearch answers go through the same `kimi-k3.1-pro` judge as #6 when the exact title check cannot settle them.
