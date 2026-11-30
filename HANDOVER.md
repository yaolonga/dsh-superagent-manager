# dsh-superagent-manager 交接文档

> 写给接手的编码工具（Antigravity）与它的使用者。
> 这份文档只写**可验证的事实**；凡是没验证过的推断，都会标注「未验证」。
> 最后更新：2026-11-30

---

## 0. 三十秒速览

| 项 | 值 |
|---|---|
| 项目名 / 包名 | `dsh-superagent-manager`（CLI 命令：`dsh-superagent-manager`） |
| 是什么 | 跨平台本地 Web 应用，可视化管理 DeepSeek Harness (`dsh`) 的 profile、公共插件库、公共模型 provider 与机器人身份 |
| 源码位置 | `H:\projects\AI\dsh-superagent-manager`（独立 Git 主仓库，分支 `main`，最新 commit `f57484c`） |
| 运行模式（方案 B） | **宿主机直接运行** HTTP 服务 + React 界面（Windows / macOS / Linux 通用）；Windows 下通过 `RuntimeAdapter` 透明桥接 WSL 运行 DSH |
| 运行根 | `~/.dsh-superagent-manager`（当前环境：WSL `Ubuntu-22.04`，用户 `yaolong`，`/home/yaolong/.dsh-superagent-manager`） |
| 管理台地址 | `http://127.0.0.1:3090/?token=<见 state/token>` |
| 构建与启动 | `npm run build && npm start`（开发调试前端：`npm run dev`） |
| 校验与测试 | `npm run typecheck` · `npm run lint` · `npm test`（Vitest，5/5 通过） |
| 技术栈 | TypeScript 5.7、React 19 (TSX)、Vite 6、tsup 8、Vitest 2、Biome 1.9、Node ≥ 20.11 |
| 当前健康 | `jubenrensheng` (`:3082`) 与 `dshsuperagentprototype` (`:3083`) 均 `ready`；GitHub/飞书机器人均已就绪；体检 `15 ok / 2 warn / 0 fail` |

**先读这一段**：这个项目的复杂度不在代码，而在**它管理的东西**（DSH profile、插件、机器人身份、飞书/GitHub 作用域、以及 Windows 宿主机 ↔ WSL 桥接边界）。先读第 2、4、7 节理解模型与约束，再改代码。

---

## 1. 它是什么，不是什么

**是**：
- 一个本地控制台，把 DSH 的 profile 生命周期（创建/删除/启停/配置来源/独立模型/日志）从命令行搬到网页
- 一个公共资源库：插件（npm 市场 + 本地包 + 压缩包上传）、模型 provider（共享 `models.patch.yml`）
- 一个体检工具：「环境」页整合了环境指引与 20+ 项体检（工具链、端口、密钥、作用域冲突、磁盘、归档体积，并支持一键修复）

**不是**：
- 不是 DSH 本身。它调用 DSH，不实现 DSH。所有 profile 底层生命周期落到 `<root>/bundles/dsh-superagent/scripts/` 与 `bin/new-project`
- 不是多租户/远程服务。只监听 `127.0.0.1`，token + cookie 鉴权，单用户
- 不是插件运行时。它只负责「装进 profile」，插件行为由 DSH 决定

---

## 2. 架构与跨平台运行模式（方案 B）

```text
┌─ 展示层  src/web/ (React 19 + TSX + Vite → dist/web/)
│    api/client.ts · components/{Sidebar,Dialog,Dropdown,Icons} · pages/* · styles/{tokens,app}.css
│    tokens.css 来自 DSH 主题插件（不要手改）
│
├─ 控制面  src/server/ (TypeScript + 原生 http → tsup 打包到 dist/server/{cli,index}.mjs)
│    ├─ cli.ts / index.ts        CLI 参数解析、HTTP 路由、静态资源、鉴权、请求日志
│    ├─ infra/runtime.ts         RuntimeAdapter：Windows 宿主机桥接 WSL / Linux&macOS 原生执行
│    ├─ infra/{config,exec,dsh-client}.ts
│    └─ services/{profile,catalog,checks,identity,archive}.ts
│
└─ 运行/数据面  ~/.dsh-superagent-manager/（Windows 下位于 WSL 内）
     └─ python3 bundles/dsh-superagent/scripts/dsh-superagent --profile X --url ... {start|stop|restart|status}
```

