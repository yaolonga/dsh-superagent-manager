#!/usr/bin/env python3
"""Creates a throwaway profile, then deletes it through the API and checks the result."""
import http.cookiejar
import json
import os
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
NAME = "tmpdel"
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

failures = []


def call(method, path, payload=None, timeout=1500):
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


print(f"== 创建临时 profile {NAME} ==")
started = time.time()
status, result = call("POST", "/api/profile", {
    "name": NAME, "port": 3089, "repo": "yaolonga/jubenrensheng-workbench",
    "branch": "main", "allow": "yaolonga", "plugins": [],
})
check("创建成功", status == 200, f"{status} {str(result)[:200]} ({time.time()-started:.0f}s)")
if status != 200:
    raise SystemExit(1)

time.sleep(3)
status, overview = call("GET", "/api/overview")
state = next((p["health"].get("state") for p in overview["profiles"] if p["name"] == NAME), None)
check("创建后服务 ready", state == "ready", state)

print(f"\n== 删除 {NAME} ==")
status, result = call("POST", f"/api/profile/{NAME}/remove", {"confirm": NAME})
check("删除返回 200", status == 200, f"{status} {str(result)[:200]}")
archive = result.get("archived")

print("\n== 落盘校验 ==")
check("profile 目录已移除", not os.path.exists(f"{ROOT}/dsh-home/profiles/{NAME}"))
check("project 目录已移除", not os.path.exists(f"{ROOT}/data/projects/{NAME}"))
check("wrapper 已移除", not os.path.exists(f"{ROOT}/bin/superagent-service-{NAME}"))
check("已归档", bool(archive) and os.path.isdir(archive or ""), archive)

status, overview = call("GET", "/api/overview")
check("overview 里已不存在", NAME not in [p["name"] for p in overview["profiles"]])

print()
if failures:
    print(f"失败 {len(failures)} 项：{failures}")
else:
    print("全部通过")
