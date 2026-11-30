#!/usr/bin/env python3
"""Final sanity sweep after the review changes."""
import glob
import json
import os
import re
import subprocess
import sys

ROOT = "/home/yaolong/.dsh-super-agent-manager"
BASE = "http://127.0.0.1:3090"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
import http.cookiejar
import urllib.request

jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

html = opener.open(BASE + "/", timeout=15).read().decode()
print("logo svg in page :", "logo-eye" in html and "<svg" in html)
print("brand text       :", re.search(r'<span class="wordmark">(.*?)</span></span>', html).group(1))

config = json.load(open(f"{ROOT}/config/config.json", encoding="utf-8"))
print("config.toolchain :", json.dumps(config.get("toolchain"), ensure_ascii=False))

logs = glob.glob(f"{ROOT}/bundles/dsh-superagent/.artifacts/*.log")
print(f"profile logs kept: {len(logs)} (pruned to 30 on start)")

catalog = json.load(opener.open(f"{BASE}/api/catalog"))
print("downloaded       :", [item["name"] for item in catalog.get("downloaded", [])])
print("providers        :", len(catalog["providers"]["providers"]))

overview = json.load(opener.open(f"{BASE}/api/overview"))
print("pluginSet key    :", "present" if "pluginSet" in overview else "removed")
print("profiles         :", [(p["name"], p["health"].get("state")) for p in overview["profiles"]])
