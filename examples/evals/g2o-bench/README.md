# G2O-Bench dataset (Goal2Outcome)

Tasks for evaluating MCP agents by the **state they leave behind**, or by a
checked answer for read-only families, not by an LLM opinion of their reply.
Every task in the main split comes from a published benchmark, with its task text
and reference outcome unchanged. The work here is porting each benchmark's
environment onto real MCP servers that MCPJam can connect to.

**dataset_v2** covers all nine server families: 547 goals and 1,078 goal × server
tasks in the main split, plus 50 goals in `extended` and 16 in `authored`.

| Family | Source | Split | Goals | Tasks | Servers |
|---|---|---|---|---|---|
| Issues | WorkBench project management (fixed 50 of 80) | main | 50 | 150 | Linear, Jira, GitHub |
| Docs | MCPMark Notion | main | 38 | 38 | Notion |
| Repo | MCPMark GitHub | main | 33 | 33 | GitHub |
| Databases | MCPMark PostgreSQL | main | 31 | 62 | Neon, Supabase |
| Databases | WorkBench CRM | main | 80 | 240 | Neon, Supabase, Google Sheets |
| Communication | WorkBench email + calendar (fixed 75 of 250) | main | 75 | 75 | Gmail, Google Calendar |
| Finance | WorkBench CRM (same 80 goals as Databases) | main | 80 | 160 | Stripe, Paddle (sandboxes) |
| Literature | LitSearch | main | 60 | 120 | arXiv, Hugging Face |
| Literature | PubMedQA, retrieval setting | extended | 50 | 50 | PubMed |
| Web search | SimpleQA | main | 60 | 120 | Tavily, Exa |
| Web search | FRAMES | main | 40 | 80 | Tavily, Exa |
| Visual | g2o-authored | authored | 8 | 16 | Excalidraw, draw.io |
| Cloud | g2o-authored | authored | 8 | 8 | Cloudflare |

**dataset_v1** (121 goals, 221 tasks: the first three rows) is unchanged.
`data/dataset_v<N>/` holds the merged index: `goals.jsonl` has one row per goal
(with `servers` and `split` in v2), and `tasks.jsonl` has one row per goal × server.
`summary.md` has the per-server counts.

Splits: `main` is reused unchanged; `extended` adapts a published benchmark to a new
setting; `authored` was written by us (`benchmark: g2o-authored`) and is never mixed
into main-split numbers. A WorkBench multi-domain goal (email + calendar) runs on both
servers at once, so its task row has server `gmail+gcalendar`.

## Run a local Evaluate batch

Use Node from `mcpjam-inspector/.nvmrc` and install dependencies with `npm install --legacy-peer-deps` at the repository root. Install and sign in to your local harness. For Codex, install `@agentclientprotocol/codex-acp` and the Codex CLI. The arXiv example also needs `uvx` on `PATH`. Run `npm run eval:setup -w @mcpjam/inspector` for servers that need credentials.

Gemini 4 Carbon has not been run. Its setup, the 600 second turn limit, and the Neon project pin are in [carbon-run.md](carbon-run.md).

Run these commands from the repository root. The first two only inspect the plan. The third starts one real session using your signed-in client. Substitute a model your client offers.

```sh
npm run g2o:eval -w @mcpjam/inspector -- --list
npm run g2o:eval -w @mcpjam/inspector -- --suite web-search-exa --dataset FRAMES --trials 3 --dry-run
npm run g2o:eval -w @mcpjam/inspector -- --suite litsearch-arxiv --harness codex --model gpt-6.1-sol --limit 1
```

