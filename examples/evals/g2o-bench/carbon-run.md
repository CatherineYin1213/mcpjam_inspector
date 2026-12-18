# Gemini 4 Carbon run

Run Gemini 4 Carbon on the 486 goal–server pairs that Hydrogen and Neon ran in `experiment/agy/` and GPT ran in `experiment/codex/`. Three trials each, 1,458 trials total. Trial 1 starts from the 65 usable records of PR #149. Each step below ends with a check. Stop at the first check that fails.

## Fixed settings

| Setting | Value |
| --- | --- |
| Harness, model, thought level | `antigravity`, `gemini-4-carbon`, `medium` |
| `maxPersonaTurns` | `0` |
| `maxAgentSteps` | `20`; `40` on `mcpmark-postgres-neon` |
| Turn limit | 1,200 s for every Antigravity model (`ANTIGRAVITY_TURN_TIMEOUT_MS`) |
| One MCP request | 300 s, not the SDK's 60 s (`BENCH_MCP_REQUEST_TIMEOUT_MS`) |
| Agent start | 120 s preflight, 180 s startup |
| Stored tool result | 16,000 characters, with Postgres passwords redacted. The goal judge still reads the first 400. |
| `skipJudgeAndClassifier` | `true` |
| Goals | [carbon-goals.json](carbon-goals.json), one list per suite |
| Trial 1 carried over | [carbon-trial1-from-149.json](carbon-trial1-from-149.json) |
| Labels and reference | [carbon-triage.jq](carbon-triage.jq) |

Run every new trial from one commit, with a clean tree. Never reuse #146 or #130 rows.

## Reference: GPT-6.3 Astra

Carbon is compared with GPT-6.3 Astra on the same pairs. Planned trials are the same for both.

| Subset | Suite | Planned | GPT-6.3 Astra |
| --- | --- | ---: | ---: |
| LitSearch arXiv | `litsearch-arxiv` | 180 | 174/180 · 75.9% |
| LitSearch Hugging Face | `litsearch-huggingface` | 180 | 179/180 · 53.1% |
| Linear WB | `workbench-linear` | 150 | 145/150 · 89.0% |
| Jira | `workbench-jira` | 129 | 128/129 · 94.5% |
| Google Sheets | `workbench-crm-gsheets` | 240 | 240/240 · 99.6% |
| Paddle | `workbench-finance-paddle` | 210 | 210/210 · 97.1% |
| Google Calendar | `workbench-comm` | 27 | 27/27 · 100.0% |
| SimpleQA | `web-search-exa` | 180 | 142/180 · 97.2% |
| FRAMES | `web-search-exa` | 120 | 115/120 · 85.2% |
| MCPMark PostgreSQL | `mcpmark-postgres-neon` | 42 | 41/42 · 90.2% |
| **Overall** | | **1,458** | **1,401/1,458 · 87.1%** |

## Setup failures are skipped, labeled, fixed, then rerun

`carbon-triage.jq` labels a trial that failed because of the setup, not the model. A labeled trial is never scored. Stop the run, fix the cause, and rerun the goal before spending more tokens.

| Label | Signal | Fix before rerunning |
| --- | --- | --- |
| `rate_limit` | A tool error or session error says HTTP 429, rate limit or quota | Raise the quota or wait for it to reset (Exa, Linear) |
| `auth` | OAuth, unauthorized, HTTP 401 or 403, invalid_grant | Sign in again with `eval:setup`, or replace the token |
| `confirmation` | A tool asks for user confirmation | Allow the action in the client; one-turn runs can't answer |
| `neon_scope` | A Neon call needs or names another `project_id`, or lists projects | Set `NEON_PROJECT_ID` (Setup step 2) |
| `tool_timeout` | A tool call was aborted for taking too long | Restart or replace the slow MCP server |
| `harness` | The session errored before any tool call | Check the Antigravity CLI sign-in and the app log |
| `stalled` | A turn timeout after one tool call ran 120 s or more, or after more than 1,260 s, which means the host slept | Restart the stuck MCP server; keep the machine awake |

