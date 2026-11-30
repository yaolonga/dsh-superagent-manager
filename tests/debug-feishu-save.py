#!/usr/bin/env python3
"""Dumps the full rejection payload when saving the Feishu source."""
import http.cookiejar
import json
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3090"
ROOT = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{ROOT}/state/token", encoding="utf-8").read().strip()
CHAT = "oc_ff745bebc2498948ed90181107c2eec0"
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

variants = {
    "minimal(no syncChat)": {"cli": f"{ROOT}/bin/lark-bot",
                             "chats": [{"chatId": CHAT, "listen": "mentions"}],
                             "directMessages": False, "otherChats": "none"},
    "with-name": {"cli": f"{ROOT}/bin/lark-bot",
                  "chats": [{"chatId": CHAT, "name": "测试", "listen": "mentions"}],
                  "directMessages": False, "otherChats": "none"},
    "with-syncChat": {"cli": f"{ROOT}/bin/lark-bot",
                      "chats": [{"chatId": CHAT, "listen": "mentions"}],
                      "directMessages": False, "otherChats": "none", "syncChat": CHAT},
}

for label, config in variants.items():
    request = urllib.request.Request(f"{BASE}/api/profile/demo/source", method="POST",
        data=json.dumps({"id": "feishu", "feishuRow": True, "restart": False,
                         "value": {"enabled": True, "config": config},
                         "meta": {"feishu": {"chatId": CHAT, "listen": "mentions"}}}).encode(),
        headers={"content-type": "application/json"})
    try:
        with opener.open(request, timeout=120) as response:
            print(f"{label}: {response.status} ok")
    except urllib.error.HTTPError as error:
        body = error.read().decode()
        print(f"{label}: {error.code}")
        print(f"  {body[:600]}")
