#!/usr/bin/env python3
"""Smoke-tests the profile manager: auth, assets, overview, details and the environment check."""
import http.cookiejar
import json
import time
import urllib.error
import urllib.request

PORT = 3090
BASE = f"http://127.0.0.1:{PORT}"
TOKEN = open("/home/yaolong/.dsh-super-agent-manager/state/token", encoding="utf-8").read().strip()

jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

try:
    with opener.open(f"{BASE}/", timeout=15) as response:
        print(f"no token    -> {response.status}")
except urllib.error.HTTPError as error:
    print(f"no token    -> {error.code} (expected 401)")

with opener.open(f"{BASE}/?token={TOKEN}", timeout=15) as response:
    html = response.read().decode("utf-8")
print(f"page        -> 200, {len(html)} bytes, tokens.css linked: {'/tokens.css' in html}, app.js linked: {'/app.js' in html}")

for asset in ("/tokens.css", "/app.css", "/app.js"):
    with opener.open(BASE + asset, timeout=15) as response:
        body = response.read()
    print(f"asset {asset:<12} -> {response.status}, {len(body)} bytes")

with opener.open(f"{BASE}/api/overview", timeout=30) as response:
    data = json.load(response)
print(f"\nruntime: {data['runtime']}")
print(f"models:  {data['models']['provider']} / {data['models']['model']} ({len(data['models']['providers'])} providers)")
for profile in data["profiles"]:
    print(f"  {profile.get('name'):<12} :{profile.get('port') or '—'}  "
          f"{(profile.get('health') or {}).get('state')}  repo={profile.get('repo')}")

started = time.time()
with opener.open(f"{BASE}/api/doctor", timeout=180) as response:
    doctor = json.load(response)
print(f"\ndoctor: {doctor['summary']} in {time.time()-started:.1f}s")
groups = {}
for check in doctor["checks"]:
    key = check["id"].split(":")[0]
    groups.setdefault(check["status"], []).append(check)
for status in ("fail", "warn"):
    for check in groups.get(status, []):
        print(f"  {status.upper():<4} {check['title']}: {check['detail']}")
print(f"  ok   {len(groups.get('ok', []))} 项通过")
