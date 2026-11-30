#!/usr/bin/env python3
"""Does deleting a running profile actually stop its process and free the port?"""
import http.cookiejar
import json
import subprocess
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
NAME = "tmpdel2"
PORT = 3095
REPO = "yaolonga/dsh-superagent-prototype"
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


def listeners(port):
    out = subprocess.run(["ss", "-ltnp"], capture_output=True, text=True).stdout
    return [line.strip() for line in out.splitlines() if f":{port}" in line]


print(f"== 1. 建 {NAME} 并启动 ==")
status, created = call("POST", "/api/profile", {
    "name": NAME, "port": PORT, "repo": REPO, "branch": "master",
    "allow": "yaolonga", "plugins": [],
})
check("创建成功", status == 200, created.get("error"))

for attempt in range(12):
    time.sleep(5)
    status, overview = call("GET", "/api/overview")
    profile = next((p for p in overview["profiles"] if p["name"] == NAME), {})
    state = (profile.get("health") or {}).get("state")
    print(f"  +{(attempt+1)*5}s state={state}")
    if state == "ready":
        break
check("服务已就绪", state == "ready", state)
check("端口在监听", bool(listeners(PORT)), listeners(PORT))

print(f"\n== 2. 删除（应自动停止）==")
status, removed = call("POST", f"/api/profile/{NAME}/remove", {"confirm": NAME})
check("删除成功", status == 200, str(removed)[:150])

print("\n== 3. 删除后检查端口与进程 ==")
time.sleep(3)
remaining = listeners(PORT)
check("端口已释放", not remaining, remaining)

processes = subprocess.run(["bash", "-lc", f"pgrep -af 'profiles/{NAME}|{NAME}.*orchestrator' || true"],
                           capture_output=True, text=True).stdout.strip()
# pgrep's own command line contains the pattern, so drop that line.
processes = "\n".join(line for line in processes.splitlines() if "pgrep -af" not in line)
check("没有残留进程", not processes, processes[:200])

print()
if failures:
    print(f"失败 {len(failures)} 项：{failures}")
    raise SystemExit(1)
else:
    print("全部通过")
