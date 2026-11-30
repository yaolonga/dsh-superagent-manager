#!/usr/bin/env python3
"""Feishu browser-auth endpoints: start (URL/QR), poll, cancel — config untouched."""
import http.cookiejar
import json
import os
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
LARK = "/home/yaolong/.lark-cli-dsh-superagent/config.json"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

failures = []


def call(method, path, payload=None, timeout=180):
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
    print(f"  {'✓' if ok else '✗'} {label}{(' — ' + str(detail)[:150]) if detail else ''}")
    if not ok:
        failures.append(label)


before = json.load(open(LARK, encoding="utf-8"))["apps"][0]["appId"]
print(f"现有 appId（必须保持不变）: {before}")

print("\n== 启动飞书浏览器授权 ==")
started = time.time()
status, flow = call("POST", "/api/identity/feishu/device", timeout=120)
print(f"  {status} in {time.time()-started:.1f}s  url={flow.get('url')}  code={flow.get('code')}")
check("返回授权链接", bool(flow.get("url")), flow.get("url"))
check("链接带 user_code", "user_code=" in (flow.get("url") or ""))
check("拿到二维码", bool(flow.get("qr")), (flow.get("qr") or "")[:20])

if flow.get("id"):
    print("\n== 轮询 ==")
    for _ in range(2):
        time.sleep(2)
        status, state = call("GET", f"/api/identity/feishu/device/{flow['id']}")
        print(f"  status={state.get('status')}")
    check("等待授权中", state.get("status") in ("pending", "starting", "done"), state.get("status"))

    print("\n== 取消 ==")
    status, result = call("DELETE", f"/api/identity/feishu/device/{flow['id']}")
    check("取消成功", result.get("cancelled") is True, result)

print("\n== 现有飞书配置未被改动 ==")
after = json.load(open(LARK, encoding="utf-8"))["apps"][0]
check("appId 不变", after["appId"] == before, after["appId"])
check("appSecret 仍是引用", isinstance(after.get("appSecret"), dict), type(after.get("appSecret")).__name__)

status, data = call("GET", "/api/identity")
check("bot 仍 ready", bool(data.get("feishu", {}).get("botReady")))

print()
if failures:
    print(f"失败 {len(failures)} 项：{failures}")
    raise SystemExit(1)
else:
    print("全部通过")
