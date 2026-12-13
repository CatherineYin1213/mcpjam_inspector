# Adding a server family to G2O-Bench

Use this guide to add tasks for a new MCP server family, such as email, calendar,
CRM, databases, file storage or chat. The rule is **reuse before you write**:

1. Find a published, accepted benchmark that covers the family and reuse its tasks as they are.
2. If none fits, **extend** an existing benchmark: port its environment, or add
   tasks derived from its templates. Keep the derived tasks labelled and in their own split.
3. Write tasks from scratch only as a last resort. If you do, keep them out of
   the main split and say so in the PR.

## 1. Find related work

Search for the family's domain plus "agent benchmark", "tool use" or "MCP"
(arXiv, ACL Anthology, Papers with Code, GitHub). Check these first:

| Benchmark | Families it already covers | Notes |
|---|---|---|
| WorkBench (Styles et al. 2024, MIT) | project management, **email, calendar, CRM, analytics** | The domains we have not used yet ship in the same repo (`data/processed/*.csv`, `tasks_and_outcomes/`). Port them the same way as `scripts/build_workbench.py`. |
| MCPMark (Wu et al. 2025, Apache-2.0) | Notion, GitHub, **filesystem, PostgreSQL, Playwright, Supabase, InsForge** | Every task changes state and ships a `verify.py`. Add the service to `--services` in `scripts/build_mcpmark.py`. |
| Others to check | τ-bench, AppWorld, TheAgentCompany, MCP-Universe, ToolSandbox, … | Check each one's license and whether it grades by end state before you use it. |

A source qualifies if it meets **all** of the following:

- **Accepted.** It is peer-reviewed, or a widely cited preprint with a public repo.
- **Licensed.** The license allows redistribution (MIT, Apache-2.0 or CC-BY). Record it in `NOTICE.md`.
- **Gradable by outcome.** It has a verifier, an expected end state, or reference
  calls you can replay into an end state. Tasks graded only by the reply text do not qualify.
- **State-changing.** Most tasks change state. Read-only and no-op tasks are fine
  as a minority, and no-op tasks are useful negatives.
- **Portable.** Its environment can be loaded into a real MCP server that MCPJam
  can connect to on a free or test account.

Write down which candidates you checked and why you dropped them. The PR needs this list.

## 2. Reuse or extend

| Situation | What to do | `source` fields |
|---|---|---|
| Benchmark already targets a real service with MCP | Index it; use its own setup and verifier (as with MCPMark) | `benchmark`, `license`, upstream path |
| Benchmark has a simulated environment (as WorkBench does) | Port the initial state into the real server, keep task text and reference outcomes unchanged, convert reference calls to an expected state diff | `benchmark`, `license`, `split`, `row`, `template_id` |
| Benchmark is close but misses a capability | Add tasks derived from its templates, using new entities from the same fixture. Label them and keep them in a separate split | add `derived_from: <template_id>` and `split: extended` |
| Nothing exists | Write the tasks, but keep them out of `dataset_v1` and flag it in the PR | `benchmark: g2o-authored` |

Never edit the upstream task text or reference outcome. If the port forces a
change, such as an id format or a fictional person mapped to a label, put the
change in the server mapping and the context string, not in the task.

## 3. Port the environment

1. **Fixture.** Write `data/<source>/fixture.json` with the upstream initial
   state as-is, plus `today` and the people or entities it uses.
2. **Mapping.** For every field, write down the server's native field or a
   convention, as in the README table: label `owner:<first>`, a "<Source> ID: <id>"
   line, `status:*` labels. Use native fields where the server has them.
3. **Load.** Load the fixture into a dedicated test workspace, project or repo,
   never a personal one. Record `id_map_<server>.json` with the keys and any rows
   the plan could not hold. Then check every row against the fixture field by field.
4. **Context.** Give the agent the date and the mapping in one short string, and
   reuse that same string on every server.
5. **Subset.** If you need fewer tasks or rows, choose them with a fixed rule in a
   script, such as `scripts/make_subset50.py`, and document the rule. Do not hand-pick.

## 4. Task schema (one JSON line per task)

