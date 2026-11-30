#!/usr/bin/env bash
# Regenerates shims, removes the current profile, and creates a brand-new one.
set -uo pipefail
M=/mnt/h/projects/AI/dsh-profile-manager
R="$HOME/.dsh-super-agent-manager"

echo "== 1. 重新生成 shim（含新的 master-id.py）=="
bash "$M/bin/gen-shims" --root "$R"
ls "$R/bin" | sed 's/^/  /'

echo
echo "== 2. 删掉现有 profile（归档，不还原）=="
python3 - <<'PY'
import http.cookiejar, json, urllib.request
BASE="http://127.0.0.1:3090"
TOKEN=open("/home/yaolong/.dsh-super-agent-manager/state/token").read().strip()
jar=http.cookiejar.CookieJar()
o=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
o.open(f"{BASE}/?token={TOKEN}").read()
req=urllib.request.Request(f"{BASE}/api/profile/jubenrensheng/remove", method="POST",
    data=json.dumps({"confirm":"jubenrensheng"}).encode(), headers={"content-type":"application/json"})
try:
    print("  remove ->", json.load(o.open(req)))
except urllib.error.HTTPError as e:
    print("  remove ->", e.code, e.read().decode()[:200])
PY

echo
echo "== 3. 全新建一个 profile（fresh，无任何还原）=="
python3 - <<'PY'
import http.cookiejar, json, time, urllib.request, urllib.error
BASE="http://127.0.0.1:3090"
TOKEN=open("/home/yaolong/.dsh-super-agent-manager/state/token").read().strip()
jar=http.cookiejar.CookieJar()
o=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
o.open(f"{BASE}/?token={TOKEN}").read()

body={"name":"demo","port":3083,"repo":"yaolonga/jubenrensheng-workbench",
      "branch":"main","allow":"yaolonga","plugins":[]}
req=urllib.request.Request(f"{BASE}/api/profile", method="POST",
    data=json.dumps(body).encode(), headers={"content-type":"application/json"})
started=time.time()
try:
    result=json.load(o.open(req, timeout=1200))
    print(f"  创建成功，用时 {time.time()-started:.0f}s: {json.dumps({k: result.get(k) for k in ('name','plugins')}, ensure_ascii=False)}")
except urllib.error.HTTPError as e:
    payload=json.loads(e.read().decode() or "{}")
    print(f"  创建失败 {e.code} 用时 {time.time()-started:.0f}s: {str(payload.get('error'))[:300]}")
    out=(payload.get("output") or "")
    for line in out.splitlines()[-10:]:
        print("   ", line)
PY