- Choose a suite marked `ready`. This indicates a CLI adapter exists. Verify the client, model and server locally. Each goal gets one fixed request per fresh session, with no simulated follow-up. Codex defaults to medium effort. Other harnesses keep their own defaults. Set `--effort` only if the adapter supports `reasoning_effort`.
- Use `--goal ID` repeatedly to select goals, or `--limit N` for the first N. The default runs every eligible goal once. Set `--trials 3` for three independent attempts each.
- LitSearch checks every reference title in the first five recommendations. PubMedQA checks PMID and decision. Web answers use exact matching. For unresolved literature or web answers, `--judge-model MODEL` invokes a separate local Codex judge at medium effort. Pin the same judge across clients. Unresolved cases stay pending without a judge. Service errors and pending reviews stay out of the pass rate.
- Reserve a dedicated WorkBench project before using `--allow-writes`. Configure `G2O_LINEAR_WB_API_KEY` in `~/.mcpjam/g2o.env` for Linear or set up the Atlassian credential for Jira. The CLI serializes trials, verifies the end state, and resets the fixture. The lock only covers this CLI on this machine. Coordinate across machines and other runners. Jira creation tasks are excluded because the server cannot fully undo them. Audit history may remain.
- Results default to `~/.mcpjam/g2o-evaluate/<timestamp>/`. Set `--out DIR` for a new directory outside the repository. Keep it private. `summary.json` contains the benchmark grades. Each attempt has a receipt and, when the client returned a turn, a trace with tool evidence. `runs/` contains native Evaluate records. Their tool checks alone cannot determine benchmark accuracy. Agent usage and optional judge usage are reported separately.
- Repeat the same plan with `--out DIR --resume` to skip scored and pending trials. Ctrl-C drains the active trial and reset. Check failed trials before retrying. An unconfirmed write reset requires inspecting the environment before a new batch. Exit codes are 0 for a completed evaluation (which may include wrong answers), 1 for interruption or infrastructure failure, and 2 for pending reviews.

## Sources

### WorkBench (MIT)

Olly Styles et al., *WorkBench: a Benchmark Dataset for Agents in a Realistic
Workplace Setting*, arXiv:2405.00823, https://github.com/olly-styles/WorkBench.

- Domain: project management. The upstream environment has 300 tasks, 15 people,
  4 lists (Backlog, In Progress, In Review, Completed) and 3 boards (Back end,
  Front end, Design). "Today" is 2023-11-30.
- 80 project-management queries come from 8 templates (`wb-pm-t01`..`t08`).
  WorkBench grades a query by the state its function calls produce, so we replay
  the reference calls on the initial state and store the expected **state diff**
  in `ground_truth`. 21 of the 80 queries are no-ops: the correct answer changes nothing.
- `scripts/make_subset50.py` selects 50 queries by a fixed rule (see
  `data/workbench/subset_50.md`). The rule drops queries that need people or rows
  missing from our port: the Linear Free plan holds 271 rows (ids 0–270).
  The subset keeps all 8 templates and includes 17 no-op and 7 create-task queries.

### MCPMark (Apache-2.0)

Zijian Wu et al., *MCPMark: A Benchmark for Stress-Testing Realistic and
Comprehensive MCP Use*, arXiv:2509.24002, https://github.com/eval-sys/mcpmark.

- We use 38 Notion tasks (10 easy + 28 standard) and 33 GitHub tasks (10 + 23).
  Every task changes state and comes with its own `verify.py`.
- `data/mcpmark/tasks.jsonl` is an index: the task text plus the path of each
  upstream task directory. Use MCPMark's own templates, repo snapshots and
  `verify.py`; we do not re-implement them.

## Environment port (WorkBench)

The same 271 rows are loaded into all three servers. Id maps are in `data/workbench/id_map_*.json`.

| WorkBench field | Linear | Jira (team-managed) | GitHub issues |
|---|---|---|---|
| task_name | title | summary | title |
| list_name | workflow state; Completed = Done | status Backlog / In Progress / In Review / Done | label `status:*`; Completed = closed |
| board | project | parent epic | label `board:*` |
| assigned_to_email | label `owner:<first>` + "Assignee: <email>" line | same | same |
| due_date | due date | duedate | "Due: YYYY-MM-DD" in the body |
| task_id | "WorkBench ID: <id>" line | same | same |
| key for row n | G2O-(n+5) | WB-(n+4) | #(n+1) |

The people are fictional, so ownership is a label rather than a real assignee.
Each run passes the agent the context "Today is Thursday, 2023-11-30." plus a
short description of this mapping.

## Scoring

`scripts/verify_workbench.py` compares a post-run snapshot with the fixture. The
snapshot maps each WorkBench id to `{task_name, owner|assigned_to_email,
list_name, due_date, board}`, and any extra key counts as a created issue.

