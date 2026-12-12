# G2O dataset v2

613 goals, 1152 goal x server tasks (main split: 547 goals, 1078 tasks).

| Family | Source | Split | Goals | Mutates state | Servers | Tasks |
|---|---|---|---|---|---|---|
| issues | WorkBench | main | 50 | 33 | github, jira, linear_wb | 150 |
| docs | MCPMark | main | 38 | 38 | notion | 38 |
| repo | MCPMark | main | 33 | 33 | github | 33 |
| databases | MCPMark | main | 31 | 31 | neon, supabase | 62 |
| databases | WorkBench | main | 80 | 72 | gsheets, neon, supabase | 240 |
| communication | WorkBench | main | 75 | 64 | gcalendar, gmail, gmail+gcalendar | 75 |
| finance | WorkBench | main | 80 | 72 | paddle, stripe | 160 |
| literature | LitSearch | main | 60 | 0 | arxiv, huggingface | 120 |
| literature | PubMedQA | extended | 50 | 0 | pubmed | 50 |
| web_search | SimpleQA | main | 60 | 0 | exa, tavily | 120 |
| web_search | FRAMES | main | 40 | 0 | exa, tavily | 80 |
| visual | g2o-authored | authored | 8 | 8 | drawio, excalidraw | 16 |
| cloud | g2o-authored | authored | 8 | 1 | cloudflare | 8 |

Per family (main split):

- issues: 50 goals, 150 tasks
- docs: 38 goals, 38 tasks
- repo: 33 goals, 33 tasks
- databases: 111 goals, 302 tasks
- communication: 75 goals, 75 tasks
- finance: 80 goals, 160 tasks
- literature: 60 goals, 120 tasks
- web_search: 100 goals, 200 tasks

Per server (all splits):

- arxiv: 60
- cloudflare: 8
- drawio: 8
- exa: 100
- excalidraw: 8
- gcalendar: 33
- github: 83
- gmail: 27
- gmail+gcalendar: 15
- gsheets: 80
- huggingface: 60
- jira: 50
- linear_wb: 50
- neon: 111
- notion: 38
- paddle: 80
- pubmed: 50
- stripe: 80
- supabase: 111
- tavily: 100

Not built yet (skipped): diagramgen/tasks.jsonl
