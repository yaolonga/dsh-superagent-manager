# dsh-profile-manager

管理 DeepSeek Harness（DSH）profile 的小型 Web 应用：可视化管理 profile、维护**公共插件库**、配置**公共模型 provider**、一键新建 profile。

它**只做编排**——创建 profile 调 DSH 自带 CLI，新建整套部署调 `bin/new-project`，健康状态直接问各部署自己的管理 API。零第三方依赖，只用 Node 内置模块。

## 安装

**零依赖**（只用 Node 内置模块）。管理根目录默认 `~/.dsh-super-agent-manager`：

```
<root>/
├── config/     config.json · env.local(600) · models.patch.yml
├── dsh-home/   DSH_HOME（profiles、凭据、插件状态）
├── data/       projects/<profile>/ · plugin-store/ · plugins/
├── toolchain/  node · dsh · gh · lark（可重装）
├── web/  state/  logs/  bin/  cache/  _archive/
```

```bash
# 1. 初始化（建骨架、装工具链、生成 shim、预置插件）——幂等，可重复执行
bash bin/init            # --check 只报告；--upgrade 只刷新 web/ 与 shim

# 2. 启动（tmux 常驻，打印带 token 的 URL）
bash run.sh

# 也可以用 npm 包直接跑
npm i -g dsh-profile-manager && dsh-profile-manager
```

**Windows 必须先有 WSL2**——DSH 的 profile 只在 Linux 下工作：

```powershell
wsl --install -d Ubuntu-22.04     # 管理员 PowerShell
```

进入 Ubuntu 后再执行上面的 `bin/init`。面板里的「环境安装」页会检测平台、列出步骤并给出命令。

选项：`--port` / `PORT`、`--root` / `DSM_SAM_ROOT`（管理根目录）、`--print-token`。

## 机器人身份（新机器必做）

侧栏「机器人身份」页，两个身份都是**全局一份**（不是每个项目一个）：

| | 做法 |
|---|---|
| GitHub | 点「浏览器授权登录」→ 显示一次性码 + 链接 → 在浏览器授权；或粘贴 PAT |
| 飞书 | 填 App ID + App Secret（内部走 `lark-cli config init --app-secret-stdin`）；还没有应用就点「浏览器授权（新建应用）」 |

**隔离靠作用域，不靠身份**：每个 profile 必须独占 **仓库 / 飞书群 / clone 目录 / 端口**，重复会在创建时被拒绝、并在「环境检查」里判 fail。

## 启动后

```bash
wsl -d Ubuntu-22.04 -u yaolong --exec bash -lc "cd /mnt/h/projects/AI/dsh-profile-manager && bash run.sh"
```

输出带 token 的 URL（形如 `http://127.0.0.1:3090/?token=…`）：

- 只监听 `127.0.0.1`；`/`、`/app.*`、`/tokens.css` 与全部 `/api/*` 都要求 token
- token 保存在 `<运行根>/manager/token`（600），重启不变
- 换端口：`PORT=3091 bash run.sh`
- 停止：`tmux kill-session -t dsh-profile-manager`

## 界面

左侧菜单 + 右侧主区域，主题三档（浅色 / 深色 / 跟随系统），样式全部取自 DSH 自己的设计令牌。

```
全局
  ◎ 总览          profile 健康总览 + 可点击项目表
  ◇ 共享模型      公共 provider 增删改 + 默认模型 + 密钥
  ⧉ 插件          插件市场 / 已下载 两个标签
  ✓ 环境检查      一键体检
  ＋ 新建 profile  顶部主按钮
项目
  ● <profile>
      ├ 概览 / 面板（iframe 嵌真实 DSH）/ 来源与策略 / 日志 / 运维
```

## 插件：市场 → 已下载 → 可用于创建

**只有「已下载」的插件才会出现在新建 profile 的可选列表里。**

| 区域 | 作用 |
|---|---|
| 插件市场 | 按 DSH 的 **format 1 索引文档**检索。**默认内置索引**：`https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json`（7000+ 插件）。搜索 → 点「下载」→ 真装进本地库 |
| 已下载 | 本地插件库（`<运行根>/plugin-store`，由 pnpm 真实下载）。可移除；新建 profile 时从这里选 |
| 手动导入 | 三条路：`包名@版本`（npm）、`link:/绝对路径`（已有目录）、**上传压缩包**（.zip / .tar.gz）。三者都过同一套校验：语法 → 是否存在 → 是否声明为 DSH 插件（未声明给警告，不阻止） |

压缩包**在 Node 里解压**，不依赖系统 `unzip`/`tar`：

- `.tar.gz` / `.tgz`：`zlib.gunzipSync` + 遍历 512 字节 ustar 头
- `.zip`：读中央目录 → 逐个用 `inflateRawSync` 解压
- 安全：拒绝越界路径（`../`、绝对路径），限制条目数与解压总量（512MB），跳过符号链接
- 实测：`../../escaped.txt` 被拦下并返回 `400 压缩包里有越界路径`

