#!/usr/bin/env bash
# Run from the repository root as the unprivileged demo account.
set -euo pipefail
umask 077
app=mcpjam-inspector
version=$(cat "$app/.nvmrc")
export PATH="$HOME/.local/bin:$HOME/.nvm/versions/node/v$version/bin:$PATH"
export VITE_MCPJAM_HOSTED_MODE=false
case "$*" in
  install)
    [[ $(uname -s) == Linux && $EUID != 0 ]] || {
      echo "Use a non-root Ubuntu account with sudo." >&2
      exit 1
    }
    sudo apt-get update
    sudo apt-get install -y ca-certificates curl git build-essential python3 python3-venv
    if ! command -v cloudflared >/dev/null; then
      curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg |
        sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
      echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' |
        sudo tee /etc/apt/sources.list.d/cloudflared.list >/dev/null
      sudo chmod 644 /usr/share/keyrings/cloudflare-main.gpg /etc/apt/sources.list.d/cloudflared.list
      sudo apt-get update
      sudo apt-get install -y cloudflared
    fi
    if [[ $(node -v 2>/dev/null || true) != "v$version" ]]; then
      export NVM_DIR="$HOME/.nvm"
      if [[ ! -s $NVM_DIR/nvm.sh ]]; then
        git clone --depth 1 --branch v0.40.3 https://github.com/nvm-sh/nvm.git "$NVM_DIR"
      fi
      source "$NVM_DIR/nvm.sh" --no-use
      nvm install "$version"
    fi
    if ! command -v uvx >/dev/null; then
      python3 -m venv "$HOME/.local/share/inspector-uv"
      "$HOME/.local/share/inspector-uv/bin/pip" install uv
    fi
    ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install --legacy-peer-deps
    npm run build -w @mcpjam/inspector
    ;;
  "start --quick"|"start --quick --agents")
    export PATH="$HOME/.local/share/inspector-uv/bin:$PATH"
    [[ $(node -v) == "v$version" && $EUID != 0 ]] || {
      echo "Use the non-root account that ran install." >&2
      exit 1
    }
    command -v cloudflared >/dev/null && command -v uvx >/dev/null || {
      echo "Missing cloudflared or uvx. Run install first." >&2
      exit 1
    }
    shift 2
    exec node "$app/scripts/start-demo.mjs" "$@"
    ;;
  *) echo "Usage: bash $app/scripts/server-setup.sh install | start --quick [--agents]" >&2; exit 2 ;;
esac
