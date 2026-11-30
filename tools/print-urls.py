#!/usr/bin/env python3
"""Prints the current clickable URLs: the manager and each deployment's panel."""
import glob
import http.cookiejar
import os
import re
import urllib.error
import urllib.request

BASE = "/home/yaolong/.dsh-super-agent-manager"
LOGS = f"{BASE}/source/.artifacts"


def panel_token(port):
    for path in sorted(glob.glob(f"{LOGS}/*.log"), key=os.path.getmtime, reverse=True):
        text = open(path, encoding="utf-8", errors="replace").read()
        hit = re.search(rf"http://127\.0\.0\.1:{port}/\?token=([A-Za-z0-9_-]+)", text)
        if hit:
            return hit.group(1)
    return None


def check(url):
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    try:
        with opener.open(url, timeout=20) as response:
            return response.status, len(response.read())
    except urllib.error.HTTPError as error:
        return error.code, 0
    except Exception as error:
        return str(error), 0


manager_token = open(f"{BASE}/state/token", encoding="utf-8").read().strip()
manager = f"http://127.0.0.1:3090/?token={manager_token}"
status, size = check(manager)
print(f"manager  {status}  {size} bytes  {manager}")

for port in (3082, 3083):
    token = panel_token(port)
    if not token:
        print(f"panel {port}: no token found")
        continue
    url = f"http://127.0.0.1:{port}/?token={token}"
    status, size = check(url)
    print(f"panel {port}  {status}  {size} bytes  {url}")
