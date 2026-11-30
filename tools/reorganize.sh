#!/usr/bin/env bash
# Moves dev helpers into tools/ and verification scripts into tests/, keeps the root
# holding only runtime code. Idempotent: already-moved files are skipped.
set -uo pipefail
P=/mnt/h/projects/AI/dsh-profile-manager
cd "$P" || exit 1
mkdir -p tools tests

# Dev helpers: code generation, probing, one-off refactors.
TOOLS="extract-tokens.mjs check-ui-syntax.mjs dev-check.sh check-all.sh dev-refactor.sh
make-templates.sh repoint-scripts.sh repoint-scripts2.sh repoint-scripts3.sh
cleanup-layout.sh show-tree.sh template-refs.sh find-logo.sh find-routes.sh fetch-logo.sh
probe-market.sh probe-pnpm-add.sh probe-tools.sh probe-default-home.sh probe-dsh-home.sh
probe-panel-session.sh probe-session-api.sh
diagnose-create.sh diagnose-session.sh diagnose-401.py
inspect-runtime.sh inspect-failed-profile.sh compare-archive.sh start-service.sh
_refactor-paths.mjs _refactor-checks.mjs _refactor-server.mjs _fix-imports.mjs
clean-env-keys.py backfill-project-json.py print-urls.py"

# Verification: smoke tests, e2e flows, consistency checks.
TESTS="smoke-test.py catalog-test.py library-test.py upload-test.py provider-test.py
provider-401-test.py provider-key-test.py write-path-test.py e2e-create-test.py
delete-profiles.py recreate-profile.py reseed-registry.py verify-master-session.py
verify-created.sh fresh-create.sh fresh-create2.sh check-profile.py check-brand.py
check-demo-sessions.sh test-restart-seed.sh auth-test.sh cli-test.sh"

moved=0
for file in $TOOLS; do
  [ -f "$file" ] && { mv -f "$file" tools/; moved=$((moved+1)); }
done
for file in $TESTS; do
  [ -f "$file" ] && { mv -f "$file" tests/; moved=$((moved+1)); }
done
echo "  moved $moved files"
rm -f bin/bootstrap && echo "  removed obsolete bin/bootstrap (superseded by bin/init)"

echo
echo "=== 根目录现在只剩运行时代码 ==="
ls -1 | sed 's/^/  /'
echo
echo "=== tests/ ==="
ls -1 tests | tr '\n' ' ' | sed 's/^/  /'; echo
echo "=== tools/ ==="
ls -1 tools | tr '\n' ' ' | sed 's/^/  /'; echo
