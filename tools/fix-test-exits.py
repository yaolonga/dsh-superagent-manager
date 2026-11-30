#!/usr/bin/env python3
"""Adds `raise SystemExit(1)` to any test that prints a failure summary but exits 0."""
import pathlib
import re

TESTS = pathlib.Path("/mnt/h/projects/AI/dsh-profile-manager/tests")
PATTERN = re.compile(r'(if failures:\n(\s*)print\(f?"失败[^\n]*\n)')

for path in sorted(TESTS.glob("*.py")):
    text = path.read_text(encoding="utf-8")
    if "failures" not in text or "raise SystemExit(1)" in text:
        continue
    match = PATTERN.search(text)
    if not match:
        print(f"  跳过（没找到失败分支）：{path.name}")
        continue
    indent = match.group(2)
    patched = text[:match.end(1)] + f"{indent}raise SystemExit(1)\n" + text[match.end(1):]
    path.write_text(patched, encoding="utf-8")
    print(f"  已修正：{path.name}")
