#!/usr/bin/env python3
"""Shows the recreated profile's source configuration and health."""
import http.cookiejar
import json
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

source = json.load(opener.open(f"{BASE}/api/profile/jubenrensheng/source"))
print("sources:", json.dumps(source.get("sources"), ensure_ascii=False))
print("project:", json.dumps(source.get("project"), ensure_ascii=False))

detail = json.load(opener.open(f"{BASE}/api/profile/jubenrensheng/detail"))
state = detail.get("state") or {}
health = state.get("health") or {}
print("health:", {k: v for k, v in health.items() if isinstance(v, str)})
print("setup:", json.dumps(state.get("setup"), ensure_ascii=False))
print("errors:", json.dumps(state.get("errors"), ensure_ascii=False))
