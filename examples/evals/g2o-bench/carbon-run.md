# Gemini 4 Carbon run setup

Gemini 4 Carbon (`gemini-4-carbon` on local Antigravity) has not been run. Gemini 4 Hydrogen and Gemini 4 Neon already ran. Carbon is more intensive than those two. Their Antigravity turn limit is 180 seconds (`ANTIGRAVITY_TURN_TIMEOUT_MS`). The published Neon SQL note also used a 240 second deadline. Under that budget, MCPMark PostgreSQL trials were cut off: Trial 1 spent 236 of 437 calls outside `run_sql`, and 9 of 14 later misses hit the step cap. Carbon uses a 600 second turn (`CARBON_TURN_TIMEOUT_MS`) so the same PostgreSQL goals are not truncated the same way. Hydrogen and Neon stay at 180 seconds.

This file is the setup for a new 3-trial Carbon run. It does not start that run, and it does not add a column to the frozen Codex / Hydrogen / Neon sheet.

## What went wrong on the finished models

`verify.py` grades one database: `NEON_DATABASE_URL`, after `pg_restore` of that task's category into it. On this machine that is project `g2o-eval` (`gentle-tooth-76832556`), database `neondb`, branch `br-quiet-truth-beub5318`, host prefix `ep-winter-credit-beug0zhz`.

Hydrogen and Neon were given an unscoped `https://mcp.neon.tech/mcp`. That connection can see every project on the API key, including `g2o-mcpmark-claude` (`delicate-forest-72133450`), whose databases are named `chinook`, `dvdrental`, `sports`, and `lego`. `run_sql` then requires `project_id`. The model lists projects and branches, writes the lookalike database, and the grader still checks `g2o-eval`. Hydrogen Trial 1 of `create_payment_index` created `idx_payment_customer_id` on the other project and was scored as a fail. Saved tool results were clipped at 400 characters, so a later audit could not always see which database the SQL hit.

GPT's Neon server exposed only `run_sql` and `run_sql_transaction` on the graded database (140/168, 83.3%).

## Harness

The code now does three things for this model only:

- The Antigravity turn deadline for `gemini-4-carbon` is 600 seconds. Hydrogen and Neon remain 180 seconds.
- Carbon tool results stored on the session are kept up to 16,000 characters, including project id, branch id, and database name. Arguments were already stored in full.
- MCPMark Neon refuses to start until `NEON_PROJECT_ID` is the project that owns `NEON_DATABASE_URL`. The agent URL is `https://mcp.neon.tech/mcp?projectId=<NEON_PROJECT_ID>`.

Run settings: harness `antigravity`, model `gemini-4-carbon`, `thoughtLevel: medium`, `maxPersonaTurns: 0`, `maxAgentSteps: 20` on every suite except MCPMark PostgreSQL, where Carbon uses `40` (the runner ceiling). Hydrogen and Neon used 20, and 25 on Neon SQL, and still hit that wall. `batchSize: 2`. One new run tag. Directories `t1`, `t2`, and `t3`. A later trial must not replace a row keyed only by `goalId`.

`~/.mcpjam/eval.env` on the machine that will run Carbon needs `NEON_PROJECT_ID=gentle-tooth-76832556` when that is the project behind `NEON_DATABASE_URL`. Do not point the agent at `g2o-mcpmark-claude`.

## Scored set

Three trials per goal. Planned counts: arXiv 180, Hugging Face 180, Linear 150, Jira 129 (drop the 7 create tasks), Sheets 240, Paddle 210 (`wb-crm-021`–`030` stay out of the headline), Calendar 27 (9 goals), SimpleQA 180, FRAMES 120, Neon 42 (14 goals on employees, dvdrental, and chinook). Total 1,458.

State checks grade Jira, Linear, Sheets, Paddle, Calendar, and Neon. SimpleQA and FRAMES are judged from the saved answer. LitSearch uses the repaired title match. For the Astra-aligned rate, leave Exa or Linear HTTP 429, OAuth errors, and confirmation-form errors out of the denominator and list them beside the cell. List local turn timeouts beside the cell as well. A timeout is not a pass. A suite that never pinged stays blank.

## Ping before any trial

Stop on the first failure. Do not open the 1,458 until all of these pass. Each ping writes a full session record.

1. One Antigravity turn with no MCP tools. The session is `gemini-4-carbon` at medium and does not stop on a login prompt.
2. Neon: `run_sql` of `select current_database()` with no `project_id` argument returns `neondb`. `list_projects` is absent. Restore the `chinook` backup into `NEON_DATABASE_URL`, run one easy Chinook goal, and confirm the SQL trace and the verifier name the same host prefix and database.
3. Google: `eval:setup --only google --no-login` for the eval account, then one Sheets read and one Calendar read.
4. Exa: `EXA_API_KEY` is set. One SimpleQA search returns a page.
5. One Jira read and one Linear read on a cloud id the token can access. The ping does not create issues.
6. One Paddle read inside the 210.
7. One MCPMark goal that previously died around 180 seconds. It must finish or fail for a task reason. The process limit for Carbon is 600 seconds.
8. At least 2,500 MiB free. This run holds the D1 env lock for the wave.

## What each trial file contains

One JSON record per goal id and trial number:

- Run tag, suite, goal id, trial, model, thought level, start, end, end reason.
- Every tool call: name, arguments, ok, duration, and the result body (up to the Carbon preview limit). Redact tokens, passwords, and connection strings. Keep project id, branch id, database name, and endpoint host.
- The assistant answer.
- Verifier target: database name, host prefix, `statePass`, and verifier stderr.
- Token usage, or `null` when the turn did not report it.

## Three trials

Finish the ping. Run Trial 1 to completion, then Trial 2, then Trial 3. Reset Neon, Sheets, Jira, Calendar, and Paddle before every trial. One lane does not queue another lane's write suites. After each suite, read twenty failures. A Neon trace whose project id is not `NEON_PROJECT_ID` is a setup failure: stop, fix the URL, and rerun those goals under a new trial tag.

Stop when `list_projects` is still on the Neon tool list, a SQL trace names another project, Google or Exa ping fails, the Carbon turn cap is still 180 seconds, free disk is under 2,500 MiB, or Trial 2 would replace Trial 1.
