#!/usr/bin/env bash
# Does lark-cli expose "list chats the bot is in"?
R="$HOME/.dsh-super-agent-manager"
echo "=== lark-cli 顶层命令 ==="
"$R/bin/lark-bot" --help 2>&1 | sed -n '/Available Commands/,/Flags/p' | head -30 | sed 's/^/  /'

echo
echo "=== 含 chat 的命令 ==="
"$R/bin/lark-bot" --help 2>&1 | grep -iE 'chat|im|group' | head -10 | sed 's/^/  /'

echo
echo "=== 尝试 im / chat 子命令帮助 ==="
for sub in chat im message; do
  out=$("$R/bin/lark-bot" "$sub" --help 2>&1 | head -12)
  case "$out" in
    *"Unknown command"*|*"unknown"*) ;;
    *) echo "  --- $sub ---"; echo "$out" | sed 's/^/    /' ;;
  esac
done
