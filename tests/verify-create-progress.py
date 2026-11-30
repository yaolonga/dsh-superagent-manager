#!/usr/bin/env python3
"""Watched creation: steps must arrive progressively, and the profile must end up usable."""
import http.cookiejar
import json
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
NAME = "tmpjob"
PORT = 3096
REPO = "yaolonga/dsh-superagent-prototype"
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

failures = []


def call(method, path, payload=None, timeout=1800):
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


print("== 1. 启动创建任务（应立即返回 id）==")
started = time.time()
status, job = call("POST", "/api/profile/jobs", {
    "name": NAME, "port": PORT, "repo": REPO, "branch": "master",
    "allow": "yaolonga", "plugins": [],
})
elapsed = time.time() - started
print(f"  {status} in {elapsed:.1f}s id={job.get('id')}")
check("立即返回（<3s）", status == 200 and elapsed < 3, f"{elapsed:.1f}s")
check("拿到任务 id", bool(job.get("id")))

seen = []
final = None
if job.get("id"):
    print("\n== 2. 轮询步骤 ==")
    for attempt in range(200):
        time.sleep(2)
        status, state = call("GET", f"/api/profile/jobs/{job['id']}")
        steps = state.get("steps") or []
        titles = [s["title"] for s in steps]
        if titles != seen:
            seen = titles
            active = next((s for s in steps if s["status"] == "active"), None)
            print(f"  +{(attempt+1)*2}s  步骤 {len(steps)}：{active['title'] if active else '—'}")
        if state.get("status") in ("done", "failed", "unknown"):
            final = state
            break
    check("任务结束", final is not None and final.get("status") == "done", (final or {}).get("error"))
    check("步骤数 ≥ 8（来自 new-project 的各阶段）", len((final or {}).get("steps") or []) >= 8,
          len((final or {}).get("steps") or []))
    check("有日志输出", bool((final or {}).get("log")), len((final or {}).get("log") or ""))

    print("\n== 3. 创建的 profile 可用 ==")
    # The tracker settles the workspace right after creation, so poll instead of asserting once.
    state = None
    for attempt in range(15):
        time.sleep(4)
        status, overview = call("GET", "/api/overview")
        profile = next((p for p in overview["profiles"] if p["name"] == NAME), None)
        state = (profile or {}).get("health", {}).get("state")
        print(f"  +{(attempt+1)*4}s state={state}")
        if state == "ready":
            break
    check("出现在总览", profile is not None)
    check("服务就绪", state == "ready", state)

    print("\n== 4. 清理 ==")
    status, removed = call("POST", f"/api/profile/{NAME}/remove", {"confirm": NAME})
    check("删除成功", status == 200, str(removed)[:120])

print()
if failures:
    print(f"失败 {len(failures)} 项：{failures}")
    raise SystemExit(1)
else:
    print("全部通过")
