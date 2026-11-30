#!/usr/bin/env bash
# Reproduces the preset failure and tries the peer-related flags.
R="$HOME/.dsh-super-agent-manager"
NODE="$R/toolchain/node/bin/node"
PNPM="$R/toolchain/dsh/lib/node_modules/pnpm/bin/pnpm.cjs"
STORE="$R/data/plugin-store"

echo "=== 单个包，默认参数 ==="
"$NODE" "$PNPM" add --dir "$STORE" dshmarket@1.84.2 2>&1 | tail -6 | sed 's/^/  /'

echo
echo "=== 单个包，--auto-install-peers=false ==="
"$NODE" "$PNPM" add --dir "$STORE" --config.auto-install-peers=false dshmarket@1.84.2 2>&1 | tail -6 | sed 's/^/  /'

echo
echo "=== store manifest ==="
cat "$STORE/package.json" 2>/dev/null | sed 's/^/  /'
