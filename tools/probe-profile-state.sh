#!/usr/bin/env bash
# What state are the profiles in? demo lost its project dir; jubenrensheng appeared.
R="$HOME/.dsh-super-agent-manager"
echo "=== profiles（dsh-home）==="
ls -1 "$R/dsh-home/profiles" 2>/dev/null | sed 's/^/  /'
echo "=== projects（data）==="
ls -1 "$R/data/projects" 2>/dev/null | sed 's/^/  /'
echo
echo "=== 最近归档 ==="
ls -1t "$R/_archive/removed-profiles" 2>/dev/null | head -6 | sed 's/^/  /'
echo
echo "=== jubenrensheng 的 project.json ==="
cat "$R/data/projects/jubenrensheng/project.json" 2>/dev/null | sed 's/^/  /'
echo
echo "=== demo 的 profile 目录 ==="
ls -1 "$R/dsh-home/profiles/demo" 2>/dev/null | head | sed 's/^/  /'
