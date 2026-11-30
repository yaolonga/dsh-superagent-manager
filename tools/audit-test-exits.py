#!/usr/bin/env python3
"""Every test script must exit non-zero when it reports a failure."""
import pathlib
import re

TESTS = pathlib.Path("/mnt/h/projects/AI/dsh-profile-manager/tests")
PATTERN = re.compile(r"if failures:\s*\n\s*print\(f\"失败")

for path in sorted(TESTS.glob("*.py")):
    text = path.read_text(encoding="utf-8")
    if "failures" not in text:
        continue
    has_exit = "raise SystemExit(1)" in text
    marker = PATTERN.search(text)
    print(f"  {path.name:<32} 报告失败={'失败' in text and marker is not None} 非零退出={has_exit}")
