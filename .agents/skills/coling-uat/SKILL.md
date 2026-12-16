---
name: coling-uat
description: >-
  Run or extend acceptance tests for the Inspector COLING demo. Use for UAT,
  exploratory testing, PR regression checks and reproducible bug reports across
  Connect, Playground, Evaluate and Swarms, including preloaded MCP_CONFIG_DATA,
  local evals, G2O reports and opt-in local ACP CLI runs.
---

# COLING demo UAT

Start with the user's goal or the PR's acceptance criteria. Check the target
branch and record the commit and any local changes. For a request to run a
specific test, respect that scope. For a general UAT request, run the baseline
and explore additional scenarios in the running app even if the suite passes.
Choose and execute the next safe local check without waiting for the user to
supply a test case. Ask only when a missing decision changes the verdict or
an action needs authorization. Continue unrelated checks while waiting.

## Run the local baseline

From the repo root use the Node version in `mcpjam-inspector/.nvmrc`. On a fresh
checkout run `npm install --legacy-peer-deps` and, if Chromium is missing,
`npx playwright install --only-shell chromium`. Clear inherited live flags for
a deterministic run.

```bash
env -u MCPJAM_E2E_COPILOT -u MCPJAM_E2E_CLAUDE_CODE -u MCPJAM_UAT_LIVE_ACP \
  npm run test:e2e:coling-uat -w @mcpjam/inspector
```

Append `-- e2e/coling-uat-evaluate.spec.ts` to focus on Evaluate, for example.
Check which cases ran and which were skipped. Inspect failures in
`mcpjam-inspector/test-results/**/error-context.md` and the HTML report.
Save relevant evidence privately before rerunning Playwright, which replaces
previous results.

```bash
npx playwright show-report mcpjam-inspector/playwright-report/coling-uat
```

The default specs exercise signed-out flows. Evaluate seeds a completed
`leval_*` run to test report rendering. Swarms runs the flow pipeline over
synthetic sessions with deterministic model replies. Report these separately
from live execution.

## Explore from a user goal

1. Read the relevant diff, acceptance criteria and existing specs. Pick the
   highest-impact uncovered transition. For a demo-wide check, follow a user
   from connecting a server to using its tools and reviewing results. Include
   Swarms as a separate report workflow. Record the starting state, action,
   expected result and how to observe it before each attempt.
2. Drive the visible UI in an isolated browser context. Reuse the setup in
   `mcpjam-inspector/e2e/coling-uat-*.spec.ts` and the helpers in
   `mcpjam-inspector/e2e/fixtures/coling-uat-harness.ts`. The suite shuts down
   its app after each spec. For a separate probe, import the helpers and
   Playwright with `node --import tsx --input-type=module` from the repo root.
   For MCP scenarios call `startFixtureMcpServer()`, pass its URL via
   `MCP_CONFIG_DATA` to `startColingUatApp()`, then open
   `app.accessUrl("/servers")`. Sidebar items are buttons.
3. Vary one condition at a time. Choose a failure and recovery, permission
   denial, reload, repeated submission or concurrent action when it could
   change the outcome. Follow unexpected state into the next screen. Compare
   the UI with an independent observation for the same server, session or run.
   For example, if a server fails, check whether a healthy server's tools
   still appear in Playground. Reconnect and look for stale or duplicate
   tools. Treat an unknown expectation as an open question.
4. On a mismatch, preserve evidence, reduce to the shortest reproducer and
   retry in a fresh context when safe. Distinguish a product failure from a
   faulty assertion, unavailable dependency or missing login. Continue
   independent checks. Stop when the requested outcomes and material risks
   are covered, the agreed budget is reached or further steps are blocked.
5. Before teardown, capture the failing screen with `page.screenshot()` when
   useful. Mask sensitive locators and keep the file outside the repo. Close
   the browser and call `app.stop()` and `fixture.stop()` in `finally`. Remove
   only temporary data created for this run. Keep access URLs, credentials,
   raw headers and unredacted traces private.

### Choose observations that can disprove success

| Surface | Example probe and evidence |
| --- | --- |
| Connect | Load healthy and unreachable servers together. Compare connection state with `/api/mcp/servers` after reload. Check a synthetic header reaches only its intended fixture and stays out of logs. Expand `builtin-demo-servers-toggle` if collapsed. |
| Playground | Dismiss optional browser access with `Not now`. Check tools belong to the chosen server. Open Settings → Appearance, click the Pixel label, check the radio, then verify `html[data-theme-preset="pixel"]` back in Playground. For live calls, match the named pane and Trace Replay to new entries in `fixture.toolCalls` with the expected arguments and check the visible reply. Compare focused send with broadcast and inspect `Ready`, `Stop` and discovery logs in context. |
| Evaluate | Create a uniquely named suite, reopen `Suites` from `Overview` and match the ID in `LOCAL_EVALS_DIR/suites.json`. Compare the scorecard and case failures with `GET /api/mcp/local-evals/runs/:id`. Distinguish tool errors from CLI authentication errors. An error percentage can look like a pass rate. |
| Swarms | Try an empty Codex model, then restore it. Open the seeded run and drill into a `Session flow` group. Match session IDs, sentiment and verified end states against the run and its flow report in `G2O_SWARM_RUNS_DIR`. Positive feedback can accompany a failed task. |

Use temporary files for any `MCPJAM_LOCAL_SECRETS_FILE` fixture with
`MCPJAM_LOCAL_SECRETS=1`. Use only supported routes and local test data.
Keep shared G2O accounts out of default exploration. The app isolates local
evals and swarm runs, but Playground saves agent sessions in the user's home
directory. Use a temporary home and a test-only PATH for simulated CLIs.
Label these runs as simulated even when they exercise a live test entry point.

## Opt into live ACP only when requested

Check the selected CLI is installed and signed in. Choose one command in a
clean shell. These runs can spend model credits and start agents with automatic
tool approvals. Limit the task to the authorized local fixture. Record missing
prerequisites as blocked and continue local checks.

```bash
# GitHub Copilot CLI (copilot)
MCPJAM_E2E_COPILOT=1 MCPJAM_UAT_LIVE_ACP=1 npm run test:e2e:coling-uat -w @mcpjam/inspector

# Claude Code (claude-agent-acp)
MCPJAM_E2E_CLAUDE_CODE=1 MCPJAM_UAT_LIVE_ACP=1 npm run test:e2e:coling-uat -w @mcpjam/inspector
```

The CLI flag enables Playground. `MCPJAM_UAT_LIVE_ACP=1` enables Evaluate,
which defaults to Claude Code unless the Copilot flag is set. Check installation
through `GET /api/mcp/local-evals/hosts`. Installation alone cannot prove login.
For a multi-pane comparison check the active send target before pressing
Enter. Toggle `Send to all selected clients` before sending a broadcast.

## Return an acceptance report

Lead with whether the requested workflow succeeded and what remains unverified.
Include commit, environment and commands. Give one row per scenario with
the workflow, automated or exploratory origin, fixture or live mode, outcome
(passed, failed, blocked or skipped) and evidence. A successful retry leaves
the original failure in the report.

For each defect provide the user impact, preconditions, minimal steps,
expected and actual results, reproduction
count, and a sanitized screenshot or trace reference plus corroborating
evidence. State when evidence is missing. Group duplicates and flag uncertain
observations separately. Return the report to the requester. Publish issues
or change code only when requested.

When extending the suite, turn a repeatable failure into a focused assertion
in the matching spec. Check that it rejects the failing state and accepts the
working state. Run the affected spec and follow the repo's validation rules.
