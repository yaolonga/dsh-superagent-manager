#!/usr/bin/env python3
"""The core bundle must be listed as 核心 and must refuse removal."""
import http.cookiejar
import json
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def call(method, path, payload=None):
    request = urllib.request.Request(BASE + path, method=method)
    if payload is not None:
        request.data = json.dumps(payload).encode()
        request.add_header("content-type", "application/json")
    try:
        with opener.open(request, timeout=120) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode() or "{}")


status, catalog = call("GET", "/api/catalog")
print("已下载插件库：")
for item in catalog["downloaded"]:
    kind = "核心（不可移除）" if item["core"] else ("缓存" if item["present"] else "在 profile 内装")
    print(f"  {item['name']:<26} {item['version']:<10} {kind}")

print("\n== 尝试移除核心插件（应被拒绝）==")
status, result = call("POST", "/api/plugin/remove", {"name": "dsh-superagent"})
print(f"  {status} {result.get('error') or result}")

print("\n== 尝试移除普通插件再装回（验证可移除）==")
status, result = call("POST", "/api/plugin/remove", {"name": "dshmarket"})
print(f"  remove dshmarket -> {status} {str(result)[:120]}")

print("\n== 创建 profile 时核心不应被重复传入 ==")
status, overview = call("GET", "/api/overview")
print(f"  profiles: {[(p['name'], p['health'].get('state')) for p in overview['profiles']]}")
