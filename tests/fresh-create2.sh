#!/usr/bin/env bash
# Re-run the fresh-creation test with the master-id retry in place.
set -uo pipefail
M=/mnt/h/projects/AI/dsh-profile-manager
R="$HOME/.dsh-super-agent-manager"

echo "== 1. 重新生成 shim =="
bash "$M/bin/gen-shims" --root "$R" | sed 's/^/  /'

echo
echo "== 2. 删除 demo（含清理它的 wrapper）=="
before=$(ls "$R/bin" | tr '\n' ' ')
python3 - <<'PY'
import http.cookiejar, json, urllib.error, urllib.request
BASE="http://127.0.0.1:3090"
TOKEN=open("/home/yaolong/.dsh-super-agent-manager/state/token").read().strip()
jar=http.cookiejar.CookieJar(); o=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
o.open(f"{BASE}/?token={TOKEN}").read()
req=urllib.request.Request(f"{BASE}/api/profile/demo/remove", method="POST",
    data=json.dumps({"confirm":"demo"}).encode(), headers={"content-type":"application/json"})
try:
    print("  remove ->", json.load(o.open(req)))
except urllib.error.HTTPError as e:
    print("  remove ->", e.code, e.read().decode()[:200])
PY
after=$(ls "$R/bin" | tr '\n' ' ')
echo "  bin/ 之前: $before"
echo "  bin/ 之后: $after"

echo
echo "== 3. 全新创建 demo（第 3 次，验证修复）=="
python3 - <<'PY'
import http.cookiejar, json, time, urllib.error, urllib.request
BASE="http://127.0.0.1:3090"
TOKEN=open("/home/yaolong/.dsh-super-agent-manager/state/token").read().strip()
jar=http.cookiejar.CookieJar(); o=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
o.open(f"{BASE}/?token={TOKEN}").read()
body={"name":"demo","port":3083,"repo":"yaolonga/jubenrensheng-workbench",
      "branch":"main","allow":"yaolonga","plugins":[]}
req=urllib.request.Request(f"{BASE}/api/profile", method="POST",
    data=json.dumps(body).encode(), headers={"content-type":"application/json"})
started=time.time()
try:
    r=json.load(o.open(req, timeout=1500))
    print(f"  成功，用时 {time.time()-started:.0f}s")
except urllib.error.HTTPError as e:
    payload=json.loads(e.read().decode() or "{}")
    print(f"  失败 {e.code}，用时 {time.time()-started:.0f}s: {str(payload.get('error'))[:300]}")
    for line in (payload.get("output") or "").splitlines()[-10:]:
        print("   ", line)
PY

echo
echo "== 4. 主 session 一致性 =="
python3 "$M/verify-master-session.py" demo 3083 2>&1 | sed 's/^/  /'
