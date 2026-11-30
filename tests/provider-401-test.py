#!/usr/bin/env python3
"""Exercises the 401 path and the auth-style retry of provider model loading."""
import http.cookiejar
import json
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
print("provider key state:")
for provider in catalog["providers"]["providers"]:
    print(f"  {provider['name']:<20} apiKeyEnv={str(provider['apiKeyEnv']):<30} keyConfigured={provider['keyConfigured']}")

print("\n== 1. token-router as anthropic-messages (forces a wrong header first) ==")
status, result = call("POST", "/api/provider/models", {
    "baseURL": "https://api.tokenrouter.com/v1", "apiKeyEnv": "TOKEN_ROUTER_API_KEY",
    "key": "", "api": "anthropic-messages",
}, timeout=90)
print(f"  {status} models={result.get('models')} keySource={result.get('keySource')} "
      f"authStyle={result.get('authStyle')} retried={result.get('retried')} errors={result.get('errors')}")

print("\n== 2. a provider with no key in env.local (expect the 401 explanation) ==")
missing = next((p for p in catalog["providers"]["providers"] if not p["keyConfigured"] and p["baseURL"]), None)
if missing:
    status, result = call("POST", "/api/provider/models", {
        "baseURL": missing["baseURL"], "apiKeyEnv": missing["apiKeyEnv"] or "",
        "key": "", "api": missing["api"],
    }, timeout=90)
    print(f"  {missing['name']}: {status} keySource={result.get('keySource')} errors={result.get('errors')}")
