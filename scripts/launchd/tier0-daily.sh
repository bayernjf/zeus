#!/bin/zsh
# Canonical launchd wrapper for the 09:00 Tier 0 daily card.
#
# Same runtime pin and path derivation as tier0-serve.sh; the local wrapper
# under data/ is now only a compatibility shim. TIER0_DAILY_ACCEPT stays on for
# unattended runs, so a clean in_review card closes its own loop.
set -eu

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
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
export ZEUS_BASE_URL=http://127.0.0.1:8787
# T0-M8: an unattended 09:00 run closes its own loop (accept + merge back to dev).
export TIER0_DAILY_ACCEPT=1

cd "$ROOT"
exec "$NODE_BIN" "$ROOT/scripts/tier0-daily-card.mjs"
