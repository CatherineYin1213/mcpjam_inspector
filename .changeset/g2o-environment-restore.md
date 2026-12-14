---
"@mcpjam/inspector": patch
---

Evaluate and the G2O (local) swarm now restore G2O-Bench test data to its fixture around each use: Linear WB, Jira, GitHub WB, the WorkBench CRM (Neon, Supabase, Google Sheets, Stripe, Paddle), the WorkBench mailbox and calendar, the authored Cloudflare account and the MCPMark Notion templates. An Evaluate iteration on one of these servers waits its turn, starts from the fixture and puts it back afterwards, so several client and model combos can run the same write tasks. A swarm run holds the environment until it has reset it.
