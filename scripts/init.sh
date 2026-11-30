#!/usr/bin/env bash
# Creates / repairs the manager root (idempotent).
#
#   bash scripts/init.sh                 # 建骨架 + 缺什么装什么（Node / DSH / gh / SuperAgent 插件）
#   bash scripts/init.sh --with-lark     # 同时安装飞书 CLI (@larksuite/cli)
#   bash scripts/init.sh --check         # 只报告
#   bash scripts/init.sh --upgrade       # 只刷新 shims（不动配置和数据）
#   bash scripts/init.sh --root <dir>
#
# Layout:
#   <root>/config/  dsh-home/  data/  toolchain/  bundles/  cache/  state/  logs/  bin/  _archive/
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG="$(cd "$HERE/.." && pwd)"
MODE=install
ROOT="${DSH_SAM_ROOT:-$HOME/.dsh-superagent-manager}"
NODE_VERSION="${NODE_VERSION:-22.20.0}"
DSH_VERSION="${DSH_VERSION:-0.2.1-rc.3}"
GH_VERSION="${GH_VERSION:-2.83.1}"
WITH_LARK="${WITH_LARK:-0}"
SUPERAGENT_REPO="${SUPERAGENT_REPO:-yaolonga/dsh-superagent-prototype}"
SUPERAGENT_BRANCH="${SUPERAGENT_BRANCH:-master}"

while [ $# -gt 0 ]; do
  case "$1" in
    --check) MODE=check; shift ;;
    --upgrade) MODE=upgrade; shift ;;
    --with-lark) WITH_LARK=1; shift ;;
    --root) ROOT="$2"; shift 2 ;;
    --root=*) ROOT="${1#--root=}"; shift ;;
    --superagent-repo) SUPERAGENT_REPO="$2"; shift 2 ;;
    --superagent-repo=*) SUPERAGENT_REPO="${1#--superagent-repo=}"; shift ;;
    --superagent-branch) SUPERAGENT_BRANCH="$2"; shift 2 ;;
    --superagent-branch=*) SUPERAGENT_BRANCH="${1#--superagent-branch=}"; shift ;;
    -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) shift ;;
  esac
done
case "$ROOT" in '~'*) ROOT="$HOME${ROOT#\~}" ;; esac

say() { printf '%s\n' "$*"; }
ok()  { printf '  [x] %s\n' "$*"; }
no()  { printf '  [ ] %s\n' "$*"; }
warn(){ printf '  [!] %s\n' "$*"; }

# Use explicitly configured proxy environment if provided by user/manager.
detect_proxy() {
  if [ -n "${HTTPS_PROXY:-${https_proxy:-${HTTP_PROXY:-${http_proxy:-}}}}" ]; then
    printf '%s' "${HTTPS_PROXY:-${https_proxy:-${HTTP_PROXY:-${http_proxy:-}}}}"
  fi
}

net_download() {
  local dest="$1" url="$2"
  if curl -fsSL --max-time 300 -o "$dest" "$url" 2>/dev/null; then
    return 0
  fi
  local proxy
  proxy="$(detect_proxy)"
  if [ -n "$proxy" ]; then
    say "  直连失败，尝试代理 $proxy ..."
    http_proxy="$proxy" https_proxy="$proxy" no_proxy=localhost,127.0.0.1 \
      curl -fsSL --max-time 300 -o "$dest" "$url" && return 0
  fi
  return 1
}

run_with_proxy_fallback() {
  if "$@"; then return 0; fi
  local proxy
  proxy="$(detect_proxy)"
  if [ -n "$proxy" ]; then
    say "  直连失败，尝试代理 $proxy ..."
    http_proxy="$proxy" https_proxy="$proxy" no_proxy=localhost,127.0.0.1 "$@" && return 0
  fi
  return 1
}

say "root:  $ROOT"
say "mode:  $MODE"
say ""

# ---------- 0. system prerequisites ----------
say "== 检查系统基础工具 =="
for sysbin in python3 git curl tar xz tmux; do
  if command -v "$sysbin" >/dev/null 2>&1; then
    ok "$sysbin ($(command -v "$sysbin"))"
  else
    warn "缺少系统工具 $sysbin（Ubuntu/Debian: sudo apt-get install -y python3 git curl xz-utils tmux；麒麟/RHEL: yum install -y python3 git curl xz tmux）"
  fi
done
say ""

