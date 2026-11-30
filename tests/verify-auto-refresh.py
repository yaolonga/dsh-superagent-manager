#!/usr/bin/env python3
"""The 30s background refresh must not run while the user is typing or a dialog is open."""
import http.cookiejar
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()
source = opener.open(BASE + "/app.js", timeout=15).read().decode()

guards = {
    "输入框聚焦时不刷新": "active.tagName === 'INPUT'" in source,
    "文本框聚焦时不刷新": "active.tagName === 'TEXTAREA'" in source,
    "弹框打开时不刷新": "if (ui.dialog) return" in source,
    "下拉打开时不刷新": "document.querySelector('.dd.open')" in source,
    "创建任务进行中不刷新": "ui.createJob.status === 'running'" in source,
    "隐藏标签页不刷新": "if (document.hidden) return" in source,
}
for label, ok in guards.items():
    print(f"  {'✓' if ok else '✗'} {label}")
print()
if all(guards.values()):
    print("全部通过")
else:
    print("有失败项")
    raise SystemExit(1)
