# Running the eval MCP servers locally

The dev Convex deployment cannot store secrets, so MCP server credentials are
kept on your own machine instead. With `MCPJAM_LOCAL_SECRETS=1` (never in
hosted mode), the local server reads `~/.mcpjam/local-secrets.json` on every
connect and adds the credential for the matching server URL. Nothing is stored
in the MCPJam backend.

- Code: `server/utils/local-secret-overrides.ts`
- Helper: `scripts/local-oauth.mjs`
- Server list: `eval-servers.json`

## Credentials

The team shares one set of test accounts. Their sign-ins, the GitHub PAT, the
Jira API token and the Google OAuth client ID and secret are in the
[eval credentials doc](https://docs.google.com/document/d/1agN0l5KKcjywOXxpx9niFp3ISuYYmEiDTRgFzAOMXmo/edit). The doc is restricted: request access from
Wanen Gao (gaowanen@gmail.com). Never copy its contents into the repo, chat or
issues.

Each person keeps their own `~/.mcpjam/` (written owner-only by the helper).
For OAuth servers, sign in yourself with the shared test account rather than
copying someone's token file: refresh tokens rotate, so a copied file stops
working for one of you.

## Setup

All commands run from `mcpjam-inspector/`, in zsh.

Define this helper once per terminal. It reads a token without showing it or
saving it in shell history:

```bash
addkey() { read -s "K?$1 key/token: "; echo; export K; node scripts/local-oauth.mjs set-header --url "$2" --header Authorization --prefix "Bearer " --value-env K; unset K; }
```

### Notion

```bash
node scripts/local-oauth.mjs login --url https://mcp.notion.com/mcp --name notion
```

A browser opens; sign in with the shared test account.

### Linear

```bash
node scripts/local-oauth.mjs login --url https://mcp.linear.app/mcp --name linear
```

Sign in with the shared test account.

### Jira

Copy the Jira API token and the test account's email from the credentials
doc:

```bash
read -s "JIRA_TOKEN?Atlassian API token: "; echo
export JIRA_BASIC=$(printf '%s:%s' 'TEST_ACCOUNT_EMAIL' "$JIRA_TOKEN" | base64 | tr -d '\n')
node scripts/local-oauth.mjs set-header --url 'https://mcp.atlassian.com/v2/mcp?tools=all' \
  --header Authorization --prefix "Basic " --value-env JIRA_BASIC
unset JIRA_TOKEN JIRA_BASIC
```

The `?tools=all` is required: without it the server lists only a few tools and
chat cannot search issues. Free Jira sites allow about 500 calls an hour.

If the token is ever rotated, create a new one with the MCP scopes preselected
at
<https://id.atlassian.com/manage-profile/security/api-tokens?autofillToken&expiryDays=max&appId=mcp-v2&selectedScopes=all>
(keep the `:jira:agent-interface` scopes) and update the credentials doc.

### GitHub (Issues and repo markdown)

One server covers both. Paste the PAT from the credentials doc:

```bash
addkey GitHub https://api.githubcopilot.com/mcp/
node scripts/local-oauth.mjs set-header --url https://api.githubcopilot.com/mcp/ \
  --header X-MCP-Readonly --value true
```

The second line keeps the server read-only.

### Google Docs

Use the team's Google OAuth client ID and secret from the credentials doc,
and sign in with the shared Google test account:

```bash
read -s "GOOGLE_SECRET?Google client secret: "; echo; export GOOGLE_SECRET
node scripts/local-oauth.mjs login --url https://docsmcp.googleapis.com/mcp/v1 --name gdocs \
  --client-id CLIENT_ID --client-secret-env GOOGLE_SECRET \
  --scope "https://www.googleapis.com/auth/documents.readonly https://www.googleapis.com/auth/documents https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file" \
  --auth-param access_type=offline --auth-param prompt=consent --no-resource
unset GOOGLE_SECRET
```

Docs reads a document from its link. Google Drive (finding documents by name)
is in the list but not connected yet; sign in the same way with
`--url https://drivemcp.googleapis.com/mcp/v1 --name gdrive` and the scopes
`drive.readonly drive.file`, then remove `"autoConnect": false` from its entry
in `eval-servers.json`.

If Google blocks the sign-in, ask the project owner to add your account under
Google Auth Platform → Audience → Test users. In testing mode the sign-in
lasts about 7 days; run the command again then.

### Excalidraw

No credential needed.

## Run

```bash
node scripts/local-oauth.mjs check    # every server should print ok
npm run dev:eval
```

Open the `#token=` link it prints and sign in to MCPJam. The servers in
`eval-servers.json` are added and connected automatically, with
**Authentication: None** (expected: the credential comes from your local
file). The terminal logs `Applying local secret headers` when one is used.

The URLs in MCPJam must match these exactly (query string included):

| Server | URL | Credential |
|---|---|---|
| Notion | `https://mcp.notion.com/mcp` | OAuth sign-in |
| Linear | `https://mcp.linear.app/mcp` | OAuth sign-in |
| Jira | `https://mcp.atlassian.com/v2/mcp?tools=all` | API token |
| GitHub | `https://api.githubcopilot.com/mcp/` | PAT |
| Google Docs | `https://docsmcp.googleapis.com/mcp/v1` | OAuth sign-in, team Google client |
| Google Drive (not connected yet) | `https://drivemcp.googleapis.com/mcp/v1` | OAuth sign-in, team Google client |
| Excalidraw | `https://mcp.excalidraw.com/mcp` | None |

## Keep tokens fresh

OAuth tokens expire. Before a run, or in a second terminal during long runs:

```bash
node scripts/local-oauth.mjs refresh --loop 20
```

`status` shows what is configured and when each token expires.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `HTTP 401 ... Switch Authentication to Auto or OAuth` | Run `status` and compare its URL with the one in MCPJam character by character. If the terminal shows no `Applying local secret headers` on connect, the URLs do not match; if it does, the credential was rejected (`check` shows the status): redo that server's step. |
| No `Applying local secret headers` at all | Start with `npm run dev:eval` (it sets `MCPJAM_LOCAL_SECRETS=1`). |
| `redirect_uri parameter does not match` | The provider's app must list `http://localhost:33418/callback` exactly. |
| `Port 33418 is in use` | Another `login` is still waiting; stop it and run again. |
| A server you no longer use still shows in MCPJam | The list adds and updates servers but never deletes them; delete it from the Servers page (⋮ menu). |
