#!/usr/bin/env bash
# Watch one profile's process tree for 90s with no manager activity: does it restart itself?
R="$HOME/.dsh-super-agent-manager"
NAME="${1:-jubenrensheng}"
for i in $(seq 1 18); do
  pids=$(pgrep -af "dsh .*--profile $NAME" | awk '{print $1":"$2}' | tr '\n' ' ')
  ts=$(date +%H:%M:%S)
  printf '  %s  %s\n' "$ts" "$pids"
  sleep 5
done
