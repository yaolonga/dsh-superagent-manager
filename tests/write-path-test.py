#!/usr/bin/env python3
"""Exercises the manager's write paths without disrupting anything: a status call and
an idempotent model save."""
import http.cookiejar
import json
import urllib.request

PORT = 3090
BASE = f"http://127.0.0.1:{PORT}"
TOKEN = open("/home/yaolong/.dsh-super-agent-manager/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def post(path, payload):
    request = urllib.request.Request(BASE + path, data=json.dumps(payload).encode(), method="POST")
    request.add_header("content-type", "application/json")
    try:
        with opener.open(request, timeout=180) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode() or "{}")


status, overview = (lambda: (200, json.load(opener.open(f"{BASE}/api/overview", timeout=30))))()
models = overview["models"]

print("== service status (read-only action) ==")
code, body = post("/api/profile/superagent/service", {"action": "status"})
print(f"  {code} ok={body.get('ok')} first lines:")
for line in (body.get("output") or "").splitlines()[:6]:
    print("   ", line)

print("\n== idempotent model save (writes the same values back) ==")
code, body = post("/api/models", {"provider": models["provider"], "model": models["model"]})
print(f"  {code} {json.dumps(body, ensure_ascii=False)}")

code, after = (lambda: (200, json.load(opener.open(f"{BASE}/api/overview", timeout=30))))()
print(f"\n== re-read models ==\n  {after['models']['provider']} / {after['models']['model']}")

print("\n== guard rails ==")
code, body = post("/api/profile", {"name": "Bad Name", "port": 3999, "repo": "x/y"})
print(f"  bad name    -> {code} {body.get('error')}")
code, body = post("/api/profile", {"name": "okname", "port": 99999, "repo": "x/y"})
print(f"  bad port    -> {code} {body.get('error')}")
code, body = post("/api/profile", {"name": "okname", "port": 3999, "repo": "no-slash"})
print(f"  bad repo    -> {code} {body.get('error')}")
code, body = post("/api/profile/superagent/remove", {"confirm": "nope"})
print(f"  remove bad  -> {code} {body.get('error')}")
