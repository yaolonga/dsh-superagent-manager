#!/usr/bin/env bash
# Syntax-checks every source file of the profile manager (no execution).
set -uo pipefail
BASE="${DSH_SA_BASE:-$HOME/.dsh-super-agent-manager}"
NODE="$BASE/toolchain/node/bin/node"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$HERE/.." && pwd)"
ART=/mnt/h/projects/AI/dsh-superagent-prototype-verify/.artifacts
fail=0

for file in server.mjs catalog.mjs checks.mjs archive.mjs extract-tokens.mjs check-ui-syntax.mjs; do
  if "$NODE" --check "$HERE/$file" 2>/dev/null; then
    echo "  ok   $file"
  else
    echo "  FAIL $file"
    "$NODE" --check "$HERE/$file" 2>&1 | head -5 | sed 's/^/       /'
    fail=1
  fi
done

cp "$PROJECT_ROOT/public/app.js" /tmp/pm-app.mjs
if "$NODE" --check /tmp/pm-app.mjs 2>/dev/null; then
  echo "  ok   public/app.js"
else
  echo "  FAIL public/app.js"
  "$NODE" --check /tmp/pm-app.mjs 2>&1 | head -5 | sed 's/^/       /'
  fail=1
fi

if bash -n "$ART/new-project.sh" 2>/dev/null; then
  echo "  ok   new-project.sh"
else
  echo "  FAIL new-project.sh"
  bash -n "$ART/new-project.sh" 2>&1 | head -5 | sed 's/^/       /'
  fail=1
fi

exit "$fail"
