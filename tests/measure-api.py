#!/usr/bin/env python3
"""Measures the endpoints the UI polls, so optimisations target real costs."""
import http.cookiejar
import json
import time
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()


def timed(path, n=3):
    times = []
    for _ in range(n):
        started = time.time()
        with opener.open(BASE + path, timeout=120) as response:
            body = response.read()
        times.append(time.time() - started)
    return min(times), len(body)


for path in ("/api/overview", "/api/identity", "/api/catalog", "/api/conflicts", "/api/doctor", "/api/profile/demo/detail"):
    best, size = timed(path)
    print(f"  {path:<32} {best*1000:7.0f} ms  {size:>8} B")