The limits are set well above any finished trial, so a timeout should be rare. Any timeout without a label is the model's and counts as a failure. A subset that falls more than 20 points below GPT-6.3 Astra, with at least 10 scored trials, is labeled `LOW`. Read its failures before going on. Continue only when they are the model's answers. If they share a setup cause, fix it and rerun them.

## Setup

1. Free disk is at least 2,500 MiB: `df -m ~ | awk 'NR==2 {print $4}'`.
2. In `~/.mcpjam/eval.env`, `NEON_PROJECT_ID` is the project whose endpoint host is in `NEON_DATABASE_URL`. Check: `curl -s -H "Authorization: Bearer $NEON_API_KEY" "https://console.neon.tech/api/v2/projects/$NEON_PROJECT_ID/endpoints" | jq -r '.endpoints[].host'` lists the host in `NEON_DATABASE_URL`. `NEON_MCP_URL` is unset or has no `projectId`. Export `NEON_PROJECT_ID` in the shell too.
3. `EXA_API_KEY` is on a plan without the free-tier limit. Ping 3 proves it.
4. `npm run eval:setup -w @mcpjam/inspector -- --only google --no-login` reports Google as ready.
5. Start the app: `npm run dev:worktree -w @mcpjam/inspector -- <N>`. Set `API` to the server URL it prints and `TOKEN` to the token in its access link. Keep the token private. Keep the machine awake for the whole run.
6. Record the commit: `mkdir -p ~/.mcpjam/carbon-run && touch ~/.mcpjam/carbon-run/runs.tsv && git rev-parse HEAD > ~/.mcpjam/carbon-run/commit`. `git status --short` is empty.

Every suite reports ready (`[]`):

```sh
for s in $(jq -r 'keys[]' examples/evals/g2o-bench/carbon-goals.json); do
  echo "$s $(curl -s -H "X-MCP-Session-Auth: Bearer $TOKEN" "$API/api/mcp/g2o-swarm/status?suite=$s" | jq -c '.reasons // []')"
done
```

## Commands

Run these from the repository root. `carbon` starts one trial of a suite, `collect` rebuilds `trials.jsonl` from #149 and every run in `runs.tsv`, and `todo` lists goals that still need a clean trial.

```sh
B=examples/evals/g2o-bench C=~/.mcpjam/carbon-run
carbon() { # carbon <suite> <trial> [goal ...]; starts one trial and prints the run id
  local suite=$1 trial=$2; shift 2
  local steps=20; [ "$suite" = mcpmark-postgres-neon ] && steps=40
  local goals; if [ $# -gt 0 ]; then goals=$(printf '%s\n' "$@" | jq -R . | jq -sc .)
  else goals=$(jq -c --arg s "$suite" '.[$s]' $B/carbon-goals.json); fi
  jq -n --arg s "$suite" --argjson g "$goals" --argjson m "$steps" \
    '{suite:$s, goalIds:$g, trials:1, harness:"antigravity", agentModel:"gemini-4-carbon",
      thoughtLevel:"medium", maxPersonaTurns:0, maxAgentSteps:$m, skipJudgeAndClassifier:true}' |
  curl -s -H "X-MCP-Session-Auth: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d @- "$API/api/mcp/g2o-swarm/runs" | jq -r '.id // error(.error)' |
  while read -r id; do printf '%s\t%s\t%s\n' "$suite" "$trial" "$id" | tee -a $C/runs.tsv; done
}
collect() { # one row per goal and trial; a clean rerun replaces a labeled row
  { jq -c '.reuse[] | {suite, goalId, trial, pass, setup: null, timeout: .turnTimeout, latencyMs}' \
      $B/carbon-trial1-from-149.json
    while IFS=$'\t' read -r suite trial id; do
      jq -c -L $B --arg s "$suite" --argjson t "$trial" --arg p "$NEON_PROJECT_ID" \
        'include "carbon-triage"; .sessions[] | select(.status == "done" or .status == "errored") | row($s; $t; $p)' \
        ~/.mcpjam/g2o-swarm/runs/"$id".json
    done < $C/runs.tsv
  } | jq -sc 'group_by([.suite, .goalId, .trial])[] | (map(select(.setup == null)) | last) // last' > $C/trials.jsonl
}
todo() { # todo <suite> <trial>: goals without a clean row for that trial
  jq -r --arg s "$1" --argjson t "$2" --slurpfile r $C/trials.jsonl \
    '.[$s] - [$r[] | select(.suite == $s and .trial == $t and .setup == null) | .goalId] | .[]' $B/carbon-goals.json
}
```

