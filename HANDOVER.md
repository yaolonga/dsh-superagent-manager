# dsh-profile-manager 交接文档

> 写给接手的编码工具（Antigravity）与它的使用者。
> 这份文档只写**可验证的事实**；凡是没验证过的推断，都会标注"未验证"。
> 最后更新：2026-11-29

---

## 0. 三十秒速览

| 项 | 值 |
|---|---|
| 是什么 | 本地 Web 应用（零运行时依赖，纯 Node 内置模块），可视化管理 DeepSeek Harness 的 profile、公共插件库、公共模型 provider |
| 源码位置 | `H:\projects\AI\dsh-profile-manager`（Windows 侧，通过 `/mnt/h/...` 从 WSL 访问） |
| 运行位置 | WSL `Ubuntu-22.04`，用户 `yaolong`，运行根 `~/.dsh-super-agent-manager` |
| 管理台地址 | `http://127.0.0.1:3090/?token=<见 state/token>` |
| 启动 | `bash bin/init`（首次/幂等） → `bash run.sh`（tmux 常驻） |
| 测试 | `bash tools/run-all-tests.sh`（22 个套件） |
| 技术栈 | Node ≥ 20.11，原生 ESM，原生 http，无框架前端（`public/app.js` 2006 行） |
| 当前健康 | 22 套件里 21 通过；1 个 profile 就绪；1 个待清理孤儿；飞书凭证待用户重置 |

**先读这一段**：这个项目的复杂度不在代码，而在**它管理的东西**（DSH profile、插件、机器人身份、飞书/GitHub 作用域）。先读第 2、5 节理解模型，再看代码。

---

## 1. 它是什么，不是什么

**是**：
- 一个"控制台"，把 DSH 的 profile 生命周期（建/删/启停/配来源）从命令行搬到网页
- 一个"公共资源库"：插件（npm 市场 + 本地包 + 压缩包上传）、模型 provider（共享 `models.patch.yml`）
- 一个"体检工具"：`环境检查` 页跑 20+ 项检查（工具链、端口、密钥、作用域冲突、磁盘、归档体积）

**不是**：
- 不是 DSH 本身。它调用 DSH，不实现 DSH。所有 profile 逻辑最终落到 `<root>/bundles/dsh-superagent/scripts/` 与 `bin/new-project`
- 不是多租户/远程服务。只监听 `127.0.0.1`，token 鉴权，单用户
- 不是插件运行时。它只负责"装进 profile"，插件行为由 DSH 决定

---

## 2. 三层架构

```
┌─ 展示层  public/{index.html, app.js, app.css, tokens.css}
│    无框架；tokens.css 自动生成，来自 DSH 主题插件（不要手改）
│
├─ 控制面  cli.mjs → server.mjs（349 行，路由 + 静态资源 + 鉴权）
│    └─ src/core.mjs（1294 行，领域逻辑：profile 生命周期、身份、作用域冲突、任务）
│    └─ catalog.mjs（插件库/市场/provider）· checks.mjs（体检）· archive.mjs（zip/tar 解压）
│
└─ 数据/运行面  <root>/（见第 3 节），以及被它驱动的 DSH 进程
     └─ python3 bundles/dsh-superagent/scripts/dsh-superagent --profile X --url ... {start|stop|restart|status}
```

三个关键外部命令（都在 `<root>/bin/`，是**模板生成的 shim**，见 `templates/bin/`）：

| shim | 作用 | 关键约束 |
|---|---|---|
| `dsh` | 调 profile | 带 `DSH_HOME=<root>/dsh-home` |
| `gh-agent` | GitHub 机器人身份 | `GH_CONFIG_DIR=<root>/state/gh-agent-config`，**全局一份** |
| `lark-bot` | 飞书机器人身份 | `LARKSUITE_CLI_CONFIG_DIR=~/.lark-cli-dsh-superagent`，**全局一份** |

---

## 3. 目录结构