# ---------- 1. skeleton ----------
DIRS="config dsh-home dsh-home/profiles data/projects data/plugin-store data/plugins \
      bundles toolchain cache state logs bin _archive/removed-profiles"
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
NPM_CLI="$ROOT/toolchain/node/lib/node_modules/npm/bin/npm-cli.js"
DSH_BIN="$ROOT/toolchain/dsh/bin/dsh"
GH_BIN="$ROOT/toolchain/gh/bin/gh"
LARK_BIN="$ROOT/toolchain/lark/bin/lark-cli"

arch="$(uname -m)"
case "$arch" in
  x86_64) narch=x64; garch=amd64 ;;
  aarch64|arm64) narch=arm64; garch=arm64 ;;
  *) narch=x64; garch=amd64 ;;
esac

if [ -x "$NODE_BIN" ]; then
  ok "node $("$NODE_BIN" --version)"
else
  no "node"
  if [ "$MODE" = install ]; then
    say ""
    say "== 安装 Node $NODE_VERSION =="
    mkdir -p "$ROOT/toolchain/node" "$ROOT/cache"
    archive="$ROOT/cache/node.tar.xz"
    for url in \
      "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${narch}.tar.xz" \
      "https://nodejs.cn/download/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${narch}.tar.xz"; do
      say "  $url"
      if net_download "$archive" "$url"; then break; fi
    done
    if [ -s "$archive" ]; then
      tar -xJf "$archive" -C "$ROOT/toolchain/node" --strip-components=1 && rm -f "$archive"
      ok "node $("$NODE_BIN" --version)"
    else
      warn "Node 下载失败，请检查网络或代理"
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
    # Clean legacy non-global layout if present so --global installs cleanly into bin/ and lib/node_modules/
    [ -f "$ROOT/toolchain/dsh/package.json" ] && rm -rf "$ROOT/toolchain/dsh/node_modules" "$ROOT/toolchain/dsh/package.json" "$ROOT/toolchain/dsh/package-lock.json"
    mkdir -p "$ROOT/toolchain/dsh"
    run_with_proxy_fallback "$NODE_BIN" "$NPM_CLI" \
      install --global --prefix "$ROOT/toolchain/dsh" \
      "@deepseek-ai/dsh@$DSH_VERSION" pnpm 2>&1 | tail -5 | sed 's/^/  /'
    [ -x "$DSH_BIN" ] && ok "dsh $("$DSH_BIN" --version 2>/dev/null | tail -1)"
  fi
fi

# Bundled pnpm (used for plugin library and SuperAgent bundle builds).
resolve_pnpm() {
  if [ -f "$ROOT/toolchain/dsh/lib/node_modules/pnpm/bin/pnpm.cjs" ]; then
    printf '%s' "$ROOT/toolchain/dsh/lib/node_modules/pnpm/bin/pnpm.cjs"
  elif [ -f "$ROOT/toolchain/dsh/lib/node_modules/pnpm/bin/pnpm.mjs" ]; then
    printf '%s' "$ROOT/toolchain/dsh/lib/node_modules/pnpm/bin/pnpm.mjs"
  elif [ -x "$ROOT/toolchain/dsh/bin/pnpm" ]; then
    printf '%s' "$ROOT/toolchain/dsh/bin/pnpm"
  fi
}
run_pnpm_cmd() {
  local entry="$1"; shift
  if [ -x "$entry" ] && [ "${entry%.cjs}" = "$entry" ] && [ "${entry%.mjs}" = "$entry" ]; then
    "$entry" "$@"
  else
    "$NODE_BIN" "$entry" "$@"
  fi
}

PNPM_BIN="$(resolve_pnpm)"
if [ -n "$PNPM_BIN" ]; then
  ok "pnpm $(run_pnpm_cmd "$PNPM_BIN" --version 2>/dev/null | tail -1)"
else
  no "pnpm"
  if [ "$MODE" = install ] && [ -x "$NODE_BIN" ]; then
    say ""
    say "== 安装内置 pnpm =="
    mkdir -p "$ROOT/toolchain/dsh"
    run_with_proxy_fallback "$NODE_BIN" "$NPM_CLI" \
      install --global --prefix "$ROOT/toolchain/dsh" pnpm 2>&1 | tail -5 | sed 's/^/  /'
    PNPM_BIN="$(resolve_pnpm)"
    [ -n "$PNPM_BIN" ] && ok "pnpm $(run_pnpm_cmd "$PNPM_BIN" --version 2>/dev/null | tail -1)"
  fi
fi

# GitHub CLI: reuse system binary if present, otherwise download release tarball.
if [ -x "$GH_BIN" ]; then
  ok "gh $("$GH_BIN" --version 2>/dev/null | head -1)"
