#!/usr/bin/env bash
# What does the policy's "sync chat" field do, and what are the admission semantics?
B="$HOME/.dsh-super-agent-manager/bundles/dsh-superagent/src"
echo "=== policy 里的来源字段 ==="
grep -n "key: '" "$B/policy.ts" | sed -n '1,24p' | sed 's/^/  /'

echo
echo "=== syncChat 的实现 ==="
grep -rn 'syncChat' "$B" --include=*.ts | head -12 | sed 's/^/  /'

echo
echo "=== admitted / observe 语义（谁能发起工作）==="
grep -n 'admissionOf' -A 12 "$B/policy.ts" | head -24 | sed 's/^/  /'