### RuntimeAdapter（`src/server/infra/runtime.ts`）关键设计
- **Linux / macOS**：零开销原生执行命令与读写文件。
- **Windows 宿主机**：
  - HTTP 服务与 React 前端直接运行在 Windows 本机（无需 `sync-web`，也无需 WSL tmux 托管管理台）。
  - 自动探测 WSL 发行版及拥有 `.dsh-superagent-manager` 的非 root Linux 用户（如 `yaolong`），通过**参数数组**调用 `wsl.exe -d <distro> -u <user> -- ...`（绝不做 shell 字符串拼接）。
  - 小配置文件通过 `\\wsl.localhost\<distro>\...` 读写；敏感文件（`mode === 0o600`）写入后同步在 WSL 内执行 `chmod 600`。
  - 重目录递归删除（`rtRemoveTree`）在 WSL 内原生执行 `rm -rf`，避免 9P 跨文件系统遍历开销。
  - `rtExecSync` 显式配置 `stdio: ['ignore', 'pipe', 'pipe']`，避免 `wsl.exe` 的 UTF-16LE NAT 代理提示污染控制台。

### 三个关键外部 shim（位于 `<root>/bin/`，由 `scripts/gen-shims.sh` 从 `templates/bin/` 生成）

| shim | 作用 | 关键约束 |
|---|---|---|
| `dsh` | 调 profile | 带 `DSH_HOME=<root>/dsh-home` |
| `gh-agent` | GitHub 机器人身份 | `GH_CONFIG_DIR=<root>/state/gh-agent-config`，**全局一份**；必须注入 `proxyEnv()` |
| `lark-bot` | 飞书机器人身份 | `LARKSUITE_CLI_CONFIG_DIR=~/.lark-cli-dsh-superagent`，**全局一份** |

---

## 3. 目录结构

### 3.1 源码仓库（`H:\projects\AI\dsh-superagent-manager`）

```text
dsh-superagent-manager/
├── src/
│   ├── shared/
│   │   └── types.ts                 # 前后端共享 API 类型定义
│   ├── server/
│   │   ├── cli.ts                   # CLI 入口（--port / --root / --print-token）
│   │   ├── index.ts                 # HTTP 服务、鉴权、路由、静态资源
│   │   ├── infra/
│   │   │   ├── runtime.ts           # 跨平台 RuntimeAdapter（Win↔WSL / Linux&macOS 原生）
│   │   │   ├── config.ts            # 根目录解析（--root > $DSH_SAM_ROOT > ~/.dsh-superagent-manager）
│   │   │   ├── exec.ts              # 命令封装、代理注入 proxyEnv()、shQuote
│   │   │   └── dsh-client.ts        # profile 健康检查(3s)与管理 API 客户端(8s)
│   │   └── services/
│   │       ├── profile.ts           # profile 生命周期、创建任务、来源配置、模型、作用域冲突
│   │       ├── catalog.ts           # 插件库 / 市场 / provider CRUD
│   │       ├── checks.ts            # 体检（并行化外部探测）与一键修复
│   │       ├── identity.ts          # GitHub / 飞书机器人登录、凭据预校验与 .enc 回滚保护
│   │       └── archive.ts           # 纯 Node 解压 zip / tar.gz（含路径穿越防护）
│   └── web/
│       ├── index.html · main.tsx · App.tsx
│       ├── api/client.ts            # 类型安全 API 请求封装
│       ├── components/              # Sidebar · Dialog · Dropdown · Icons
│       ├── pages/                   # Overview · Models · Plugins · Identity · Env · NewProfile · Profile{Overview,Config,Logs}
│       └── styles/                  # tokens.css · app.css
├── scripts/                         # init.sh · gen-shims.sh · seed-plugins.mjs（WSL 环境初始化脚本）
├── templates/bin/                   # shim 模板（@ROOT@ / @DSH_HOME@ 占位符）
├── tests/                           # runtime.test.ts · smoke.test.ts（Vitest）
├── dist/                            # 构建产物（gitignore）
├── package.json · tsconfig.json · vite.config.ts · vitest.config.ts · tsup.config.ts · biome.json
└── README.md · DESIGN.md · HANDOVER.md
```

### 3.2 运行根（`~/.dsh-superagent-manager`）

```text
config/     config.json · env.local(600) · models.patch.yml
dsh-home/   DSH_HOME：profiles/<name>（bundles + patches）、凭据、插件状态
data/       projects/<profile>/（project.json · machine.patch.yml · repo/ · state/ · storages/）
            plugin-store/（本地插件库）· plugins/（link: 形式）
toolchain/  node (22.20.0) · dsh · gh · lark（可重装）
state/      token(600) · catalog.json · gh-agent-config/
logs/       manager.log
bin/        生成的 shim（dsh / gh-agent / lark-bot / new-project / superagent-service-* ...）
_archive/   removed-profiles/<name>-<时间戳>/{project,profile}
```

