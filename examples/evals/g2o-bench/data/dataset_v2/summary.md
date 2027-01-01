# G2O dataset v2

383 goals, 486 goal x server tasks (main split: 383 goals, 486 tasks).

| Family | Source | Split | Goals | Mutates state | Servers | Tasks |
|---|---|---|---|---|---|---|
| issues | WorkBench | main | 50 | 33 | jira, linear_wb | 93 |
| databases | MCPMark | main | 14 | 14 | neon | 14 |
| databases | WorkBench | main | 80 | 72 | gsheets | 80 |
| communication | WorkBench | main | 9 | 9 | gcalendar | 9 |
| finance | WorkBench | main | 70 | 62 | paddle | 70 |
| literature | LitSearch | main | 60 | 0 | arxiv, huggingface | 120 |
| web_search | SimpleQA | main | 60 | 0 | exa | 60 |
| web_search | FRAMES | main | 40 | 0 | exa | 40 |

Per family (main split):

- issues: 50 goals, 93 tasks
- databases: 94 goals, 94 tasks
- communication: 9 goals, 9 tasks
- finance: 70 goals, 70 tasks
- literature: 60 goals, 120 tasks
- web_search: 100 goals, 100 tasks

Per server (all splits):

- arxiv: 60
- exa: 100
- gcalendar: 9
- gsheets: 80
- huggingface: 60
- jira: 43
- linear_wb: 50
- neon: 14
- paddle: 70
