# G2O-Bench: `agy acp` × `gemini-4-carbon` (`medium`, `3×` planned) Progress Snapshot

- **Snapshot generated:** 2026-12-18T07:27:26Z (latest manifest update: 2026-12-18T07:26:52.457Z)
- **Harness & model:** `harness: "antigravity"` (`agy acp`), `agentModel: "gemini-4-carbon"`, `thoughtLevel: "medium"`, `maxPersonaTurns: 0`, `maxAgentSteps: 20`, `skipJudgeAndClassifier: true`
- **Grading:** Deterministic `statePass` only (`traces/` saves full `assistantAnswer`, `assistantMessages`, and `toolCalls` for offline judging).
- **Lineage:** Trial 1 resumes directly from [#130](https://github.com/hanxu12/inspector/pull/130) (preserving its 11 initial Carbon tasks verbatim in `manifests/` and `traces/`), recording new batches in this dedicated folder so `#130` remains untouched.
- **Timeout schedule:** Initial Batch 1 (`litsearch-arxiv`) and PR #130 initial tasks ran at **`180s`**; subsequent batches across Lanes `a`/`b`/`c` use **`600s`** turn timeout (`turnTimeoutSec` recorded per batch).
- **Latency note (`*`):** Entries marked `*` exclude 2 tasks from Trial 1 `litsearch-huggingface` Batch 2 that spanned a ~4.5h VM hibernation gap (`02:14Z`–`06:46Z`, inflating their wall-clock `latencyMs` to ~16,350s and causing `litsearch-019` to hit wall-clock timeout upon wake).

## Overall Core Progress (3× Planned = 1,458 Tasks)

- **Trial 1:** **43 / 486** done (**21** (48.8%) state passes, **5** timeout error(s), avg active latency **207.6s***)
- **Trial 2:** **0 / 486** done (**0** state passes, **0** timeout error(s), avg active latency **-**)
- **Trial 3:** **0 / 486** done (**0** state passes, **0** timeout error(s), avg active latency **-**)
- **Combined 3×:** **43 / 1,458** done (**21** (48.8%) state passes, **5** timeout error(s))

## Trial 1 Per-Suite Breakdown

| Lane | Suite | Subset | Done / Total | State Passes | Timeouts | Avg Latency | Batch Timeout(s) |
|---|---|---|---:|---:|---:|---:|---|
| `a` | `workbench-jira` | WorkBench Issues (Jira) | 5/50 | 5 (100.0%) | 0 | 177.9s | 600s |
| `a` | `mcpmark-postgres-neon` | MCPMark PostgreSQL (Neon) | 3/31 | 0 (0.0%) | 0 | 121.9s | 600s |
| `a` | `workbench-crm-gsheets` | WorkBench CRM (Google Sheets) | 1/80 | 0 (0.0%) | 1 | 182.0s | 600s |
| `b` | `litsearch-arxiv` | LitSearch (arXiv) | 4/60 | 1 (25.0%) | 1 | 172.2s | 180s, 600s |
| `b` | `litsearch-huggingface` | LitSearch (Hugging Face) | 12/60 | 0 (0.0%) | 3 | 444.1s* | 600s |
| `b` | `workbench-finance-paddle` | WorkBench CRM (Paddle) | 6/80 | 6 (100.0%) | 0 | 77.0s | 600s |
| `c` | `workbench-linear` | WorkBench Issues (Linear WB) | 11/50 | 9 (81.8%) | 0 | 126.2s | 600s |
| `c` | `workbench-comm` | WorkBench Comm (Gmail / Calendar) | 1/75 | 0 (0.0%) | 0 | 92.5s | 600s |
| **All** | **Core total (Trial 1)** | 8 core suites | **43/486** | **21 (48.8%)** | **5** | **207.6s*** | - |

## Trace Files Included

- `traces/g2o-paper-carbon-medium-a-answer-traces.jsonl`: 9 trace line(s)
- `traces/g2o-paper-carbon-medium-b-answer-traces.jsonl`: 16 trace line(s)
- `traces/g2o-paper-carbon-medium-b-paddle-answer-traces.jsonl`: 6 trace line(s)
- `traces/g2o-paper-carbon-medium-c-answer-traces.jsonl`: 12 trace line(s)
