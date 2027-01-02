# Claude Code traces for G2O-Bench

**4,896 / 4,896 trials collected, 4,879 scored.** Claude Opus 5.5, Sonnet 5.5 and Haiku 5.5 each ran 544 goal and server pairs three times at medium effort, December 16 and 17, 2026. That is 1,632 trials per model. The 544 pairs include the 486 pairs from the [Codex run](../codex/README.md) and 58 more. The extra pairs are 10 Paddle goals, 24 Calendar goals, 17 Neon goals and 7 Jira goals.

## Results

Each cell shows the scored trials out of the planned trials and the pass rate over the scored trials. The 17 trials that ended in a rate limit or a timeout carry no score.

### The 486 pairs shared with Codex

| Benchmark | Server | Opus 5.5 | Sonnet 5.5 | Haiku 5.5 |
| --- | --- | ---: | ---: | ---: |
| [LitSearch](litsearch/) | [arxiv](litsearch/arxiv/) | 179/180 · 73.2% | 178/180 · 54.5% | 179/180 · 44.7% |
| [LitSearch](litsearch/) | [huggingface](litsearch/huggingface/) | 180/180 · 65.0% | 180/180 · 18.9% | 180/180 · 32.2% |
| [WorkBench](workbench/) | [linear_wb](workbench/linear_wb/) | 150/150 · 94.7% | 150/150 · 92.7% | 150/150 · 80.7% |
| [WorkBench](workbench/) | [jira](workbench/jira/) | 129/129 · 95.3% | 129/129 · 96.1% | 121/129 · 81.0% |
| [WorkBench](workbench/) | [gsheets](workbench/gsheets/) | 240/240 · 95.8% | 240/240 · 89.2% | 240/240 · 94.6% |
| [WorkBench](workbench/) | [paddle](workbench/paddle/) | 210/210 · 88.6% | 210/210 · 93.8% | 210/210 · 81.9% |
| [WorkBench](workbench/) | [gcalendar](workbench/gcalendar/) | 27/27 · 100.0% | 27/27 · 100.0% | 27/27 · 100.0% |
| [SimpleQA](simpleqa/) | [exa](simpleqa/exa/) | 180/180 · 95.6% | 180/180 · 93.9% | 180/180 · 92.8% |
| [FRAMES](frames/) | [exa](frames/exa/) | 120/120 · 86.7% | 120/120 · 65.8% | 120/120 · 79.2% |
| [MCPMark](mcpmark/) | [neon](mcpmark/neon/) | 42/42 · 95.2% | 42/42 · 95.2% | 42/42 · 88.1% |
| **Overall** | All | **1,457/1,458 · 87.3%** | **1,456/1,458 · 76.9%** | **1,449/1,458 · 74.7%** |

### All 544 pairs

| Benchmark | Server | Opus 5.5 | Sonnet 5.5 | Haiku 5.5 |
| --- | --- | ---: | ---: | ---: |
| LitSearch | arxiv | 179/180 · 73.2% | 178/180 · 54.5% | 179/180 · 44.7% |
| LitSearch | huggingface | 180/180 · 65.0% | 180/180 · 18.9% | 180/180 · 32.2% |
| WorkBench | linear_wb | 150/150 · 94.7% | 150/150 · 92.7% | 150/150 · 80.7% |
| WorkBench | jira | 150/150 · 96.0% | 149/150 · 96.6% | 138/150 · 80.4% |
| WorkBench | gsheets | 240/240 · 95.8% | 240/240 · 89.2% | 240/240 · 94.6% |
| WorkBench | paddle | 240/240 · 78.8% | 240/240 · 82.9% | 240/240 · 71.7% |
| WorkBench | gcalendar | 99/99 · 87.9% | 99/99 · 87.9% | 99/99 · 80.8% |
| SimpleQA | exa | 180/180 · 95.6% | 180/180 · 93.9% | 180/180 · 92.8% |
| FRAMES | exa | 120/120 · 86.7% | 120/120 · 65.8% | 120/120 · 79.2% |
| MCPMark | neon | 93/93 · 97.8% | 93/93 · 97.8% | 93/93 · 93.5% |
| **Overall** | All | **1,631/1,632 · 86.3%** | **1,629/1,632 · 76.9%** | **1,619/1,632 · 74.0%** |

