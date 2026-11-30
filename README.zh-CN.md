# dsh-superagent-manager

[English](./README.md) | **简体中文**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.11-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Platform](https://img.shields.io/badge/Platform-Windows%20(WSL2)%20%7C%20Linux%20%7C%20macOS-informational)](#架构概览)

跨平台本地 Web 控制台，用于可视化管理 **DeepSeek Harness (`dsh`)** 的 SuperAgent profile、公共插件库、共享模型 provider、机器人身份以及基于 GitHub Releases 的版本更新。

> **定位说明**：`dsh-superagent-manager` 是单用户本地运维控制台，只监听 `127.0.0.1`。它负责编排与可视化管理，不重造 DSH 自身概念，底层 profile 生命周期与插件运行时语义均由 DSH 承担。

---

## 核心特性

- **Profile 全生命周期管理**
  - 网页端一键创建、启动、停止、重启、查看实时日志以及归档删除 DSH profile。
  - 内嵌真实 DSH 运行面板并保持 `iframe` 保活，切换页面不丢现场。
  - 严格的作用域隔离与冲突检测：防止多个 profile 争抢同一代码仓库、飞书群、基线 clone 目录或端口。
- **公共插件库**
  - 支持接入 DSH 插件市场索引检索下载（默认内置索引涵盖 7,000+ 插件）。
  - 支持 `npm` 包名、本地 `link:` 目录以及直接上传 `.zip` / `.tar.gz` 压缩包（纯 Node 解压，内置路径穿越拦截与体积上限保护）。
  - 显式同步插件到指定 profile，不静默重启运行中的服务。
- **共享模型与 Provider 管理**
  - 在 `models.patch.yml` 统一维护 `openai-completions`、`openai-responses`、`anthropic-messages` 三类 provider。
  - 支持携带密钥自动拉取远端 `/models` 模型列表；API Key 独立保存在 `env.local`（`0600` 权限）。
  - 支持全局默认模型继承，也支持为单个 profile 独立覆盖模型。
- **机器人身份管理**
  - 全局隔离维护 **GitHub 机器人身份**（支持浏览器 Device Flow 授权或 PAT，经由 `gh-agent` 隔离配置）与 **飞书机器人身份**（写入前预校验凭据有效性，并在初始化前自动备份/回滚 `.enc` 密钥文件）。
- **环境体检与 GitHub Releases 更新**
  - 20+ 项并行健康检查：覆盖工具链、DSH 版本墙、密钥完整性、磁盘与归档清理、工作区与会话目录一致性。
  - 统一通过 **GitHub Releases API** 检测管理台与 SuperAgent 底座更新；支持 `engines.dsh` 版本墙预检、构建失败自动回滚、一键回滚上一版本，以及待重启横幅灰度生效。
- **跨平台宿主机架构**
  - HTTP 控制面与 React 界面直接运行在 **Windows**、**Linux** 或 **macOS** 宿主机。
  - Windows 下通过 `RuntimeAdapter` 自动桥接 **WSL2**，采用参数数组安全调用 `wsl.exe`，并通过 `\\wsl.localhost\...`（含 WSL 软链接兼容处理）透明访问运行根配置。

---

## 架构概览

```text
┌─ 展示层  src/web/ (React 19 + TSX + Vite -> dist/web/)
│    api/client.ts · components/{Sidebar,Dialog,Dropdown,Icons} · pages/*
│
├─ 控制面  src/server/ (TypeScript + 原生 Node http -> dist/server/{cli,index}.mjs)
│    ├─ cli.ts / index.ts        CLI 参数解析、HTTP 路由、token/cookie 鉴权、静态资源
│    ├─ infra/runtime.ts         跨平台 RuntimeAdapter（Win <-> WSL2 / Linux & macOS 原生）
│    ├─ infra/{config,exec,dsh-client}.ts
│    └─ services/{profile,catalog,checks,identity,updates,archive}.ts
│
└─ 运行与数据根  ~/.dsh-superagent-manager/（Windows 下位于 WSL2 内）
     ├─ config/       config.json · env.local (0600) · models.patch.yml
     ├─ dsh-home/     独立隔离的 DSH_HOME（profiles、凭据、插件状态）
     ├─ data/         projects/<profile>/ · plugin-store/ · plugins/
     ├─ toolchain/    独立内置的 node · dsh · gh · lark
     ├─ bundles/      dsh-superagent（Git 仓库，通过 link: 链接到各 profile）
     ├─ state/        token (0600) · catalog.json · gh-agent-config/ · superagent-update.json
     ├─ bin/          自动生成的 shim（dsh · gh-agent · lark-bot · new-project · ...）
     └─ _archive/     已删除 profile 的自动归档目录
```

---

## 环境要求

### 宿主机（运行 Web 管理台）
- **Node.js** `>= 20.11`
- **仅 Windows**：需已安装 **WSL2** 及 Linux 发行版（如 `Ubuntu-22.04`）

### Linux / WSL2 运行环境
| 组件 | 是否必需 | 共用 / 隔离策略 |
|---|---|---|
| `python3` | 必需 | 直接共用系统 `PATH`（profile 服务启停脚本依赖） |
| `git`（`>= 2.32`） | 必需 | 直接共用系统 `PATH` |
| `node`（`22.20.0`） | 必需 | 独立内置于 `<运行根>/toolchain/node`（由 `scripts/init.sh` 自动安装） |
| `dsh`（`0.2.1-rc.3`） | 必需 | 独立内置于 `<运行根>/toolchain/dsh`（锁定版本以满足 `engines.dsh` 版本墙） |
| `gh`（GitHub CLI） | 使用 GitHub 来源时必需 | 置于或软链至 `<运行根>/toolchain/gh/bin/gh`，登录态隔离于 `state/gh-agent-config` |
| `@larksuite/cli` | 可选（启用飞书时需要） | 安装于 `<运行根>/toolchain/lark`，配置隔离于 `~/.lark-cli-dsh-superagent` |

---

## 快速开始

### 1. 克隆仓库

```bash
git clone https://github.com/yaolonga/dsh-superagent-manager.git
cd dsh-superagent-manager
```

### 2. 初始化 Linux / WSL2 运行根目录

Windows 用户若未安装 WSL2，请先在管理员 PowerShell 中运行 `wsl --install -d Ubuntu-22.04`。随后在 **WSL2 终端**内执行（Linux / macOS 用户直接在本机终端执行）：

```bash
# 安装基础系统依赖（Ubuntu / Debian）
sudo apt-get update && sudo apt-get install -y python3 git curl xz-utils

# 创建运行根骨架、安装内置 Node 与 DSH CLI、生成 shim、预置插件库
bash scripts/init.sh

# （可选）如需使用飞书来源，安装飞书 CLI
~/.dsh-superagent-manager/toolchain/node/bin/npm install --global \
  --prefix ~/.dsh-superagent-manager/toolchain/lark @larksuite/cli

# 补装外部工具后重新生成一次 shim
bash scripts/gen-shims.sh --root ~/.dsh-superagent-manager
```

### 3. 构建并启动管理台

在**宿主机终端**（Windows PowerShell / macOS / Linux）运行：

```bash
npm install
npm run build
npm start
```

启动后终端会打印带鉴权 token 的本地访问地址：

```text
dsh-superagent-manager: http://127.0.0.1:3090/?token=<你的 token>
```

在浏览器中打开该地址，进入「环境 → 安装引导」即可按清单完成共享模型、机器人身份与首个 profile 的配置。

### CLI 参数

```bash
dsh-superagent-manager [选项]

选项:
  --port <port>     HTTP 监听端口（默认 3090，或环境变量 PORT）
  --root <dir>      运行根目录（默认 ~/.dsh-superagent-manager，或环境变量 DSH_SAM_ROOT）
  --print-token     打印带 token 的访问地址后退出
  -h, --help        显示帮助
```

---

## 版本检测与更新机制

管理台本体与 SuperAgent 底座均在 **「环境 → 版本与更新」** 中统一通过 **GitHub Releases API** 管理：

- **管理台更新**：检测所配置 GitHub 仓库的最新 Release，展示更新说明并提供升级命令。
- **SuperAgent 底座更新**（支持指向你自己的 fork 仓库）：
  1. 通过 GitHub Releases API 检测最新发布的 Release 标签（直连受限时自动回退到已登录的 `gh-agent`）。
  2. 切换代码前先读取目标版本的 `engines.dsh`，与当前内置 DSH CLI 做**版本墙校验**，不兼容直接拦截。
  3. 仅当锁文件或源码有变更时，使用内置钉版 `pnpm` 执行 `install` 与 `build`；**任一步失败自动回滚到更新前的 commit**。
  4. 更新完成后**绝不自动重启**正在运行的 profile，而是弹出待重启提示条，方便先重启单个测试 profile 验证，再逐步重启生产 profile 或一键回滚。

---

## 本地开发

```bash
# 启动 Vite 前端开发服务（自动将 /api 代理到 127.0.0.1:3090）
npm run dev

# 类型检查
npm run typecheck

# 代码规范检查与格式化（Biome）
npm run lint
npm run format

# 运行单元测试与接口冒烟测试（Vitest）
npm test

# 生产构建（tsup 后端 + Vite 前端）
npm run build
```

---

## 安全模型

- **仅限本机访问**：HTTP 服务严格绑定在 `127.0.0.1`。
- **鉴权机制**：使用常量时间比对（`timingSafeEqual`）校验 token，并签发 `HttpOnly; SameSite=Strict` Cookie。
- **敏感文件隔离**：API 密钥（`config/env.local`）与访问 token（`state/token`）均以 `0600` 权限落盘（Windows 下同步在 WSL2 内执行 `chmod 600`）。
- **命令注入防护**：所有外部命令与 `wsl.exe` 桥接均采用参数数组调用，禁止 shell 字符串拼接。
- **安全压缩包解压**：纯 Node `.zip` / `.tar.gz` 解压器严格拦截越界路径（`../`、绝对路径），限制文件条目数与总解压体积（512 MB），并跳过符号链接。

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
