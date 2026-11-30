#!/usr/bin/env bash
# Deploys the manager into the root's web/ and starts it in tmux (loopback only).
#
#   ./run.sh                 # 默认端口 3090
#   PORT=3091 ./run.sh
#   DSH_SAM_ROOT=/other ./run.sh
set -euo pipefail

ROOT="${DSH_SAM_ROOT:-$HOME/.dsh-super-agent-manager}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="$ROOT/web"
PORT="${PORT:-3090}"
SESSION=dsh-profile-manager
NODE="$ROOT/toolchain/node/bin/node"
TOKEN_FILE="$ROOT/state/token"
LOG="$ROOT/logs/manager.log"

if [ ! -x "$NODE" ]; then
  echo "缺少运行时：$NODE" >&2
  echo "先执行：bash $SRC/bin/init" >&2
  exit 1
fi

mkdir -p "$DEST" "$ROOT/state" "$ROOT/logs"
# Only runtime code goes in: sync-web also clears anything stray left there.
bash "$SRC/bin/sync-web" --root "$ROOT"

if [ ! -s "$TOKEN_FILE" ]; then
  "$NODE" -e 'process.stdout.write(require("node:crypto").randomBytes(18).toString("base64url"))' > "$TOKEN_FILE"
  chmod 600 "$TOKEN_FILE"
fi
TOKEN="$(cat "$TOKEN_FILE")"

tmux has-session -t "$SESSION" 2>/dev/null && tmux kill-session -t "$SESSION"
: > "$LOG"
tmux new-session -d -s "$SESSION" -c "$DEST" \
  "DSH_SA_BASE=$ROOT $NODE $DEST/cli.mjs --port $PORT >> $LOG 2>&1"

for _ in $(seq 1 25); do
  if grep -q "dsh-profile-manager: http" "$LOG" 2>/dev/null; then break; fi
  sleep 0.4
done

echo "started in tmux session: $SESSION  (root: $ROOT)"
grep -o "http://127.0.0.1:$PORT/?token=[A-Za-z0-9_-]*" "$LOG" | tail -1 || { echo "startup failed:"; tail -20 "$LOG"; exit 1; }