### 3.1 源码（仓库）

```
dsh-profile-manager/
├── cli.mjs            入口：--port / --root / --print-token；Windows 分支用 wsl.exe 转发
├── server.mjs         349 行，HTTP：鉴权、路由、静态资源、请求日志
├── src/core.mjs       1294 行，领域层（最该先读的文件）
├── catalog.mjs        512 行，插件库 / 市场 / provider 读写
├── checks.mjs         359 行，体检项
├── config.mjs         109 行，根目录解析（--root > $DSM_SAM_ROOT > ~/.dsh-super-agent-manager）
├── archive.mjs        150 行，纯 Node 解压（zip / tar.gz），含路径穿越防护
├── public/            前端（无构建）
├── bin/               init · gen-shims · sync-web · seed-plugins.mjs · migrate-layout
├── templates/bin/     shim 模板（@ROOT@ / @DSH_HOME@ 占位符）
├── tests/             22 个维护中的套件 + 若干一次性排查脚本
├── tools/             开发辅助（dev-check、check-encoding、run-all-tests、各种 probe）
├── run.sh             同步 web/ 并在 tmux 启动
├── README.md          面向使用者
└── DESIGN.md          设计决策与取舍
```

### 3.2 运行根（`~/.dsh-super-agent-manager`）

```
config/     config.json · env.local(600) · models.patch.yml
dsh-home/   DSH_HOME：profiles/<name>（bundles + patches）、凭据、插件状态
data/       projects/<profile>/（project.json · machine.patch.yml · state/ · storages/）
            plugin-store/（本地插件库）· plugins/（link: 形式）
toolchain/  node · dsh · gh · lark（可重装）
web/        运行时副本（由 bin/sync-web 从源码同步，白名单）
state/      token(600) · catalog.json · gh-agent-config/
logs/       manager.log（追加写）
bin/        生成的 shim（dsh / gh-agent / lark-bot / new-project ...）
_archive/   removed-profiles/<name>-<时间戳>/{project,profile}
```

**一个 profile 由两处组成**，删除时必须同时处理：
- `dsh-home/profiles/<name>` —— DSH 的 bundle/patch 层
- `data/projects/<name>` —— 本项目管理台的元数据与状态

---

## 4. 安装、启动、部署

```bash
# 首次（幂等，可重复执行）
bash bin/init              # 建骨架 + 装工具链(node/dsh/gh/lark) + 生成 shim + 预置插件
bash bin/init --check      # 只报告
bash bin/init --upgrade    # 只刷新 web/ 与 shim

# 启动（tmux 会话名 dsh-profile-manager，日志追加到 <root>/logs/manager.log）
bash run.sh
```

从 Windows 调起：

```powershell
wsl -d Ubuntu-22.04 -u yaolong --exec bash -lc "cd /mnt/h/projects/AI/dsh-profile-manager && bash run.sh"
```

**部署 = `bin/sync-web` + 重启 tmux**。注意：`run.sh` 会**杀掉并重启管理器**，那一瞬间网页点任何按钮都没反应（这是运维动作，不是 bug）。

---

## 5. 数据模型与"作用域"

### 5.1 机器人身份是全局的，作用域才是隔离手段

整个部署只有**一个 GitHub 机器人**和**一个飞书机器人**。多项目共存靠"每个 profile 独占四样东西"：

| 作用域 | 位置 | 冲突后果 | 现在怎么防 |
|---|---|---|---|
| 仓库 repo | `project.json.repo` | 两套工单抢同一仓库，重复提 PR | 创建时**拒绝**（`仓库 … 已被 X 使用`） |
| 飞书群 chat | `project.json.feishu.chatId` | 一条 @ 触发两个 profile | `环境检查`判 fail + 总览红卡片 |
| 端口 port | `machine.patch.yml` | 起不来 | 创建时**拒绝** + 检查端口是否被监听 |
| clone 目录 | `project.json.clone` | 互相覆盖 | 命名 `<profile>-<repo basename>`，唯一 |

