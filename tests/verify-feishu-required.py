#!/usr/bin/env python3
"""Feishu source: a chat is now required; saving with the real chat must actually work."""
import http.cookiejar
import json
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
PROFILE = "demo"
CHAT = "oc_ff745bebc2498948ed90181107c2eec0"
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

failures = []


def call(method, path, payload=None, timeout=900):
    request = urllib.request.Request(BASE + path, method=method)
    if payload is not None:
        request.data = json.dumps(payload).encode()
        request.add_header("content-type", "application/json")
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode() or "{}")


def check(label, ok, detail=""):
    print(f"  {'✓' if ok else '✗'} {label}{(' — ' + str(detail)[:180]) if detail else ''}")
    if not ok:
        failures.append(label)


print("== 1. 不选群、也不开「所有群」→ 应被拒绝 ==")
status, result = call("POST", f"/api/profile/{PROFILE}/source", {
    "id": "feishu", "feishuRow": True,
    "value": {"enabled": True, "config": {
        "cli": f"{ROOT}/bin/lark-bot", "chats": [], "directMessages": False, "otherChats": "none"}},
})
check("空群被拒绝", status == 400, result.get("error"))

print("\n== 2. 选真实群（来源配置）→ 应成功 ==")
status, result = call("POST", f"/api/profile/{PROFILE}/source", {
    "id": "feishu", "feishuRow": True, "restart": False,
    "value": {"enabled": True, "config": {
        "cli": f"{ROOT}/bin/lark-bot",
        "chats": [{"chatId": CHAT, "name": "人生剧本项目", "listen": "mentions"}],
        "directMessages": False, "otherChats": "none",
    }},
    "meta": {"feishu": {"chatId": CHAT, "name": "人生剧本项目", "listen": "mentions",
                        "syncChat": CHAT, "otherChats": "none"}},
})
check("来源保存成功", status == 200, str(result)[:200])

print("\n== 2b. 名单同步群写进 policy（不是 source）==")
status, result = call("POST", f"/api/profile/{PROFILE}/feishu-sync", {"syncChat": CHAT})
check("policy 写入成功", status == 200 and result.get("syncChat") == CHAT, str(result)[:200])

print("\n== 3. 等重启并确认来源就绪 ==")
for attempt in range(10):
    time.sleep(5)
    status, detail = call("GET", f"/api/profile/{PROFILE}/detail")
    state = detail.get("state") or {}
    health = state.get("health") or {}
    setup = state.get("setup") or {}
    feishu = health.get("feishu") or {}
    print(f"  +{(attempt+1)*5}s feishu={feishu.get('state')} problem={setup.get('feishuProblem')}")
    if health.get("runtime") == "ready":
        break
check("飞书来源不是失败态", feishu.get("state") not in ("failed", None), feishu.get("state"))

print("\n== 4. 回读来源配置 ==")
status, source = call("GET", f"/api/profile/{PROFILE}/source")
print(f"  sources={[s['id'] for s in source.get('sources', [])]}")
print(f"  project.feishu={json.dumps((source.get('project') or {}).get('feishu'), ensure_ascii=False)}")
check("来源列表含 feishu", any(s["id"] == "feishu" for s in source.get("sources", [])))

print()
if failures:
    print(f"失败 {len(failures)} 项：{failures}")
    raise SystemExit(1)
else:
    print("全部通过")
