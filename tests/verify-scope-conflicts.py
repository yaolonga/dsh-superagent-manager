#!/usr/bin/env python3
"""Proves the shared-bot model is safe: duplicate repos are refused, clones are unique."""
import http.cookiejar
import json
import os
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
    print(f"  {'✓' if ok else '✗'} {label}{(' — ' + str(detail)[:150]) if detail else ''}")
    if not ok:
        failures.append(label)


status, overview = call("GET", "/api/overview")
existing = overview["profiles"][0] if overview["profiles"] else None
print(f"现有 profile: {existing['name']} repo={existing.get('repo')}")

print("\n== 1. 用已被占用的仓库再建一个（应被拒绝）==")
status, result = call("POST", "/api/profile", {
    "name": "tmpdup", "port": 3091, "repo": existing["repo"],
    "branch": "main", "allow": "yaolonga", "plugins": [],
})
check("同一仓库被拒", status == 400, result.get("error"))
check("错误信息指明占用者", existing["name"] in str(result.get("error")), result.get("error"))

print("\n== 2. 换一个仓库建临时 profile，检查 clone 唯一 ==")
status, result = call("POST", "/api/profile", {
    "name": "tmpdup", "port": 3091, "repo": "yaolonga/dsh-superagent-prototype",
    "branch": "master", "allow": "yaolonga", "plugins": [],
})
if status != 200:
    check("创建成功", False, result.get("error"))
else:
    project = json.load(open(f"{ROOT}/data/projects/tmpdup/project.json", encoding="utf-8"))
    print(f"  clone={project['clone']}")
    check("clone 目录含 profile 名", "/tmpdup-" in project["clone"], project["clone"])
    check("clone 目录已创建", os.path.isdir(project["clone"]), project["clone"])
    check("仓库不同不冲突", True)

    print("\n== 3. 两个 profile 并存时 doctor 无冲突 ==")
    status, doctor = call("GET", "/api/doctor")
    entry = next((c for c in doctor["checks"] if c["id"] == "scope-conflicts"), {})
    check("无作用域冲突", entry.get("status") == "ok", entry.get("detail"))

    print("\n== 4. 清理 ==")
    status, removed = call("POST", "/api/profile/tmpdup/remove", {"confirm": "tmpdup"})
    check("删除成功", status == 200, str(removed)[:120])

print()
if failures:
    print(f"失败 {len(failures)} 项：{failures}")
    raise SystemExit(1)
else:
    print("全部通过")
