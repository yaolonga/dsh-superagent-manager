#!/usr/bin/env bash
# What does `lark-cli config init` accept?
R="$HOME/.dsh-super-agent-manager"
"$R/bin/lark-bot" config init --help 2>&1 | head -26 | sed 's/^/  /'
echo "--- strict-mode ---"
"$R/bin/lark-bot" config strict-mode --help 2>&1 | head -14 | sed 's/^/  /'
