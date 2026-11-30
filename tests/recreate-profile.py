#!/usr/bin/env python3
"""Removes the half-created profile, then re-creates it end to end through the API."""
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


def call(method, path, payload=None, timeout=1200):
    request = urllib.request.Request(BASE + path, method=method)
    if payload is not None:
        request.data = json.dumps(payload).encode()
        request.add_header("content-type", "application/json")
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode() or "{}")


print("== 1. 清掉半成品 ==")
status, result = call("POST", "/api/profile/jubenrensheng/remove", {"confirm": "jubenrensheng"})
print(f"  remove -> {status} {json.dumps(result, ensure_ascii=False)[:160]}")

print("\n== 2. 重新创建（这次计时）==")
started = time.time()
status, result = call("POST", "/api/profile", {
    "name": "jubenrensheng",
    "port": 3082,
    "repo": "yaolonga/jubenrensheng-workbench",
    "branch": "main",
    "allow": "yaolonga",
    "plugins": [],
})
elapsed = time.time() - started
print(f"  创建 -> {status} 用时 {elapsed:.0f}s")
if status != 200:
    text = json.dumps(result, ensure_ascii=False)
    print(f"  错误: {text[:600]}")
    output = result.get("output") or ""
    if output:
        print("  末尾输出:")
        for line in output.splitlines()[-12:]:
            print(f"    {line}")
else:
    print(f"  {json.dumps({k: result.get(k) for k in ('name', 'plugins', 'model')}, ensure_ascii=False)}")

print("\n== 3. 落盘检查 ==")
import os
for path, label in [
    (f"{ROOT}/dsh-home/profiles/jubenrensheng/package.json", "profile package.json"),
    (f"{ROOT}/data/projects/jubenrensheng/machine.patch.yml", "machine 覆盖层"),
    (f"{ROOT}/data/projects/jubenrensheng/project.json", "project.json"),
    (f"{ROOT}/bin/superagent-service-jubenrensheng", "service wrapper"),
]:
    print(f"  {'✓' if os.path.exists(path) else '✗'} {label}")

wrapper = f"{ROOT}/bin/superagent-service-jubenrensheng"
if os.path.exists(wrapper):
    with open(wrapper, encoding="utf-8") as handle:
        for line in handle.read().splitlines()[:5]:
            print(f"    {line}")

print("\n== 4. profile 状态 ==")
status, overview = call("GET", "/api/overview")
for profile in overview.get("profiles", []):
    print(f"  {profile['name']:<16} :{profile['port']}  {profile['health'].get('state')}  repo={profile.get('repo')}")

status, detail = call("GET", "/api/profile/jubenrensheng/detail")
health = (detail.get("state") or {}).get("health", {})
print(f"  runtime={health.get('runtime', {}).get('state')} github={(health.get('github') or {}).get('state')}")
print(f"  setup problem={((detail.get('state') or {}).get('setup') or {}).get('problem')}")
