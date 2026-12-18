# G2O-Bench: `agy acp` × `gemini-4-carbon` (`medium`, `3×` planned) Progress Snapshot

- **Snapshot generated:** 2026-12-18T07:40:56Z (latest manifest update: 2026-12-18T07:40:36.385Z)
- **Harness & model:** `harness: "antigravity"` (`agy acp`), `agentModel: "gemini-4-carbon"`, `thoughtLevel: "medium"`, `maxPersonaTurns: 0`, `maxAgentSteps: 20`, `skipJudgeAndClassifier: true`
- **Grading:** Deterministic `statePass` only (`traces/` saves full `assistantAnswer`, `assistantMessages`, and `toolCalls` for offline judging).
- **Lineage:** Trial 1 resumes directly from [#130](https://github.com/hanxu12/inspector/pull/130) (preserving its 11 initial Carbon tasks verbatim in `manifests/` and `traces/`), recording new batches in this dedicated folder so `#130` remains untouched.
- **Timeout schedule:** Initial Batch 1 (`litsearch-arxiv`) and PR #130 initial tasks ran at **`180s`**; subsequent batches across Lanes `a`/`b`/`c` use **`600s`** turn timeout (`turnTimeoutSec` recorded per batch).
- **Latency note (`*`):** Entries marked `*` exclude 2 tasks from Trial 1 `litsearch-huggingface` Batch 2 that spanned a ~4.5h VM hibernation gap (`02:14Z`–`06:46Z`, inflating their wall-clock `latencyMs` to ~16,350s and causing `litsearch-019` to hit wall-clock timeout upon wake).

## Overall Core Progress (3× Planned = 1,458 Tasks)

- **Trial 1:** **64 / 486** done (**38** (59.4%) state passes, **5** timeout error(s), avg active latency **188.2s***)
- **Trial 2:** **0 / 486** done (**0** state passes, **0** timeout error(s), avg active latency **-**)
- **Trial 3:** **0 / 486** done (**0** state passes, **0** timeout error(s), avg active latency **-**)
- **Combined 3×:** **64 / 1,458** done (**38** (59.4%) state passes, **5** timeout error(s))

## Trial 1 Per-Suite Breakdown

| Lane | Suite | Subset | Done / Total | State Passes | Timeouts | Avg Latency | Batch Timeout(s) |
|---|---|---|---:|---:|---:|---:|---|
| `a` | `workbench-jira` | WorkBench Issues (Jira) | 10/50 | 9 (90.0%) | 0 | 179.3s | 600s |
| `a` | `mcpmark-postgres-neon` | MCPMark PostgreSQL (Neon) | 3/31 | 0 (0.0%) | 0 | 121.9s | 600s |
| `a` | `workbench-crm-gsheets` | WorkBench CRM (Google Sheets) | 1/80 | 0 (0.0%) | 1 | 182.0s | 600s |
| `b` | `litsearch-arxiv` | LitSearch (arXiv) | 4/60 | 1 (25.0%) | 1 | 172.2s | 180s, 600s |
| `b` | `litsearch-huggingface` | LitSearch (Hugging Face) | 14/60 | 0 (0.0%) | 3 | 426.5s* | 600s |
| `b` | `workbench-finance-paddle` | WorkBench CRM (Paddle) | 16/80 | 16 (100.0%) | 0 | 76.3s | 600s |
| `c` | `workbench-linear` | WorkBench Issues (Linear WB) | 15/50 | 12 (80.0%) | 0 | 147.3s | 600s |
| `c` | `workbench-comm` | WorkBench Comm (Gmail / Calendar) | 1/75 | 0 (0.0%) | 0 | 92.5s | 600s |
| **All** | **Core total (Trial 1)** | 8 core suites | **64/486** | **38 (59.4%)** | **5** | **188.2s*** | - |

## Trace Files Included

- `traces/g2o-paper-carbon-medium-a-answer-traces.jsonl`: 14 trace line(s)
- `traces/g2o-paper-carbon-medium-b-answer-traces.jsonl`: 18 trace line(s)
- `traces/g2o-paper-carbon-medium-b-paddle-answer-traces.jsonl`: 16 trace line(s)
- `traces/g2o-paper-carbon-medium-c-answer-traces.jsonl`: 16 trace line(s)
