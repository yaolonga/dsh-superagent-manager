#!/usr/bin/env python3
"""Exercises every profile lifecycle API the UI calls, end to end."""
import http.cookiejar
import json
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

failures = []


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


def discover():
    """Use whichever profile is ready right now; never hardcode one that may not exist."""
    status, data = call("GET", "/api/overview")
    for profile in data.get("profiles", []):
        if (profile.get("health") or {}).get("state") == "ready" and profile.get("port"):
            return profile["name"]
    return None


PROFILE = discover()
if not PROFILE:
    print("没有就绪的 profile，跳过生命周期测试")
    raise SystemExit(0)
print(f"使用 profile：{PROFILE}")


def check(label, ok, detail=""):
    print(f"  {'✓' if ok else '✗'} {label}{(' — ' + str(detail)[:160]) if detail else ''}")
    if not ok:
        failures.append(label)


print("== overview ==")
status, overview = call("GET", "/api/overview")
names = [p["name"] for p in overview.get("profiles", [])]
check("overview 200 且包含 demo", status == 200 and PROFILE in names, names)

print("\n== detail ==")
status, detail = call("GET", f"/api/profile/{PROFILE}/detail")
check("detail 200", status == 200, str(detail)[:120])

print("\n== logs ==")
status, logs = call("GET", f"/api/profile/{PROFILE}/logs")
check("logs 200 且有内容", status == 200 and (logs.get("tail") or "").strip() != "", str(logs)[:120])

print("\n== source 读取 ==")
status, source = call("GET", f"/api/profile/{PROFILE}/source")
check("source 200", status == 200, str(source)[:120])

print("\n== service: status ==")
status, result = call("POST", f"/api/profile/{PROFILE}/service", {"action": "status"})
check("status ok", status == 200 and result.get("ok"), str(result)[:200])

print("\n== service: stop ==")
status, result = call("POST", f"/api/profile/{PROFILE}/service", {"action": "stop"})
check("stop ok", status == 200 and result.get("ok"), str(result)[:200])
time.sleep(3)
status, overview = call("GET", "/api/overview")
state = next((p["health"].get("state") for p in overview["profiles"] if p["name"] == PROFILE), None)
check("stop 后状态为 down", state == "down", state)

print("\n== service: start ==")
status, result = call("POST", f"/api/profile/{PROFILE}/service", {"action": "start"})
check("start ok", status == 200 and result.get("ok"), str(result)[:200])
time.sleep(8)
status, overview = call("GET", "/api/overview")
state = next((p["health"].get("state") for p in overview["profiles"] if p["name"] == PROFILE), None)
check("start 后状态为 ready", state == "ready", state)

print("\n== service: restart ==")
status, result = call("POST", f"/api/profile/{PROFILE}/service", {"action": "restart"})
check("restart ok", status == 200 and result.get("ok"), str(result)[:200])
time.sleep(8)
status, overview = call("GET", "/api/overview")
state = next((p["health"].get("state") for p in overview["profiles"] if p["name"] == PROFILE), None)
check("restart 后状态为 ready", state == "ready", state)

print("\n== plugins 同步 ==")
status, result = call("POST", f"/api/profile/{PROFILE}/plugins", {})
check("plugins 200", status == 200, str(result)[:200])

print("\n== source 写入（只读校验，不落盘：传空 id 应报错）==")
status, result = call("POST", f"/api/profile/{PROFILE}/source", {"id": ""})
check("空来源 id 被拒绝", status == 400, f"{status} {result}")

print("\n== remove 参数校验 ==")
status, result = call("POST", f"/api/profile/{PROFILE}/remove", {"confirm": "wrong-name"})
check("错误 confirm 被拒绝", status == 400, f"{status} {result}")

print()
if failures:
    print(f"失败 {len(failures)} 项：{failures}")
    raise SystemExit(1)
else:
    print("全部通过")