另有第五类：多个 profile 同时开"接收所有群的 @"→ 无法用 chat id 表达，单独判定。

### 5.2 关键文件

`data/projects/<name>/project.json`：本项目管理台的元数据

```json
{ "repo": "owner/name", "branch": "HEAD", "allow": "yaolong",
  "clone": "/home/yaolong/src/<profile>-<repo>",
  "plugins": ["dsh-connect-doubao@0.8.3", "link:/abs/path"],
  "model": { "provider": "...", "model": "..." } | null,
  "feishu": { "chatId": "oc_...", "name": "", "listen": "mentions",
              "syncChat": "oc_...", "otherChats": "none" } }
```

`data/projects/<name>/machine.patch.yml`：这台机器的覆盖层（端口、feishu 插件行）

---

## 6. 五条主流程

### 6.1 创建（有实时进度）

```
POST /api/profile/jobs   → {id}           立即返回（实测 0.0s）
GET  /api/profile/jobs/:id → {status, steps[], log}   前端每 1.2s 轮询
```

步骤**不是硬编码的**：解析 `bin/new-project` 自己打印的 `== N. 标题 ==` 小节（当前 11 个），加上 `validate / metadata / model / done`。
失败自动回滚（`discardProfile`）。旧的阻塞式 `POST /api/profile` 仍保留给脚本/测试用。

### 6.2 删除

```
POST /api/profile/:name/remove {confirm: "<profile 名>"}
```
顺序：`serviceAction(stop)` → 归档到 `_archive/removed-profiles/<name>-<ts>/{project,profile}`（mv，失败则 cp -a + **异步** rm）→ 清理 shim。
**已验证**：删除不影响其他 profile 的主进程（pid 不变），接口全程 <0.01s。

### 6.3 服务操作

```
POST /api/profile/:name/service {action: start|stop|restart|status}
```
底层：`python3 <root>/bundles/dsh-superagent/scripts/dsh-superagent --profile X --url http://127.0.0.1:<port> <action>`

**坑**：该脚本对 `start/restart/status` **即使成功也返回非零退出码**。所以 `serviceAction` 以**部署自身健康状态**为准，并轮询最多 45 秒到稳定再判定。不要改回只看退出码。

### 6.4 来源配置

来源配置写在 profile 自己的状态库里，通过它自己的管理 API（`/orchestrator/api/...`），需要 `x-orchestrator-request: 1` + `Origin` + cookie。

- 飞书：**群必选**，除非显式开"接收所有群的 @"。`otherChats` 控制后者
- `syncChat`（名单从群同步）**属于 policy 块**（`settings.policy.sources.feishu.syncChat`），不属于来源配置——写进来源配置会被 `.strict()` 拒绝，报 `Invalid settings: `（错误详情为空，很难查）。走 `POST /api/profile/:name/feishu-sync`
- 启用飞书行是**部署变更**：必须先 `setFeishuRow` + 重启，再写来源配置

### 6.5 机器人身份

| | 登录方式 |
|---|---|
| GitHub | 设备码流程（`gh auth login --web`）：后台 spawn → 抓一次性码与 URL → 前端展示 → 轮询 |
| 飞书 | App ID + App Secret → `lark-cli config init --app-secret-stdin` + `config strict-mode bot` |

**重要事实**：飞书应用的**权限不能由代码授予**。`config init --new` 只是创建一个新应用，不会带 `im:message:*` 等 scope。权限必须在开放平台勾选、发布版本、管理员审批。已有配好权限的应用时，直接填它的 App ID/Secret。

---

## 7. HTTP 接口

