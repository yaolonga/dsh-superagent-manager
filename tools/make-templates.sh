#!/usr/bin/env bash
# Turns the live shim set into parameterised templates (@ROOT@ / @DSH_HOME@).
set -euo pipefail
SRC="$HOME/.local/share/dsh-superagent-prototype/bin"
DST=/mnt/h/projects/AI/dsh-profile-manager/templates/bin
mkdir -p "$DST"
rm -rf "${DST:?}"/*
# bin/gh is a symlink into the toolchain, not a shim: init recreates it after installing gh.
for file in "$SRC"/*; do
  name=$(basename "$file")
  if [ -L "$file" ]; then
    printf '  skip symlink: %s -> %s\n' "$name" "$(readlink "$file")"
    continue
  fi
  cp -f "$file" "$DST"/
done
cd "$DST"

# Rewrite the two things that are machine specific: the root and the DSH home.
sed -i \
  -e 's#^BASE="\$HOME/\.local/share/dsh-superagent-prototype"$#BASE="@ROOT@"#' \
  -e 's#/home/yaolong/\.local/share/dsh-superagent-prototype#@ROOT@#g' \
  -e 's#\$HOME/\.local/share/dsh-superagent-prototype#@ROOT@#g' \
  -e 's#"\$BASE/dsh-home"#"@DSH_HOME@"#g' \
  -e "s#'\$BASE/dsh-home'#'@DSH_HOME@'#g" \
  -e 's#\$BASE/dsh-home#@DSH_HOME@#g' \
  *

echo "=== 剩余硬编码（应为空）==="
grep -rn 'yaolong\|dsh-home"' . | head -20 || echo "  （无）"
echo
echo "=== 模板清单 ==="
for f in *; do printf '  %-24s %s\n' "$f" "$(head -c 60 "$f" | tr -d '\n')"; done
