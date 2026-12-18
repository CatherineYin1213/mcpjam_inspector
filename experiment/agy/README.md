# Antigravity (`agy acp`) trial results & redacted retrieval answers for G2O-Bench (Gemini 4 Hydrogen & Neon, `medium`)

Trial-level results, efficiency metrics (`input_tokens`, `output_tokens`, `duration_ms`, `tool_calls`, `has_collateral`), and redacted retrieval answers for the **486-pair aligned G2O-Bench main split** (`1,458` planned trials/model at `3×`), extending PR #130 (`t1`) with:
- **Batch 1 (`t1` backfill)**: Hydrogen Exa (100), Neon Exa (100), Neon Hugging Face missing (41) = `241` trials.
- **Full `t2 + t3` (`2×`)**: Hydrogen (`972` trials) + Neon (`972` trials) = `1,944` trials across all 10 subsets.
- **Total newly published records**: `2,185` trials (`1,819` scored, `1,430` passed).
- **Token usage coverage**: `2,069 / 2,185` trials have reported token accounting (`100,814,007` input tokens, `7,073,065` output tokens summed over those `2,069` trials, including completed `service_error` trials that incurred real token usage). Interrupted/timed-out trials without reported accounting export `"usage": null` rather than zero.

> **Schema note**: Each JSONL record stores trial-level outcomes, efficiency metrics, and (for retrieval subsets `litsearch`, `simpleqa`, `frames`) the redacted `final_answer` and judge verdict so answer grades can be independently verified. Per-tool-call event arrays were not persisted by the batch runner.

## Scoring & Alignment

- **Agent**: local Antigravity CLI (`agy 1.6.0 acp`), `thoughtLevel: "medium"`, `maxSteps: 20` (`25` on Neon SQL), `180s` turn deadline (`240s` on Neon SQL).
- **Local turn-deadline policy**: Trials that hit the local turn deadline after issuing tool calls are kept in the **scored population** as failures (`"status": "scored", "passed": false, "failure_reason": "turn_timeout"`). Only genuine upstream infrastructure errors (Exa free-tier `HTTP 429`, Linear `HTTP 429`, transient Atlassian JQL errors) are marked `"status": "service_error"` and excluded from the denominator.
- **LitSearch (`arXiv`, `Hugging Face`)**: 100% deterministic Recall@5 using PR #124 title extraction (`answer.ts`).
- **SimpleQA & FRAMES (`Exa`)**: deterministic exact match first, unresolved answers judged by `moonshotai/kimi-k3.1-pro` (`reasoning_effort="high"`). Any trial (across `t1`, `t2`, and `t3`) hitting Exa free-tier `HTTP 429` is marked `service_error` regardless of parametric guess outcome (no survivorship bias).
- **WorkBench CRM (`Google Sheets`, `Paddle`)**: fixed `gsheetsCrm.snapshot()` (PR #129) and case-insensitive `status` check on Paddle.
- **MCPMark PostgreSQL (`Neon`)**: isolated ephemeral Neon branches forked from `g2o-mcpmark-claude/base` and restored before every trial (`14` aligned goals).

## Combined `3×` Results (local timeouts counted as scored failures; `486` aligned pairs / `1,458` planned)

| Subset | MCP server | Gemini 4 Hydrogen (`3×`) | Gemini 4 Neon (`3×`) |
| --- | --- | :---: | :---: |
| **Overall** | **All servers** | **1,372/1,458 · 77.6%** | **1,178/1,458 · 69.7%** |
| LitSearch | arXiv | 180/180 · 56.7% | 180/180 · 29.4% |
| LitSearch | Hugging Face | 180/180 · 28.3% | 180/180 · 41.1% |
| WorkBench Issues | Linear WB | 149/150 · 91.3% | 143/150 · 87.4% |
| WorkBench Issues | Jira | 129/129 · 87.6% | 128/129 · 85.2% |
| WorkBench CRM | Google Sheets | 240/240 · 86.7% | 240/240 · 82.5% |
| WorkBench CRM | Paddle | 210/210 · 96.7% | 210/210 · 90.5% |
| WorkBench Calendar | Google Calendar | 27/27 · 66.7% | 27/27 · 74.1% |
| SimpleQA | Exa | 135/180 · 99.3% | 22/180 · 100.0% |
| FRAMES | Exa | 80/120 · 88.8% | 6/120 · 83.3% |
| MCPMark PostgreSQL | Neon | 42/42 · 69.0% | 42/42 · 59.5% |

See [manifest.csv](manifest.csv) for per-file SHA-256 digests, trial counts, `turn_timeouts`, `usage_reported_trials`, token totals, estimated `cost_usd`, median latency, and average tool calls.

## Estimated API Cost (Standard List Prices)

Using published Gemini 4 standard uncached API list prices (`gemini-4-hydrogen`: $1.50/1M input, $7.50/1M output; `gemini-4-neon`: $3.00/1M input, $15.00/1M output) over scored trials with reported `usage`:

| Model | Scored (with usage) | Input Tokens | Output Tokens | Estimated Cost (USD) | Avg Cost / Trial |
| --- | ---: | ---: | ---: | ---: | ---: |
| `gemini-4-hydrogen` | 986 (972) | 49,950,945 | 3,200,703 | **$98.93** | $0.1018 |
| `gemini-4-neon` | 833 (740) | 42,657,470 | 3,243,922 | **$176.63** | $0.2387 |

See [../cost-summary.md](../cost-summary.md) for the cross-family comparison against Codex models.
