#!/usr/bin/env python3
"""Why did the bot not answer? Inspect the Feishu source state, policy and logs."""
import http.cookiejar
import json
import re
import glob
import os
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
PROFILE = "jubenrensheng"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def get(path, timeout=180):
    with opener.open(BASE + path, timeout=timeout) as response:
        return json.load(response)


detail = get(f"/api/profile/{PROFILE}/detail")
state = detail.get("state") or {}
health = state.get("health") or {}
setup = state.get("setup") or {}
print("=== 总体 ===")
print(f"  runtime: {health.get('runtime')}")
for key in ("github", "feishu", "history"):
    part = health.get(key) or {}
    if part:
        print(f"  {key:<8}: {part.get('state')} | {str(part.get('detail'))[:180]}")
print(f"  setup.problem: {setup.get('problem')}")
errors = state.get("errors") or {}
for key, value in list(errors.items())[:6]:
    print(f"  error {key}: {str(value)[:200]}")

print("\n=== 来源状态 ===")
sources = detail.get("sources")
if isinstance(sources, dict):
    sources = sources.get("sources")
for source in (sources or []):
    print(f"  {source.get('id')}: enabled={source.get('enabled')} state={source.get('state')} rev={source.get('revision')}")

print("\n=== 最近日志里的飞书相关行 ===")
logs = sorted(glob.glob(f"{ROOT}/logs/*{PROFILE}*.log"), key=os.path.getmtime, reverse=True)
if not logs:
    logs = sorted(glob.glob(f"{ROOT}/bundles/dsh-superagent/.artifacts/*{PROFILE}*.log"),
                  key=os.path.getmtime, reverse=True)
print(f"  日志文件: {logs[0] if logs else '（没找到）'}")
if logs:
    text = open(logs[0], encoding="utf-8", errors="replace").read()
    lines = [line for line in text.splitlines()
             if re.search(r"feishu|lark|event|message|ticket|policy|admission", line, re.I)]
    for line in lines[-25:]:
        print(f"    {line[:220]}")