Runs are stored at `~/.mcpjam/g2o-swarm/runs/<id>.json`, and only one runs at a time. A run is finished when `jq -r .status` on its file prints `done`. Set `R` to a run file before checking it.

Every run must pass these:

```sh
jq -e '.config | .agentModel == "gemini-4-carbon" and .thoughtLevel == "medium" and .maxPersonaTurns == 0 and .trials == 1' "$R"
jq -e '(.sessions | map(.goalId) | unique | length) == (.config.goalIds | length)' "$R"
```

While a run is going, check it every few minutes. Any output is a setup failure: stop the run with `curl -s -X POST -H "X-MCP-Session-Auth: Bearer $TOKEN" "$API/api/mcp/g2o-swarm/runs/<id>/stop"` and fix the cause.

```sh
jq -r -L $B --arg p "$NEON_PROJECT_ID" 'include "carbon-triage"; .config.suite as $s
  | .sessions[] | select(.status == "done" or .status == "errored")
  | setup_label($s; $p) as $l | select($l) | "\(.goalId) \($l)"' "$R"
```

## Ping (`carbon <suite> 1 <goal>`; not recorded)

Run each ping, check it, then delete its line from `runs.tsv`.

| # | Suite and goal | Passes when |
| --- | --- | --- |
| 1 | `litsearch-arxiv litsearch-054` (timed out for both Hydrogen and Neon) | Session is `done` with no `error`. A `latencyMs` above 180000 confirms the turn is no longer cut at 180 s |
| 2 | `mcpmark-postgres-neon mcpmark-postgres-easy-chinook-update_employee_info` | The watch check prints nothing, and some `resultPreview` is longer than 400 characters |
| 3 | `web-search-exa simpleqa-0197` | The watch check prints nothing |
| 4 | `workbench-crm-gsheets wb-crmdb-001` and `workbench-comm wb-cal-011` | The watch check prints nothing, `verification` exists, and `collateral` is empty |
| 5 | `workbench-jira wb-pm-002` and `workbench-linear wb-pm-002` | Same as 4 |
| 6 | `workbench-finance-paddle wb-crm-001` | Same as 4 |

## Full run

For each trial from 1 to 3, run every suite one at a time. After each run, collect and gate:

```sh
collect; todo "$s" "$t" | wc -l                  # goals left for this suite and trial
carbon "$s" "$t" $(todo "$s" "$t")               # wait for done, watching it
collect; jq -sr -L $B 'include "carbon-triage"; gate' $C/trials.jsonl
```

The gate prints nothing when the run is clean. A `SETUP` line names a labeled trial. Fix its cause, then `carbon "$s" "$t" $(todo "$s" "$t")` reruns exactly the skipped goals. A `LOW` line means a subset fell far below GPT-6.3 Astra; read its failures before the next run. A stopped run keeps its finished trials, and `todo` picks up the rest. Trial 1 begins at 421 goals: the 11 reruns from #149 and 410 that #149 never ran.

## Score

`trials.jsonl` holds one row per goal and trial, 1,458 in total:

```sh
collect; jq -se 'length == 1458 and ([group_by([.suite, .goalId, .trial])[] | length] | unique == [1])' $C/trials.jsonl
jq -sc -L $B 'include "carbon-triage"; score' $C/trials.jsonl
```

Report each Carbon cell as `passed/scored` next to GPT-6.3 Astra. A timeout counts as a failure. A trial still labeled after its fix is left out of `scored` and listed beside the cell, like the service errors in the Astra table. Put `passed_within_180s` next to each cell; it compares with GPT and with Hydrogen and Neon, which all ran on a 180-second turn. Grade unresolved SimpleQA and FRAMES answers with the judge #146 used, `moonshotai/kimi-k3.1-pro` at `reasoning_effort="high"`. Publish under `experiment/agy/` with `trials.jsonl`, the commit from `$C/commit` and the run ids from `runs.tsv`.
