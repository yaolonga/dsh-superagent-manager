#!/usr/bin/env bash
# Lists every $BASE/<subpath> the shim templates depend on.
set -uo pipefail
D=/mnt/h/projects/AI/dsh-profile-manager/templates/bin
grep -ohE '\$BASE/[A-Za-z0-9_.-]+' "$D"/* 2>/dev/null | sort | uniq -c | sort -rn
echo "--- 单引号形式 ---"
grep -ohE '\$\{BASE\}/[A-Za-z0-9_.-]+' "$D"/* 2>/dev/null | sort | uniq -c | sort -rn
