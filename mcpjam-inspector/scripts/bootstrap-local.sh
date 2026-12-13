#!/usr/bin/env bash
# One command to run the local inspector with every eval MCP server connected
# and the G2O swarm ready. Local dev only.
#
#   bash scripts/bootstrap-local.sh                # everything
#   bash scripts/bootstrap-local.sh --no-login     # never open a browser
#   bash scripts/bootstrap-local.sh --no-prompt    # never ask questions
#   bash scripts/bootstrap-local.sh --only linear,jira
#
# Steps:
#   1. Check Node and dependencies.
#   2. Store server credentials from ~/.mcpjam/eval.env (npm run eval:setup)
#      and check every server.
#   3. G2O swarm: ask for the model once (saved to ~/.mcpjam/g2o.env, key typed
#      hidden), test it with a tool call, and check the benchmark data and the
#      Linear WB / Jira WB credentials.
#   4. Keep sign-in tokens fresh in the background and start the app with the
#      servers preloaded (npm run dev:eval).
# Credential values are never printed. See docs/local-secrets.md.
set -euo pipefail

cd "$(dirname "$0")/.."
INSPECTOR_DIR="$PWD"
REPO_DIR="$(cd .. && pwd)"
MCPJAM_DIR="$HOME/.mcpjam"
EVAL_ENV="${MCPJAM_EVAL_ENV:-$MCPJAM_DIR/eval.env}"
G2O_ENV="${G2O_ENV_FILE:-$MCPJAM_DIR/g2o.env}"
DEFAULT_BASE_URL="https://api.aiand.com/v1"
DEFAULT_MODEL="deepseek-ai/deepseek-v4.1-flash-1017"

PROMPT=1
SETUP_ARGS=()
for arg in "$@"; do
  if [ "$arg" = "--no-prompt" ]; then PROMPT=0; else SETUP_ARGS+=("$arg"); fi
done
[ -t 0 ] || PROMPT=0

step() { printf '\n==> %s\n' "$*"; }

step "Node and dependencies"
want_major="$(cut -d. -f1 .nvmrc)"
have_major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$have_major" != "$want_major" ]; then
  echo "Node $(node -v) found; the repo pins $(cat .nvmrc). Continuing, but use 'nvm use' if something breaks."
fi
if [ ! -d "$REPO_DIR/node_modules" ] || [ "$REPO_DIR/package-lock.json" -nt "$REPO_DIR/node_modules/.package-lock.json" ]; then
  (cd "$REPO_DIR" && npm install --legacy-peer-deps)
else
  echo "Dependencies are up to date."
fi

step "Server credentials file"
mkdir -p "$MCPJAM_DIR" && chmod 700 "$MCPJAM_DIR"
if [ ! -f "$EVAL_ENV" ]; then
  node scripts/eval-setup.mjs --init
  cat <<EOF

Fill in $EVAL_ENV, then run this script again:
  1. Open the eval credentials doc linked in docs/local-secrets.md
     (restricted; ask Wanen Gao for access).
  2. Copy its whole eval.env code block, then on macOS:
       pbpaste > "$EVAL_ENV" && chmod 600 "$EVAL_ENV"
EOF
  exit 1
fi
echo "Using $EVAL_ENV"

step "Store credentials and sign in where needed"
node scripts/eval-setup.mjs ${SETUP_ARGS[@]+"${SETUP_ARGS[@]}"}

step "Check every server"
check_output="$(node scripts/local-oauth.mjs check 2>&1)" || true
printf '%s\n' "$check_output"
if printf '%s' "$check_output" | grep -qE ': (4|5)[0-9]{2} '; then
  echo "Some servers did not answer; see docs/local-secrets.md, Troubleshooting."
fi