**一个 profile 由两处组成**，删除时必须同时处理：
- `dsh-home/profiles/<name>` —— DSH 的 bundle/patch 层
- `data/projects/<name>` —— 本项目管理台的元数据、状态与默认 git clone（`data/projects/<name>/repo`）

---

## 4. 关键业务规则与用户约定（改动前必读）

1. **禁止自动重启 profile**：保存飞书凭据、修改单 profile 模型、同步插件等变更**不要自动重启**正在运行的 profile；而是通过顶部待重启横幅 / Toast 提示用户手动重启。
2. **禁止使用 `window.confirm` / `window.prompt`**：WebView 不支持原生弹框，必须统一使用应用内 `DialogModal`（`src/web/components/Dialog.tsx`）。
3. **iframe 保活**：切换到已运行的 profile 面板时需保持 iframe（`keepFrame`），避免重刷丢失现场。
4. **`dsh-superagent` 退出码坑**：`dsh-superagent {start|restart|status}` **成功时也会返回非零退出码**。`serviceAction` 必须以实际健康接口轮询为准，不可只看退出码。
5. **`syncChat` 归属 policy**：飞书名单同步群属于 `settings.policy.sources.feishu.syncChat`（走 `POST /api/profile/:name/feishu-sync`），绝对不能写入 source 配置（会被 `.strict()` 拒绝）。
6. **飞书凭据保护**：`POST /api/identity/feishu` 必须先预校验 `/open-apis/auth/v3/tenant_access_token/internal`，并在 `lark-cli config init --force-init` 前备份整个 `~/.local/share/lark-cli/appsecret_*.enc`（失败时连同 `config.json` 一起回滚），避免 `20140 invalid_client`。
7. **不要用 PowerShell 改 UTF-8 源码**：`Get-Content | Set-Content` 会破坏中文与引号；不要在 PowerShell 里内联复杂含 `$` / 引号的 WSL bash 命令，写成临时 `.sh` 脚本并剥离 `\r` 后执行。
8. **跨平台约定**：保持与操作系统无关，不保留 Windows 专属 `.bat` 启动脚本，统一通过 `npm run build && npm start` 或 CLI 命令启动。
9. **语言约束**：面向用户的非专业术语用中文；开发规范变动需同步到 `GEMINI.md`（如适用）。

---

## 5. 当前真实状态（2026-11-30 15:35 实测）

### 5.1 线上运行态（WSL `Ubuntu-22.04` / `yaolong`）
- 运行根已完整迁移至 `/home/yaolong/.dsh-superagent-manager`（含 8 个 shim、21 个配置/worktree 文件、14 条 SQLite 路径记录）。
- 两个 profile 均在线且就绪：
  - `jubenrensheng`（`:3082`，`ready`，仓库 `yaolonga/jubenrensheng-workbench`，clone 位于 `~/.dsh-superagent-manager/data/projects/jubenrensheng/repo`）
  - `dshsuperagentprototype`（`:3083`，`ready`，仓库 `yaolonga/dsh-superagent-prototype`，clone 位于 `~/.dsh-superagent-manager/data/projects/dshsuperagentprototype/repo`）
- 机器人身份：`github=yaolong-bot (true)`、`feishu=cli_ab83372d83b85d0d (true)`。
- 体检基线：`15 ok / 2 warn / 0 fail`（warn 为备用 provider 缺密钥，不影响默认模型）。
- 旧的 WSL `:3090` 管理台进程已在迁移时停止；旧目录 `H:\projects\AI\dsh-profile-manager` 已彻底删除。

### 5.2 Windows 宿主机实测性能（`node dist/server/cli.mjs`）
- `GET /api/platform`：~13 ms
- `GET /api/catalog`：~65 ms
- `GET /api/profile/jubenrensheng/logs`：~67 ms
- `GET /api/overview`：~131 ms
- `GET /api/identity`：~897 ms
- `GET /api/doctor`（并行探测）：~1.2–1.6 s

---

## 6. 常用命令速查

```bash
# 类型检查、代码检查、测试
npm run typecheck
npm run lint
npm test

# 构建（后端 tsup + 前端 vite）
npm run build

# 启动管理台（默认 127.0.0.1:3090）
npm start

# 仅初始化 / 刷新 WSL 运行环境与 shims（在 WSL 内执行）
bash scripts/init.sh --check
bash scripts/gen-shims.sh --root ~/.dsh-superagent-manager
```
