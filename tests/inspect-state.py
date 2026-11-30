#!/usr/bin/env python3
"""Shows doctor highlights and per-profile state (orphans included)."""
import http.cookiejar
import json
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

with opener.open(BASE + "/api/doctor", timeout=120) as response:
    doctor = json.load(response)
for check in doctor["checks"]:
    if check["id"] in ("orphan-profiles", "scope-conflicts", "runtime-python", "disk-free"):
        print(f"  {check['id']:<18} {check['status']:<5} {check['detail'][:100]}")
print(f"  summary: {doctor['summary']}")

print()
with opener.open(BASE + "/api/overview", timeout=60) as response:
    overview = json.load(response)
for profile in overview["profiles"]:
    health = profile.get("health") or {}
    print(f"  {profile['name']:<16} orphan={profile.get('orphan')} "
          f"port={profile.get('port')} state={health.get('state')} | {str(health.get('detail'))[:60]}")
