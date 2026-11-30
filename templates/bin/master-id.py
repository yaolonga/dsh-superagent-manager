#!/usr/bin/env python3
"""Prints the profile's current master session id, taken from the running service.

The panel exposes it as `state.masterId`, which is authoritative. Reading the
state database directly is only a fallback: the kv row can lag behind the id the
service actually uses after a restart.

    master-id.py --profile NAME --port PORT [--root DIR]
"""
import argparse
import glob
import http.cookiejar
import json
import os
import re
import sys
import time
import urllib.request

parser = argparse.ArgumentParser()
parser.add_argument("--profile", required=True)
parser.add_argument("--port", required=True, type=int)
parser.add_argument("--root", default=os.environ.get("DSH_SAM_ROOT", os.path.expanduser("~/.dsh-super-agent-manager")))
parser.add_argument("--timeout", type=int, default=120, help="seconds to keep polling for a usable service")
args = parser.parse_args()

base = f"http://127.0.0.1:{args.port}"
pattern = re.compile(rf"http://127\.0\.0\.1:{args.port}/\?token=([A-Za-z0-9_-]+)")


def newest_token():
    logs = sorted(
        glob.glob(os.path.join(args.root, "bundles", "dsh-superagent", ".artifacts",
                               f"dsh-superagent-{args.profile}-*.log")),
        key=os.path.getmtime, reverse=True)
    for log in logs:
        try:
            match = pattern.search(open(log, encoding="utf-8", errors="replace").read())
        except OSError:
            continue
        if match:
            return match.group(1)
    return None


# The service needs a moment after `start` before the banner (and its token) is written.
deadline = time.time() + args.timeout
last_error = ""
while time.time() < deadline:
    token = newest_token()
    if token:
        try:
            jar = http.cookiejar.CookieJar()
            opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
            opener.open(f"{base}/?token={token}", timeout=10).read()
            request = urllib.request.Request(f"{base}/orchestrator/api/state")
            request.add_header("x-orchestrator-request", "1")
            request.add_header("origin", base)
            state = json.load(opener.open(request, timeout=20))
            master = state.get("masterId") or ""
            if master:
                print(master)
                sys.exit(0)
            last_error = "state.masterId 为空"
        except Exception as error:
            last_error = str(error)
    time.sleep(2)

print("", file=sys.stdout)
print(f"master-id: 等待 {args.timeout}s 仍未取到（{last_error or '日志里没有 token'}）", file=sys.stderr)
sys.exit(1)