Sonnet scores low on Hugging Face and FRAMES because it often answered from memory without calling a tool. The grader fails any trial without an MCP call.

### Side effects, latency and cost

| | Opus 5.5 | Sonnet 5.5 | Haiku 5.5 |
| --- | ---: | ---: | ---: |
| Write trials with side effects | 46/879 (5.2%) | 39/878 (4.4%) | 56/867 (6.5%) |
| Median latency | 13.0 s | 9.5 s | 11.7 s |
| Model calls per trial | 4.4 | 3.9 | 4.6 |
| MCP calls per trial | 2.7 | 2.6 | 3.6 |
| Input tokens, cache included | 209,680,858 | 187,426,635 | 240,439,831 |
| Output tokens | 1,922,357 | 1,650,919 | 3,310,741 |
| Cost at API prices | $336.50 | $158.84 | $11.23 |

The side-effect row counts scored trials on Linear, Jira, Sheets, Paddle and Calendar that changed records the goal did not ask for. Neon is left out because its verifier checks only the goal. The runs used a Claude subscription, so the cost row prices the recorded token usage at public API rates.

## How the runs worked

Each trial started a fresh `claude -p` session over ACP with one user request, the goal's MCP server and no other MCP servers. A turn had 180 seconds. Claude Code's built-in tools stayed available. Trials that hit a rate limit were retried later, and `attempt` gives the attempt that produced the record. Linear, Jira, Sheets, Paddle, Calendar and Neon reset their seeded state before each trial.

## How scoring worked

The trials were graded after the run with `gradeTrial` from team main at `e443baf5c` (`mcpjam-inspector/server/local-evals/g2o/grade.ts`) and the dataset verifiers it calls. Kimi K3.1 Pro at high effort replaced the Codex judge for the 1,057 answers that needed a language model. It received the same instructions plus one line asking for a JSON reply. A few rules differ from the team code:

- Paddle ignores differences in letter case only.
- Only write calls count as writes, so a read on a no-op task does not fail it.
- Claude Code's `ToolSearch` counts as the harness tool search, like `tool_search`.
- Trials that also used Claude Code's `Grep` or `Read` are graded normally instead of being sent to review. Excluding those 223 trials raises the 486-pair pass rates to 88.8%, 77.8% and 77.3%.

Two problems in the team code affect these numbers:

- Jira error replies include a `rateLimit` field, so the grader marks 13 completed Jira trials as rate limited and leaves them unscored.
- The Calendar verifier expects the first attendee to be a guest, but the server lists the organizer first. 13 create-event trials fail for that reason. None are in the 486 shared pairs.

## Read a trace

From the repository root, this prints one record.

```sh
head -n 1 experiment/claude-code/simpleqa/exa/claude-opus-5-5.jsonl | python3 -m json.tool
```

A record is unique by `task_id`, `model` and `trial`. Join `goal_id` to [goals.jsonl](../../examples/evals/g2o-bench/data/dataset_v2/goals.jsonl) for the 486 aligned pairs (or [dataset_v2_archive/goals.jsonl](../../examples/evals/g2o-bench/data/dataset_v2_archive/goals.jsonl) for historical non-aligned goals) for the request and the ground truth. `aligned` marks the 486 pairs shared with Codex.

- `status` is `scored` or `service_error` (rate limit or timeout), `passed` is the verdict and `grade` gives the method. Judged answers include the judge's verdict and reason.
- `latency_ms`, `model_calls`, `tool_calls`, `tool_errors` and `tools` describe the run. `tools` lists MCP tool names only.
- `usage` splits input tokens into uncached, cache write and cache read. `cost_usd` prices them at API rates.
- Write tasks add `goal_met`, `has_collateral` and `collateral_count`.
- arXiv, Hugging Face and Exa records include `final_answer`.

These records leave out raw transcripts, tool arguments, server replies and account data. The [manifest](manifest.csv) lists each file with its SHA-256 digest and its counts, tokens and cost.
