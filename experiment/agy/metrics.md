# Gemini 4 Hydrogen and Neon: latency, interaction turns, tokens and cost in #146

Extracted from the published #146 trial files (`*/*/gemini-4-*.jsonl`, trials 1–3 for the backfilled cells and trials 2–3 elsewhere) and `trial1-metrics.jsonl` (trial 1 from #130). Each cell covers the trials counted in the #146 table: 1,372 for Hydrogen and 1,178 for Neon. Nothing was rerun.

Each cell shows median execution latency · mean tool calls per trial (interaction turns) · input / output tokens · estimated cost.

| Subset | MCP server | Hydrogen scored | Hydrogen median latency · mean tool calls · tokens in / out · cost | Neon scored | Neon median latency · mean tool calls · tokens in / out · cost |
|---|---|---:|---|---:|---|
| **Overall** | **All servers** | **1,372** | **42 s · 6.7 · 68.0M / 4.61M · $136.61** | **1,178** | **82 s · 7.6 · 54.1M / 4.26M · $226.18** |
| LitSearch | arXiv | 180 | 85 s · 11.0 · 9.1M / 0.67M · $18.60 | 180 | 180 s · 10.0 · 4.3M / 0.33M · $17.70 |
| LitSearch | Hugging Face | 180 | 57 s · 7.6 · 13.0M / 0.80M · $25.58 | 180 | 98 s · 8.4 · 12.2M / 0.83M · $49.20 |
| WorkBench Issues | Linear WB | 149 | 38 s · 8.3 · 6.5M / 0.41M · $12.82 | 143 | 60 s · 8.9 · 5.8M / 0.46M · $24.38 |
| WorkBench Issues | Jira | 129 | 56 s · 7.4 · 5.8M / 0.39M · $11.57 | 128 | 92 s · 8.2 · 4.8M / 0.45M · $20.98 |
| WorkBench CRM | Google Sheets | 240 | 41 s · 6.1 · 15.7M / 1.06M · $31.47 | 240 | 69 s · 5.6 · 15.0M / 1.16M · $62.46 |
| WorkBench CRM | Paddle | 210 | 41 s · 5.2 · 9.7M / 0.70M · $19.69 | 210 | 72 s · 5.1 · 9.0M / 0.68M · $37.24 |
| WorkBench Calendar | Google Calendar | 27 | 20 s · 4.0 · 0.8M / 0.05M · $1.52 | 27 | 32 s · 4.2 · 0.7M / 0.04M · $2.64 |
| SimpleQA | Exa | 135 | 8 s · 1.2 · 3.2M / 0.09M · $5.54 | 22 | 14 s · 1.2 · 0.5M / 0.02M · $1.71 |
| FRAMES | Exa | 80 | 11 s · 2.6 · 2.3M / 0.12M · $4.37 | 6 | 26 s · 1.7 · 0.1M / 0.01M · $0.59 |
| MCPMark PostgreSQL | Neon | 42 | 65 s · 14.9 · 2.0M / 0.33M · $5.44 | 42 | 111 s · 16.7 · 1.7M / 0.28M · $9.29 |

How to read it:
- **Interaction turns** are tool calls. Every trial is a single user message with `maxPersonaTurns: 0`.
- **Cost** uses the standard list prices from `README.md`: Hydrogen $1.50 per 1M input and $7.50 per 1M output, Neon $3.00 and $15.00. It covers scored trials that reported usage, 1,358 of 1,372 for Hydrogen and 1,085 of 1,178 for Neon. The tokens of trials that hit the local turn limit are missing. The tokens of rate-limited Exa trials are left out, because those trials are not scored.
- **Latency** for a timed-out trial is the turn limit, about 180 s. Neon's arXiv median of 180 s is that cutoff, not a finished-trial time. Hydrogen's 90th percentile is 107 s and Neon's is 180 s.
- **Not comparable with GPT yet.** Reruns on the 1,200 s turn will lengthen latency and add the missing tokens. The rerun scorer in `examples/evals/g2o-bench/gemini-146-rerun.md` should report the same four metrics so the two tables line up.