step "G2O swarm: model for the agent, simulated user and judge"
load_g2o_env() {
  if [ -f "$G2O_ENV" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$G2O_ENV"
    set +a
  fi
}
has_model() {
  { [ -n "${G2O_SWARM_BASE_URL:-}" ] && [ -n "${G2O_SWARM_API_KEY:-}" ]; } || [ -n "${ANTHROPIC_API_KEY:-}" ]
}
ask_model() {
  echo "No model is set yet. Your answer is saved to $G2O_ENV (only you can read it)."
  echo "  1) OpenAI-compatible endpoint (aiand, OpenRouter, DeepSeek, ...)"
  echo "  2) Anthropic"
  local choice base model key
  read -r -p "Choose 1 or 2 [1]: " choice
  umask 077
  if [ "${choice:-1}" = "2" ]; then
    read -r -s -p "Anthropic API key (typing is hidden): " key; echo
    printf "ANTHROPIC_API_KEY='%s'\n" "$key" > "$G2O_ENV"
  else
    read -r -p "Base URL [$DEFAULT_BASE_URL]: " base
    read -r -p "Model [$DEFAULT_MODEL]: " model
    read -r -s -p "API key (typing is hidden): " key; echo
    printf "G2O_SWARM_BASE_URL='%s'\nG2O_SWARM_API_KEY='%s'\nG2O_SWARM_MODEL='%s'\n" \
      "${base:-$DEFAULT_BASE_URL}" "$key" "${model:-$DEFAULT_MODEL}" > "$G2O_ENV"
  fi
  chmod 600 "$G2O_ENV"
}
load_g2o_env
if ! has_model && [ "$PROMPT" = "1" ]; then
  ask_model
  load_g2o_env
fi
if has_model; then
  if ! node scripts/g2o-model-check.mjs; then
    echo "Fix the model in $G2O_ENV (or delete the file to be asked again), then rerun."
    if [ "$PROMPT" = "1" ]; then
      read -r -p "Start MCPJam anyway? The servers work without the model. [Y/n] " go
      [ "${go:-y}" = "n" ] && exit 1
    fi
  fi
else
  echo "Skipped: no model in $G2O_ENV. Rerun without --no-prompt to be asked, or write it by hand."
fi

step "G2O swarm: Linear WB workspace"
# The shared eval Linear credential (same URL) points at the team eval
# workspace, which has no G2O WorkBench team; Linear WB needs its own key.
if [ -z "${G2O_LINEAR_WB_API_KEY:-}" ] && [ "$PROMPT" = "1" ]; then
  echo "Linear WB needs an API key from the Linear workspace that has the G2O WorkBench team"
  echo "(Linear: Settings > Security & access > Personal API keys). Press Enter to skip."
  read -r -s -p "Linear WB API key (typing is hidden): " wb_key; echo
  if [ -n "$wb_key" ]; then
    umask 077
    printf "G2O_LINEAR_WB_API_KEY='%s'\n" "$wb_key" >> "$G2O_ENV"
    chmod 600 "$G2O_ENV"
    unset wb_key
    load_g2o_env
  fi
fi
if [ -n "${G2O_LINEAR_WB_API_KEY:-}" ]; then
  teams="$(curl -sS https://api.linear.app/graphql -H "Authorization: $G2O_LINEAR_WB_API_KEY" \
    -H "Content-Type: application/json" -d '{"query":"{ teams { nodes { name } } }"}' || true)"
  if printf '%s' "$teams" | grep -q '"G2O WorkBench"'; then
    echo "Linear WB: key OK, team G2O WorkBench found"
  else
    echo "Linear WB: the key does not see team G2O WorkBench; check G2O_LINEAR_WB_API_KEY in $G2O_ENV"
  fi
else
  echo "Linear WB: no G2O_LINEAR_WB_API_KEY; runs on Linear WB will stop at the fixture check."
fi

step "G2O swarm: benchmark data and environments"
bench_dir="${G2O_BENCH_DIR:-$REPO_DIR/examples/evals/g2o-bench}"
if [ -f "$bench_dir/data/workbench/tasks_50.jsonl" ]; then
  echo "WorkBench data: found in $bench_dir"
else
  echo "WorkBench data: missing in $bench_dir (set G2O_BENCH_DIR to the g2o-bench folder)"
fi
for env_server in "Jira WB|https://mcp.atlassian.com/v2/mcp?tools=all"; do
  label="${env_server%%|*}"
  url="${env_server#*|}"
  line="$(printf '%s\n' "$check_output" | grep -F -- "$url:" || true)"
  if printf '%s' "$line" | grep -q ' 200 '; then
    echo "$label: credential OK"
  elif [ -n "$line" ]; then
    echo "$label: ${line#*: }"
  else
    echo "$label: no local credential for $url (fill its entry in $EVAL_ENV and rerun)"
  fi
done

step "Keep sign-in tokens fresh (every 20 minutes, log: $MCPJAM_DIR/refresh.log)"
node scripts/local-oauth.mjs refresh --loop 20 >"$MCPJAM_DIR/refresh.log" 2>&1 &
refresh_pid=$!
trap 'kill "$refresh_pid" 2>/dev/null' EXIT

step "Start MCPJam with the eval servers (open the #token= link it prints)"
cd "$INSPECTOR_DIR"
npm run dev:eval