全部要求 token（cookie，来自 `/?token=`）。`GET` 为主，`POST` 收 JSON。

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/api/overview` | profile 列表 + 健康 + 共享模型 + 端口 + panelUrl |
| GET | `/api/catalog` | 已下载插件、provider、市场索引 |
| GET | `/api/conflicts` | 作用域冲突 |
| GET | `/api/doctor` | 全部体检项 |
| GET | `/api/identity` | 两个机器人身份状态（30s 缓存） |
| POST | `/api/identity/github` | `{token}` PAT 登录 |
| POST | `/api/identity/github/device` | 启动设备码 |
| GET/DELETE | `/api/identity/github/device/:id` | 轮询 / 取消 |
| POST | `/api/identity/feishu` | `{appId, appSecret, brand}` |
| POST | `/api/identity/feishu/device` | 浏览器授权（新建应用） |
| GET | `/api/feishu/chats` | 机器人已加入的群（下拉用） |
| GET | `/api/feishu/probe` | 能力探测：凭证 / 列群 / **读群历史** + 所需 scope 清单 |
| GET | `/api/profile/:name/detail` | 管理 API 的 state + sources |
| GET | `/api/profile/:name/source` | 来源配置 |
| POST | `/api/profile/:name/source` | 写来源；`feishuRow: bool` 控制插件行 |
| POST | `/api/profile/:name/feishu-sync` | `{syncChat}` 写 policy |
| POST | `/api/profile/:name/service` | 启停重启 |
| POST | `/api/profile/:name/plugins` | 同步插件 |
| GET | `/api/profile/:name/logs` | 启动日志尾部 |
| POST | `/api/profile/:name/remove` | 删除（需 confirm 名字） |
| POST | `/api/profile/jobs` | 创建任务 |
| GET | `/api/profile/jobs/:id` | 任务进度 |
| POST/GET/DELETE | `/api/provider*`、`/api/models` | provider 与默认模型 |
| POST | `/api/plugin/{validate,download,remove,upload}` | 插件库 |
| GET | `/api/market`、`/api/platform` | 市场检索、平台检测 |

---

## 8. 前端约定（改之前必读）

1. **不能用 `window.confirm` / `window.prompt`** —— 这个 WebView 不支持，会直接抛 `prompt() is not supported.`，且异常会被 async 吞掉，表现为"点了没反应"。用 `askConfirm()` / `askText()`（应用内弹框）。
2. **弹框槽 `#dialog-slot` 必须在 render 的公共尾部渲染**，不能放在路由分支里——否则项目页的删除/停止弹框不显示，Promise 永不 resolve。
3. **动作按钮用事件委托**：`bindActions()` 在启动时对 `document` 挂一次监听，匹配 `[data-act]`。不要在每次 render 后逐个绑定。
4. **自动刷新有守卫**：30 秒静默刷新会重建整页 innerHTML，所以输入框聚焦 / 弹框打开 / 下拉展开 / 创建任务进行中 / 标签页隐藏时**一律跳过**。改这块务必保留。
5. 样式只用 `--dsw-alias-*` 令牌；主按钮是黑底。`tokens.css` 是生成物。
6. 下拉框是自研组件（`dropdown()` + `bindDropdowns()`），不支持原生 `<select>` 风格的可访问性，但视觉统一。

---

## 9. 测试体系

```bash
bash tools/run-all-tests.sh     # 22 个套件，按顺序跑，末尾汇总
```

每个套件是独立的 Python/sh 脚本，**必须**：成功退出 0、失败打印摘要并 `raise SystemExit(1)`。
（历史坑：曾有 9 个脚本只打印失败却返回 0，导致"全部套件通过"是假绿。`tools/audit-test-exits.py` 可复查。）

