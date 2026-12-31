# 构建、打包与发布规范

本文档说明如何从 TypeScript 插件源码与工作台 React/Vite 前端构建标准 `.amplugin` 压缩包，并部署到宿主机。

## 1. 一键构建与脚本入口

仓库根目录提供跨平台 Node 打包脚本与 Shell 包装入口：

```bash
# 安装工作区依赖（包含 esbuild、typescript、tsx）
npm ci

# 类型检查（同步校验根工程与 plugins/google/ui）、单元测试与全仓语义契约门禁（verify-contracts）
npm run typecheck
npm test

# 构建并打包全部 15 个官方插件到 dist/<pluginId>.amplugin
bash ./build-plugins.sh
```

> 新增官方插件需在 `scripts/build-plugins.mjs` 的 `OFFICIAL_PLUGINS` 中登记 `{ dir, id, uiDir? }`；独立插件或测试脚本也可直接调用 `bundlePlugin({ dir, id, channel? })`。

### 高级过滤与选项参数

当仅调试或发布指定插件时，直接调用 `scripts/build-plugins.mjs`（按位置参数传入插件目录名或 `pluginId`）：

```bash
# 仅构建单个插件（位置参数，可传目录名或 pluginId，如 node_fetch / nodefetch）
node scripts/build-plugins.mjs google

# 构建多个指定插件（空格分隔多个位置参数）
node scripts/build-plugins.mjs openai microsoft

# 强制重新编译所有带 ui/ 目录的插件前端（默认按源码指纹增量复用缓存）
node scripts/build-plugins.mjs --rebuild-ui

# 指定发布通道（latest | beta）
node scripts/build-plugins.mjs google --channel latest

# 组合使用：重新编译 google 工作台前端并打包 google.amplugin
node scripts/build-plugins.mjs google --rebuild-ui
```

---

## 2. TypeScript 编译配置（`esbuild`）

`scripts/build-plugins.mjs` 使用以下严格编译器选项将每个插件的 `src/index.ts` 编译为单文件产物 `plugin.js`：

| 参数 | 值 | 原因与作用 |
|------|-----|------------|
| `bundle` | `true` | 将插件源码与 `@am/sdk`、`@am/compat` 依赖内联为单文件 |
| `format` | `'iife'` | 包装为立即执行函数，自动向 `globalThis.plugin` 挂载出口对象 |
| `target` | `'es2020'` | 匹配平台 ES2020 JavaScript 运行时特性集 |
| `platform` | `'neutral'` | 不注入 Node.js 或浏览器环境假定（`Buffer`/`process`/`window` 不默认假存在） |
| `mainFields` | `['module', 'main']` | 优先解析 ESM 模块树以提升 Tree-shaking 效果 |
| `minifySyntax` | `true` | 压缩冗余语法并减小最终包体积，同时保留可读函数名便于栈追踪 |
| `sourcemap` | `false` | 产物体积最简 |

---

## 3. 工作台 UI 单文件构建（`ui/`）

拥有 `manifest.workbench` 且包含前端源码目录 `plugins/<dir>/ui/` 的插件，使用 Vite + `vite-plugin-singlefile` 将全部 JS/CSS 依赖内联打包成单一独立文件 `plugins/<dir>/ui/dist/index.html`：

```bash
# 手动在插件 ui 目录测试/构建前端
cd plugins/google/ui
npm ci
npm run build
```

打包器在装配 `.amplugin` 时，执行以下校验与增量重编规则：

- **静态声明要求**：若插件目录存在 `ui/`，必须在 `manifest.workbench.pages` 中静态声明页面（否则直接报错终止）；打包器自动读取 `plugins/<dir>/ui/dist/` 写入 ZIP 包的 `ui/` 目录，并校验每个 `pages[].entry`（允许 `#hash`）对应文件真实存在。
- **确定性源码指纹增量重编**：`ensureUiBuilt` 基于 `ui/` 源码树计算确定性指纹——仅排除顶层（depth 0）的 `node_modules` 与 `dist`（保留嵌套 `src/dist/**`），并纳入 `package-lock.json` 哈希与 `process.version`。构建指纹写入 `dist/.build-stamp.json`，锁文件哈希写入 `node_modules/.am-lock-sha256`（锁文件变化时自动重跑 `npm ci`）。重建前先备份旧 `dist`（失败回滚，成功清理），防止空跑复用陈旧 `dist/index.html`；传入 `--rebuild-ui` 可强制重编。
- **`manifest.json` 打包期校验**（`scripts/build-plugins.mjs` `validateManifest`）：强校验 `schemaVersion === 1`、`id` 满足正则且匹配 `expectedId`（若传入）、`runtime === "js"`、`entry === "plugin.js"`、非空 `name` 与 `version` 字符串；可选 `description` 为字符串、可选 `capabilities`/`assets` 为字符串数组、可选 `workbench.pages` 为非空数组且各页含非空唯一 `id` 与非空 `label`/`entry`、可选 `hooks` 为对象（其中可选 `tickIntervalSeconds` 须为非负整数、`onTaskFinished` 须为布尔值）；`audience` 省略或为空串时归一化为 `"all"`（仅允许 `"all"` 或 `"admin_only"`）。

---

## 4. `.amplugin` 包结构与硬性校验规则

每个 `.amplugin` 文件是一个确定性标准的 ZIP 压缩包：

