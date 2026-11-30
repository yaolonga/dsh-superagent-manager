#!/usr/bin/env python3
"""Editing an unrelated provider must not restart profiles that do not use it."""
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
    print(f"  {'✓' if ok else '✗'} {label}{(' — ' + str(detail)[:150]) if detail else ''}")
    if not ok:
        failures.append(label)


status, overview = call("GET", "/api/overview")
shared = (overview.get("models") or {}).get("provider")
print(f"共享默认 provider：{shared}")

print("\n== 保存一个没人用的 provider（不该重启任何 profile）==")
status, result = call("POST", "/api/provider", {
    "provider": {
        "name": "probe-unused", "kind": "openai",
        "baseURL": "https://example.invalid/v1", "apiKeyEnv": "PROBE_UNUSED_KEY",
        "api": "openai-completions", "models": ["probe-model"],
    },
})
print(f"  {status} restarted={result.get('restarted')} skipped={result.get('skipped')}")
check("没有 profile 被重启", result.get("restarted") == [], result.get("restarted"))
check("说明了跳过原因", all("无关" in str(item.get("reason")) or "未运行" in str(item.get("reason"))
                            for item in (result.get("skipped") or [])),
      result.get("skipped"))

print("\n== 清理 ==")
status, removed = call("POST", "/api/provider/remove", {"name": "probe-unused", "restart": False})
check("测试 provider 已移除", status == 200, str(removed)[:120])

print()
if failures:
    print(f"失败 {len(failures)} 项：{failures}")
    raise SystemExit(1)
else:
    print("全部通过")
