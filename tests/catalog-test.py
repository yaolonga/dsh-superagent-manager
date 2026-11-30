#!/usr/bin/env python3
"""Tests the shared catalog: seeding, add/remove, import, market index config."""
import http.cookiejar
import json
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
TOKEN = open("/home/yaolong/.dsh-super-agent-manager/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def call(method, path, payload=None):
    request = urllib.request.Request(BASE + path, method=method)
    if payload is not None:
        request.data = json.dumps(payload).encode()
        request.add_header("content-type", "application/json")
    try:
        with opener.open(request, timeout=120) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode() or "{}")


status, data = call("GET", "/api/catalog")
catalog = data["catalog"]
providers = data["providers"]
print(f"catalog file : {data['path']}")
print(f"seeded       : {len(catalog['plugins'])} plugins")
for entry in catalog["plugins"]:
    print(f"  {entry['spec']:<46} {entry['source']}")
print(f"providers    : {len(providers['providers'])} · default {providers['default']}")
for provider in providers["providers"][:4]:
    print(f"  {provider['name']:<16} key={provider['apiKeyEnv']} base={provider['baseURL']}")

print("\nadd a spec:")
status, data = call("POST", "/api/catalog/plugins", {"add": ["some-test-plugin@1.2.3"], "note": "api test"})
print(f"  {status} -> {len(data['catalog']['plugins'])} plugins")

print("remove it again:")
status, data = call("POST", "/api/catalog/plugins", {"remove": ["some-test-plugin@1.2.3"]})
print(f"  {status} -> {len(data['catalog']['plugins'])} plugins")

print("\nimport from profile superagent2:")
status, data = call("POST", "/api/catalog/import", {"from": "superagent2"})
print(f"  {status} -> {len(data['catalog']['plugins'])} plugins "
      f"(source={data['catalog']['plugins'][0]['source'] if data['catalog']['plugins'] else '-'})")

print("\nmarket without indexes:")
status, data = call("GET", "/api/market")
print(f"  {status} results={len(data['results'])} note={data.get('note')}")

print("\nmarket with a bogus index (error path):")
call("POST", "/api/catalog/market", {"indexes": ["https://example.invalid/market.json"]})
status, data = call("GET", "/api/market")
print(f"  {status} errors={data.get('errors')}")
call("POST", "/api/catalog/market", {"indexes": []})
print("  indexes cleared")