索引可改（「索引设置」），也可一键恢复默认。

## 模型 provider：公共配置

- **公共 provider** 定义在 `<运行根>/models.patch.yml` 的 `llm-pi-ai.providers` 里，所有 profile 默认共享
- 列表页只显示**显示名 + providerId**（保持干净）；右侧两个图标按钮进入编辑/删除
- **新增 / 编辑在弹框里完成**，表单包含：
  - Provider ID、显示名称
  - **API 类型**（DSH 支持的三种）：`openai-completions`（兼容模式）、`openai-responses`、`anthropic-messages`
  - Base URL、密钥环境变量名、API Key（留空则不修改，写入 `env.local` 600）
  - **模型一行一行添加**（每行一个 ID，可单独删除），支持**从远端加载**：调用该 provider 的 `/models` 接口拉取
  - 拉取时**一定带密钥**：优先用弹框里填的，否则按「密钥环境变量名」从 `env.local` 读；返回里会说明用了哪个来源
  - 请求头按 **API 类型**选择：`anthropic-messages` 用 `x-api-key` + `anthropic-version`，其余用 `Authorization: Bearer`；遇 401 会换另一种头自动重试一次
  - 报错会区分三种情况：**密钥被拒绝**（401，密钥无效）、**没有可用密钥**（env.local 里没有该变量）、**端点不可达**
- 默认模型可切换（只改 `agent-default-model` 段）
- 删除正被用作默认的 provider 会被拒绝

## 新建 profile

- 基本信息（名字 / 端口 / 仓库 / 分支 / 允许名单）
- **插件**：从「已下载」里多选，带筛选和全选/清空
- **模型**：二选一 —— **继承公共默认**，或**单独指定**（provider + 模型，写进该 profile 自己的 `machine.patch.yml`，只影响它）
- 创建走 `bin/new-project`：派生 profile → 装所选插件 → 建目录 → 启动 → 播种工作区登记 → 配 Source/Policy/Executor

## 环境检查：分两层

| 位置 | 范围 |
|---|---|
| 全局「环境检查」 | **只查通用环境**：WSL/平台、node、dsh 版本墙、git、gh、lark、机器人身份、默认模型密钥 |
| 每个 profile「来源配置」页 | **单 profile 检查**：overlay、端口、状态库、会话、工作区登记、服务健康、组件错误、仓库写权限、飞书 bot 配置、会话 cwd 一致性 |

## 来源配置（每个 profile 必备）

profile 创建好后必须配来源，否则服务停在 setup 阶段不工作。侧栏 `项目 → <profile> → 来源配置`：

- **GitHub**：仓库 `owner/name`、允许名单、智能体 CLI（固定 `bin/gh-agent`）。保存时通过该 profile 自己的管理 API 写入，并**自动重启**
- **飞书**（可选）：勾选启用会在 machine 覆盖层加上 `dsh-superagent-feishu` 行；填群 `chat id`、群名、接收方式（仅 @ / 全部）、名单同步群
- 页内「检查这个 profile」直接跑该 profile 的检查项

新建 profile 成功后会自动跳到这个页面。

## 一键体检

一键体检（约 2–3 秒）：

- 运行环境：node / dsh / git / gh / lark-cli 版本
- **版本墙**：原型钉 `engines.dsh ^0.2.1-alpha.2`，装了 0.2.2 会判失败
- 机器人身份（`gh-agent auth status`）
- 模型：默认 provider 的密钥是否就绪；备用 provider 缺密钥只算注意
- 每个 profile：端口、状态库、会话目录、工作区登记、服务健康、组件错误、仓库写权限、飞书 bot 配置、**会话 cwd 一致性**（搬过目录会报注意）

## 设计取舍

- **零第三方依赖**：只用 Node 内置（`http`/`fs`/`child_process`/`zlib`），因为这台机器装包不稳。
- **不重造 DSH 概念**：profile/bundle/patch 的语义仍由 DSH 决定；本应用读写文件、调用命令行。
- **pnpm 用 CLI 里的钉版**（`node cli/lib/node_modules/pnpm/bin/pnpm.cjs`）：裸 `pnpm` 会走 Corepack 去下载别的版本，失败时还没有输出。
- **样式来自 DSH 令牌**：`extract-tokens.mjs` 从 `dsh-client-ui-theme` 抽取 `--dsw-*` 变量，明暗两套自动跟随；升级 DSH 后重跑即可刷新。
- **插件清单以本地 store 为准**：`package.json` 是事实来源，catalog.json 只存标题/来源等元数据。

## 文件

