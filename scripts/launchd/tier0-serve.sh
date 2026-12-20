#!/bin/zsh
# Canonical launchd wrapper for the local zeus service (Tier 0).
#
# Pinned to the fnm-managed Node 22.23.x runtime that matches .nvmrc and the
# Docker baseline (node:22-slim), instead of whatever Homebrew Node happens to
# be installed. Override the binary with ZEUS_NODE_BIN if a patch upgrade is
# needed. All paths derive from this script's repository root; local secrets
# stay in the gitignored .env alongside runtime state under data/.
set -eu

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SIBLINGS="$(cd "$ROOT/.." && pwd)"
: "${HOME:=/Users/jiangfeng}"
NODE_BIN="${ZEUS_NODE_BIN:-$HOME/.local/share/fnm/node-versions/v22.23.4/installation/bin/node}"
if [[ ! -x "$NODE_BIN" ]]; then
  print -u2 "zeus tier0: pinned node binary not found or not executable: $NODE_BIN"
  exit 78
fi

set -a
source "$ROOT/.env"
set +a

export PATH=/Users/jiangfeng/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
export ZEUS_HOST=127.0.0.1
# 8787 is the port the convention assigns to zeus (bayjf/ports.json, block
# 8780-8789) and the value DEFAULT_HTTP_PORT already uses, so the served
# instance, the code default and nudge's default base URL all agree.
export ZEUS_PORT=8787
export ZEUS_DB_FILE="$ROOT/data/zeus.sqlite"
export ZEUS_AUDIT_FILE="$ROOT/data/audit.jsonl"
export ZEUS_DECISION_AUDIT_FILE="$ROOT/data/decision-audit.jsonl"
export ZEUS_WORKSPACE_ROOT="$ROOT/data/workspaces"
export ZEUS_WORKSPACE_ALLOWED_REPOS="$SIBLINGS/bayjf,$SIBLINGS/nudge,$ROOT,$SIBLINGS/git-e2e-test,$SIBLINGS/pr-helper-git-sync-test"
# Test evidence must not be auto-pruned while the T0-M7 scenario is active.
export ZEUS_WORKSPACE_ARCHIVE_RETAIN_DAYS=0
export ZEUS_AUDIT_GATE_CLI="$SIBLINGS/themis/dist/cli.js"
export ZEUS_AUDIT_GATE_CONFIG=audit.config.json
export ZEUS_AUDIT_GATE_PROFILE=fast
export ZEUS_AUDIT_GATE_TIMEOUT_MS=240000
export ZEUS_AUDIT_GATE_ARTIFACTS="$ROOT/data/audit-artifacts"
export AURIGA_HTTP_PROXY=http://127.0.0.1:7900
export AURIGA_MIN_INTERVAL_MS=2500
export AURIGA_429_ATTEMPTS=5
export AURIGA_429_WAIT_MS=25000
export NODE_OPTIONS="--import $HOME/.auriga/proxy/proxy-shim.mjs"

cd "$ROOT"
exec "$NODE_BIN" "$ROOT/dist/http/serve.js"
