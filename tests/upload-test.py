#!/usr/bin/env python3
"""Tests platform detection, archive upload (both formats), profile doctor and source config."""
import http.cookiejar
import io
import json
import os
import subprocess
import tarfile
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile

BASE = "http://127.0.0.1:3090"
RUNTIME = "/home/yaolong/.dsh-super-agent-manager"
TOKEN = open(f"{RUNTIME}/state/token", encoding="utf-8").read().strip()
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f"{BASE}/?token={TOKEN}", timeout=15).read()

PLUGIN = {
    "name": "@demo/upload-probe",
    "version": "0.1.0",
    "description": "upload probe",
    "dsh": {"bundle": {"patch": "cordis.patch.yml"}},
}


def call(method, path, payload=None, timeout=180):
    request = urllib.request.Request(BASE + path, method=method)
    if payload is not None:
        request.data = json.dumps(payload).encode()
        request.add_header("content-type", "application/json")
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode() or "{}")


def upload(path, name):
    with open(path, "rb") as handle:
        data = handle.read()
    request = urllib.request.Request(
        f"{BASE}/api/plugin/upload?filename={urllib.parse.quote(name)}", data=data, method="POST")
    request.add_header("content-type", "application/octet-stream")
    try:
        with opener.open(request, timeout=180) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode() or "{}")


print("== platform ==")
status, info = call("GET", "/api/platform")
print(f"  {status} inWsl={info['inWsl']} distro={info['distro']} platform={info['platform']}")
for step in info["steps"]:
    print(f"   [{'x' if step['done'] else ' '}] {step['title']}")

print("\n== upload a .tar.gz ==")
work = tempfile.mkdtemp()
src = os.path.join(work, "pkg")
os.makedirs(src, exist_ok=True)
json.dump(PLUGIN, open(os.path.join(src, "package.json"), "w"))
open(os.path.join(src, "cordis.patch.yml"), "w").write("# demo\n")
open(os.path.join(src, "index.js"), "w").write("export default {}\n")
tgz = os.path.join(work, "upload-probe.tar.gz")
with tarfile.open(tgz, "w:gz") as archive:
    archive.add(src, arcname="upload-probe")
status, result = upload(tgz, "upload-probe.tar.gz")
print(f"  {status} format={result.get('format')} files={result.get('files')} name={result.get('name')} "
      f"dsh={result.get('isDshPlugin')} ok={result.get('ok')}")

print("\n== upload a .zip ==")
zpath = os.path.join(work, "zip-probe.zip")
with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as archive:
    archive.write(os.path.join(src, "package.json"), "zip-probe/package.json")
    archive.write(os.path.join(src, "index.js"), "zip-probe/index.js")
plug = dict(PLUGIN, name="@demo/zip-probe")
with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as archive:
    archive.writestr("zip-probe/package.json", json.dumps(plug))
    archive.writestr("zip-probe/index.js", "export default {}\n")
status, result = upload(zpath, "zip-probe.zip")
print(f"  {status} format={result.get('format')} files={result.get('files')} name={result.get('name')} ok={result.get('ok')}")

print("\n== upload a bad archive (path traversal attempt) ==")
evil = os.path.join(work, "evil.zip")
with zipfile.ZipFile(evil, "w", zipfile.ZIP_DEFLATED) as archive:
    archive.writestr("../../escaped.txt", "nope")
    archive.writestr("package.json", json.dumps(PLUGIN))
status, result = upload(evil, "evil.zip")
print(f"  {status} error={str(result.get('error'))[:140]}")

status, data = call("GET", "/api/catalog")
print(f"\nlibrary now: {[item['name'] for item in data['downloaded']]}")

print("\n== profile doctor (superagent) ==")
status, report = call("GET", "/api/profile/superagent/doctor")
print(f"  {status} {report.get('summary')}")
for check in report.get("checks", []):
    if check["status"] != "ok":
        print(f"   {check['status']:<4} {check['title']}: {check['detail'][:90]}")

print("\n== profile source read (superagent) ==")
status, source = call("GET", "/api/profile/superagent/source")
print(f"  {status} reachable={source.get('reachable')} sources={[s['id'] for s in source.get('sources', [])]}")
print(f"  project: repo={source.get('project', {}).get('repo')} allow={source.get('project', {}).get('allow')}")

print("\n== cleanup: remove the two uploaded probes ==")
for name in ("@demo/upload-probe", "@demo/zip-probe"):
    status, _ = call("POST", "/api/plugin/remove", {"name": name})
    print(f"  remove {name} -> {status}")
for path in ("upload-probe", "zip-probe"):
    target = f"{RUNTIME}/plugin-store/vendor/{path}"
    subprocess.run(["rm", "-rf", target], check=False)
