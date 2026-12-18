# Antigravity (`agy acp`) traces for G2O-Bench (Gemini 4 Hydrogen & Neon, `medium`)

Redacted trial traces and efficiency metrics (`input_tokens`, `output_tokens`, `duration_ms`, `tool_calls`, `has_collateral`) for the **486-pair aligned G2O-Bench main split** (`1,458` planned trials/model at `3×`), extending PR #130 (`t1`) with:
- **Batch 1 (`t1` backfill)**: Hydrogen Exa (100), Neon Exa (100), Neon Hugging Face missing (41) = `241` trials.
- **Full `t2 + t3` (`2×`)**: Hydrogen (`972` trials) + Neon (`972` trials) = `1,944` trials across all 10 subsets.
- **Total newly published records**: `2,185` trials (`1,789` scored, `1,481` passed; `100,814,007` input tokens, `7,073,065` output tokens).

## Scoring & Alignment

- **Agent**: local Antigravity CLI (`agy 1.6.0 acp`), `thoughtLevel: "medium"`, `maxSteps: 20` (`25` on Neon SQL).
- **LitSearch (`arXiv`, `Hugging Face`)**: 100% deterministic Recall@5 using PR #124 title extraction (`answer.ts`).
- **SimpleQA & FRAMES (`Exa`)**: deterministic exact match first, unresolved answers judged by `moonshotai/kimi-k3.1-pro` (`reasoning_effort="high"`). Any trial hitting Exa free-tier `HTTP 429` is marked `service_error` and excluded regardless of parametric guess outcome (no survivorship bias).
- **WorkBench CRM (`Google Sheets`, `Paddle`)**: fixed `gsheetsCrm.snapshot()` (PR #129: skip blank rows left by `batch_clear_values` and classify non-fixture sequential IDs as created) and case-insensitive `status` check on Paddle.
- **MCPMark PostgreSQL (`Neon`)**: isolated ephemeral Neon branches forked from `g2o-mcpmark-claude/base` and restored before every trial (`14` aligned goals).

## Combined `3×` Results (`t1` from PR #130 + Batch 1, `t2 + t3` in this directory)

| Subset | MCP server | Gemini 4 Hydrogen (`3×`) | Gemini 4 Neon (`3×`) |
| --- | --- | :---: | :---: |
| **Overall** | **All servers** | **1,335/1,458 · 79.8%** | **1,069/1,458 · 81.6%** |
| LitSearch | arXiv | 160/180 · 63.8% | 75/180 · 70.7% |
| LitSearch | Hugging Face | 168/180 · 30.4% | 153/180 · 48.4% |
| WorkBench Issues | Linear WB | 149/150 · 91.3% | 140/150 · 89.3% |
| WorkBench Issues | Jira | 129/129 · 87.6% | 119/129 · 91.6% |
| WorkBench CRM | Google Sheets | 235/240 · 88.5% | 224/240 · 88.4% |
| WorkBench CRM | Paddle | 210/210 · 96.7% | 192/210 · 99.0% |
| WorkBench Calendar | Google Calendar | 27/27 · 66.7% | 25/27 · 80.0% |
| SimpleQA | Exa | 135/180 · 99.3% | 61/180 · 70.5% |
| FRAMES | Exa | 80/120 · 88.8% | 44/120 · 79.5% |
| MCPMark PostgreSQL | Neon | 42/42 · 69.0% | 36/42 · 69.4% |

See [manifest.csv](manifest.csv) for per-file SHA-256 digests, trial counts, token totals, median latency, and average tool calls.
