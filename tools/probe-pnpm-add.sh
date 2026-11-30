#!/usr/bin/env bash
# Reproduces the "pnpm add into the plugin store" path manually.
set -uo pipefail
BASE="$HOME/.dsh-super-agent-manager"
export PATH="$BASE/toolchain/node/bin:$PATH"
STORE="$BASE/data/plugin-store"
mkdir -p "$STORE"
if [ ! -f "$STORE/package.json" ]; then
  printf '{"name":"dsh-plugin-store","private":true,"version":"0.0.0"}\n' > "$STORE/package.json"
fi
cd /tmp
echo "== pnpm add --dir =="
pnpm add --dir "$STORE" dsh-plan-note 2>&1 | tail -15
echo "== store manifest =="
cat "$STORE/package.json"
