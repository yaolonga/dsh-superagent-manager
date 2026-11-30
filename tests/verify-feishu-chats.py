#!/usr/bin/env python3
"""Guards two regressions: the chat list must parse, and project pages must bind dropdowns."""
import http.cookiejar
import re
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

failures = []


def check(label, ok, detail=""):
    print(f"  {'✓' if ok else '✗'} {label}{(' — ' + str(detail)[:140]) if detail else ''}")
    if not ok:
        failures.append(label)


import json
with opener.open(BASE + "/api/feishu/chats", timeout=120) as response:
    chats = json.load(response)
print(f"群数量: {len(chats.get('chats') or [])}")
for chat in (chats.get("chats") or [])[:5]:
    print(f"  {chat['chatId']}  {chat['name']}")
check("返回 ok", chats.get("ok") is True, chats.get("error"))
check("至少一个群", bool(chats.get("chats")), chats.get("error"))
check("chatId 形如 oc_", all(re.match(r"^oc_[A-Za-z0-9]+$", c["chatId"]) for c in chats.get("chats") or []))

source = opener.open(BASE + "/app.js", timeout=15).read().decode()
check("项目页调用 bindDropdowns",
      bool(re.search(r"bindDropdowns\(\)\s*\n\s*bindProject\(", source)))
check("来源页有群下拉字段", "feishuChatField" in source)
check("失败后会重试（不是永久缓存）", "ui.feishuChats?.length && !ui.feishuChatError" in source)

print()
if failures:
    print(f"失败 {len(failures)} 项：{failures}")
    raise SystemExit(1)
else:
    print("全部通过")
