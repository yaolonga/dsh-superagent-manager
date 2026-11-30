#!/usr/bin/env python3
"""Removes leftover `probe-provider` fragments from models.patch.yml.

The old saveProvider inserted a provider body at the end of the llm-pi-ai block, which
could land inside the previous provider's model list. This deletes those fragments and
verifies the file parses again.
"""
import re
import subprocess
import sys

ROOT = "/home/yaolong/.dsh-super-agent-manager"
PATH = f"{ROOT}/config/models.patch.yml"
NODE = f"{ROOT}/toolchain/node/bin/node"

lines = open(PATH, encoding="utf-8").read().split("\n")

start_re = re.compile(r"^\s*(probe-provider:|displayName:\s*Probe\s*$)")
end_re = re.compile(r"^\s*- id:\s*probe-large\s*$")

removed = 0
while True:
    start = next((i for i, line in enumerate(lines) if start_re.match(line)), None)
    if start is None:
        break
    end = next((i for i in range(start, len(lines)) if end_re.match(lines[i])), None)
    if end is None:
        end = start
    # The model entry is followed by name/input/text/image lines.
    end = min(end + 5, len(lines))
    # Swallow a trailing blank line so the file keeps tidy spacing.
    while end < len(lines) and lines[end].strip() == "":
        end += 1
    del lines[start:end]
    removed += end - start

open(PATH, "w", encoding="utf-8").write("\n".join(lines))
print(f"删除 {removed} 行")

result = subprocess.run([f"{ROOT}/bin/dsh", "--profile", "demo", "--dump-config"],
                        capture_output=True, text=True)
print(f"dump-config: {'OK' if result.returncode == 0 else 'FAIL'}")
if result.returncode != 0:
    print(result.stderr.strip()[:600])
    sys.exit(1)
print(f"组装后的配置 {len(result.stdout)} 字节")
