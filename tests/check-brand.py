#!/usr/bin/env python3
"""Confirms the served page carries the new brand and that primary buttons are inverted."""
import http.cookiejar
import re
import urllib.request

BASE = "http://127.0.0.1:3090"
TOKEN = open("/home/yaolong/.dsh-super-agent-manager/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

html = opener.open(BASE + "/", timeout=15).read().decode()
css = opener.open(BASE + "/app.css", timeout=15).read().decode()

title = re.search(r"<title>(.*?)</title>", html).group(1)
brand = re.search(r'<span class="wordmark">(.*?)</span></span>', html)
print(f"title      : {title}")
print(f"wordmark   : {brand.group(1) if brand else '(not found)'}")

for selector in ("button.primary, .btn.primary", ".primary-action {"):
  index = css.find(selector)
  if index < 0:
    print(f"{selector}: 未找到")
    continue
  block = css[index:index + 220].replace("\n", " ")
  print(f"{selector}")
  print(f"  {block[:200]}")
