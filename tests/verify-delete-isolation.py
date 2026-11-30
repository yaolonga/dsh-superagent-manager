#!/usr/bin/env python3
"""Does deleting one profile disturb the others, or stall the manager's API?"""
import http.cookiejar
import json
import subprocess
import threading
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
VICTIM = "tmpdel3"
PORT = 3097
REPO = "yaolonga/dsh-superagent-prototype"
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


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


def pids(name):
    """The profile's actual service process: the dsh invocation that owns the port."""
    out = subprocess.run(["bash", "-lc", f"pgrep -af 'dsh .*--profile {name}' || true"],
                         capture_output=True, text=True).stdout
    return sorted(line.split()[0] for line in out.splitlines() if "--no-open" in line)


status, overview = call("GET", "/api/overview")
survivor = next((p["name"] for p in overview["profiles"]
                 if (p.get("health") or {}).get("state") == "ready"), None)
before = pids(survivor) if survivor else []
print(f"=== 参照 profile：{survivor} pid={before} ===")

print(f"\n=== 建 {VICTIM} 并启动（删除一个正在跑的 profile 才是真实场景）===")
status, created = call("POST", "/api/profile", {
    "name": VICTIM, "port": PORT, "repo": REPO, "branch": "master",
    "allow": "yaolonga", "plugins": [],
})
print(f"  {status} {created.get('error') or 'ok'}")
for attempt in range(12):
    time.sleep(3)
    status, overview = call("GET", "/api/overview")
    state = next(((p.get("health") or {}).get("state") for p in overview["profiles"]
                  if p["name"] == VICTIM), None)
    if state == "ready":
        break
print(f"  {VICTIM} 状态：{state}")

# Latency sampling while the delete runs.
samples = []
stop = threading.Event()


def sample():
    while not stop.is_set():
        started = time.time()
        try:
            call("GET", "/api/overview", timeout=60)
            samples.append((time.time() - started, "ok"))
        except Exception as error:  # noqa: BLE001
            samples.append((time.time() - started, type(error).__name__))
        time.sleep(0.5)


worker = threading.Thread(target=sample, daemon=True)
worker.start()

print(f"\n=== 删除 {VICTIM}（同时采样 /api/overview）===")
started = time.time()
status, removed = call("POST", f"/api/profile/{VICTIM}/remove", {"confirm": VICTIM})
elapsed = time.time() - started
stop.set()
worker.join(timeout=5)
print(f"  {status} in {elapsed:.1f}s")

worst = max(samples, key=lambda item: item[0]) if samples else (0, "-")
errors = [item for item in samples if item[1] != "ok"]
print(f"  采样 {len(samples)} 次，最慢 {worst[0]:.2f}s，失败 {len(errors)} 次")

after = pids(survivor) if survivor else []
print(f"\n=== 参照 profile 之后 pid={after} ===")
verdict_pid = "pid 未变（未被重启）" if before == after else "pid 变了（被重启过）"
print(f"  {verdict_pid}")
status, overview2 = call("GET", "/api/overview")
state = next(((p.get("health") or {}).get("state") for p in overview2["profiles"]
              if p["name"] == survivor), None)
print(f"  {survivor} 状态：{state}")