| 套件 | 覆盖 |
|---|---|
| 语法检查 / 编码检查 | `tools/dev-check.sh`（还检查旧路径残留与乱码） |
| 冒烟 | 鉴权、静态资源、overview/detail/doctor |
| 插件库与 provider | 下载/移除/校验/CRUD |
| 上传压缩包 | zip / tar.gz 解压与防护 |
| 核心插件保护 | 核心插件不可删 |
| 自动重启 / 无关 provider 不重启 | 共享模型变更的影响范围 |
| 主 session 一致性 | 注册表 sessionIds 与真实 master 一致 |
| 机器人身份 API / GitHub 设备码 / 飞书浏览器授权 | 身份链路 |
| 飞书群列表与下拉 / 飞书来源必选群 | 来源配置与 policy |
| profile 生命周期 | 启停重启、日志、来源读写、护栏 |
| 删除会停止服务 / 删除不影响其他 profile | 删除隔离性 |
| 创建进度实时反馈 | 任务步骤 + 日志 + 最终 ready |
| 操作按钮接线 / 上传 UI / 自动刷新不打断输入 | 前端契约（静态断言） |
| 模糊测试/写路径 | 写路径护栏 |

**写新测试的建议**：不要硬编码 `demo` 之类的 profile 名（已有一个孤儿导致过连锁失败）。用 `/api/overview` 挑一个 ready 的，或自己建临时 profile 并在末尾删除。

---

## 10. 踩过的坑（按血泪程度排序）

1. **绝对不要用 PowerShell 改 UTF-8 源码**
   `Get-Content | Set-Content` 会按 ANSI 往返，中文变乱码并破坏引号（本项目已发生 3 次，其中一次导致服务起不来）。请用编辑器/`edit` 工具。`tools/check-encoding.py` 与 `dev-check.sh` 会检查。
2. **不要用内联 PowerShell 拼 WSL bash**
   `$B`、`$(...)`、引号会被 PowerShell 先解释，导致命令乱跑（曾把 `ls /bin` 执行成真实操作）。**写成脚本文件再执行**。
3. **pnpm 必须走绝对路径**
   裸 `pnpm` 会经 Corepack 下载别的版本并静默失败：
   `node <root>/toolchain/dsh/lib/node_modules/pnpm/bin/pnpm.cjs`
4. **同步递归删除会假死整个服务**
   profile 目录含数万文件，`rmSync(recursive)` 阻塞事件循环 → 网页"加载不出来"。一律用 `await rm(...)`。
5. **`mv` 到同一目标名会嵌套**
   归档 profile 的 project 与 profile 两个目录必须用不同目标名（`project/`、`profile/`），否则变成 `x/x`。
6. **`dsh-superagent` 脚本的成功也返回非零**
   见 6.3，以健康状态为准。
7. **`syncChat` 不属于来源配置**
   写错位置只会得到 `Invalid settings: `（详情为空）。
8. **飞书错误码**
   `20140 invalid_client` = 凭证无效（App Secret 不匹配/被重置）；`230027` = 应用缺读消息权限；`99991663` = 凭证无效。`/api/feishu/probe` 会翻译这些。
9. **`auth status` 会骗人**
   它只读配置不校验密钥，`bot: ready` 不代表真实 API 能通。以 `im +chat-list` 或历史读取为准。
10. **孤儿进程**
    `lark-cli config init --new` / `gh auth login --web` 会一直阻塞等浏览器。管理器重启后它们会变成孤儿并反复改写共享 CLI 配置。启动时已加 `sweepStrayFlows()` 清扫。
11. **WSL 直连 GitHub 会挂**
    需要网关代理（`ip route` 的默认网关 + 端口 7897），代码里 `proxyEnv()` 自动注入。
12. **`demo` 之类名字的坑**
    半删除会留下"有 profile 目录但没有 project.json"的孤儿，`overview` 里标记为 `orphan`，体检判 fail。删掉重建即可。

---

## 11. 当前真实状态（2026-11-29 20:20 实测）

```
管理台       http://127.0.0.1:3090  （tmux: dsh-profile-manager）
profile      jubenrensheng :3082  ready  repo=yaolonga/jubenrensheng-workbench
             demo            orphan（半删除：有 profile 目录、无 project.json）
体检         15 通过 / 1 注意 / 1 失败
             WARN 4 个备用 provider 缺密钥（不影响默认模型）
             FAIL 半删除的 profile: demo
测试         22 套件：20 通过 / 2 失败
             失败的都是飞书，根因同一个：机器人凭证 20140
```

