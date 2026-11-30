#!/usr/bin/env python3
"""Identity API: status, validation, and that a failed save does not damage the config."""
import http.cookiejar
import json
import os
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


def call(method, path, payload=None, timeout=240):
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
    print(f"  {'✓' if ok else '✗'} {label}{(' — ' + str(detail)[:140]) if detail else ''}")
    if not ok:
        failures.append(label)


def lark_state():
    data = json.load(open(LARK, encoding="utf-8"))
    app = data["apps"][0]
    secret = app.get("appSecret")
    return app.get("appId"), type(secret).__name__, list(secret) if isinstance(secret, dict) else None


print("== 当前身份 ==")
status, data = call("GET", "/api/identity")
gh = data.get("github", {})
fs = data.get("feishu", {})
print(f"  github loggedIn={gh.get('loggedIn')} login={gh.get('login')}")
print(f"  feishu configured={fs.get('configured')} appId={fs.get('appId')} botReady={fs.get('botReady')}")
check("GitHub 已登录", bool(gh.get("loggedIn")))
check("飞书 bot ready", bool(fs.get("botReady")))

before = lark_state()
print(f"\n== 保存前配置：appId={before[0]} appSecret 类型={before[1]} 字段={before[2]}")

print("\n== 参数校验 ==")
status, result = call("POST", "/api/identity/feishu", {"appId": "bad", "appSecret": "x"})
check("非法 appId 被拒", status == 400, result.get("error"))
status, result = call("POST", "/api/identity/feishu", {"appId": before[0], "appSecret": ""})
check("空 secret 被拒", status == 400, result.get("error"))
status, result = call("POST", "/api/identity/github", {"token": ""})
check("空 token 被拒", status == 400, result.get("error"))

print("\n== 用无效凭证保存（应失败且不破坏现有配置）==")
status, result = call("POST", "/api/identity/feishu", {"appId": "cli_aaaaaaaaaaaaaaaa", "appSecret": "dummy-secret"})
check("无效凭证被拒", status == 400, str(result.get("error"))[:160])
after = lark_state()
check("配置未被破坏（appId 不变）", after[0] == before[0], f"{after[0]} vs {before[0]}")
check("appSecret 仍是引用对象", after[1] == "dict" and after[2] == before[2], f"{after[1]} {after[2]}")

print("\n== 恢复后 bot 仍 ready ==")
status, data = call("GET", "/api/identity")
check("bot 仍 ready", bool(data.get("feishu", {}).get("botReady")))

print()
if failures:
    print(f"失败 {len(failures)} 项：{failures}")
    raise SystemExit(1)
else:
    print("全部通过")
