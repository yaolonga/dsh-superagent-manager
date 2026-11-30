#!/usr/bin/env python3
"""Backfills projects/<profile>/project.json for profiles created before this app existed."""
import json
import os

BASE = "/home/yaolong/.dsh-super-agent-manager"
META = {
    "superagent": {"repo": "yaolonga/jubenrensheng-workbench", "branch": "main",
                   "allow": "yaolonga", "clone": "/home/yaolong/src/jubenrensheng-workbench"},
    "superagent2": {"repo": "yaolonga/dsh-superagent-prototype", "branch": "master",
                    "allow": "yaolonga", "clone": "/home/yaolong/src/dsh-superagent-prototype"},
}

for name, meta in META.items():
    path = f"{BASE}/projects/{name}/project.json"
    if os.path.exists(path):
        print(f"  exists, skipped: {name}")
        continue
    merged = dict(meta, backfilled=True, createdAt="2026-11-27T15:00:00Z")
    open(path, "w", encoding="utf-8").write(json.dumps(merged, ensure_ascii=False, indent=2))
    print(f"  wrote {path.replace(BASE, '~')}")