```text
<pluginId>.amplugin
├── manifest.json         # 插件清单（必须位于根目录）
├── plugin.js             # 编译后的 ES2020 IIFE 入口（与 manifest.entry 匹配）
├── assets/               # 可选：所有在 manifest.assets 声明的只读资源文件
│   ├── billing.js
│   └── module.apk
└── ui/                   # 可选：所有在 manifest.workbench.pages 声明的 HTML 文件
    └── index.html
```

### 打包与加载校验约束

1. **包体与文件数量上限**：单个 `.amplugin` 未解压体积与压缩包大小上限为 **`64 MiB`**，文件总数不超过 **`2048` 个**。
2. **路径规范与确定性排序**：
   - ZIP 内所有文件路径统一使用正斜杠 **`/`**，不包含前导 `/` 或 `..` 路径穿越片段。
   - **归档校验不接受符号链接（Symlink）**，打包时发现软链接立即报错终止。
   - 文件条目按字典序排序且固定统一时间戳，确保相同源码产出字节级可复现包。
3. **`manifest.assets` 声明与只读约束**：
   - 声明的每个资源必须真实存在于包内；未在 `manifest.assets` 声明的资源文件不能通过 `runtime.readAsset` 读取。
   - 不允许将 `manifest.json`、入口 `plugin.js` 或 `ui/*` 路径放入 `manifest.assets`。
   - 随包资产按需通过 `runtime.readAsset` 以只读字节流或 Blob 方式读取，加载时会校验包内资产完整性。

---

## 5. 上传部署与原地更新流程

### 方式 A：本地 `.amplugin` 上传安装 / 覆盖

通过管理界面上传，或直接请求宿主机 HTTP API：

```bash
curl -X POST http://127.0.0.1:8080/api/plugins/upload \
  -H "Authorization: Bearer <TOKEN>" \
  -F "file=@dist/google.amplugin" \
  -F "expectedPluginId=google" \
  -F "force=false"
```

- 传 `expectedPluginId` 可防止误把 A 插件包覆盖到 B 插件位置。
- 采用 **Stage-first 原子事务**（前置解包、校验与预热失败时对旧运行实例零损伤）。
- 若存在运行中任务会返回 `409 PLUGIN_TASKS_RUNNING`（先等待任务停止或按需指定 `force=true`）；若目标插件已在更新队列中执行或排队会返回 `409 PLUGIN_UPDATE_QUEUED`。

### 滚动发布与不可变资产文件名（`latest` / `beta`）

GitHub Actions（`.github/workflows/build-plugins.yml`）在保持 Release Tag 为 `latest` / `beta` 的前提下，为每个 `.amplugin` 产物生成内容寻址的不可变文件名：

```text
<id>-<sha256前12位>.amplugin
```

上传顺序严格遵循：

1. 先上传全部新的不可变 `*-<hash>.amplugin` 资产；
2. 再上传更新后的 `SHA256SUMS.txt` 与 `plugins.json`（其中 `file` 与 `downloadUrl` 指向新不可变文件名）；
3. 最后清理不再被本次 `plugins.json` 引用的旧版 `*.amplugin` 资产，消除覆盖上传（`--clobber`）期间的 CDN SHA 竞态。

### 方式 B：从远程制品 URL 原地升级

适合 CI/CD 自动构建发布后在宿主机一键拉取升级：

```bash
curl -X POST http://127.0.0.1:8080/api/plugins/install-url \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://releases.example.com/plugins/google.amplugin",
    "expectedPluginId": "google",
    "force": false
  }'
```

- 同样遵循 Stage-first 原子事务，并与队列更新双向互斥（排队中返回 `409 PLUGIN_UPDATE_QUEUED`，有运行中任务且未传 `force: true` 返回 `409 PLUGIN_TASKS_RUNNING`）。

### 方式 C：官方仓库 CI 双通道滚动发布与在线检测

本仓库通过 GitHub Actions 维护两个滚动 Release（`latest` 与 `beta`），同时生成包含每个插件名称、版本、SHA-256 摘要与下载地址的索引文件，供宿主机插件管理页自动每 30 分钟（或管理员点击「检查更新」时）检测更新与一键升级：

- **`beta` 通道**：每次 `push` 到 `main` 自动构建全部插件并覆写 `beta` Release（基于产物哈希比对更新）。
- **`latest` 通道**：通过 GitHub Actions 手动触发（`workflow_dispatch`）或推送 `v*` tag 构建并覆写 `latest` Release（基于各插件自身 `manifest.version` 与哈希校验更新）。
- 宿主机按用户与插件独立记录所属通道（`latest` / `beta`），支持「一键更新」按用户串行队列更新，并在插件管理页提供「切换版本」在正式版与 Beta 版之间自由切换。

### 方式 D：手动重新加载插件

如需触发重新加载已安装插件（同样走 Stage-first 原子事务与 `409 PLUGIN_UPDATE_QUEUED` 队列互斥，支持可选 `force` 参数）：

```bash
# 重新挂载插件实例
curl -X POST http://127.0.0.1:8080/api/plugins/reload \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"pluginId":"google","force":false}'
```

### 元数据持久化（`.meta.json`）与冲突隔离（`loadConflicts`）

- 宿主机在每个已安装插件旁维护单一归一化的 `.meta.json` 权威元数据，记录 `sourceKind`（`"official" | "custom_url" | "upload"`）、`installedChannel`（`"latest" | "beta"`）与 `packageSha256`。
- 启动扫描磁盘目录时，若同一目录存在多个包声明了相同的 `manifest.id`，宿主机不会互相覆盖，而是将重复包隔离到 `loadConflicts` 供管理界面与接口排查。
