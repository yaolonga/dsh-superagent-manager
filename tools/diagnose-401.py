#!/usr/bin/env python3
"""Shows what key is actually read from env.local and what each provider answers."""
import json
import re
import subprocess

RUNTIME = "/home/yaolong/.dsh-super-agent-manager"
ENV_FILE = f"{RUNTIME}/env.local"
YAML = f"{RUNTIME}/models.patch.yml"

env = {}
for line in open(ENV_FILE, encoding="utf-8"):
    match = re.match(r'^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$', line.rstrip("\n"))
    if not match:
        continue
    value = match.group(2).strip()
    if value.startswith('"') or value.startswith("'"):
        quote = value[0]
        end = value.find(quote, 1)
        value = value[1:end] if end > 0 else value[1:]
    else:
        value = value.split(" #")[0].strip()
    env[match.group(1)] = value

text = open(YAML, encoding="utf-8").read()
block = re.search(r'- id:\s*llm-pi-ai[\s\S]*?(?=\n- id: |\n# |$)', text).group(0)
starts = [(m.group(1), m.start()) for m in re.finditer(r'^ {6}([a-z0-9-]+):\s*$', block, re.M)]
providers = []
for index, (name, at) in enumerate(starts):
    end = starts[index + 1][1] if index + 1 < len(starts) else len(block)
    slice_text = block[at:end]
    base = re.search(r'baseURL:\s*(\S+)', slice_text)
    keyenv = re.search(r'apiKeyEnv:\s*([A-Za-z_][A-Za-z0-9_]*)', slice_text)
    api = re.search(r'^\s+api:\s*(\S+)', slice_text, re.M)
    providers.append({
        "name": name,
        "base": base.group(1) if base else None,
        "keyenv": keyenv.group(1) if keyenv else None,
        "api": api.group(1) if api else None,
    })

print(f"{'provider':<26} {'keyVar':<34} {'len':>4}  head/tail")
for provider in providers:
    value = env.get(provider["keyenv"] or "", "")
    shown = f"{value[:6]}…{value[-4:]}" if len(value) > 12 else (value or "(缺失)")
    print(f"{provider['name']:<26} {str(provider['keyenv']):<34} {len(value):>4}  {shown}")

print("\n=== 直接请求每个 provider 的 /models ===")
for provider in providers:
    if not provider["base"]:
        continue
    value = env.get(provider["keyenv"] or "", "")
    url = provider["base"].rstrip("/") + "/models"
    cmd = ["curl", "-s", "-o", "-", "-w", "\n<<HTTP %{http_code}>>", "--max-time", "20",
           "-H", "accept: application/json", url]
    if value:
        cmd[3:3] = ["-H", f"authorization: Bearer {value}"]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=40).stdout
    except subprocess.TimeoutExpired:
        out = "(timeout)"
    head, _, code = out.rpartition("\n<<HTTP ")
    print(f"\n{provider['name']}  api={provider['api']}  {url}")
    print(f"  HTTP {code.rstrip('>>') if code else '?'}  keyLen={len(value)}")
    print(f"  body: {head.strip()[:220] or '(empty)'}")
