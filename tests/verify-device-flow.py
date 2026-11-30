#!/usr/bin/env python3
"""Exercises the GitHub device-flow endpoints (start → status → cancel)."""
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


def call(method, path, payload=None, timeout=120):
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
    print(f"  {'✓' if ok else '✗'} {label}{(' — ' + str(detail)[:160]) if detail else ''}")
    if not ok:
        failures.append(label)


print("== 启动设备流 ==")
started = time.time()
status, flow = call("POST", "/api/identity/github/device", timeout=90)
print(f"  {status} in {time.time()-started:.1f}s: code={flow.get('code')} url={flow.get('url')} id={flow.get('id')}")
check("返回一次性码", bool(flow.get("code")))
check("返回授权链接", flow.get("url") == "https://github.com/login/device")

if flow.get("id"):
    print("\n== 轮询状态 ==")
    for _ in range(3):
        time.sleep(2)
        status, state = call("GET", f"/api/identity/github/device/{flow['id']}")
        print(f"  status={state.get('status')} code={state.get('code')}")
    check("状态为 pending（等待授权）", state.get("status") in ("pending", "starting", "done"), state.get("status"))

    print("\n== 取消 ==")
    status, result = call("DELETE", f"/api/identity/github/device/{flow['id']}")
    check("取消成功", result.get("cancelled") is True, result)

    status, state = call("GET", f"/api/identity/github/device/{flow['id']}")
    check("取消后状态为 unknown", state.get("status") == "unknown", state)

print("\n== 现有登录未受影响 ==")
status, data = call("GET", "/api/identity")
check("GitHub 仍登录", bool(data.get("github", {}).get("loggedIn")), data.get("github", {}).get("login"))

print()
if failures:
    print(f"失败 {len(failures)} 项：{failures}")
    raise SystemExit(1)
else:
    print("全部通过")
