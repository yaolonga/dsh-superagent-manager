#!/usr/bin/env bash
# Creates / repairs the manager root.
#
#   bash scripts/init.sh                 # 建骨架 + 缺什么装什么
#   bash scripts/init.sh --check         # 只报告
#   bash scripts/init.sh --upgrade       # 只刷新 shims（不动配置和数据）
#   bash scripts/init.sh --root <dir>
#
# Layout:
#   <root>/config/  dsh-home/  data/  toolchain/  cache/  web/  state/  logs/  bin/  _archive/
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG="$(cd "$HERE/.." && pwd)"
MODE=install
ROOT="${DSH_SAM_ROOT:-$HOME/.dsh-superagent-manager}"
NODE_VERSION="${NODE_VERSION:-22.20.0}"
DSH_VERSION="${DSH_VERSION:-0.2.1-rc.3}"

while [ $# -gt 0 ]; do
  case "$1" in
    --check) MODE=check; shift ;;
    --upgrade) MODE=upgrade; shift ;;
    --root) ROOT="$2"; shift 2 ;;
    --root=*) ROOT="${1#--root=}"; shift ;;
    -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) shift ;;
  esac
done
case "$ROOT" in '~'*) ROOT="$HOME${ROOT#\~}" ;; esac

say() { printf '%s\n' "$*"; }
ok()  { printf '  [x] %s\n' "$*"; }
no()  { printf '  [ ] %s\n' "$*"; }
warn(){ printf '  [!] %s\n' "$*"; }

say "root:  $ROOT"
say "mode:  $MODE"
say ""

# ---------- 1. skeleton ----------
DIRS="config dsh-home dsh-home/profiles data/projects data/plugin-store data/plugins \
      toolchain cache state logs bin _archive/removed-profiles"
if [ "$MODE" != check ]; then
  mkdir -p "$ROOT"
  for dir in $DIRS; do mkdir -p "$ROOT/$dir"; done
  chmod 700 "$ROOT/dsh-home"
fi

for dir in $DIRS; do
  if [ -d "$ROOT/$dir" ]; then ok "$dir/"; else no "$dir/"; fi
done

# ---------- 2. toolchain ----------
NODE_BIN="$ROOT/toolchain/node/bin/node"
DSH_BIN="$ROOT/toolchain/dsh/bin/dsh"

if [ -x "$NODE_BIN" ]; then
  ok "node $("$NODE_BIN" --version)"
else
  no "node"
  if [ "$MODE" = install ]; then
    say ""
    say "== 安装 Node $NODE_VERSION =="
    arch="$(uname -m)"; case "$arch" in x86_64) narch=x64;; aarch64|arm64) narch=arm64;; *) narch=x64;; esac
    mkdir -p "$ROOT/toolchain/node"
    archive="$ROOT/cache/node.tar.xz"
    mkdir -p "$ROOT/cache"
    for url in \
      "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${narch}.tar.xz" \
      "https://nodejs.cn/download/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${narch}.tar.xz"; do
      say "  $url"
      if curl -fsSL --max-time 300 -o "$archive" "$url"; then break; fi
    done
    if [ -s "$archive" ]; then
      tar -xJf "$archive" -C "$ROOT/toolchain/node" --strip-components=1 && rm -f "$archive"
    else
      warn "Node 下载失败，检查网络或代理"
    fi
  fi
fi
[ -x "$NODE_BIN" ] && export PATH="$ROOT/toolchain/node/bin:$PATH"

if [ -x "$DSH_BIN" ]; then
  ok "dsh $("$DSH_BIN" --version 2>/dev/null | tail -1)"
else
  no "dsh"
  if [ "$MODE" = install ] && [ -x "$NODE_BIN" ]; then
    say ""
    say "== 安装 DSH CLI $DSH_VERSION =="
    "$NODE_BIN" "$ROOT/toolchain/node/lib/node_modules/npm/bin/npm-cli.js" \
      install --prefix "$ROOT/toolchain/dsh" --global-style=false \
      "@deepseek-ai/dsh@$DSH_VERSION" 2>&1 | tail -3 | sed 's/^/  /'
  fi
fi

for extra in gh lark; do
  if [ -x "$ROOT/toolchain/$extra/bin/$( [ "$extra" = gh ] && echo gh || echo lark-cli )" ]; then
    ok "$extra"
  else
    no "$extra（可选，缺失时相关来源不可用）"
  fi
done

# ---------- 3. shims ----------
if [ "$MODE" != check ]; then
  say ""
  say "== 生成 bin/ =="
  bash "$PKG/scripts/gen-shims.sh" --root "$ROOT"
fi

# ---------- 4. config ----------
if [ -f "$ROOT/config/config.json" ]; then
  ok "config/config.json"
else
  no "config/config.json"
fi
if [ "$MODE" != check ] && [ -x "$NODE_BIN" ]; then
  # Record what the toolchain actually is, so the UI and later upgrades can compare.
  NODE_V=$("$NODE_BIN" --version 2>/dev/null | tr -d '\n')
  DSH_V=$("$DSH_BIN" --version 2>/dev/null | tail -1 | tr -d '\n')
  PNPM_V=""
  [ -f "$ROOT/toolchain/dsh/lib/node_modules/pnpm/bin/pnpm.cjs" ] && \
    PNPM_V=$("$NODE_BIN" "$ROOT/toolchain/dsh/lib/node_modules/pnpm/bin/pnpm.cjs" --version 2>/dev/null | tr -d '\n')
  GH_V=""
  [ -x "$ROOT/toolchain/gh/bin/gh" ] && GH_V=$("$ROOT/toolchain/gh/bin/gh" --version 2>/dev/null | head -1 | awk '{print $3}')
  "$NODE_BIN" -e '
    const { readFileSync, writeFileSync, existsSync } = require("node:fs")
    const [file, node, dsh, pnpm, gh] = process.argv.slice(1)
    const config = existsSync(file)
      ? JSON.parse(readFileSync(file, "utf8"))
      : { version: 1, port: 3090, dshHome: null, market: { indexes: ["https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json"] }, managedProfiles: [] }
    config.toolchain = { node: node || null, dsh: dsh || null, pnpm: pnpm || null, gh: gh || null }
    config.updatedAt = new Date().toISOString()
    writeFileSync(file, JSON.stringify(config, null, 2) + "\n")
  ' "$ROOT/config/config.json" "$NODE_V" "$DSH_V" "$PNPM_V" "$GH_V" 2>/dev/null \
    && ok "config.json 已记录工具链版本（node $NODE_V / dsh $DSH_V）"
fi

for file in config/env.local config/models.patch.yml; do
  if [ -f "$ROOT/$file" ]; then ok "$file"; else no "$file（首次启动后按需创建）"; fi
done

# ---------- 5. plugin library ----------
if [ "$MODE" = install ] && [ -x "$NODE_BIN" ] && [ -f "$PKG/scripts/seed-plugins.mjs" ]; then
  say ""
  say "== 预置插件库 =="
  "$NODE_BIN" "$PKG/scripts/seed-plugins.mjs" --root "$ROOT" 2>&1 | sed 's/^/  /' || \
    warn "插件预置未完成，可在「插件」页手动下载"
fi

# ---------- 6. summary ----------
say ""
if [ "$MODE" = check ]; then
  say "检查完成。运行不带 --check 的同一命令进行安装。"
else
  say "完成。在宿主机直接启动："
  say "  npm run build && npm start"
fi
