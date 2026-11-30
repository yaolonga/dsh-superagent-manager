#!/usr/bin/env python3
"""Strips trailing commas/quotes from values in env.local, reporting only metadata.

Backs the file up first (mode 600). Values are never printed — only variable names
and length changes, so the fix can be verified without leaking secrets.
"""
import os
import re
import shutil
import time

RUNTIME = "/home/yaolong/.dsh-super-agent-manager"
PATH = f"{RUNTIME}/env.local"
DRY = os.environ.get("DRY") == "1"

stamp = time.strftime("%Y%m%d-%H%M%S")
if not DRY:
    backup = f"{PATH}.bak-{stamp}"
    shutil.copy2(PATH, backup)
    os.chmod(backup, 0o600)
    print(f"备份: {backup}")

changed = []
out = []
for raw in open(PATH, encoding="utf-8").read().splitlines():
    match = re.match(r'^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)=(.*)$', raw)
    if not match:
        out.append(raw)
        continue
    prefix, name, value = match.groups()
    original = value
    clean = value.strip()
    if clean[:1] in ('"', "'"):
        quote = clean[0]
        end = clean.find(quote, 1)
        if end > 0:
            clean = clean[1:end]
    else:
        clean = clean.split(" #")[0]
    clean = clean.strip().rstrip(",;").strip()
    if clean != original.strip().strip('"').strip("'"):
        changed.append((name, len(original.strip()), len(clean)))
    out.append(f'{prefix}{name}="{clean}"' if clean != "" else f"{prefix}{name}=")

if not DRY:
    with open(PATH, "w", encoding="utf-8") as handle:
        handle.write("\n".join(out) + "\n")
    os.chmod(PATH, 0o600)

print(f"{'变量':<34} {'原长度':>6} {'新长度':>6}")
for name, before, after in changed:
    print(f"{name:<34} {before:>6} {after:>6}")
print(f"\n共 {len(changed)} 个变量被清理{'（dry run，未写入）' if DRY else ''}")
