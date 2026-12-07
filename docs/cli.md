# CLI 与 npm 分发

管理台使用 `dsh-superagent-manager` 作为统一 CLI 入口。网页负责配置与操作，CLI 负责启动和管理台版本切换；网页更新与 CLI 更新共用下载、校验、隔离安装和启动验证逻辑。

## 安装与启动

npm 正式发布后，可使用以下命令全局安装：

```sh
npm install -g dsh-superagent-manager
dsh-superagent-manager start --open
```

临时启动或固定 CLI 安装版本：

```sh
npx --yes dsh-superagent-manager@latest start --open
npm install -g dsh-superagent-manager@0.4.0
```

以上 npm 安装命令需要 registry 已发布对应版本，文档中的 `0.4.0` 为参数示例。未发布时可下载 GitHub Release 中的 `dsh-superagent-manager-<版本>.tgz`，运行 `npm install -g <本地软件包路径>`，也可解包后用 `node <包目录>/dist/server/cli.mjs start` 启动。源码开发仍可使用 `npm install`、`npm run build`、`npm start`。

省略 `start` 时默认启动。运行环境、监听地址、端口和 WSL 发行版都可以显式指定：

```sh
dsh-superagent-manager start --root /home/user/manager --port 3090 --host 127.0.0.1 --wsl-distro Ubuntu-22.04
dsh-superagent-manager --help
dsh-superagent-manager --version
```

`--help`、`version` 和 `--version` 在运行环境探测前返回，可在没有 WSL 的机器上执行。版本命令显示当前 CLI 安装包的版本；网页显示实际运行的管理台版本，两者在隔离自更新后可能不同。

## 管理台更新

当前默认来源为 GitHub Release，要求正式稳定版本和完整构建资产，不在用户机器上执行源码构建：

```sh
dsh-superagent-manager update
dsh-superagent-manager update 0.4.0
dsh-superagent-manager update --tag v0.4.0 --repo yaolonga/dsh-superagent-manager
```

位置版本和 `--version` 选项按 `v<版本>` 查找 Release；`--tag` 保留仓库实际标签，适用于无 `v` 前缀的标签。旧命令 `--update <标签> --repo <仓库>` 仍可使用。

npm 发布后，可以从 npm registry 更新：

```sh
dsh-superagent-manager update --source npm
dsh-superagent-manager update 0.4.0 --source npm
dsh-superagent-manager update --source npm --registry https://registry.npmjs.org
```

npm 来源固定为 `dsh-superagent-manager`，仅接受 `latest` 或完整的稳定版本号。默认 registry 为 `https://registry.npmjs.org`；可显式指定 `--registry`，或沿用环境变量 `npm_config_registry`。自更新读取公开 registry 元数据，不读取本地 `.npmrc` 的认证令牌，不支持需要 npm 登录的私有 registry。

两种来源都先下载到宿主机用户目录的独立版本存储中，验证包名、版本、Node.js 要求、完整性摘要、服务端入口、网页资产及自更新协议，再等待应用。npm 校验使用 registry 提供的 SRI，旧元数据可使用 SHA-1 `shasum`；GitHub Release 使用 SHA256。自更新不执行包内安装脚本，也不覆盖全局 npm 包或源码工作树。仅接受支持管理台自更新协议的版本；旧包会在停止服务前被拒绝。

更新命令应使用与启动时相同的 `--root`、`--port`、`--host` 和 `--wsl-distro`。不同实例的更新状态独立。下载和安装完成后，停止原 CLI，再用原启动命令重新启动；或在网页“环境 → 版本与更新”点击“重启并应用”。网页直接更新会自动完成管理台切换，短暂断开后验证运行版本并刷新。新版无法启动时，CLI 恢复先前管理台。

进入或刷新管理台网页时，会自动检查 Manager 的正式 Release。发现高于实际运行版本的稳定版后，弹窗显示当前版本、更新目标和发布说明；点击“前往更新”进入“环境 → 版本与更新”，再按页面提示执行升级。已有未完成的更新任务时，弹窗提供“查看更新进度”。弹窗不会自动安装或重启。

点击“稍后”、关闭按钮或按 Esc，仅关闭本次页面的提示，浏览器刷新后仍会检查并提示。同一页面内切换栏目不会重复弹出；检查失败或没有新版时不弹窗。自动检查只查询管理台版本，不额外探测插件或 DSH 环境，结果最多缓存 10 分钟；更新页的“重新检测”可立即重查。

正在运行的项目 Profile 保持运行。正在执行配置写入、插件更新、环境安装、项目创建或登录时，网页更新会提示等待。

如果需要更新全局 npm 的 CLI 本身，应先停止 CLI，再运行：

```sh
npm install -g dsh-superagent-manager@latest
dsh-superagent-manager start
```

全局 CLI 的版本变化后，先前 CLI 关联的隔离版本选择会失效，新的 npm 安装版本优先启动。`npx` 不同版本一般使用不同缓存目录，对应独立的版本选择；需要长期运行时建议使用全局安装并固定运行参数。

## 打包与发布检查

`package.json` 的 `bin` 指向 `dist/server/cli.mjs`，发布文件包含服务端模块、网页资源、运行脚本和模板。`prepack` 在普通 `npm pack`、`npm publish` 前构建完整产物。正式发布前应完成：

```sh
npm ci
npm run typecheck
npm test
npm pack --dry-run
```

`--ignore-scripts` 会跳过构建钩子；使用该选项前必须自行构建。打包检查应核对 CLI、所有动态模块与前端资源，并在临时 npm prefix 中安装本地 tgz 验证命令入口。npm registry 发布、Git 标签和 GitHub Release 由正式发版流程执行，CLI 自更新不会发布任何版本。
