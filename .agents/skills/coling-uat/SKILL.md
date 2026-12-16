---
name: coling-uat
description: >-
  Run and extend User Acceptance Testing (UAT) for hanxu12/inspector's default
  COLING demo surfaces (Connect, Playground, Evaluate, Swarms). Use when asked
  to run UAT, test local ACP CLIs end-to-end, verify preloaded MCP_CONFIG_DATA
  or local-evals/G2O flows, or design bug-hunting scenarios against the running app.
---

# COLING Demo UAT Automation

Run automated and live-harness UAT against `hanxu12/inspector` using only
supported server endpoints, env vars, and isolated local `dev:worktree` instances.

## 1. Run the Deterministic Playwright UAT Suite

From the repo root:

```bash
npm run test:e2e:coling-uat -w @mcpjam/inspector
```

This executes `mcpjam-inspector/playwright.coling-uat.config.ts` across:
- `e2e/coling-uat-connect.spec.ts` — 4-tab COLING sidebar, direct URL reachability, `MCP_CONFIG_DATA` no-signin connect, `MCPJAM_LOCAL_SECRETS=1` header injection without log leakage, unreachable-server resilience, reload persistence, and `builtin-demo-servers-section`.
- `e2e/coling-uat-playground.spec.ts` — signed-out Playground tools, browser-access prompt handling, and Pixel theme preset switching.
- `e2e/coling-uat-evaluate.spec.ts` — signed-out local suite CRUD & `LOCAL_EVALS_DIR/suites.json` persistence, `/api/mcp/local-evals/hosts`, and `leval_*` run report verdicts/costs.
- `e2e/coling-uat-swarms.spec.ts` — signed-out `/swarms`, Codex model validation, and TNT-LLM `G2OPersonaSentiment` + `FlowSankeyDiagram` drill-down.

Inspect the report on failure:

```bash
npx --prefix mcpjam-inspector playwright show-report mcpjam-inspector/playwright-report/coling-uat
```

## 2. Run Opt-In Live ACP CLI Scenarios

Verify which local ACP CLIs are installed and authenticated before attributing
`errored` turns to product bugs (`copilot`, `claude-agent-acp`, `codex-acp`):

```bash
# Live Evaluate + Playground with GitHub Copilot CLI:
MCPJAM_E2E_COPILOT=1 MCPJAM_UAT_LIVE_ACP=1 npm run test:e2e:coling-uat -w @mcpjam/inspector

# Live Evaluate + Playground with Claude Code ACP:
MCPJAM_E2E_CLAUDE_CODE=1 MCPJAM_UAT_LIVE_ACP=1 npm run test:e2e:coling-uat -w @mcpjam/inspector
```

## 3. Rules for Writing & Extending UAT Specs

1. **Isolation:** Always boot via `startColingUatApp()` and `startFixtureMcpServer()` in `mcpjam-inspector/e2e/fixtures/coling-uat-harness.ts` so `LOCAL_EVALS_DIR`, `G2O_SWARM_RUNS_DIR`, and `MCPJAM_LOCAL_SECRETS_FILE` stay in temp directories.
2. **Supported APIs only:** Never invent endpoints; use `/api/mcp/servers`, `/api/mcp/connect`, `/api/mcp/local-evals/*`, `/api/mcp/g2o-swarm/*`, and documented env vars (`MCP_CONFIG_DATA`, `MCPJAM_LOCAL_SECRETS=1`).
3. **UI & DOM invariants:**
   - Sidebar navigation items use `role="button"`, not `role="link"`.
   - `BuiltinDemoServersSection` collapses behind `data-testid="builtin-demo-servers-toggle"` once servers are connected.
   - `/playground` may show `"Let agents use your browser?"` (`Not now`); collapsed tool `<pre>` blocks appear before assistant `<p>` text in DOM order, so assert visible `<p>` or `:visible` locators.
   - In Compare mode with multiple local agents selected, `Enter` triggers the active single-pane send (`Send to <Agent>`); click `Send to all selected` to broadcast to every pane.
   - `/evaluate` lands on `Overview` after reload; click the `Suites` tab to verify saved local suites, and use `leval_` prefixes for local run IDs.
   - `/swarms` `FlowSankeyDiagram` uses `role="group"`.

## 4. Bug-Hunting Scenario Checklist

When hunting regressions before a demo or PR:
1. Run `npm run test:e2e:coling-uat -w @mcpjam/inspector` and read every `test-results/**/error-context.md` on failure.
2. Run a live multi-pane Playground turn against `mcp-check-fixture` (`add` tool) and check:
   - Whether `Enter` vs `Send to all selected` matches expected default-agent behavior.
   - Whether `Logs` rail surfaces spurious `server/discover` errors on healthy HTTP MCP servers.
   - Whether completed panes still show `Stop` while `Ready`.
3. Run a live Evaluate local suite across installed ACP CLIs and verify `LocalEvalRunReport` shows clear failure attribution (especially for CLI auth vs MCP tool errors).
4. Run `npm run slop:check && npm run test:checks` before pushing.
