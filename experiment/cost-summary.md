# G2O-Bench Efficiency & Estimated API Cost Summary

This file provides a unified estimated API cost breakdown across published G2O-Bench runs in `experiment/codex/`, `experiment/agy/`, and `examples/evals/g2o-bench/runs/` (Swarm cases).

## Standard API List Prices (USD per 1M tokens)

Local CLI runs (`codex`, `agy`) execute on subscription auth and do not emit dollar invoices. Estimated API costs below use standard published API list prices:

| Model | Input (/1M) | Cached Input (/1M) | Output (/1M) |
| --- | ---: | ---: | ---: |
| `gpt-6-luna` | $0.10 | $0.01 | $0.50 |
| `gpt-6.1-terra` | $1.00 | $0.05 | $5.00 |
| `gpt-6.1-sol` | $2.00 | $0.10 | $10.00 |
| `gpt-6.2-sol` | $2.00 | $0.10 | $10.00 |
| `gpt-6-astra` | $8.00 | $0.40 | $40.00 |
| `gpt-6.2-astra` | $8.00 | $0.40 | $40.00 |
| `gpt-6.3-astra` | $8.00 | $0.40 | $40.00 |
| `gemini-4-hydrogen` | $1.50 | $0.075 | $7.50 |
| `gemini-helium` | $1.50 | $0.075 | $7.50 |
| `gemini-4-neon` | $3.00 | $0.15 | $15.00 |

> **Comparability note**: `experiment/codex/` traces for `gpt-6-luna`, `gpt-6.1-terra`, `gpt-6.1-sol`, and `gpt-6-astra` split `cachedReadTokens` from uncached `inputTokens`, whereas `gpt-6.3-astra`, `experiment/agy/`, and Swarm runs report total `inputTokens` and `outputTokens` without a cache-read split. For cross-family comparisons, use the **Standard Cost (uncached list price)** column (`(total_input * P_in + output * P_out) / 1e6`). Cache-aware cost is reported alongside where available.

---

## 1. Local Evaluate (486 Goal–Server Pairs × 3 Trials)

| Harness | Model | Scored / Planned | Usage Coverage | Write-Task Collateral Rate | Total Input Tokens | Output Tokens | Median Latency | Avg Tool Calls | Standard Cost (USD) | Avg Cost / Trial | Cache-Aware Cost (USD) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Codex | `gpt-6-luna` | 1,261 / 1,458 | 1,261 (100%) | 94/798 (11.78%) | 68,773,564 | 311,276 | 14.8 s | 2.31 | **$7.03** | $0.0056 | $2.00 |
| Codex | `gpt-6.1-terra` | 1,262 / 1,458 | 1,262 (100%) | 11/798 (1.38%) | 84,008,051 | 360,828 | 18.0 s | 2.73 | **$85.81** | $0.0680 | $18.89 |
| Codex | `gpt-6.1-sol` | 1,262 / 1,458 | 1,262 (100%) | 27/798 (3.38%) | 135,689,831 | 478,412 | 22.1 s | 3.61 | **$276.16** | $0.2188 | $54.54 |
| Codex | `gpt-6-astra` | 1,261 / 1,458 | 1,261 (100%) | 22/798 (2.76%) | 112,153,365 | 403,012 | 22.4 s | 3.21 | **$913.35** | $0.7243 | $181.80 |
| Codex | `gpt-6.2-sol` | 1,458 / 1,458 | 1,453 (99.7%) | 12/756 (1.59%) | 196,130,032 | 1,027,074 | 26.9 s | 5.22 | **$402.53** | $0.2770 | — |
| Codex | `gpt-6.2-astra` | 1,458 / 1,458 | 1,452 (99.6%) | 6/756 (0.79%) | 125,496,983 | 658,187 | 22.4 s | 3.27 | **$1,030.30** | $0.7096 | — |
| Codex | `gpt-6.3-astra` | 1,406 / 1,458 | 1,406 (100%) | 5/791 (0.63%) | 129,945,781 | 866,611 | 33.3 s | 4.93 | **$1,074.23** | $0.7640 | — |
| Antigravity | `gemini-helium` | 1,458 / 1,458 | 1,458 (100%) | 21/756 (2.78%) | 76,613,149 | 4,903,343 | 28.1 s | 7.40 | **$151.69** | $0.1040 | — |
| Antigravity | `gemini-4-hydrogen` | 986 / 1,458 | 972 (98.6%) | 20/531 (3.77%) | 49,950,945 | 3,200,703 | 33.9 s | 6.47 | **$98.93** | $0.1018 | — |
| Antigravity | `gemini-4-neon` | 833 / 1,458 | 740 (88.8%) | 20/524 (3.82%) | 42,657,470 | 3,243,922 | 71.8 s | 7.63 | **$176.63** | $0.2387 | — |

