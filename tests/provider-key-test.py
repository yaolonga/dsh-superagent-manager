#!/usr/bin/env python3
"""Shows the exact message the UI now gets for a configured-but-rejected key."""
import http.cookiejar
import json
import urllib.request

BASE = "http://127.0.0.1:3090"
RUNTIME = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{RUNTIME}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def call(path, payload, timeout=90):
    request = urllib.request.Request(BASE + path, data=json.dumps(payload).encode(), method="POST")
    request.add_header("content-type", "application/json")
    with opener.open(request, timeout=timeout) as response:
        return json.load(response)


for name, base, keyenv, api in [
    ("baichuan-pro（密钥已配置但可能失效）", "https://www.0809.one/v1", "BAICHUAN_PRO_API_KEY", "openai-responses"),
    ("token-router（密钥有效）", "https://api.tokenrouter.com/v1", "TOKEN_ROUTER_API_KEY", "openai-completions"),
    ("xinchi-api（没有密钥）", "https://api.xinchen-ai.com/v1", "XINCHI_API_API_KEY", "openai-completions"),
]:
    result = call("/api/provider/models", {"baseURL": base, "apiKeyEnv": keyenv, "key": "", "api": api})
    print(f"{name}")
    print(f"  models={len(result.get('models') or [])} keySource={result.get('keySource')} authStyle={result.get('authStyle')}")
    for error in (result.get("errors") or [])[:2]:
        print(f"  error: {error}")
