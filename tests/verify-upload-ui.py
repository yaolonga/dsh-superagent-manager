#!/usr/bin/env python3
"""Checks the served bundle for the custom file picker and the separator style."""
import http.cookiejar
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

js = opener.open(BASE + "/app.js", timeout=15).read().decode()
css = opener.open(BASE + "/app.css", timeout=15).read().decode()

checks = {
    "dl-pick handler": "dl-pick" in js,
    "filename label": "dl-filename" in js,
    "upload disabled init": 'id="dl-upload" disabled' in js,
    "native input hidden": 'id="dl-file" accept=".zip,.tar.gz,.tgz" style="display:none"' in js,
    ".file-name style": ".file-name {" in css,
    ".separator style": ".separator {" in css,
    "no visible native": 'type="file"' in js and 'style="display:none"' in js,
}
for label, ok in checks.items():
    print(f"{label:<21}: {ok}")
if not all(checks.values()):
    raise SystemExit(1)