*Notes*:
- **Write-Task Collateral Rate** is the proportion of scored write-task trials (WorkBench + MCPMark) with `collateral_count > 0` (or `has_collateral == true`).
- Antigravity `Avg Cost / Trial` divides by scored trials with reported `usage` (`972` for Hydrogen, `740` for Neon). Per-server latency and tool calls are in [experiment/agy/manifest.csv](agy/manifest.csv).

---

## 2. G2O Swarm Cases (50 Goals per Suite, Agent-Side Usage)

| Suite | Harness | Model | Pass (50 goals) | Collateral | Total Input Tokens | Output Tokens | p50 Latency | Standard Cost (USD) | Avg Cost / Session |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Linear WB | Codex | `gpt-6-luna` | 28/50 (56%) | 7/50 (14%) | 6,485,628 | 19,957 | 24 s | **$0.66** | $0.0132 |
| Linear WB | Codex | `gpt-6.1-terra` | 47/50 (94%) | 3/50 (6%) | 4,863,918 | 16,765 | 19 s | **$4.95** | $0.0990 |
| Linear WB | Codex | `gpt-6.1-sol` | 43/50 (86%) | 7/50 (14%) | 4,389,431 | 18,462 | 29 s | **$8.96** | $0.1793 |
| Linear WB | Codex | `gpt-6.3-astra` | 47/50 (94%) | 3/50 (6%) | 3,363,566 | 20,823 | 28 s | **$27.74** | $0.5548 |
| Linear WB | Antigravity | `gemini-4-hydrogen` | 46/50 (92%) | 4/50 (8%) | 1,747,771 | 126,113 | 26 s | **$3.57** | $0.0714 |
| Linear WB | Antigravity | `gemini-4-neon` | 45/50 (90%) | 5/50 (10%) | 1,914,877 | 157,046 | 45 s | **$8.10** | $0.1620 |
| Jira WB | Codex | `gpt-6-luna` | 23/50 (46%) | 0/50 (0%) | 5,218,057 | 16,038 | 18 s | **$0.53** | $0.0106 |
| Jira WB | Codex | `gpt-6.1-terra` | 49/50 (98%) | 1/50 (2%) | 7,098,635 | 20,859 | 21 s | **$7.20** | $0.1441 |
| Jira WB | Codex | `gpt-6.1-sol` | 47/50 (94%) | 3/50 (6%) | 8,064,358 | 23,255 | 32 s | **$16.36** | $0.3272 |
| Jira WB | Codex | `gpt-6.3-astra` | 49/50 (98%) | 1/50 (2%) | 4,617,846 | 25,821 | 35 s | **$37.98** | $0.7595 |
| Jira WB | Antigravity | `gemini-4-hydrogen` | 48/50 (96%) | 2/50 (4%) | 2,403,420 | 152,809 | 33 s | **$4.75** | $0.0950 |
| Jira WB | Antigravity | `gemini-4-neon` | 48/50 (96%) | 2/50 (4%) | 2,079,233 | 174,490 | 57 s | **$8.86** | $0.1771 |
