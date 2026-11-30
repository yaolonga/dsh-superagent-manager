#!/usr/bin/env bash
# Finds which preset package fails to resolve in a bare store directory.
R="$HOME/.dsh-super-agent-manager"
NODE="$R/toolchain/node/bin/node"
PNPM="$R/toolchain/dsh/lib/node_modules/pnpm/bin/pnpm.cjs"
STORE="$R/data/plugin-store"

for pkg in "@liustack/modlens@3.27.6" "dsh-connect-workbuddy@5.32.2" "dsh-connect-doubao@0.8.3"; do
  echo "=== $pkg ==="
  out=$("$NODE" "$PNPM" add --dir "$STORE" "$pkg" 2>&1)
  if printf '%s' "$out" | grep -q "Done in"; then
    echo "  OK"
  else
    printf '%s\n' "$out" | grep -iE 'error|No matching|ERR_' | head -6 | sed 's/^/  /'
  fi
done

echo
echo "=== 最终 manifest ==="
cat "$STORE/package.json" | sed 's/^/  /'