else
  no "gh"
  if [ "$MODE" = install ]; then
    SYS_GH="$(command -v gh 2>/dev/null || true)"
    if [ -n "$SYS_GH" ] && [ -x "$SYS_GH" ]; then
      mkdir -p "$ROOT/toolchain/gh/bin"
      ln -sfn "$SYS_GH" "$GH_BIN"
      ok "gh（复用系统二进制：$SYS_GH）"
    else
      say ""
      say "== 安装 GitHub CLI $GH_VERSION =="
      mkdir -p "$ROOT/toolchain/gh" "$ROOT/cache"
      gh_tgz="$ROOT/cache/gh.tar.gz"
      gh_url="https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${garch}.tar.gz"
      say "  $gh_url"
      if net_download "$gh_tgz" "$gh_url" && [ -s "$gh_tgz" ]; then
        tar -xzf "$gh_tgz" -C "$ROOT/toolchain/gh" --strip-components=1 && rm -f "$gh_tgz"
        [ -x "$GH_BIN" ] && ok "gh $("$GH_BIN" --version 2>/dev/null | head -1)"
      else
        warn "GitHub CLI 下载失败，请检查网络或代理后重试"
      fi
    fi
  fi
fi

# Feishu CLI (optional, installed when --with-lark is passed).
if [ -x "$LARK_BIN" ]; then
  ok "lark-cli $("$LARK_BIN" --version 2>/dev/null | tail -1)"
else
  no "lark-cli（可选，启用飞书来源时需要）"
  if [ "$MODE" = install ] && [ "$WITH_LARK" = "1" ] && [ -x "$NODE_BIN" ]; then
    say ""
    say "== 安装飞书 CLI (@larksuite/cli) =="
    mkdir -p "$ROOT/toolchain/lark"
    run_with_proxy_fallback "$NODE_BIN" "$NPM_CLI" \
      install --global --prefix "$ROOT/toolchain/lark" @larksuite/cli 2>&1 | tail -5 | sed 's/^/  /'
    [ -x "$LARK_BIN" ] && ok "lark-cli $("$LARK_BIN" --version 2>/dev/null | tail -1)"
  fi
fi

# ---------- 2.5 SuperAgent plugin bundle ----------
BUNDLE_DIR="$ROOT/bundles/dsh-superagent"
if [ -d "$BUNDLE_DIR/.git" ]; then
  ok "bundles/dsh-superagent ($(git -C "$BUNDLE_DIR" rev-parse --short HEAD 2>/dev/null || echo present))"
else
  no "bundles/dsh-superagent"
  if [ "$MODE" = install ] && command -v git >/dev/null 2>&1; then
    say ""
    say "== 拉取 DSH SuperAgent 插件 ($SUPERAGENT_REPO @ $SUPERAGENT_BRANCH) =="
    mkdir -p "$ROOT/bundles"
    if ! run_with_proxy_fallback git -c http.version=HTTP/1.1 clone -b "$SUPERAGENT_BRANCH" \
      "https://github.com/${SUPERAGENT_REPO}.git" "$BUNDLE_DIR" 2>&1 | sed 's/^/  /'; then
      warn "拉取 DSH SuperAgent 插件失败，请检查网络或代理"
    fi
  fi
fi
if [ "$MODE" = install ] && [ -d "$BUNDLE_DIR/.git" ] && [ ! -d "$BUNDLE_DIR/lib" ] && [ -x "$NODE_BIN" ] && [ -n "$PNPM_BIN" ]; then
  say ""
  say "== 安装依赖并构建 DSH SuperAgent 插件 =="
  export PATH="$ROOT/toolchain/node/bin:$ROOT/toolchain/dsh/bin:$PATH"
  (cd "$BUNDLE_DIR" && run_with_proxy_fallback run_pnpm_cmd "$PNPM_BIN" install --prefer-offline 2>&1 | tail -5 | sed 's/^/  /')
  (cd "$BUNDLE_DIR" && run_pnpm_cmd "$PNPM_BIN" build 2>&1 | tail -5 | sed 's/^/  /')
  [ -d "$BUNDLE_DIR/lib" ] && ok "bundles/dsh-superagent/lib 已构建"
