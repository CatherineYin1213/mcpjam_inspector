# G2O-Bench dataset v1 (Goal2Outcome)

Tasks for evaluating MCP agents by the **state they leave behind**, not by their
reply. Every task comes from a published benchmark. We wrote no tasks of our own
and did not change any task text or reference outcome. The only work here is
porting each benchmark's environment onto real MCP servers that MCPJam can connect to.

| | Goals | Goal × server tasks | Servers |
|---|---|---|---|
| WorkBench, project-management split | 50 (fixed subset of 80) | 150 | Linear, Jira, GitHub |
| MCPMark, Notion + GitHub | 71 | 71 | Notion, GitHub |
| **Total** | **121** | **221** | |

`data/dataset_v1/` is the merged index: `goals.jsonl` has one row per goal and
`tasks.jsonl` has one row per goal × server.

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
- [ ] Jira WB adapter: written, not yet run.
- [ ] MCPMark Notion and GitHub environments: templates, repo snapshots and verify.py wiring.
- [ ] Full baseline grid.

## Regenerate

```bash
python3 scripts/build_workbench.py --workbench <clone of olly-styles/WorkBench>
python3 scripts/make_subset50.py
python3 scripts/build_mcpmark.py --mcpmark <clone of eval-sys/mcpmark>
python3 scripts/build_index.py
```

See `NOTICE.md` for licenses. To add another server family, follow `ADDING_A_SOURCE.md`.