| 文件 | 作用 |
|---|---|
| `server.mjs` | 后端：静态资源、鉴权、`/api/*`、动作编排、平台检测、上传处理 |
| `catalog.mjs` | 公共资源：插件库（下载/移除/校验）、市场检索、provider 读写、per-profile 模型覆盖 |
| `checks.mjs` | 检查项：`runChecks`（通用）/ `runProfileChecks`（单 profile） |
| `archive.mjs` | 纯 Node 解压（zip / tar.gz），含路径穿越与体积防护 |
| `src/core.mjs` | 领域层：profile 生命周期、身份、上传、平台检测、来源作用域冲突 |
| `bin/init` | 建骨架 + 装工具链 + 预置插件；`--check` / `--upgrade` |
| `bin/gen-shims` | 从 `templates/bin` 生成 shim（路径参数化） |
| `bin/sync-web` | 只把运行时代码同步进 `<root>/web`，并清掉多余文件 |
| `bin/seed-plugins.mjs` | 预置插件库 + 与 store 双向对账 |
| `bin/migrate-layout` | 旧平铺布局 → 新分层布局，`--dry-run` / `--apply` |
| `public/index.html` | 页面骨架（主题首帧就位） |
| `public/app.js` | 前端：路由、渲染、自定义下拉/弹框、动作 |
| `public/app.css` | 组件样式，只用 `--dsw-*` 令牌 |
| `public/tokens.css` | **自动生成**（来自 DSH 主题插件），勿手改 |
| `run.sh` | 同步 `web/` 并在 tmux 启动 |
| `tools/` | 开发与排查脚本（语法检查、编码检查、探针、一次性重构） |
| `tests/` | 验证脚本，`tools/run-all-tests.sh` 一次跑完 14 个套件 |
| `templates/bin/` | shim 模板（`@ROOT@` / `@DSH_HOME@` 占位符） |

## HTTP 接口

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/`、`/app.css`、`/app.js`、`/tokens.css` | 界面与静态资源（需 token cookie） |
| GET | `/api/overview` | profile 列表、共享模型、每个 profile 的健康 |
| GET | `/api/catalog` | 已下载插件、公共 provider、市场索引、store 路径、默认索引 |
| GET | `/api/market?q=&limit=` | 按索引搜索可下载插件 |
| POST | `/api/catalog/market` | `{indexes: [url]}` 保存市场索引（空则恢复默认） |
| POST | `/api/plugin/validate` | `{specs: [spec]}` 校验规格（不下载） |
| POST | `/api/plugin/download` | `{specs, source}` 校验并下载进本地库 |
| POST | `/api/plugin/remove` | `{name}` 从本地库移除 |
| POST | `/api/provider` | `{provider, key?}` 新增或更新公共 provider |
| POST | `/api/provider/remove` | `{name}` 删除公共 provider |
| POST | `/api/provider/models` | `{baseURL, apiKeyEnv?, key?}` 拉取该 provider 的模型列表 |
| GET | `/api/doctor` | 通用环境检查 |
| GET | `/api/platform` | 平台检测（WSL / Windows 互通 / 解压能力 / 安装步骤） |
| POST | `/api/plugin/upload?filename=` | 上传 zip / tar.gz（裸二进制 body），Node 内解压并注册 |
| GET | `/api/profile/:name/doctor` | 单个 profile 的检查结果 |
| GET/POST | `/api/profile/:name/source` | 读/写该 profile 的 GitHub、飞书来源（POST 默认重启服务） |
| GET | `/api/profile/:name/detail` | setup / 健康 / 来源 / 策略与执行器 |
| POST | `/api/profile` | 新建（`name` `port` `repo` `branch` `allow` `plugins[]` `provider` `model`） |
| POST | `/api/profile/:name/service` | `{action: start\|stop\|restart\|status}` |
| POST | `/api/profile/:name/plugins` | 把已下载插件同步进该 profile（或 `{reference}` 指定来源） |
| POST | `/api/profile/:name/remove` | `{confirm: "<profile 名>"}` 归档删除 |
| GET | `/api/profile/:name/logs` | 最新日志尾部 |
| POST | `/api/models` | `{provider, model}` 写共享默认模型 |

## 已知限制

- 改共享模型/provider 后**需要重启相关 profile** 才能生效（页面会提示，不自动重启）。
- 新建 profile 需要机器人对目标仓库有写权限，否则 `new-project` 在检查阶段退出。
- 市场索引是 4.8MB 的文档，首次搜索会拉一次（10 分钟内存缓存；直连失败自动走网关代理）。
- 没有多用户/权限模型，适用「本机单人运维」。

## 排错：密钥看起来"有值"却 401

`env.local` 里的值如果是从 YAML/JSON 里粘过来的，**末尾常带一个逗号**，那么这个变量确实有值（`keyConfigured=true`），但发给服务端就是 `sk-…oqF,`，服务端当然拒绝——表现就是"有密钥但 401"。

本应用读取时会自动剥离首尾引号与 `,` `;`；但 DSH 自己调用模型时是直接读文件的，所以文件本身也要干净：

```bash
python3 clean-env-keys.py          # 先看会改哪些（DRY=1 为演练）
python3 clean-env-keys.py          # 写入并自动备份 env.local.bak-<时间戳>
```

它只报告变量名和长度变化，**不打印密钥值**。

排查某个 provider 到底拿到了什么：`python3 diagnose-401.py`（打印每个 provider 的密钥长度/首尾字符与 `/models` 原始响应）。