fi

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
  NODE_V=$("$NODE_BIN" --version 2>/dev/null | tr -d '\n')
  DSH_V=$("$DSH_BIN" --version 2>/dev/null | tail -1 | tr -d '\n')
  PNPM_V=""
  if [ -n "$PNPM_BIN" ] && [ -x "$PNPM_BIN" ]; then
    PNPM_V=$("$PNPM_BIN" --version 2>/dev/null | tr -d '\n')
  elif [ -n "$PNPM_BIN" ]; then
    PNPM_V=$("$NODE_BIN" "$PNPM_BIN" --version 2>/dev/null | tr -d '\n')
  fi
  GH_V=""
  [ -x "$GH_BIN" ] && GH_V=$("$GH_BIN" --version 2>/dev/null | head -1 | awk '{print $3}')
  "$NODE_BIN" -e '
    const { readFileSync, writeFileSync, existsSync } = require("node:fs")
    const [file, node, dsh, pnpm, gh, saRepo] = process.argv.slice(1)
    const config = existsSync(file)
      ? JSON.parse(readFileSync(file, "utf8"))
      : { version: 1, port: 3090, dshHome: null, market: { indexes: ["https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json"] }, managedProfiles: [] }
    config.toolchain = { node: node || null, dsh: dsh || null, pnpm: pnpm || null, gh: gh || null }
    config.updates = {
      managerRepo: config.updates?.managerRepo ?? "yaolonga/dsh-superagent-manager",
      superagentRepo: config.updates?.superagentRepo ?? (saRepo || "yaolonga/dsh-superagent-prototype"),
    }
    config.updatedAt = new Date().toISOString()
    writeFileSync(file, JSON.stringify(config, null, 2) + "\n")
  ' "$ROOT/config/config.json" "$NODE_V" "$DSH_V" "$PNPM_V" "$GH_V" "$SUPERAGENT_REPO" 2>/dev/null \
    && ok "config.json 已记录工具链版本（node $NODE_V / dsh $DSH_V）"
fi

for file in config/env.local config/models.patch.yml; do
  if [ -f "$ROOT/$file" ]; then ok "$file"; else no "$file（首次启动后按需创建）"; fi
done

# ---------- 4.5 bundled local plugins ----------
if [ "$MODE" != check ] && [ -d "$PKG/templates/plugins" ]; then
  say ""
  say "== 同步内置本地插件 =="
  mkdir -p "$ROOT/data/plugins"
  for pdir in "$PKG/templates/plugins"/*; do
    [ -d "$pdir" ] || continue
    pname="$(basename "$pdir")"
    dest="$ROOT/data/plugins/$pname"
    if [ ! -d "$dest" ]; then
      cp -R "$pdir" "$dest"
      ok "已安装内置插件 data/plugins/$pname"
    else
      ok "内置插件已存在 data/plugins/$pname"
    fi
    if [ -x "$NODE_BIN" ] && [ -f "$dest/package.json" ]; then
      "$NODE_BIN" -e '
        const { readFileSync, writeFileSync, existsSync, mkdirSync } = require("node:fs")
        const { dirname } = require("node:path")
        const [catalogFile, pluginDir] = process.argv.slice(1)
        const pkg = JSON.parse(readFileSync(pluginDir + "/package.json", "utf8"))
        const name = pkg.name
        if (!name) process.exit(0)
        const spec = "link:" + pluginDir
        const catalog = existsSync(catalogFile)
          ? JSON.parse(readFileSync(catalogFile, "utf8"))
          : { version: 1, downloaded: [], market: { indexes: ["https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json"] }, updatedAt: null }
        if (!Array.isArray(catalog.downloaded)) catalog.downloaded = []
        const entry = {
          name,
          version: pkg.version || "0.0.0",
          spec,
          title: pkg.description || name,
          source: "bundled",
          note: "内置本地插件",
          core: false,
        }
        const idx = catalog.downloaded.findIndex(item => item.name === name)
        if (idx >= 0) catalog.downloaded[idx] = { ...catalog.downloaded[idx], ...entry }
        else catalog.downloaded.push(entry)
        catalog.updatedAt = new Date().toISOString()
        mkdirSync(dirname(catalogFile), { recursive: true })
        writeFileSync(catalogFile, JSON.stringify(catalog, null, 2) + "\n")
      ' "$ROOT/state/catalog.json" "$dest" 2>/dev/null && ok "已登记到插件库：$pname"
    fi
  done
fi

# ---------- 5. summary ----------
say ""
if [ "$MODE" = check ]; then
  say "检查完成。运行不带 --check 的同一命令进行安装。"
else
  say "初始化完成！现在可以配置共享模型、机器人身份并在「插件」页按需下载插件。"
fi
