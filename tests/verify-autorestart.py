#!/usr/bin/env python3
"""Verifies the plugin library visibility fix and the auto-restart behaviour."""
import http.cookiejar
import json
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def call(method, path, payload=None, timeout=600):
    request = urllib.request.Request(BASE + path, method=method)
    if payload is not None:
        request.data = json.dumps(payload).encode()
        request.add_header("content-type", "application/json")
    with opener.open(request, timeout=timeout) as response:
        return json.load(response)


catalog = call("GET", "/api/catalog")
print("已下载插件库：")
for item in catalog["downloaded"]:
    mark = "缓存" if item["present"] else "需 profile 内装"
    print(f"  {item['name']:<26} {item['version']:<10} {item['source']:<8} {mark}")

models = catalog["providers"]["default"]
print(f"\n共享默认模型：{models['provider']} / {models['model']}")

print("\n== 保存同一份默认模型（应触发空闲 profile 自动重启）==")
result = call("POST", "/api/models", {"provider": models["provider"], "model": models["model"]})
print(f"  restarted={result.get('restarted')} skipped={result.get('skipped')}")

overview = call("GET", "/api/overview")
print("\nprofile 状态：", [(p["name"], p["health"].get("state")) for p in overview["profiles"]])
