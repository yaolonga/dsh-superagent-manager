#!/usr/bin/env python3
"""Tests the provider modal's remote model loading and the slim provider payload."""
import http.cookiejar
import json
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
RUNTIME = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{RUNTIME}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def call(method, path, payload=None, timeout=120):
    request = urllib.request.Request(BASE + path, method=method)
    if payload is not None:
        request.data = json.dumps(payload).encode()
        request.add_header("content-type", "application/json")
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode() or "{}")


status, catalog = call("GET", "/api/catalog")
print(f"providers: {len(catalog['providers']['providers'])}")
for provider in catalog["providers"]["providers"][:3]:
    print(f"  {provider['name']:<18} api={provider['api']:<20} models={provider['models']}")

print("\n== remote model load: token-router (key from env.local) ==")
started = time.time()
status, loaded = call("POST", "/api/provider/models", {
    "baseURL": "https://api.tokenrouter.com/v1", "apiKeyEnv": "TOKEN_ROUTER_API_KEY", "key": "",
}, timeout=90)
print(f"  {status} in {time.time()-started:.1f}s usedKey={loaded.get('usedKey')} models={loaded.get('models')} errors={loaded.get('errors')}")

print("\n== remote model load: bad URL (error path) ==")
status, failed = call("POST", "/api/provider/models", {"baseURL": "https://example.invalid/v1", "apiKeyEnv": "", "key": ""}, timeout=60)
print(f"  {status} models={failed.get('models')} errors={str(failed.get('errors'))[:160]}")

print("\n== provider save with api type openai-responses (then restore) ==")
import shutil
models_file = f"{RUNTIME}/models.patch.yml"
shutil.copy2(models_file, "/tmp/models.before-kind-test.yml")
status, saved = call("POST", "/api/provider", {"provider": {
    "name": "probe-responses", "displayName": "Probe Responses", "baseURL": "https://api.example.com/v1",
    "apiKeyEnv": "", "api": "openai-responses", "models": ["gpt-probe-1", "gpt-probe-2"],
}})
saved_provider = next((p for p in saved["providers"]["providers"] if p["name"] == "probe-responses"), None)
print(f"  {status} api={saved_provider['api']} models={saved_provider['models']}")
status, _ = call("POST", "/api/provider/remove", {"name": "probe-responses"})
shutil.copy2("/tmp/models.before-kind-test.yml", models_file)
print(f"  removed={status}, models.patch.yml restored")
