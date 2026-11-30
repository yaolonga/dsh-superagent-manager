#!/usr/bin/env python3
"""Compares the lark-cli config with its backup, without printing secrets."""
import json
import os

DIR = "/home/yaolong/.lark-cli-dsh-superagent"
for name in ("config.json", "config.json.bak"):
    path = os.path.join(DIR, name)
    if not os.path.exists(path):
        print(f"{name}: (不存在)")
        continue
    data = json.load(open(path, encoding="utf-8"))
    print(f"{name}: strictMode={data.get('strictMode')} apps={len(data.get('apps', []))}")
    for app in data.get("apps", []):
        secret = app.get("appSecret", "")
        print(f"  appId={app.get('appId')} secretLen={len(secret)} "
              f"head={secret[:4]!r} tail={secret[-3:]!r} fields={sorted(app)}")
