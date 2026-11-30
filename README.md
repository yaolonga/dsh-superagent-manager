# dsh-superagent-manager

**English** | [简体中文](./README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.11-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Platform](https://img.shields.io/badge/Platform-Windows%20(WSL2)%20%7C%20Linux%20%7C%20macOS-informational)](#architecture)

A cross-platform local web console for visually managing **DeepSeek Harness (`dsh`)** SuperAgent profiles, shared plugin libraries, model providers, bot identities, and GitHub Releases updates.

> **Scope**: `dsh-superagent-manager` is a local orchestration and operations console. It delegates profile execution and plugin runtime semantics to DSH itself and binds strictly to `127.0.0.1` for single-user local administration.

---

## Key Features

- **Profile Lifecycle Management**
  - Create, start, stop, restart, inspect logs, and archive-delete DSH profiles from a single web UI.
  - Embed live DSH profile panels via keep-alive `iframe` without losing session state when switching views.
  - Strictly enforces resource isolation across profiles (repository, Feishu chat, base clone path, and port conflict detection).
- **Shared Plugin Library**
  - Browse and install plugins from DSH plugin market indexes (default built-in index with 7,000+ entries).
  - Supports `npm` specs, local `link:` paths, and direct `.zip` / `.tar.gz` archive uploads extracted in pure Node.js with path-traversal and size-cap protection.
  - Explicit per-profile plugin sync without forcing unexpected service restarts.
- **Shared Model & Provider Configuration**
  - Centrally manage `openai-completions`, `openai-responses`, and `anthropic-messages` providers in `models.patch.yml`.
  - Fetch remote model lists directly from provider `/models` endpoints; store API keys separately in `env.local` (`0600`).
  - Support both shared default models and per-profile model overrides.
- **Bot Identity Management**
  - Global isolated bot identities for **GitHub** (Device Flow OAuth or PAT via `gh-agent`) and **Feishu / Lark** (credential pre-validation with automatic `.enc` backup & rollback via `lark-bot`).
- **Environment Diagnostics & GitHub Releases Updates**
  - Parallel 20+ item health checks covering runtime toolchains, DSH version walls, credentials, disk usage, archive pruning, and workspace/session consistency.
  - Built-in **GitHub Releases API** update checker for both `dsh-superagent-manager` and the `dsh-superagent` bundle, with `engines.dsh` version-wall verification, atomic rollback on build failure, and manual profile restart banners.
- **Cross-Platform Host Architecture**
  - Runs the HTTP control plane and React UI natively on **Windows**, **Linux**, or **macOS**.
  - On Windows, `RuntimeAdapter` transparently bridges Linux DSH commands and files into **WSL2** via safe argument arrays (`wsl.exe`) and `\\wsl.localhost\...` with symlink handling.

---

## Architecture

```text
┌─ Presentation Layer   src/web/ (React 19 + TSX + Vite -> dist/web/)
│    api/client.ts · components/{Sidebar,Dialog,Dropdown,Icons} · pages/*
│
├─ Control Plane        src/server/ (TypeScript + Node http -> dist/server/{cli,index}.mjs)
│    ├─ cli.ts / index.ts        CLI flags, HTTP routing, token/cookie auth, static serving
│    ├─ infra/runtime.ts         Cross-platform RuntimeAdapter (Win <-> WSL2 / native POSIX)
│    ├─ infra/{config,exec,dsh-client}.ts
│    └─ services/{profile,catalog,checks,identity,updates,archive}.ts
│
└─ Runtime & Data Root  ~/.dsh-superagent-manager/  (inside WSL2 on Windows)
     ├─ config/       config.json · env.local (0600) · models.patch.yml
     ├─ dsh-home/     Isolated DSH_HOME (profiles, credentials, plugin state)
     ├─ data/         projects/<profile>/ · plugin-store/ · plugins/
     ├─ toolchain/    Isolated node · dsh · gh · lark
     ├─ bundles/      dsh-superagent (Git repository linked into profiles)
     ├─ state/        token (0600) · catalog.json · gh-agent-config/ · superagent-update.json
     ├─ bin/          Generated shims (dsh · gh-agent · lark-bot · new-project · ...)
     └─ _archive/     Archived removed profiles
```

---

## Prerequisites

### Host Machine (runs the Web Console)
- **Node.js** `>= 20.11`
- **Windows only**: **WSL2** with a Linux distribution (e.g. `Ubuntu-22.04`)

### Linux / WSL2 Runtime Environment
| Dependency | Required | Sharing / Isolation Strategy |
|---|---|---|
| `python3` | Yes | Shared from system `PATH` (used by `dsh-superagent` service scripts) |
| `git` (`>= 2.32`) | Yes | Shared from system `PATH` |
| `node` (`22.20.0`) | Yes | Isolated in `<root>/toolchain/node` (installed automatically by `scripts/init.sh`) |
| `dsh` (`0.2.1-rc.3`) | Yes | Isolated in `<root>/toolchain/dsh` (pinned to satisfy `engines.dsh`) |
| `gh` (GitHub CLI) | For GitHub source | Binary placed/linked at `<root>/toolchain/gh/bin/gh`; auth isolated in `state/gh-agent-config` |
| `@larksuite/cli` | Optional (Feishu) | Installed in `<root>/toolchain/lark`; config isolated in `~/.lark-cli-dsh-superagent` |

---

## Quick Start

### 1. Clone the Repository

```bash
git clone https://github.com/yaolonga/dsh-superagent-manager.git
cd dsh-superagent-manager
```

### 2. Initialize the Linux / WSL2 Runtime Root

On Windows, first install WSL2 (`wsl --install -d Ubuntu-22.04`) if you don't have it, then run the following **inside WSL2** (Linux/macOS users run directly in a local terminal):

```bash
# Install system prerequisites (Ubuntu / Debian)
sudo apt-get update && sudo apt-get install -y python3 git curl xz-utils

# Create runtime layout, install isolated Node & DSH CLI, generate shims, seed plugins
bash scripts/init.sh

# (Optional) Install Feishu CLI if you plan to use Feishu sources
~/.dsh-superagent-manager/toolchain/node/bin/npm install --global \
  --prefix ~/.dsh-superagent-manager/toolchain/lark @larksuite/cli

# Re-generate shims after adding optional CLI tools
bash scripts/gen-shims.sh --root ~/.dsh-superagent-manager
```

### 3. Build and Start the Web Console

Run on your **host machine** (Windows PowerShell, macOS, or Linux):

```bash
npm install
npm run build
npm start
```

The server prints an authenticated local URL:

```text
dsh-superagent-manager: http://127.0.0.1:3090/?token=<your-token>
```

Open it in your browser, then follow **Environment -> Setup Guide** to configure your shared model provider, bot identities, and first profile.

### CLI Options

```bash
dsh-superagent-manager [options]

Options:
  --port <port>     HTTP listen port (default: 3090, or env PORT)
  --root <dir>      Runtime root directory (default: ~/.dsh-superagent-manager, or env DSH_SAM_ROOT)
  --print-token     Print the authenticated URL and exit
  -h, --help        Show help
```

---

## Updates & Releases

Both `dsh-superagent-manager` and `dsh-superagent` use the **GitHub Releases API** for update detection under **Environment -> Updates**:

- **Manager updates**: Checks the configured GitHub repository's latest release, displays release notes, and provides upgrade commands.
- **SuperAgent bundle updates**:
  1. Checks the configured fork/upstream repository's latest GitHub Release.
  2. Verifies `engines.dsh` compatibility against the installed DSH CLI before modifying the working tree.
  3. Runs `pnpm install` and `pnpm build` (using the pinned bundled `pnpm`) only when relevant files changed, with **automatic git rollback on failure**.
  4. Never force-restarts running profiles; instead displays a pending-restart banner so you can roll out restarts one profile at a time or roll back with one click.

---

## Development

```bash
# Start Vite frontend dev server (proxies /api to 127.0.0.1:3090)
npm run dev

# Type checking
npm run typecheck

# Linting & formatting (Biome)
npm run lint
npm run format

# Unit & API smoke tests (Vitest)
npm test

# Production build (tsup + Vite)
npm run build
```

---

## Security Model

- **Localhost only**: Strictly binds to `127.0.0.1`.
- **Authentication**: Constant-time token comparison (`timingSafeEqual`) exchanged for an `HttpOnly; SameSite=Strict` cookie.
- **Secret isolation**: API keys (`config/env.local`) and access token (`state/token`) are stored with `0600` permissions (synchronized via `chmod 600` inside WSL2 on Windows).
- **Safe process execution**: All WSL and runtime subprocess invocations use argument arrays (`execFile` / `spawn`), never shell string interpolation.
- **Safe archive extraction**: Pure-Node `.zip` / `.tar.gz` extractor blocks path traversal (`../`, absolute paths), caps file count and total extracted size (512 MB), and skips symlinks.

---

## License

This project is licensed under the [MIT License](./LICENSE).
