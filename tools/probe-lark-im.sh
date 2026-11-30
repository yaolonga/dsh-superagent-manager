#!/usr/bin/env bash
# Enumerate `lark-cli im` subcommands and find the one that lists chats.
R="$HOME/.dsh-super-agent-manager"
echo "=== im 子命令 ==="
"$R/bin/lark-bot" im --help 2>&1 | sed -n '/Available Commands/,/Flags/p' | head -25 | sed 's/^/  /'

echo
echo "=== 候选：chat / chats ==="
for sub in chat chats group groups list; do
  out=$("$R/bin/lark-bot" im "$sub" --help 2>&1 | head -8)
  case "$out" in
    *Unknown*|*unknown*|"") ;;
    *) echo "  --- im $sub ---"; echo "$out" | sed 's/^/    /' ;;
  esac
done
