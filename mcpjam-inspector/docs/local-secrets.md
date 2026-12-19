# Running the eval MCP servers locally

The dev Convex deployment cannot store secrets, so MCP server credentials are
kept on your own machine instead. With `MCPJAM_LOCAL_SECRETS=1` (never in
hosted mode), the local server reads `~/.mcpjam/local-secrets.json` on every
connect and adds the credential for the matching server URL. Nothing is stored
in the MCPJam backend.

- Code: `server/utils/local-secret-overrides.ts`
- Setup script: `scripts/eval-setup.mjs` (`npm run eval:setup`)
- Lower-level helper: `scripts/local-oauth.mjs`
- Server list: `eval-servers.json`

## Credentials

The team shares one set of test accounts. Their sign-ins and every key and
token below are in the
[eval credentials doc](https://docs.google.com/document/d/1agN0l5KKcjywOXxpx9niFp3ISuYYmEiDTRgFzAOMXmo/edit).
The doc is restricted: request access from Wanen Gao (gaowanen@gmail.com).
Never copy its contents into the repo, chat or issues.

Each person keeps their own `~/.mcpjam/` (written owner-only). For sign-in
servers, sign in yourself with the shared test account rather than copying
someone's token file: refresh tokens rotate, so a copied file stops working
for one of you.

## Setup

Every server uses the way that needs the fewest sign-ins: a key or token where
the server accepts one, otherwise one browser sign-in per machine.

1. In the credentials doc, copy the whole `eval.env` code block, then write it
   to your private file (macOS):
   ```bash
   mkdir -p ~/.mcpjam && pbpaste > ~/.mcpjam/eval.env && chmod 600 ~/.mcpjam/eval.env
   ```
   Elsewhere, run `npm run eval:setup -- --init` and paste the block into
   `~/.mcpjam/eval.env` with an editor.
2. Run the setup and start MCPJam (in `mcpjam-inspector/`):
   ```bash
   npm run eval:setup
   npm run dev:eval
   ```

`eval:setup` saves every key and opens the browser only for Google, Notion and
Slack (three sign-ins in total, once per machine); sign in with the shared
test account each time. On later runs it reuses or refreshes the saved tokens
and opens no browser. A server whose value is empty is skipped; `dev:eval`
then saves it without connecting it.

Options: `--no-login` never opens a browser; `--only neon,google` sets up only
those servers. The script never prints credential values.

Open the `#token=` link `dev:eval` prints and sign in to MCPJam. The servers
appear with **Authentication: None**; that is expected, because the
credential comes from your local file. The terminal logs
`Applying local secret headers` when one is used.

When a key changes, the owner updates the code block in the credentials doc;
everyone copies it again and reruns `npm run eval:setup`.

## Per-server steps

"Owner, once" steps are done by whoever manages the test accounts; they put
the result in the `eval.env` code block of the credentials doc. Teammates only
copy that block and run the script.

| Server | Family | eval.env | Owner, once | Each teammate |
|---|---|---|---|---|
| GitHub (Issues, repo markdown) | Issues, Docs | `GITHUB_PAT` | Fine-grained PAT on the test org | Nothing |
| Jira | Issues | `JIRA_EMAIL`, `JIRA_API_TOKEN` | [API token with MCP scopes](https://id.atlassian.com/manage-profile/security/api-tokens?autofillToken&expiryDays=max&appId=mcp-v2&selectedScopes=all) | Nothing |
| Linear | Issues | `LINEAR_API_KEY` | Settings → Account → Security & access → new API key | Nothing (empty key: one sign-in) |
| Notion | Docs | none | None | One browser sign-in |
| Google Docs, Drive, Sheets, Gmail, Calendar | Docs, Databases, Communication | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | See [Google](#google) | One browser sign-in for all five Google servers |
| Neon | Databases | `NEON_API_KEY` | Console → Settings → API keys | Nothing |
| Supabase | Databases | `SUPABASE_ACCESS_TOKEN` | Account → Access tokens; keep one project in the test org; open it weekly (free projects pause after a week idle) | Nothing |
| Google Sheets | Databases | Google values above | Share the eval spreadsheets with the test Google account | Nothing (covered by the Google sign-in) |
| PubMed | Literature | none | None | Nothing |
| Hugging Face | Literature | `HF_TOKEN` (optional) | Optional read token | Nothing |
| arXiv | Literature | none | None | Install uv once (`brew install uv`); it runs locally |
| Stripe | Finance | `STRIPE_AGENT_KEY` | In the sandbox: turn on MCP access (Settings → MCP and CLI access), then create an agent API key. Plain secret and restricted keys are rejected | Nothing |
| Paddle | Finance | `PADDLE_SANDBOX_API_KEY` | Sandbox account, then [sandbox-vendors.paddle.com/authentication-v2](https://sandbox-vendors.paddle.com/authentication-v2) → new API key with read permissions; it starts with `pdl_sdbx_` | Nothing |
| Excalidraw | Visual | none | None | Nothing |
| draw.io | Visual | none | None | Nothing |
| Slack | Communication | `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` | See [Slack](#slack) | One browser sign-in; pick the test workspace |
| DuckDuckGo | Web search | none | None | Nothing; runs locally with uv, like arXiv |
| Exa | Web search | `EXA_API_KEY` (optional) | Optional free key | Nothing (keyless) |
| Cloudflare | Cloud | `CLOUDFLARE_API_TOKEN` | dash.cloudflare.com/profile/api-tokens: read-only token, no IP filtering | Nothing |

### Google

One OAuth client and one sign-in cover Docs, Drive, Sheets, Gmail and
Calendar; the script links the same token to all five servers. Owner, once, in the Google
Cloud project that holds the team client:

1. Enable the APIs and their MCP services:
   ```bash
   gcloud services enable docs.googleapis.com drive.googleapis.com \
     sheets.googleapis.com gmail.googleapis.com calendar-json.googleapis.com \
     docsmcp.googleapis.com drivemcp.googleapis.com sheetsmcp.googleapis.com \
     gmailmcp.googleapis.com calendarmcp.googleapis.com --project=PROJECT_ID
   ```
2. Google Auth Platform → Data Access: add the scopes the script requests
   (`GOOGLE.scopes` in `scripts/eval-setup.mjs`).
3. Google Auth Platform → Audience: add each teammate's Google account as a
   test user, or publish the app. In testing mode the sign-in lasts about 7
   days; publishing removes that limit (an unverified app shows a warning
   page on sign-in).
4. The client's redirect URIs must include `http://localhost:33418/callback`.

Teammates who signed in to Google Docs before this change run
`npm run eval:setup -- --only google` once to grant the Sheets, Gmail and
Calendar scopes. The same applies after `gmail.modify` was added for seeding
the eval mailbox (`examples/evals/g2o-bench/scripts/seed_env.py`): the owner
adds it under Data Access, then everyone signs in again with `--only google`.

### Slack

Slack's MCP server accepts only internal or Marketplace apps, acts as the
signed-in user, and has no dynamic client registration: it takes a user
token from Slack's own OAuth flow with the app's client ID and secret. A
token copied from "Install to workspace" is rejected with 401. Owner, once,
in the test workspace:

1. [api.slack.com/apps](https://api.slack.com/apps) → Create New App → From
   scratch, in the test workspace.
2. OAuth & Permissions → Redirect URLs: add
   `http://localhost:33418/callback`.
3. OAuth & Permissions → User Token Scopes: `search:read.public`,
   `channels:history`, `channels:read`, `users:read` (more for other tools:
   see [Slack's MCP docs](https://docs.slack.dev/ai/slack-mcp-server/)). If
   you add scopes, also add them to the `slack` entry in
   `scripts/eval-setup.mjs`.
4. Basic Information → App Credentials: put the Client ID and Client Secret
   in the credentials doc.

## Server URLs

`eval-servers.json` holds these; a credential applies only when the URL in
MCPJam matches exactly (query string included).

| Server | URL | Credential |
|---|---|---|
| Linear | `https://mcp.linear.app/mcp` | API key, or sign-in |
| GitHub | `https://api.githubcopilot.com/mcp/` | PAT, read-only header |
| Jira | `https://mcp.atlassian.com/v2/mcp?tools=all` | API token |
| Notion | `https://mcp.notion.com/mcp` | Sign-in |
| Google Docs | `https://docsmcp.googleapis.com/mcp/v1` | Google sign-in |
| Google Drive | `https://drivemcp.googleapis.com/mcp/v1` | Google sign-in |
| Neon | `https://mcp.neon.tech/mcp?readonly=true` | API key |
| Supabase | `https://mcp.supabase.com/mcp?read_only=true` | Access token |
| Google Sheets | `https://sheetsmcp.googleapis.com/mcp/v1` | Google sign-in |
| PubMed | `https://pubmed.mcp.claude.com/mcp` | None |
| Hugging Face | `https://huggingface.co/mcp` | None, or token |
| arXiv | `uvx arxiv-mcp-server` (stdio) | None |
| Stripe | `https://mcp.stripe.com` | Agent API key |
| Paddle | `https://sandbox-mcp.paddle.com/mcp` | Sandbox API key |
| Excalidraw | `https://mcp.excalidraw.com/mcp` | None |
| draw.io | `https://mcp.draw.io/mcp` | None |
| Gmail | `https://gmailmcp.googleapis.com/mcp/v1` | Google sign-in |
| Google Calendar | `https://calendarmcp.googleapis.com/mcp/v1` | Google sign-in |
| Slack | `https://mcp.slack.com/mcp` | Sign-in, team Slack app |
| DuckDuckGo | `uvx duckduckgo-mcp-server` (stdio) | None |
| Exa | `https://mcp.exa.ai/mcp` | None, or key |
| Cloudflare | `https://mcp.cloudflare.com/mcp` | API token |

## One command: bootstrap script

`scripts/bootstrap-local.sh` runs the whole setup and starts MCPJam:

```bash
bash scripts/bootstrap-local.sh            # in mcpjam-inspector/
```

It checks Node and installs dependencies when needed, then runs
`npm run eval:setup` (with the same `--no-login` / `--only` options) and
`node scripts/local-oauth.mjs check`. For the G2O swarm, it asks once for
the model (typing the key is hidden) and saves it to `~/.mcpjam/g2o.env`.
It then tests the model with one tool call (`scripts/g2o-model-check.mjs`)
and checks the benchmark data and the Linear WB and Jira WB credentials.
Finally it keeps sign-in tokens fresh in the background (log in
`~/.mcpjam/refresh.log`) and starts `npm run dev:eval`. On the first run it
creates `~/.mcpjam/eval.env` and stops so you can fill it in from the
credentials doc. `--no-prompt` skips the questions, for scripted use.

## G2O swarm

The G2O (local) tab under Swarms reaches its servers through the same local
credentials, so `npm run dev:eval` (or the bootstrap script) is enough for
the servers. It also needs a model for the agent, simulated user and judge,
read from the environment. The bootstrap script asks for it and loads it
from `~/.mcpjam/g2o.env`; otherwise export it before starting.

| Variable | Use |
|---|---|
| `ANTHROPIC_API_KEY` | Anthropic models (option A) |
| `G2O_SWARM_BASE_URL`, `G2O_SWARM_API_KEY`, `G2O_SWARM_MODEL` | Any OpenAI-compatible endpoint (option B); when set, option A is not used |
| `G2O_BENCH_DIR` | Optional: G2O-Bench data folder (default `examples/evals/g2o-bench`) |
| `G2O_SWARM_RUNS_DIR` | Optional: where runs are saved (default `~/.mcpjam/g2o-swarm/runs`) |
| `G2O_LINEAR_WB_API_KEY` | Linear WB: an API key from the Linear workspace that holds the G2O WorkBench team |
| `G2O_ENV_LOCK_D1_ACCOUNT_ID`, `G2O_ENV_LOCK_D1_DATABASE_ID`, `G2O_ENV_LOCK_D1_API_TOKEN` | Optional: share the fixture lock with other machines (see [Sharing the lock across machines](#sharing-the-lock-across-machines)); off while the token is blank |
| `G2O_ENV_LOCK_HOLDER` | Optional: the name others see while they wait for you (default `hostname:pid`) |

Linear WB lives in its own Linear workspace. The shared eval Linear
credential uses the same URL (`https://mcp.linear.app/mcp`) but points at
the team eval workspace. Linear WB therefore uses `G2O_LINEAR_WB_API_KEY`;
the bootstrap script asks for it and checks that it sees the team. Jira WB
uses the Jira entry (`https://mcp.atlassian.com/v2/mcp?tools=all`). Every
run first checks that all fixture issues are visible, and stops if the
credential points at another workspace.

### Restoring G2O-Bench data between runs

Write tasks change the fixture, so every user of the test data puts it back
when done. An Evaluate run whose servers include one of these (matched by
name) takes the environment for one iteration at a time: it resets the
fixture before the iteration and again after, so client × model combos can
share one dataset.

| Environment | Evaluate servers that match | Reset |
|---|---|---|
| Linear WB | `Linear WB` (Evaluate's `Linear` is another workspace) | WorkBench adapter |
| Jira WB | `Jira WB`, `Jira` (same site and credential) | WorkBench adapter |
| GitHub WB | `GitHub WB` (Evaluate's `GitHub` is read-only) | WorkBench adapter |
| WorkBench CRM | `Neon`, `Supabase`, `Google Sheets`, `Stripe`, `Paddle` | `seed_env.py --apply --prune` |
| WorkBench mail and calendar | `Gmail`, `Google Calendar` | `seed_env.py --apply --prune` |
| Cloudflare (authored) | `Cloudflare` | `seed_env.py --apply --prune` |
| MCPMark Notion templates | `Notion` | Notion page history (`notion-restore-version`) |

The seeded accounts reset with `examples/evals/g2o-bench/scripts/seed_env.py`,
the same script that loaded them, so it needs what seeding needs: the seed
keys in `eval.env`, the Google sign-in (and `tokens/google-seed.json` for
Gmail), `psql` for Neon and Supabase, and `python3` (or `G2O_PYTHON`). An
account missing one of these is skipped; `python3 seed_env.py --check` lists
what each still needs. Gmail's reset only trashes sent mail and drafts, never
received mail.

Notion restores the ten templates under "MCPMark Source Hub" to the baseline
in `examples/evals/g2o-bench/data/mcpmark/notion_hub.json`, through the
Notion MCP connection (start the inspector with `npm run dev:eval`). Notion
allows only a few calls a minute, so the reset asks search which hub pages
changed since the last reset, restores those, and searches again a minute
later, when search has caught up; it takes one to two minutes. After
reloading the templates, write a new baseline with
`python3 examples/evals/g2o-bench/scripts/notion_hub.py --baseline <time>`.

The MCPMark Postgres sample databases have no per-iteration reset: restore
one by hand with `seed_env.py --apply neon --category <name>`. Evaluate connects Neon,
Supabase and the Google servers read-only today, so their resets find nothing
to undo until those connections are made writable.

When the previous holder left an environment at its fixture, the next one
skips its own reset before starting, so each iteration pays for one reset.
A swarm run holds its environment for the whole run, and Evaluate iterations
wait for it to finish. Iterations on these servers therefore run one at a
time, even across runs.

Reset problems are logged as `[g2o-restore]` and do not fail the iteration.
Issues a reset could not remove are listed in the log; delete them by hand.
Set `G2O_EVAL_RESTORE=0` to turn this off. Local inspector only.

### Sharing the lock across machines

The lock above covers one machine: an in-process queue, then a file per
environment in `~/.mcpjam/g2o-swarm/locks`. Teammates who share a test
account (the same Stripe sandbox, Linear WB or Neon database) on different
machines would otherwise reset each other's data mid-run. Setting the D1
variables adds a third layer: a Cloudflare D1 table that every machine
checks, through the D1 REST API, with no Worker to deploy.

```bash
# ~/.mcpjam/g2o.env (or your shell profile). The ids come from whoever owns
# the lock database; leave the token blank to keep the lock local.
G2O_ENV_LOCK_D1_ACCOUNT_ID=<cloudflare account id>
G2O_ENV_LOCK_D1_DATABASE_ID=<d1 database id>
G2O_ENV_LOCK_D1_API_TOKEN=
```

The token needs only **Account → D1 → Edit**. Cloudflare cannot narrow that to
one database, so keep the lock database in an account that holds nothing
else, and never in the benchmark's own Cloudflare account, whose D1 the Cloud
tasks list and change.

The table, `g2o_env_locks`, is created on first use and has one row per
environment id:

| Column | Meaning |
|---|---|
| `id` | Environment id (`stripe`, `linear-wb`, ...) |
| `lease` | Random id of the current holder; empty when free. Renew and release must present it |
| `holder` | Who holds it, shown to waiters (`G2O_ENV_LOCK_HOLDER`) |
| `expires_at` | When the lease runs out, in Unix seconds from D1's clock |
| `clean` | 1 when the last holder released it at the fixture, so the next one skips its before-reset |
| `wanted_by`, `wanted_until` | A waiter's claim on the next turn, renewed while it polls |

A holder takes the row with one conditional write that only succeeds when
the row is free (and no other waiter has a live claim) or its lease has
expired. While its work runs it pushes `expires_at` forward (every 30 s, to
120 s ahead), and on release it clears the lease and records `clean`.
Others poll every 5 s and wait, they never skip: every client × model combo
still runs the same tasks. A machine that dies stops renewing; its lease
expires and the next holder takes over and resets first, because nobody
vouched for the data. A token without the two ids stops the run instead of
running unlocked. Waits show in the server log as `[g2o-restore] waiting
for an environment another machine holds`.

## Keep tokens fresh

Sign-in tokens expire. Before a run, or in a second terminal during
long runs:

```bash
node scripts/local-oauth.mjs refresh --loop 20
```

`node scripts/local-oauth.mjs status` shows what is configured and when each
token expires; `check` sends an initialize request to every server.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `HTTP 401 ... Switch Authentication to Auto or OAuth` | Run `status` and compare its URL with the one in MCPJam character by character. If the terminal shows no `Applying local secret headers` on connect, the URLs do not match; if it does, the credential was rejected (`check` shows the status): fix that value in `eval.env` and rerun `eval:setup`. |
| No `Applying local secret headers` at all | Start with `npm run dev:eval` (it sets `MCPJAM_LOCAL_SECRETS=1`). |
| A server shows as saved, not connected | Its value in `eval.env` is empty, or `eval:setup` has not run since you filled it in. |
| `redirect_uri parameter does not match` | The provider's app must list `http://localhost:33418/callback` exactly. |
| `Port 33418 is in use` | Another sign-in is still waiting; stop it and run again. |
| Google sign-in blocked | Your account is not a test user of the Google app; ask the owner. |
| Sheets, Gmail or Calendar tools fail with a scope error | Run `npm run eval:setup -- --only google`. |
| arXiv or DuckDuckGo fails to start | Install uv (`brew install uv`), then reconnect. |
| DuckDuckGo returns empty or rate-limit errors | DuckDuckGo has no official API and throttles heavy use. Its limits are the `--search-rpm` and `--fetch-rpm` arguments in `eval-servers.json` (per server process); lower them, and run fewer sessions in parallel. |
| PubMed refuses the connection | It is hosted by Anthropic for Claude clients. Replace its URL in `eval-servers.json` with another PubMed server, such as `https://pubmed.caseyjhand.com/mcp`. |
| Slack returns 401 | The token did not come from the Slack sign-in. Rerun `npm run eval:setup -- --only slack`. |
| Paddle returns 401 | The key is a live key; the sandbox server accepts only sandbox keys (`pdl_sdbx_`). |
| Stripe returns 401 | The key is not an agent API key (create a secret key and choose "Giving an AI agent access"), or MCP access is off for the sandbox. |
| A server you no longer use still shows in MCPJam | The list adds and updates servers but never deletes them; delete it from the Servers page (⋮ menu). |

## One-shot Ubuntu demo through Cloudflare

Use a dedicated Ubuntu 24.04 account on a trusted machine with sudo for
installation. Anyone with the link can run tools and coding agents with that
account's privileges. Other local users may reach Inspector through loopback.
Use disposable test credentials and keep the machine awake. Start from the
repository root in a checkout containing the demo scripts.

```bash
bash mcpjam-inspector/scripts/server-setup.sh install
```

This installs build dependencies and cloudflared through apt, uses the Node
version in the Inspector's .nvmrc, installs uv if needed and builds Inspector.
Allow room for node_modules and the production build. For a fresh SSH session
with nvm, load it before running the optional credential setup.

```bash
export PATH="$HOME/.nvm/versions/node/v$(cat mcpjam-inspector/.nvmrc)/bin:$PATH"
npm run eval:setup -w @mcpjam/inspector
```

Follow the setup instructions above for eval.env. For remote OAuth, forward
the callback port with `ssh -L 33418:127.0.0.1:33418 user@host`. Install and
sign in to the desired agent CLIs under the demo account. Keep optional swarm
settings in ~/.mcpjam/g2o.env. Missing credentials leave affected servers
disconnected. No credentials are copied from your laptop by the installer.
The imported list is `eval-servers.json` only. The host process connects those
servers once at startup, so later visitors reuse the live connections.
Browser Allow uses the demo session token, the same credential as the dialog,
and does not ask for a second account.

```bash
bash mcpjam-inspector/scripts/server-setup.sh start --quick
```

The launcher sets `MCPJAM_LOCAL_DEMO=true` so the production client skips
guest sessions and imports the server list signed out. It also sets
`DO_NOT_TRACK=1`. The browser can still attempt WorkOS and Convex connections.
The local demo opens even when those connections are blocked. Hosted mode
ignores the demo flag. Rebuild both client and server when updating a checkout
that predates this flag.

#### Demo feature flags

The launcher fixes the demo's feature flags from
`scripts/demo-feature-flags.mjs`. It passes them as `MCPJAM_FEATURE_FLAGS` and
clears `MCPJAM_FEATURE_FLAGS_FILE`, so flags in your shell or
~/.mcpjam/g2o.env do not apply. Any flag not listed is off.

| Flag | Demo value | Why |
| --- | --- | --- |
| `mcp-events-enabled` | off | The Playground Events tab is not ready for the demo. |
| Every other flag | off | Not listed in `demo-feature-flags.mjs`. |

To show a flag in the demo, add it to `demo-feature-flags.mjs` as `true`,
update this table and restart the launcher. Flags are read once at startup.
To check a running demo, open `/api/web/flags` with the full private link in
the same browser.

Keep this terminal open. Open the **full private link** in a fresh browser.
Keep the token fragment out of logs, screenshots and public messages. The app
and widget sandbox use separate random HTTPS addresses. No DNS setup or
MCPJam SaaS deployment is needed. Port 6274 must be free. Use a clean account
without an existing cloudflared config. Press Ctrl+C to stop both tunnels,
Inspector and the optional OAuth refresh loop. Restarting rotates the link.

For verification, check that a fresh browser without the fragment requires
access, then use the full link to check Connect, a Playground agent session
and widget, a local Evaluate suite and a Swarms report. Use read-only fixtures.
[Quick Tunnels](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)
do not support server-sent events. Check streaming before a presentation.

### Temporary access to installed ACP agents

Only use this option with trusted operators. A link holder can
spend the host's subscription quota and approve actions with the host account's
filesystem and command permissions. A separate working directory does not
sandbox the agent. Never publish this link. `--agents` is the opt-in: the
server still refuses an agent process until the visitor clicks Allow on
that browser. That click is the same local-computer consent as `npm run dev`.
It is not an MCPJam account. Browser setup uses the demo session token too,
so Allow does not ask Convex for a second login. A normal local session,
without this flag, still asks before any command runs.

Sign in to the installed adapters on the hosting machine. Ensure
`claude-agent-acp`, `codex-acp`, `copilot` or `agy` is on PATH, then run
`bash mcpjam-inspector/scripts/server-setup.sh start --quick --agents` or
`npm run start:demo -w @mcpjam/inspector -- --agents` after building.
Open Playground and start a session. The CLI uses its normal
login. If Inspector runs with a temporary HOME, set `MCPJAM_DEMO_AGENT_HOME`
to the absolute login home in the launch environment. This changes HOME for
the agent processes only. Stop the launcher after the demo and start again
without `--agents` to rotate the link and remove remote signed-out ACP access.
