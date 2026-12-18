# Gemini 4 Carbon run

Run Gemini 4 Carbon on the 486 goal–server pairs that Hydrogen and Neon ran in `experiment/agy/` and GPT ran in `experiment/codex/`. Three trials each, 1,458 trials total. Trial 1 starts from the 69 usable records of PR #149. Each step below ends with a check. Stop at the first check that fails.

## Fixed settings

| Setting | Value |
| --- | --- |
| Harness, model, thought level | `antigravity`, `gemini-4-carbon`, `medium` |
| `maxPersonaTurns` | `0` |
| `maxAgentSteps` | `20`; `40` on `mcpmark-postgres-neon` |
| Turn limit | 600 s (code: `CARBON_TURN_TIMEOUT_MS`) |
| Stored tool result | 16,000 characters, with Postgres passwords redacted. The goal judge still reads the first 400. |
| `skipJudgeAndClassifier` | `true` |
| Goals | [carbon-goals.json](carbon-goals.json), one list per suite |
| Trial 1 carried over | [carbon-trial1-from-149.json](carbon-trial1-from-149.json) |

Run every new trial from one commit, with a clean tree. Never reuse #146 or #130 rows.

## What #149 gives trial 1

PR #149 recorded 79 Carbon trial-1 records with the same settings. `carbon-trial1-from-149.json` sorts them:

- `reuse`, 69 records. 53 pass, and 3 are 600 s timeouts that count as failures. Five LitSearch answers that #149 failed pass the current title match and are stored as passes. Records from #130 that finished in under 180 s are kept, because a turn that never reaches the limit runs the same under 600 s.
- `rerun`, 7 records. 3 Neon goals ran on an unscoped connection. Sheets `wb-crmdb-001` and arXiv `litsearch-000` timed out at the old 180 s turn. Hugging Face `litsearch-016` and `litsearch-019` ran across a 4.5-hour VM hibernation.
- `outOfSet`, 3 records outside the 486 pairs. They are not scored.

Trial 1 still needs 417 goals: the 7 reruns and 410 that #149 never ran. Trials 2 and 3 need all 486.

## Setup

1. Free disk is at least 2,500 MiB: `df -m ~ | awk 'NR==2 {print $4}'`.
2. In `~/.mcpjam/eval.env`, `NEON_PROJECT_ID` is the project whose endpoint host is in `NEON_DATABASE_URL`. Check: `curl -s -H "Authorization: Bearer $NEON_API_KEY" "https://console.neon.tech/api/v2/projects/$NEON_PROJECT_ID/endpoints" | jq -r '.endpoints[].host'` lists the host in `NEON_DATABASE_URL`. `NEON_MCP_URL` is unset or has no `projectId`.
3. `EXA_API_KEY` is on a plan without the free-tier limit. Ping 3 proves it.
4. `npm run eval:setup -w @mcpjam/inspector -- --only google --no-login` reports Google as ready.
5. Start the app: `npm run dev:worktree -w @mcpjam/inspector -- <N>`. Set `API` to the server URL it prints and `TOKEN` to the token in its access link. Keep the token private.
6. Record the commit: `mkdir -p ~/.mcpjam/carbon-run && git rev-parse HEAD > ~/.mcpjam/carbon-run/commit`. `git status --short` is empty.

Every suite reports ready (`[]`):

```sh
for s in $(jq -r 'keys[]' examples/evals/g2o-bench/carbon-goals.json); do
  echo "$s $(curl -s -H "X-MCP-Session-Auth: Bearer $TOKEN" "$API/api/mcp/g2o-swarm/status?suite=$s" | jq -c '.reasons // []')"
done
```

## Start a run

```sh
carbon() { # carbon <suite> <first trial> <trials> [goal ...]; prints the run id
  local suite=$1 first=$2 trials=$3; shift 3
  local steps=20; [ "$suite" = mcpmark-postgres-neon ] && steps=40
  local goals; if [ $# -gt 0 ]; then goals=$(printf '%s\n' "$@" | jq -R . | jq -sc .)
  else goals=$(jq -c --arg s "$suite" '.[$s]' examples/evals/g2o-bench/carbon-goals.json); fi
  jq -n --arg s "$suite" --argjson g "$goals" --argjson t "$trials" --argjson m "$steps" \
    '{suite:$s, goalIds:$g, trials:$t, harness:"antigravity", agentModel:"gemini-4-carbon",
      thoughtLevel:"medium", maxPersonaTurns:0, maxAgentSteps:$m, skipJudgeAndClassifier:true}' |
  curl -s -H "X-MCP-Session-Auth: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d @- "$API/api/mcp/g2o-swarm/runs" | jq -r '.id // error(.error)' |
  while read -r id; do printf '%s\t%s\t%s\n' "$suite" "$first" "$id" | tee -a ~/.mcpjam/carbon-run/runs.tsv; done
}

trial1() { # trial 1 goals of <suite> that #149 does not cover
  jq -r --arg s "$1" --slurpfile c examples/evals/g2o-bench/carbon-trial1-from-149.json \
    '.[$s] - [$c[0].reuse[] | select(.suite == $s) | .goalId] | .[]' examples/evals/g2o-bench/carbon-goals.json
}
```

