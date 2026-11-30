#!/usr/bin/env python3
"""Verifies that a freshly created profile's workspace registry points at the session
the running service actually uses (the bug that broke opening the main session)."""
import glob
import http.cookiejar
import json
import os
import re
import sys
import time
import urllib.request

ROOT = "/home/yaolong/.dsh-super-agent-manager"


def discover():
    """Pick the first profile the manager reports as ready, so the suite never hardcodes one."""
    token = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    opener.open(f"http://127.0.0.1:3090/?token={token}", timeout=15).read()
    with opener.open("http://127.0.0.1:3090/api/overview", timeout=60) as response:
        data = json.load(response)
    for profile in data.get("profiles", []):
        if (profile.get("health") or {}).get("state") == "ready" and profile.get("port"):
            return profile["name"], int(profile["port"])
    return None, None


if len(sys.argv) > 2:
    PROFILE, PORT = sys.argv[1], int(sys.argv[2])
else:
    PROFILE, PORT = discover()
    if not PROFILE:
        print("没有就绪的 profile，跳过")
        raise SystemExit(0)
    print(f"自动选择 profile：{PROFILE} :{PORT}")

logs = sorted(glob.glob(f"{ROOT}/bundles/dsh-superagent/.artifacts/dsh-superagent-{PROFILE}-*.log"),
              key=os.path.getmtime, reverse=True)
token = None
for log in logs:
    match = re.search(rf"http://127\.0\.0\.1:{PORT}/\?token=([A-Za-z0-9_-]+)",
                      open(log, encoding="utf-8", errors="replace").read())
    if match:
        token = match.group(1)
        break

base = f"http://127.0.0.1:{PORT}"
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

# The service may be mid-restart when a suite runs right after another one: wait for it.
state = {}
deadline = time.time() + 60
while time.time() < deadline:
    try:
        opener.open(f"{base}/?token={token}", timeout=10).read()
        request = urllib.request.Request(f"{base}/orchestrator/api/state")
        request.add_header("x-orchestrator-request", "1")
        request.add_header("origin", base)
        state = json.load(opener.open(request, timeout=20))
        if state.get("masterId"):
            break
    except Exception:
        pass
    time.sleep(3)

master = state.get("masterId")
registry_path = f"{ROOT}/data/projects/{PROFILE}/storages/workspace.json"
registry = json.load(open(registry_path, encoding="utf-8"))
workspaces = registry.get("tables", {}).get("workspaces", {})
registered = [sid for ws in workspaces.values() for sid in ws.get("sessionIds", [])]
workspace_paths = [ws.get("path") for ws in workspaces.values()]

encoded = None
sessions_root = f"{ROOT}/data/projects/{PROFILE}/sessions"
candidates = glob.glob(f"{sessions_root}/*")
master_dir = next((os.path.join(c, master) for c in candidates if master and os.path.isdir(os.path.join(c, master))), None)

print(f"  masterId (API)        : {master}")
print(f"  registry sessionIds   : {registered}")
print(f"  registry workspace path: {workspace_paths}")
print(f"  workspace path exists : {all(os.path.isdir(p) for p in workspace_paths if p)}")
print(f"  master session on disk: {bool(master_dir)}")
print(f"  session dirs          : {sorted(os.listdir(candidates[0])) if candidates else '(missing)'}")
print()
ok = bool(master) and master in registered and bool(master_dir)
print("  结论:", "✓ 注册表与真实 master 一致，主 session 可打开" if ok
      else "✗ 不一致 —— 主 session 会打不开")
sys.exit(0 if ok else 1)
