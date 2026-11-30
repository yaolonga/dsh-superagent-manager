#!/usr/bin/env bash
# Repoints the dev/test scripts at the new root layout.
set -uo pipefail
D=/mnt/h/projects/AI/dsh-profile-manager
OLD=/home/yaolong/.dsh-super-agent-manager
NEW=/home/yaolong/.dsh-super-agent-manager

cd "$D" || exit 1
for file in *.py *.sh; do
  [ -f "$file" ] || continue
  sed -i \
    -e "s#$OLD/manager/token#$NEW/state/token#g" \
    -e "s#$OLD/manager/catalog.json#$NEW/state/catalog.json#g" \
    -e "s#$OLD/dsh-home#$NEW/dsh-home#g" \
    -e "s#$OLD/plugin-store#$NEW/data/plugin-store#g" \
    -e "s#$OLD/projects#$NEW/data/projects#g" \
    -e "s#$OLD/models.patch.yml#$NEW/config/models.patch.yml#g" \
    -e "s#$OLD/env.local#$NEW/config/env.local#g" \
    -e "s#$OLD#$NEW#g" \
    "$file"
done
echo "repointed $(ls -1 *.py *.sh 2>/dev/null | wc -l) scripts"
grep -l 'local/share/dsh-superagent-prototype' *.py *.sh 2>/dev/null | sed 's/^/  仍残留: /' || echo "  无残留"
