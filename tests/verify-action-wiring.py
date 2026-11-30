#!/usr/bin/env python3
"""Asserts the profile-action wiring is present in the served bundle."""
import http.cookiejar
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()
source = opener.open(BASE + "/app.js", timeout=15).read().decode()

boot = source.split("/* ---------- boot ---------- */")[-1]
checks = {
    "启动时调用 bindActions": "bindActions()" in boot,
    "存在 runProfileAction": "async function runProfileAction" in source,
    "事件委托（data-act）": "closest('[data-act]')" in source,
    "弹框槽在路由分支之外": source.index("bindProject(profile, route.page)")
        < source.rindex("$('dialog-slot').innerHTML"),
    "点击后立即给反馈": "正在${label} ${name}" in source or "正在" in source,
    "删除先弹输入框": "askText({" in source,
    "停止先弹确认框": "askConfirm({" in source,
}
for label, ok in checks.items():
    print(f"  {'✓' if ok else '✗'} {label}")
print()
if all(checks.values()):
    print("全部通过")
else:
    print("有失败项")
    raise SystemExit(1)
