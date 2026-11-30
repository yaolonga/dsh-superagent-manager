#!/usr/bin/env python3
"""Deletes both existing profiles through the manager's own archive flow."""
import http.cookiejar
import json
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
OLD = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{OLD}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def call(method, path, payload=None, timeout=300):
    request = urllib.request.Request(BASE + path, method=method)
    if payload is not None:
        request.data = json.dumps(payload).encode()
        request.add_header("content-type", "application/json")
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode() or "{}")


status, overview = call("GET", "/api/overview")
print("删除前：")
for profile in overview["profiles"]:
    print(f"  {profile['name']:<14} :{profile['port']}  {profile['health'].get('state')}")

for name in ("superagent", "superagent2"):
    status, result = call("POST", f"/api/profile/{name}/remove", {"confirm": name})
    print(f"\n删除 {name} -> {status}")
    print(f"  {json.dumps(result, ensure_ascii=False)[:200]}")

status, overview = call("GET", "/api/overview")
print(f"\n删除后 profile 数：{len(overview['profiles'])}")