`goal_id`, `source{benchmark, license, …}`, `family`, `type`
(`mutate` | `negative_noop` | `read`), `mutates`, `turns`, `context`,
`initial_state`, `reset`, `ground_truth{kind: state_diff, changed, created,
deleted}` or `verifier{kind: external_script, path}`, `expected_outcome`.
Copy the field names from `data/workbench/tasks.jsonl`. Then add the source to
`scripts/build_index.py` (`SERVERS`) so it appears in `dataset_v1`.

## 5. Verify and trial

- Grade by **end state** plus a **collateral check**: nothing outside the expected
  diff may change. Reuse `scripts/verify_workbench.py` or the upstream verifier.
  An LLM judge can be reported alongside, but never as the pass criterion.
- Write a snapshot adapter (list the server's objects and map them back to fixture
  ids) and a reset adapter (restore changed objects and delete created ones).
- Run a trial of about 5 tasks, one per template, including a no-op: reset → run →
  verify → reset. Save it under `runs/`.
- Test at least two MCPJam client presets. The same server can expose different
  tools depending on the client's capabilities (see the README's
  client-preset notes), so record which preset you used.

## 6. Run it in the local G2O swarm

The G2O (local) tab under Swarms runs any **suite**, meaning one dataset on one environment
(for example WorkBench on Linear WB). The code is in
`mcpjam-inspector/server/g2o-swarm/`. The runner only uses the `Suite`
interface in `suite.ts`, so a new source needs an adapter and no runner changes.

| You are adding | Write | Register |
|---|---|---|
| A new server port of WorkBench (as with Jira WB) | `environments/<server>-wb.ts`, implementing `WorkbenchBackend` (`environments/workbench-backend.ts`): `snapshot`, `restore`, `discard`, `writtenKeys`, `mappingText`, `readiness` | `makeWorkbenchSuite(<backend>)` in `suites.ts` |
| A new dataset | `datasets/<source>.ts` (load tasks, group labels, wave planning) and `datasets/<source>-suite.ts` returning a `Suite` | the suite in `suites.ts` |

What each piece decides:

- **Opening message** (`Suite.openingMessage`). The simulated user's first
  message. WorkBench sends the context and the mapping, then the upstream request
  verbatim. A multi-turn source can play scripted turns. A τ-bench-style source
  gives the persona its user instructions instead of a fixed message.
- **Groups** (`Suite.group`). The fixed goal labels in the Session flow, usually the
  upstream template or difficulty level. They are not clustered.
- **Waves** (`Suite.planWaves`). Which tasks can share the environment at the same
  time without touching the same objects. Use one task per wave if you are unsure.
- **Grading** (`SuiteSession.verifyWave`). End state plus a collateral check, with
  each change attributed to the session whose write calls named that object.
- **Reset** (`SuiteSession.reset`). Puts the environment back after every wave. If
  the server cannot delete, hide created objects from later snapshots (Jira WB
  labels them `g2o-discarded`) and return their keys, so the report lists them
  for deletion by hand.
- **Credential.** Use the developer's local MCP credential: start the inspector
  with `MCPJAM_LOCAL_SECRETS=1` and run `node scripts/local-oauth.mjs login --url <server MCP url>`
  once. `readiness()` should say exactly what is missing.

Runs are saved to `~/.mcpjam/g2o-swarm/runs/` with their suite id.

## 7. PR checklist

- [ ] Candidates checked, which one you chose, and why (in the PR description).
- [ ] License recorded in `NOTICE.md`; upstream text and outcomes unchanged.
- [ ] Build scripts regenerate `data/` from an upstream clone (`--<source> <path>`, no hard-coded paths).
- [ ] Mapping table, id map, row caps and context string documented in the README.
- [ ] Every loaded row checked against the fixture.
- [ ] Trial run in `runs/`, with the client preset noted.
- [ ] Suite registered in `server/g2o-swarm/suites.ts`, and a 5-task trial passes reset → run → verify → reset in the G2O (local) tab.
- [ ] Derived or authored tasks labelled and kept out of the main split.
- [ ] No credentials or personal account data in the repo; test accounts only.
