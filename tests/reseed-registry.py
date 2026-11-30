#!/usr/bin/env python3
"""Re-seeds the workspace registry with the live masterId and checks whether it sticks."""
import http.cookiejar
import json
import os
import re
import time
import urllib.request

ROOT = "/home/yaolong/.dsh-super-agent-manager"
PROFILE = "demo"
PORT = 3083
import glob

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
opener.open(f"{base}/?token={token}").read()
request = urllib.request.Request(f"{base}/orchestrator/api/state")
request.add_header("x-orchestrator-request", "1")
request.add_header("origin", base)
master = json.load(opener.open(request, timeout=20))["masterId"]
print("  masterId:", master)

path = f"{ROOT}/data/projects/{PROFILE}/storages/workspace.json"
registry = json.load(open(path, encoding="utf-8"))
wid = registry["global"]["workspaceIds"][0]
entry = registry["tables"]["workspaces"][wid]
entry["sessionIds"] = [master]
entry["title"] = PROFILE
entry["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
json.dump(registry, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print("  wrote sessionIds =", entry["sessionIds"])

for wait in (3, 6, 10):
    time.sleep(3)
    now = json.load(open(path, encoding="utf-8"))
    ids = now["tables"]["workspaces"][wid].get("sessionIds")
    print(f"  +{wait}s  sessionIds = {ids}")