- **pass**: every expected change is present AND no other row changed.
  Rows the agent should not touch are checked too; the script reports changes to
  them as `collateral`.
- No-op tasks pass only if nothing changes.
- An LLM judge's opinion of the reply is never the pass criterion. It can
  be reported alongside as a secondary signal.

```bash
python3 scripts/verify_workbench.py --task wb-pm-033 \
  --snapshot snapshot.json --id-map data/workbench/id_map_linear_wb.json
```

For MCPMark, run the task's upstream `verify.py` against the service after the agent finishes.

## Baseline protocol (proposed)

1. **Reset** the server to the fixture before every task, then run the task and
   take a snapshot. For WorkBench, restore changed issues and delete created ones.
   For MCPMark, use its own setup and teardown.
2. **Agent** = model × MCP client preset × server, run through MCPJam (Playground
   or Evaluate) with the context above and one attempt per run.
3. **Metrics**
   - pass@1 and pass^k (k = 3, all k runs pass)
   - collateral-change rate
   - no-op accuracy
   - tool calls, tokens, cost and latency from the MCPJam trace
4. **Breakdowns**: per template or difficulty, per server (the same WorkBench goal
   on Linear, Jira and GitHub), and per client preset.
5. **Suggested first grid**
   - Models: two or three, for example Haiku, Sonnet and GPT
   - Client presets: Claude and Cline
   - Tasks: the 150 WorkBench tasks plus the 71 MCPMark tasks
   - Upstream papers report their own baselines on their original environments.
     Our numbers are not directly comparable, because the backends differ.

### Trial run

`runs/linear_wb_trial5_haiku.json`: 5 WorkBench tasks on Linear, one per
template family, including a no-op. Model: Claude Haiku 5.5, MCPJam Playground,
Claude client preset. Result: 5/5 pass, no collateral changes. Each task took
24–31 s and 4–8 tool calls.

### Client preset matters (observed)

- **GitHub MCP**, with a preset that advertises MCP Apps UI (Claude): `issue_write`
  returns an interactive form and tells the agent to stop, so the write never
  happens. With the Cline preset, which does not advertise MCP Apps UI, the write goes through.
- **Atlassian MCP**, with the Cline preset: only `search` is exposed. With the
  Claude preset, the full tool set is exposed.

So the same goal can pass or fail because of the client alone. We treat this as
a reported axis, not noise.

## Status

- [x] Task data, scripts and fixed subset. The scripts regenerate `data/` from the upstream clones.
- [x] WorkBench rows loaded in Linear, Jira and GitHub test accounts, with field-level checks against the fixture (271/271 on each server).
- [x] Verifier, plus the 5-task trial on Linear.
- [x] Snapshot and reset adapters for Linear WB, in the local G2O swarm
      (`mcpjam-inspector/server/g2o-swarm/environments/linear-wb.ts`).
- [x] Local G2O swarm (Swarms → G2O (local)): simulated users, live runs, end-state
      grading, reset, four-axis session labels and an LLM judge alongside. Trial:
      `runs/linear_wb_g2o_local_trial5_deepseek.json` (4/5 pass; the failure is the
      no-op wb-pm-021, see the PR notes).
- [x] Jira WB adapter (Atlassian MCP v2, API token): trial
      `runs/jira_wb_g2o_local_trial5_deepseek.json`, 5/5 pass, judge agrees 5/5,
      reset clean.
- [ ] GitHub WB adapter: written, not yet run.
- [ ] MCPMark Notion and GitHub environments: templates, repo snapshots and verify.py wiring.
- [ ] Full baseline grid.
- [x] v2 task data for the other seven families. Every build script regenerates its `data/` folder byte-for-byte.
- [x] Seed and reset adapters for the v2 servers (`scripts/seed_env.py`), tested offline against fake APIs.
- [ ] v2 fixtures seeded into the test accounts (needs the write credentials listed under Seeding).
- [ ] Snapshot adapters for the v2 servers.
- [ ] v2 trial run per family.

## Families added in v2

### Databases: MCPMark PostgreSQL (Apache-2.0) + WorkBench CRM (MIT)

