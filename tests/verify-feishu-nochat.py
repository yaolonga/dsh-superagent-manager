#!/usr/bin/env python3
"""Saves the Feishu source with no chat id (mentions in any joined chat) and checks health."""
import http.cookiejar
import json
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
PROFILE = "demo"
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def call(method, path, payload=None, timeout=600):
    request = urllib.request.Request(BASE + path, method=method)
    if payload is not None:
        request.data = json.dumps(payload).encode()
        request.add_header("content-type", "application/json")
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode() or "{}")


print("== 不填群 id 保存飞书来源 ==")
status, result = call("POST", f"/api/profile/{PROFILE}/source", {
    "id": "feishu",
    "feishuRow": True,
    "value": {"enabled": True, "config": {
        "cli": f"{ROOT}/bin/lark-bot",
        "chats": [],
        "directMessages": False,
        "otherChats": "mentions",
    }},
    "meta": {"feishu": {"chatId": None, "listen": "mentions"}},
})
print(f"  {status} {json.dumps(result, ensure_ascii=False)[:300]}")

print("\n== 等重启并检查来源状态 ==")
for attempt in range(12):
    time.sleep(5)
    status, detail = call("GET", f"/api/profile/{PROFILE}/detail")
    state = detail.get("state") or {}
    health = state.get("health") or {}
    feishu = health.get("feishu") or {}
    setup = state.get("setup") or {}
    print(f"  +{(attempt+1)*5}s runtime={health.get('runtime')} feishu={feishu.get('state')} "
          f"feishuProblem={setup.get('feishuProblem')}")
    if health.get("runtime") == "ready":
        break

print("\n== 来源列表 ==")
status, source = call("GET", f"/api/profile/{PROFILE}/source")
print(f"  sources={source.get('sources')}")
print(f"  project.feishu={json.dumps((source.get('project') or {}).get('feishu'), ensure_ascii=False)}")
