# Shared by carbon-run.md: labels each Carbon trial, and compares pass rates with GPT-6.3 Astra.

# GPT-6.3 Astra pass rates on the same 486 goal-server pairs.
def astra: {
  "litsearch-arxiv": 0.759, "litsearch-huggingface": 0.531,
  "workbench-linear": 0.890, "workbench-jira": 0.945,
  "workbench-crm-gsheets": 0.996, "workbench-finance-paddle": 0.971,
  "workbench-comm": 1.000, "simpleqa": 0.972, "frames": 0.852,
  "mcpmark-postgres-neon": 0.902
};

def subset: if .suite == "web-search-exa" then (.goalId | split("-")[0]) else .suite end;

def is_timeout: (.error // "") | test("timeout|aborted"; "i");

# Why a session failed because of the setup rather than the model, or null.
def setup_label($suite; $project):
  ([.toolCalls[]? | select(.ok | not) | .resultPreview // ""] | join("\n")) as $errs
  | ($errs + "\n" + (.error // "")) as $all
  | if $all | test("HTTP 429|rate.?limit|quota exceeded"; "i") then "rate_limit"
    elif $all | test("OAuth|unauthori[sz]ed|HTTP 40[13]|invalid_grant|re-?authenticate"; "i") then "auth"
    elif $errs | test("requires user confirmation"; "i") then "confirmation"
    elif $suite == "mcpmark-postgres-neon" and (($errs | test("project_id is required"; "i"))
      or any(.toolCalls[]?; (.name | test("list_projects"))
        or ((.args.projectId // .args.project_id // $project) != $project))) then "neon_scope"
    elif $errs | test("aborted due to timeout|timed out"; "i") then "tool_timeout"
    elif .status == "errored" and ((.toolCalls // []) | length) == 0 then "harness"
    elif is_timeout and (.latencyMs > 1260000 or ([.toolCalls[]?.ms] | max // 0) >= 120000) then "stalled"
    else null end;

# One finished session as a trials.jsonl row.
def row($suite; $trial; $project):
  {suite: $suite, goalId, trial: $trial, pass: (.verification.pass == true),
   setup: setup_label($suite; $project), timeout: is_timeout, latencyMs};

# Input: all rows. Prints setup failures and subsets far below GPT-6.3 Astra.
def gate:
  (.[] | select(.setup) | "SETUP \(.suite) trial \(.trial) \(.goalId): \(.setup)"),
  (map(select(.setup | not) | .subset = subset) | group_by(.subset)[]
   | (map(select(.pass)) | length) as $p | length as $n | (astra[.[0].subset]) as $a
   | select($n >= 10 and ($p / $n) < $a - 0.20)
   | "LOW \(.[0].subset): \($p)/\($n) against Astra \($a * 100 | round)%");

# Input: all rows. One line per subset; setup failures are left out of the rate.
def score:
  map(.subset = subset) | group_by(.subset)[]
  | map(select(.setup | not)) as $s
  | {subset: .[0].subset, trials: length,
     setup_excluded: (map(select(.setup)) | length),
     scored: ($s | length), passed: ($s | map(select(.pass)) | length),
     turn_timeouts: ($s | map(select(.timeout)) | length),
     passed_within_180s: ($s | map(select(.pass and .latencyMs <= 180000)) | length),
     astra: astra[.[0].subset]};