- **MCPMark:** 31 PostgreSQL tasks (10 easy, 21 standard) on five sample databases, plus security and vectors. `tasks/supabase` upstream is a symlink to `tasks/postgres`, so each task runs on Neon and Supabase. Supabase gets MCPMark's tool hint in `server_notes`, not in the task text.
  - Graded by the upstream `verify.py` over a direct Postgres connection (`POSTGRES_*` env vars).
  - Reset: `pg_restore` the category backup (`storage.mcpmark.ai/postgres/<db>.backup`). On Neon, reset the eval branch from a baseline branch.
  - Three tasks also need upstream `prepare_environment.py` first.
- **WorkBench CRM:** 80 tasks (8 templates, 8 no-ops) on a 200-row customers table. Loaded unchanged into `workbench_crm.customers` on Neon and Supabase, and into the "customers" tab of a "WorkBench CRM" spreadsheet in Google Sheets.
- Ground truth for the CRM tasks is the state diff from replaying WorkBench's reference calls, plus a collateral check.
- **Every database goal writes**, so these runs need writable Neon and Supabase URLs on a dedicated eval project. `eval-servers.json` connects both read-only.

### Communication: WorkBench email + calendar (MIT)

- **Source:** the email (90) and calendar (110) splits plus the 50 multi-domain tasks whose domains are exactly {email, calendar}, all from the top-level (v2) task files. That is 250 goals in 25 templates, 25 of them no-ops.
- **Ground truth:** replaying the reference calls on the 500-email, 300-event fixture gives one state diff per table. It matches WorkBench's own tool code on all 250 goals.
- **Subset:** `make_subset_comm.py` picks a fixed 75-goal subset, 3 per template, keeping no-op coverage. That subset is the one indexed.
- **Address mapping:** fictional `@atlas.com` addresses become plus addresses of the test account, so no mail leaves the mailbox. `data/workbench_comm/fixture.json` has the full field mapping.
- **Slack is excluded:** subjects, forwarding and deleting received mail have no Slack DM equivalent.

### Finance: WorkBench CRM (MIT)

- **Same goals as Databases:** these are the 80 CRM goals from the Databases family (`wb-crm-*` here, `wb-crmdb-*` there). Report them as one goal set used in two families, not as 160 separate goals.
- **Seeding:** the same 200 customers go into the Stripe and Paddle sandboxes. CRM fields live in Stripe `metadata` and Paddle `custom_data`, matched on `workbench_id`.
- **Mapping limits:**
  - Domain-less emails are stored as `<local>@<domain>.example`.
  - Paddle cannot delete customers, so a delete maps to archiving.

### Literature: LitSearch (ODC-By 1.0) + PubMedQA (MIT)

- **LitSearch:** 60 queries (15 per query set, single gold paper) on arXiv and Hugging Face. A goal passes if the gold paper is among the first 5 returned, matched by title (LitSearch recall@5).
- **PubMedQA:** 50 PQA-L test questions on PubMed, in a retrieval setting where the agent gets only the question. A goal passes if the answer cites the source PMID and gives the expert yes/no/maybe label. The retrieval setting is our adaptation, so this source is in `extended`.
- **Subsets:** both use a fixed hash rule (`scripts/_subset.py`). See each folder's `subset.md`.

### Web search: SimpleQA (MIT) + FRAMES (Apache-2.0)

- **Tasks:** 60 SimpleQA questions (6 per topic) and 40 FRAMES multi-hop questions with no time-sensitive wording, all run on Tavily and Exa.
- **Grading:** normalised exact match first, then the upstream grader prompt. This is an LLM fallback, as in the source benchmarks.

### Visual and Cloud: written by us (`split: authored`)

- **Search result:** no published benchmark ports to Excalidraw, draw.io or Cloudflare. We checked DiagramEval, AIOpsLab, ITBench, CloudEval-YAML and InfraBench; they are Kubernetes, YAML or LLM-extracted graphs.
- **Visual (8 goals):** each task gives the labels and arrows the diagram must contain, and a scene check grades them.
- **Cloud (8 goals):** each task runs against a free-plan account seeded from `cloudflare_fixture.json`, using Workers, KV and D1.
- **DiagramGen:** `scripts/build_diagramgen.py` converts DiagramGenBenchmark (CVPR 2025, Apache-2.0) graph tasks into scene checks. The dataset is gated on Hugging Face, so the converter has only been tested on a sample. It joins the index once someone downloads `DiagramGeneration.json`.

