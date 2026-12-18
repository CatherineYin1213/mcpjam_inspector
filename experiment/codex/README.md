# Codex traces for G2O-Bench

**5,832 / 5,832 trials collected.** The [Exa follow-up](exa-followup/) adds 786 traces awaiting team grading to the 5,046 scored in the initial snapshot. Each model has 1,458 traces, including 180 for SimpleQA and 120 for FRAMES.

## December 16 snapshot

Local Evaluate scored **5,046 of 5,832 planned trials** by December 16, 2026 at 7:59 PM PT. 3,889 passed. The four models ran with medium reasoning. Each trial started a fresh session with one user request and allowed multiple MCP calls.

The [main split](../../examples/evals/g2o-bench/data/dataset_v2/summary.md) has 547 goals. This run scheduled 383 goals across 486 goal and server pairs, four models and three trials per pair and model. All 786 trials outstanding at that point were on Exa. Rate-limited attempts and other infrastructure errors carry no score and are excluded here.

## Results by benchmark and server

Each directory has one JSONL file per model. Pass rates use the scored trials in that row. The judge column counts trial grades determined by the language model.

| Benchmark | Server | Scored / planned | Passed | Judge | MCP calls |
| --- | --- | ---: | ---: | ---: | ---: |
| [LitSearch](litsearch/) | [arxiv](litsearch/arxiv/) | 720 / 720 | 355 (49.3%) | 3 | 2,072 |
| [LitSearch](litsearch/) | [huggingface](litsearch/huggingface/) | 720 / 720 | 254 (35.3%) | 48 | 2,183 |
| [SimpleQA](simpleqa/) | [exa](simpleqa/exa/) | 242 / 720 | 227 (93.8%) | 236 | 245 |
| [FRAMES](frames/) | [exa](frames/exa/) | 172 / 480 | 138 (80.2%) | 172 | 281 |
| [WorkBench](workbench/) | [gcalendar](workbench/gcalendar/) | 108 / 108 | 104 (96.3%) | 0 | 223 |
| [WorkBench](workbench/) | [gsheets](workbench/gsheets/) | 960 / 960 | 869 (90.5%) | 0 | 3,018 |
| [WorkBench](workbench/) | [jira](workbench/jira/) | 516 / 516 | 482 (93.4%) | 0 | 1,774 |
| [WorkBench](workbench/) | [linear_wb](workbench/linear_wb/) | 600 / 600 | 514 (85.7%) | 0 | 1,771 |
| [WorkBench](workbench/) | [paddle](workbench/paddle/) | 840 / 840 | 806 (96.0%) | 0 | 2,564 |
| [MCPMark](mcpmark/) | [neon](mcpmark/neon/) | 168 / 168 | 140 (83.3%) | 0 | 836 |
| **Overall** | All | 5,046 / 5,832 | 3,889 (77.1%) | 459 | 14,967 |

The [manifest](manifest.csv) lists the file paths, SHA-256 digests, counts and token totals for GPT-6.1 Sol, GPT-6 Astra, GPT-6.1 Terra and GPT-6 Luna. It covers only the scored trials in this snapshot. Their agent usage totaled 402,178,339 tokens including cache reads. Judge usage and abandoned attempts are separate.

## Read a trace

From the repository root, this prints one complete published record.

```sh
head -n 1 experiment/codex/simpleqa/exa/gpt-6-astra.jsonl | python3 -m json.tool
```

A record is unique by `task_id`, `model` and `trial`. The one-based `attempt` identifies the attempt that produced the score. Join `goal_id` to [goals.jsonl](../../examples/evals/g2o-bench/data/dataset_v2/goals.jsonl) for the benchmark request and ground truth. [tasks.jsonl](../../examples/evals/g2o-bench/data/dataset_v2/tasks.jsonl) maps each task to its server.

- `events` preserves event order. Times are milliseconds from the first event. Pair a start and its update by the trial-local `id`. `host_check` records the harness review of an action and is excluded from MCP call counts.
- `user_message.turn` indexes the public goal's turns, starting at zero. A text field appears when the public question passed the export checks. Assistant events give message lengths. Retrieval tasks also include the final answer with links and sensitive identifiers removed.
- `tool_call.args` retains safe parameters. A numeric `ref` identifies a withheld field and value within that trial. Equal refs mean equal inputs for that field. `repeat_of` points to the first call with identical original inputs. SQL is represented by its leading verbs. Tool updates record duration, status and preview length.
- `grade` gives the final verdict, scoring method and failure stage when applicable. `usage` reports agent tokens per trial. `latency_ms` records total trial latency.
- This is a public view of the trajectories. It omits account data, server payloads, private session identifiers, raw business replies and database statements. The traces support analysis of tool choice, timing and outcomes. Replaying writes requires the original test environment.

## How scoring worked

SimpleQA and FRAMES first checked for an exact short answer after normalizing case, formatting and trailing periods. GPT-6.2 Sol at medium effort reviewed unresolved answers against the question and reference without the model name. LitSearch checked the first five paper titles and used the same judge for ambiguous formatting. WorkBench checked the observed changes and unexpected side effects. MCPMark used the task's PostgreSQL verifier. Tool selection errors could fail a trial before those checks.

The runner used the [Inspector checkout for this experiment](https://github.com/hanxu12/inspector/tree/6dcd1952672a030c7f925fe8bed665c02118610a) with local instrumentation and scoring. The benchmark data in this branch matches the experiment inputs byte for byte.

## GPT-6.3 Astra (`gpt-6.3-astra`) Addendum

Aligned 486-pair × 3-trial (`1,458` planned) traces for `gpt-6.3-astra` (medium reasoning, Codex CLI) are stored alongside the original four models as `experiment/codex/<benchmark>/<server>/gpt-6.3-astra.jsonl` and indexed in [gpt-6.3-astra-manifest.csv](gpt-6.3-astra-manifest.csv).

- **Scored / planned**: **1,406 / 1,458** (52 Exa HTTP 429 / service-error trials excluded regardless of pass/fail).
- **Passed**: **1,184 / 1,406 (84.2%)** (non-exact SimpleQA/FRAMES failures judged with `moonshotai/kimi-k3.1-pro`, `reasoning_effort=high`).
- **Write-task collateral rate**: **5 / 791 (0.63%)** across scored WorkBench + MCPMark trials.
- **Efficiency & estimated cost**: median latency **33.3 s**, average **4.93** tool calls/trial, **129,945,781** input tokens + **866,611** output tokens, estimated standard API cost **$1,074.23** ($0.7640 / scored trial at $8.00/1M input, $40.00/1M output).

See [../cost-summary.md](../cost-summary.md) for the unified API cost comparison across all five Codex models, Antigravity Gemini 4 models, and Swarm cases.