### 已知问题（按优先级）

1. **飞书机器人凭证无效（阻塞）**
   当前应用 `cli_ab83372d83b85d0d` 的 App Secret 与飞书侧不匹配，`im +chat-list` 报 `20140 invalid_client`，导致：飞书来源 `paused` → 群里 @ 机器人**不回复**；两个飞书套件失败。
   **修复只能由用户在飞书开放平台完成**：该应用「凭证与基础信息 → 重置 App Secret」→ 把新值填进面板「机器人身份」→ 点「检查能力」。
2. **`demo` 孤儿 profile**
   在「运维 → 删除」里删掉即可（会归档）。
3. **飞书事件订阅未确认**
   实时回复还依赖 `im.message.receive_v1` + 长连接订阅，以及 `im:message.send_as_bot` 权限。未验证（凭证不通，无法测）。
4. **4 个备用 provider 缺密钥**（fuhua × 3、xinchi）——真实缺失，不影响默认模型。

---

## 12. 待办与设计债

| 项 | 说明 | 建议 |
|---|---|---|
| `app.js` 2006 行单文件 | 未按页拆分 | 拆前先补前端契约测试；当前无构建步骤，拆成 ESM 多模块即可 |
| `src/core.mjs` 1294 行 | 可再按域拆（profile / identity / sources / probe） | 纯重构，无功能收益，优先级低 |
| 单机器人 vs 多机器人 | 现在全局一份身份，靠作用域隔离 | 若要"每 profile 独立 GitHub 身份"，需给 `gh-agent` 加 per-profile `GH_CONFIG_DIR`；飞书侧成本更高（每个应用都要单独建+审批） |
| 归档无限增长 | `_archive` 只增不减 | 体检已有体积告警；可加"清理 N 天前归档"按钮 |
| 无鉴权轮换 | token 存 `state/token`，重启不变 | 可加"重置 token" |
| 无并发保护 | 同时点两次创建会各自排队 | 任务队列已有，未限制并发数 |
| 无 i18n | 全中文硬编码 | 如需英文，建议先抽 locales 文件 |

---

## 13. 接手第一天建议做的事

1. `bash run-all-tests.sh` 跑一遍，确认基线（预期 20/22，两个飞书失败）
2. 打开管理台，逐页点一遍：总览 → 共享模型 → 插件 → 环境检查 → 机器人身份 → 新建 profile（走完进度视图）
3. 读 `src/core.mjs` 的 `createProfile` / `removeProfile` / `serviceAction` / `sourceConflicts`
4. 读 `public/app.js` 的 `render()` / `bindProject()` / `bindActions()` / `dialogView()`
5. 让用户重置飞书 App Secret，把两个飞书套件跑绿
6. 删掉 `demo` 孤儿

---

## 14. 交接清单

- [x] 源码在 `H:\projects\AI\dsh-profile-manager`，无构建步骤，无 npm 依赖
- [x] 运行根 `~/.dsh-super-agent-manager`（WSL Ubuntu-22.04 / yaolong）
- [x] 部署 = `bin/init` + `run.sh`；改前端后必须 `run.sh`（会短暂重启管理器）
- [x] 22 个测试套件，`bash tools/run-all-tests.sh`
- [x] 改前端必须遵守第 8 节的 5 条约定（无 confirm/prompt、弹框槽位置、事件委托、刷新守卫、令牌样式）
- [x] 改后端必须保留 `serviceAction` 的健康校验与异步删除
- [x] 不要用 PowerShell 改源码；不要内联拼 WSL 命令
- [ ] 飞书凭证待用户重置（阻塞实时回复）
- [ ] `demo` 孤儿待删