## Seeding the test accounts

`scripts/seed_env.py` makes each server's test account match its fixture. Run it once to
load the data, then with `--prune` after each goal to undo the agent's changes. It reads
the same private files as `npm run eval:setup` and never prints a credential.

```bash
python3 scripts/seed_env.py                          # dry run: what each server needs
python3 scripts/seed_env.py --apply                  # seed every server with credentials
python3 scripts/seed_env.py --apply --prune gmail    # reset one server after a goal
python3 scripts/seed_env.py --apply neon --category chinook   # before an MCPMark chinook task
```

| Server | What it loads | Needs, beyond `eval:setup` |
|---|---|---|
| Neon, Supabase | `workbench_crm.customers` (200 rows); `--category` restores one MCPMark database with `pg_restore --clean` | `NEON_DATABASE_URL` / `SUPABASE_DATABASE_URL` for a writable eval project; `psql` and `pg_restore` |
| Google Sheets | "WorkBench CRM" spreadsheet, tab "customers" | nothing |
| Google Calendar | 300 events on the primary calendar, tagged `workbench_id` | nothing; set the calendar's time zone to UTC |
| Gmail | 500 inbox messages, inserted with label `workbench` (nothing is sent) | the `gmail.modify` scope: added to `eval-setup.mjs`; the owner adds it under Data Access, then everyone runs `npm run eval:setup -- --only google` |
| Stripe | 200 customers with CRM metadata, 5 products | `STRIPE_AGENT_KEY` if it can write customers, else `STRIPE_SEED_KEY` (sandbox) |
| Paddle | 200 customers with `custom_data`, 5 products | `PADDLE_SEED_API_KEY` (sandbox key with write permissions) |
| Cloudflare | 3 KV namespaces, 1 D1 database, 5 Workers with bindings and crons | `CLOUDFLARE_SEED_API_TOKEN` (Workers Scripts, Workers KV Storage, D1: Edit) |

`--prune` removes what an agent added. On Gmail it trashes unlabelled mail, on Calendar it deletes
untagged 2023–2024 events, and on Stripe and Paddle it deletes or archives customers without a
`workbench_id`. Gmail and Calendar refuse to prune more than 50 objects, so a personal account
cannot be wiped by mistake. Linear, Jira and GitHub were seeded for v1. Literature, web search,
Excalidraw and draw.io need no data. `python3 -m unittest discover -s scripts/tests` runs the
offline tests.

## Regenerate

```bash
WB=<clone of olly-styles/WorkBench>; MM=<clone of eval-sys/mcpmark>
python3 scripts/build_workbench.py --workbench $WB && python3 scripts/make_subset50.py
python3 scripts/build_mcpmark.py --mcpmark $MM
python3 scripts/build_mcpmark_postgres.py --mcpmark $MM
python3 scripts/build_workbench_crm_db.py --workbench $WB
python3 scripts/build_workbench_crm.py --workbench $WB
python3 scripts/build_workbench_comm.py --workbench $WB && python3 scripts/make_subset_comm.py
python3 scripts/build_litsearch.py --litsearch <litsearch_full.jsonl> --titles <litsearch_title_map.json>
python3 scripts/build_pubmedqa.py --pubmedqa <clone of pubmedqa/pubmedqa>
python3 scripts/build_simpleqa.py --simpleqa <simple_qa_test_set.csv>
python3 scripts/build_frames.py --frames <frames_test_set.csv>
python3 scripts/build_diagramgen.py --diagramgen <DiagramGeneration.json>   # optional, gated
python3 scripts/build_g2o_authored.py
python3 scripts/build_index.py
```

LitSearch and FRAMES were built from GitHub copies, because Hugging Face was not
reachable from the build machine. Spot rows match the Hub viewer. Rebuild both
from the Hub copies before release. The SimpleQA copy is checked against the
official file's SHA-256 (see each `subset.md`).

See `NOTICE.md` for licenses. To add another server family, follow `ADDING_A_SOURCE.md`.
