#!/usr/bin/env python3
"""Reports whether a file contains the mojibake introduced by ANSI/UTF-8 round trips."""
import sys

SUSPECT = "锛銆鐨璁鏄闇浠绔鏉姣"
for path in sys.argv[1:]:
    try:
        text = open(path, encoding="utf-8").read()
    except Exception as error:
        print(f"{path}: 读取失败 {error}")
        continue
    bad = sum(text.count(ch) for ch in SUSPECT)
    marks = []
    for marker in ("runtime-python", "disk-archive", "portOwners", "scope-conflicts"):
        if marker in text:
            marks.append(marker)
    print(f"{path}")
    print(f"  {len(text)} 字符 · 可疑乱码 {bad} 处 · 含 {marks}")