A session's trial is its `trial` plus `first` - 1. Runs are stored at `~/.mcpjam/g2o-swarm/runs/<id>.json`, and only one runs at a time. A run is finished when `jq -r .status` on its file prints `done`. Set `R=~/.mcpjam/g2o-swarm/runs/<id>.json` before running a check.

Every run must pass these:

```sh
jq -e '.config | .agentModel == "gemini-4-carbon" and .thoughtLevel == "medium" and .maxPersonaTurns == 0' "$R"
jq -e '.config.trials as $t | [.sessions | group_by(.goalId)[] | length] | unique == [$t]' "$R"
jq -e '(.sessions | map(.goalId) | unique | length) == (.config.goalIds | length)' "$R"
```

## Ping (`carbon <suite> 1 1 <goal>`, not scored)

| # | Suite and goal | Passes when |
| --- | --- | --- |
| 1 | `litsearch-arxiv litsearch-054` (timed out for both Hydrogen and Neon) | Session is `done` with no `error`. A `latencyMs` above 180000 confirms the 600 s limit |
| 2 | `mcpmark-postgres-neon mcpmark-postgres-easy-chinook-update_employee_info` | Neon check below prints nothing, and some `resultPreview` is longer than 400 characters |
| 3 | `web-search-exa simpleqa-0197` | Service check below prints `0` |
| 4 | `workbench-crm-gsheets wb-crmdb-001` and `workbench-comm wb-cal-011` | `verification` exists and nothing in `collateral` |
| 5 | `workbench-jira wb-pm-002` and `workbench-linear wb-pm-002` | Same as 4 |
| 6 | `workbench-finance-paddle wb-crm-001` | Same as 4 |

Neon scope check. Expect no output:

```sh
jq -r --arg p "$NEON_PROJECT_ID" '.sessions[].toolCalls[]
  | select((.name | test("list_projects")) or ((.args.projectId // .args.project_id // $p) != $p))
  | .name' "$R"
```

Service-error check:

```sh
jq '[.sessions[] | select([.toolCalls[] | select(.ok | not) | .resultPreview
  | test("HTTP 429|rate.?limit|OAuth|unauthori[sz]ed"; "i")] | any)] | length' "$R"
```

## Full run

Run one suite at a time, for each key in `carbon-goals.json`:

```sh
carbon "$s" 1 1 $(trial1 "$s")   # finish trial 1
carbon "$s" 2 2                  # trials 2 and 3
```

`trial1` prints 417 goals across the nine suites. Planned trials per subset: arXiv 180, Hugging Face 180, Linear 150, Jira 129, Sheets 240, Paddle 210, Calendar 27, SimpleQA 180, FRAMES 120, Neon 42.

After each suite, read 20 failed sessions and re-run the Neon scope check on every Neon run. Stop the run (`POST $API/api/mcp/g2o-swarm/runs/<id>/stop`) if any check fails, a Neon call names another project, or more than 10% of a suite's trials hit service errors. A stopped run is rerun whole with the same `first` and trial count. Drop the stopped run's line from `runs.tsv`.

## Score

Combine the #149 records and every run in `runs.tsv` into one file, one row per trial:

```sh
{ jq -c '.reuse[] | {suite, goalId, trial, pass, svc: false, tmo: .turnTimeout, latencyMs}' \
    examples/evals/g2o-bench/carbon-trial1-from-149.json
  while IFS=$'\t' read -r suite first id; do
    jq -c --argjson f "$first" '.config.suite as $s | .sessions[]
      | {suite: $s, goalId, trial: (.trial + $f - 1), pass: (.verification.pass == true),
         svc: ([.toolCalls[] | select(.ok | not) | .resultPreview
                | test("HTTP 429|rate.?limit|OAuth|unauthori[sz]ed"; "i")] | any),
         tmo: ((.error // "") | test("timeout|aborted"; "i")), latencyMs}' \
      ~/.mcpjam/g2o-swarm/runs/"$id".json
  done < ~/.mcpjam/carbon-run/runs.tsv; } > ~/.mcpjam/carbon-run/trials.jsonl
```

There are 1,458 rows, one per goal and trial:

```sh
jq -se 'length == 1458 and ([group_by([.suite, .goalId, .trial])[] | length] | unique == [1])' ~/.mcpjam/carbon-run/trials.jsonl
```

Score by subset:

```sh
jq -sr 'map(.subset = (if .suite == "web-search-exa" then (.goalId | split("-")[0]) else .suite end))
  | group_by(.subset)[]
  | {subset: .[0].subset, trials: length,
     service_error: map(select(.svc)) | length,
     scored: map(select(.svc | not)) | length,
     passed: map(select((.svc | not) and .pass)) | length,
     turn_timeouts: map(select(.tmo)) | length,
     passed_within_180s: map(select((.svc | not) and .pass and .latencyMs <= 180000)) | length}' \
  ~/.mcpjam/carbon-run/trials.jsonl
```

Report the Carbon cell as `passed/scored` using the `experiment/agy/README.md` rules: a timeout counts as a failure, and service errors are left out. Put `passed_within_180s` next to each cell. That is the number to compare with GPT and with Hydrogen and Neon, which all ran on a 180-second turn. Grade unresolved SimpleQA and FRAMES answers with the judge #146 used, `moonshotai/kimi-k3.1-pro` at `reasoning_effort="high"`. Publish under `experiment/agy/` with `trials.jsonl`, the commit from `~/.mcpjam/carbon-run/commit` and the run ids from `runs.tsv`.
