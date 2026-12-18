# G2O-Bench: `agy acp` × `gemini-4-carbon` (`medium`, `3×` planned) Progress Snapshot

- **Snapshot generated:** 2026-12-18T07:09:15Z (latest manifest update: 2026-12-18T07:05:48.753Z)
- **Harness & model:** `harness: "antigravity"` (`agy acp`), `agentModel: "gemini-4-carbon"`, `thoughtLevel: "medium"`, `maxPersonaTurns: 0`, `maxAgentSteps: 20`, `skipJudgeAndClassifier: true`
- **Grading:** Deterministic `statePass` only (`traces/` saves full `assistantAnswer`, `assistantMessages`, and `toolCalls` for offline judging).
- **Lineage:** Trial 1 resumes directly from [#130](https://github.com/hanxu12/inspector/pull/130) (preserving its 11 initial Carbon tasks verbatim in `manifests/` and `traces/`), recording new batches in this dedicated folder so `#130` remains untouched.
- **Timeout schedule:** Initial Batch 1 (`litsearch-arxiv`) and PR #130 initial tasks ran at **`180s`**; subsequent batches across Lanes `a`/`b`/`c` use **`600s`** turn timeout (`turnTimeoutSec` recorded per batch).
- **Latency note (`*`):** Entries marked `*` exclude 2 tasks from Trial 1 `litsearch-huggingface` Batch 2 that spanned a ~4.5h VM hibernation gap (`02:14Z`–`06:46Z`, inflating their wall-clock `latencyMs` to ~16,350s and causing `litsearch-019` to hit wall-clock timeout upon wake).

## Overall Core Progress (3× Planned = 1,458 Tasks)

- **Trial 1:** **23 / 486** done (**7** (30.4%) state passes, **4** timeout error(s), avg active latency **209.5s***)
- **Trial 2:** **0 / 486** done (**0** state passes, **0** timeout error(s), avg active latency **-**)
- **Trial 3:** **0 / 486** done (**0** state passes, **0** timeout error(s), avg active latency **-**)
- **Combined 3×:** **23 / 1,458** done (**7** (30.4%) state passes, **4** timeout error(s))

## Trial 1 Per-Suite Breakdown

| Lane | Suite | Subset | Done / Total | State Passes | Timeouts | Avg Latency | Batch Timeout(s) |
|---|---|---|---:|---:|---:|---:|---|
| `a` | `workbench-jira` | WorkBench Issues (Jira) | 1/50 | 1 (100.0%) | 0 | 120.4s | 180s |
| `a` | `mcpmark-postgres-neon` | MCPMark PostgreSQL (Neon) | 3/31 | 0 (0.0%) | 0 | 121.9s | 180s |
| `a` | `workbench-crm-gsheets` | WorkBench CRM (Google Sheets) | 1/80 | 0 (0.0%) | 1 | 182.0s | 180s |
| `b` | `litsearch-arxiv` | LitSearch (arXiv) | 4/60 | 1 (25.0%) | 1 | 172.2s | 180s, 600s |
| `b` | `litsearch-huggingface` | LitSearch (Hugging Face) | 8/60 | 0 (0.0%) | 2 | 431.1s* | 600s |
| `b` | `workbench-finance-paddle` | WorkBench CRM (Paddle) | 0/80 | 0 | 0 | - | - |
| `c` | `workbench-linear` | WorkBench Issues (Linear WB) | 5/50 | 5 (100.0%) | 0 | 72.7s | 180s |
| `c` | `workbench-comm` | WorkBench Comm (Gmail / Calendar) | 1/75 | 0 (0.0%) | 0 | 92.5s | 180s |
| **All** | **Core total (Trial 1)** | 8 core suites | **23/486** | **7 (30.4%)** | **4** | **209.5s*** | - |

## Trace Files Included

- `traces/g2o-paper-carbon-medium-a-answer-traces.jsonl`: 5 trace line(s)
- `traces/g2o-paper-carbon-medium-b-answer-traces.jsonl`: 12 trace line(s)
- `traces/g2o-paper-carbon-medium-c-answer-traces.jsonl`: 6 trace line(s)
