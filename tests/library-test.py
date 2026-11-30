#!/usr/bin/env python3
"""Exercises the new plugin library, market search, validation and provider CRUD."""
import http.cookiejar
import json
import shutil
import subprocess
import time
import urllib.error
import urllib.request

RUNTIME = "/home/yaolong/.dsh-super-agent-manager"
BASE = "http://127.0.0.1:3090"
TOKEN = open(f"{RUNTIME}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def call(method, path, payload=None, timeout=300):
    request = urllib.request.Request(BASE + path, method=method)
    if payload is not None:
        request.data = json.dumps(payload).encode()
        request.add_header("content-type", "application/json")
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode() or "{}")


status, data = call("GET", "/api/catalog")
print(f"catalog: downloaded={len(data['downloaded'])} providers={len(data['providers']['providers'])}")
print(f"  store:   {data['storePath']}")
print(f"  index:   {data['catalog']['market']['indexes']}")

print("\n== market search (default index) ==")
started = time.time()
status, market = call("GET", "/api/market?q=modlens&limit=5")
print(f"  {status} in {time.time()-started:.1f}s total={market.get('total')} errors={market.get('errors')}")
for item in market.get("results", [])[:5]:
    print(f"   {item['name']:<28} {item['latest']} downloaded={item['downloaded']}")

print("\n== validate a bogus spec ==")
status, check = call("POST", "/api/plugin/validate", {"specs": ["this-package-does-not-exist-xyz@1.0.0", "bad name!!"]})
for item in check["checks"]:
    print(f"  {item['spec'][:32]:<34} ok={item['ok']} {item.get('error', '')[:70]}")

print("\n== download a real plugin into the library ==")
target = "dsh-plan-note"
status, result = call("POST", "/api/plugin/download", {"specs": [target], "source": "market"}, timeout=600)
print(f"  {status} ok={result.get('ok')} downloaded={result.get('downloaded')} warnings={result.get('warnings')}")
if not result.get("ok"):
    print("  ", json.dumps(result, ensure_ascii=False)[:300])

status, data = call("GET", "/api/catalog")
print(f"  library now: {[item['name'] + '@' + item['version'] for item in data['downloaded']]}")

print("\n== creating a profile with a NOT-downloaded plugin must fail ==")
status, refused = call("POST", "/api/profile", {
    "name": "shouldfail", "port": 3099, "repo": "yaolonga/jubenrensheng-workbench",
    "plugins": ["@definitely-not-in-library/probe@1.0.0"],
})
print(f"  {status} {refused.get('error', '')[:140]}")

print("\n== provider CRUD (with backup/restore) ==")
models = f"{RUNTIME}/config/models.patch.yml"
shutil.copy2(models, "/tmp/models.before-test.yml")
before = call("GET", "/api/catalog")[1]["providers"]
status, saved = call("POST", "/api/provider", {"provider": {
    "name": "probe-provider", "displayName": "Probe", "baseURL": "https://example.com/v1",
    "apiKeyEnv": "PROBE_API_KEY", "api": "openai-completions", "models": ["probe-small", "probe-large"],
}})
print(f"  add -> {status}, providers={[p['name'] for p in saved['providers']['providers']]}")
probe = next((p for p in saved["providers"]["providers"] if p["name"] == "probe-provider"), None)
print(f"  parsed back: {json.dumps(probe, ensure_ascii=False)}")

dump = subprocess.run([f"{RUNTIME}/bin/dsh", "--profile", "demo", "--dump-config"], capture_output=True, text=True)
print(f"  composed config still parses: {dump.returncode == 0} ({len(dump.stdout)} bytes)")
has_probe = "probe-provider" in dump.stdout
print(f"  composed config contains probe-provider: {has_probe}")

status, removed = call("POST", "/api/provider/remove", {"name": "probe-provider"})
print(f"  remove -> {status}, providers={[p['name'] for p in removed['providers']['providers']]}")
shutil.copy2("/tmp/models.before-test.yml", models)
print("  models.patch.yml restored from backup")

print("\n== cleanup: remove the downloaded test plugin ==")
status, _ = call("POST", "/api/plugin/remove", {"name": target})
print(f"  {status}")
