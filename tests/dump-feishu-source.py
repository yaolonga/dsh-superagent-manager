#!/usr/bin/env python3
"""Full Feishu error text plus the source's cli path."""
import http.cookiejar
import json
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
PROFILE = "jubenrensheng"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def get(path, timeout=180):
    with opener.open(BASE + path, timeout=timeout) as response:
        return json.load(response)


detail = get(f"/api/profile/{PROFILE}/detail")
feishu = ((detail.get("state") or {}).get("health") or {}).get("feishu") or {}
print("=== feishu 完整 detail ===")
print(feishu.get("detail"))

source = get(f"/api/profile/{PROFILE}/source")
config = {}
for block in (source.get("blocks") or {}).items():
    pass
print("\n=== 来源配置（原样）===")
print(json.dumps(source, ensure_ascii=False, indent=2)[:1800])
