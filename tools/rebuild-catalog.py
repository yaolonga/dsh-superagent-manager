#!/usr/bin/env python3
"""Rebuilds the shared plugin catalog as the union of the existing profiles."""
import http.cookiejar
import json
import urllib.request

BASE = "http://127.0.0.1:3090"
TOKEN = open("/home/yaolong/.dsh-super-agent-manager/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def call(method, path, payload=None):
    request = urllib.request.Request(BASE + path, method=method)
    if payload is not None:
        request.data = json.dumps(payload).encode()
        request.add_header("content-type", "application/json")
    with opener.open(request, timeout=120) as response:
        return json.load(response)


for profile in ("superagent", "superagent2"):
    result = call("POST", "/api/catalog/import", {"from": profile})
    print(f"  {profile}: +{result['added']}（该 profile 共 {result['total']} 个依赖）")

catalog = call("GET", "/api/catalog")
print(f"\n最终清单 {len(catalog['catalog']['plugins'])} 项：")
for entry in catalog["catalog"]["plugins"]:
    print(f"  {entry['spec']:<52} {entry['source']}")
