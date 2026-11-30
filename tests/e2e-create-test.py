#!/usr/bin/env python3
"""End-to-end check: create a profile with a chosen plugin subset and its own model,
verify what landed on disk, then remove it again."""
import http.cookiejar
import json
import os
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
RUNTIME = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{RUNTIME}/state/token", encoding="utf-8").read().strip()
NAME = "verify3"
PROVIDER = "token-router"
MODEL = "deepseek/deepseek-v4.1-flash-1017-free"
PLUGINS = ["dshmarket@1.84.2", f"link:{RUNTIME}/plugins/dsh-network-proxy"]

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


print(f"== create {NAME} with {len(PLUGINS)} plugins and its own model ==")
started = time.time()
status, result = call("POST", "/api/profile", {
    "name": NAME, "port": 3084, "repo": "yaolonga/jubenrensheng-workbench",
    "branch": "main", "allow": "yaolonga",
    "plugins": PLUGINS, "provider": PROVIDER, "model": MODEL,
})
print(f"  {status} in {time.time()-started:.0f}s  {json.dumps({k: result.get(k) for k in ('name', 'plugins', 'model')}, ensure_ascii=False)}")
if status != 200:
    print(json.dumps(result, ensure_ascii=False)[:800])
    raise SystemExit(1)

print("\n== what landed on disk ==")
pkg_path = f"{RUNTIME}/dsh-home/profiles/{NAME}/package.json"
pkg = json.load(open(pkg_path, encoding="utf-8"))
print(f"  dependencies: {json.dumps(pkg['dependencies'], ensure_ascii=False)}")
print(f"  bundles:      {pkg['dsh']['profile']['bundles']}")

overlay = open(f"{RUNTIME}/projects/{NAME}/machine.patch.yml", encoding="utf-8").read()
print(f"  overlay has agent-default-model: {'agent-default-model' in overlay}")
for line in overlay.splitlines():
    if any(key in line for key in ("port:", "stateDir:", "provider:", "model:")):
        print(f"    {line.strip()}")

print("\n== health ==")
status, state = call("GET", f"/api/profile/{NAME}/detail")
health = (state.get("state") or {}).get("health", {})
print(f"  runtime={health.get('runtime', {}).get('state')} github={(health.get('github') or {}).get('state')} error={state.get('error')}")

print("\n== remove it again ==")
status, removed = call("POST", f"/api/profile/{NAME}/remove", {"confirm": NAME})
print(f"  {status} archived to {removed.get('archived')}")
print(f"  profile dir gone: {not os.path.exists(f'{RUNTIME}/dsh-home/profiles/{NAME}')}")
print(f"  project dir gone: {not os.path.exists(f'{RUNTIME}/projects/{NAME}')}")
