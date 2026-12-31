# AutoManager 插件开发者文档

欢迎阅读 AutoManager 插件平台开发者文档。本文档库完整说明插件运行时契约、工作流模型、多线程并发、账号侧载字段、主机能力 API、工作台前端集成、调试方法及构建发布规范。

## 插件运行时概览

AutoManager 插件运行于平台提供的 **JavaScript ES2020 运行时**：

- **单文件 IIFE 入口**：TypeScript 源码通过 `esbuild` 打包为平台无关的单文件 `plugin.js`（`target: "es2020"`, `format: "iife"`），注册全局对象 `globalThis.plugin`。
- **无状态调用约束与上下文边界**：每次钩子调用（`describe`、`executeNode`、`action`、配置钩子、批处理钩子、`onTick`、`onTaskFinished` 等）均视为独立执行，调用时应避免依赖模块级全局变量跨次保存业务状态；跨节点或跨任务状态按生命周期区分：父运行跨迭代零基游标使用 `runtime.claimRunIndex`（存活于父运行内存 `runState`），同一执行内跨节点临时交接使用 `runtime.stateGet`/`stateSet`，按 `(ownerScope, pluginID)` 隔离的内存 KV/CAS/锁使用 `state.*`，持久化文档与任务持久数据使用 `documents.*` 与 `persistentData.*`。**注意：需区分「能力声明（`manifest.capabilities`）」与「回调上下文挂载」两层边界**——声明 `"runtime"` 后，`runtime.log` / `runtime.logEvent`（含 `am.log.*`）在 `executeNode` 及 `action`、`onTick`、`onTaskFinished`、`resetTaskState` 均可调用（非 `executeNode` 回调中经宿主 `adapter.go` 路由到 `onLog`）；`resetTaskState` 另行挂载 `persistentData.get` / `persistentData.update`（需声明 `"persistentData"`）；其余 14 项任务态 `runtime.*` 能力（如 `runtime.stateGet`/`stateSet`、`runtime.claimRunIndex`、`runtime.saveDebugArtifact`、`runtime.patchModuleSettings` 等）仅在任务节点 `executeNode` 中可用。工作台 `action` 与 `onTick`/`onTaskFinished` 的跨调用状态必须使用 `state.*` / `documents.*`，共享的协议辅助函数不得隐式调用仅节点态可用的 `runtime.*`。
- **能力授权模型（Capabilities Model）**：
  - **受控命名空间（20 个）**（`http`、`browser`、`controlNodes`、`protocol`、`proxy`、`accountPool`、`mail`、`sms`、`totp`、`captchaVlm`、`webSession`、`documents`、`persistentData`、`runtime`、`tasks`、`state`、`emulator`、`nexbrowser`、`whatsapp`、`fs`）：必须在 `manifest.json` 的 `capabilities` 数组中显式声明，未声明时宿主机直接返回 `CAPABILITY_DENIED`。其中 **`runtime.log`（含 `am.log.*`）及除 `now`/`sleep`/`readAsset` 外的全部 `runtime.*` 能力均要求声明 `"runtime"`**；**`fs.*` 宿主机落盘能力仅限管理员全局插件调用**（普通用户与个人插件一律在网关层硬返 `FORBIDDEN`，普通用户交付文件应走流式传输，调试产物使用 `runtime.saveDebugArtifact`）。
  - **默认开放工具能力（6 个命名空间 + 3 项 `runtime` 方法）**：仅 `crypto.*`、`compress.*`、`blob.*`、`html.*`、`domain.*`、`sandbox.eval` 六大命名空间以及 `runtime.now`、`runtime.sleep`、`runtime.readAsset` 三项运行时方法默认开放，无需在 `manifest.capabilities` 中声明即可直接调用。
- **生命周期与宿主钩子**：插件通过 `registerPlugin(...)` 暴露声明、节点执行、控制面板动作、配置校验、批次预检、字段合并与后台调度钩子，宿主机统一驱动状态机迁移、租约管理、日志追踪与仪表盘统计。

## 文档目录导航

### 核心规范
1. [插件严格契约与加载校验规范](plugin-specification.md) — 权威总纲：`manifest.json`、唯一性与归属规则、节点/步骤 1:1、工作流闭环、加载期预热、运行上下文边界、热重载互斥与 `verify-contracts` 门禁。
2. [快速开始与 Manifest 规范](quick-start.md) — 从零编写第一个 TS 插件、目录结构、`manifest.json` 完整 Schema 与 `globalThis.plugin` 导出契约。
3. [工作流、并发与跨插件复用](workflow-and-concurrency.md) — 模块、任务类型、执行模式、节点契约、信号转换、执行区间、多线程并发与跨插件节点复用。
4. [任务设置与运行仪表盘](settings-and-dashboard.md) — 顶层运行区、4 大内置通用设置块、自定义表单控件、显隐规则、动态选项源与仪表盘视图配置。

### 开发指南
5. [账号池、取号与侧载数据块](guides/accounts-and-claiming.md) — 自动/筛选/批量/生成选号模式、`claimAccount` 租约与状态更新、多池多字段侧载定义及合并钩子。
6. [浏览器与协议混合编排](guides/browser-and-protocol.md) — `controlNodes` 浏览器获取、`browser.*` 操作与验证码求解、纯协议 `protocol.*` 会话以及协议中临时借用浏览器与 WebSession 回写。
7. [代理、短信、邮箱 OAuth 与本地 2FA](guides/proxy-sms-mail-2fa.md) — `proxy.*` 节点代理与 Resin 临时出口调用、SMS 接码、Mail 读取、Outlook OAuth 授权与 Token 刷新、本地 TOTP/QR 解码与 VLM/GPU 批量打码。
8. [Android 模拟器与后台生命周期](guides/emulator-and-background.md) — `emulator.*` 实例与 UI 自动化、大体积流式下载解压（`blob` + `compress`）、内置静态资源读取、`state` 分布式锁、`onTick` 与 `onTaskFinished`。

### 主机能力 API 参考

全部 26 个命名空间、249 项主机能力按类别收录在以下 4 份参考手册中：
9. [核心运行时、存储与落盘 API](api-reference/core-and-storage.md) — `runtime` (19，3 项默认开放 + 16 项受控)、`state` (6)、`documents` (6)、`persistentData` (2)、`tasks` (11)、`fs` (4，仅管理员)。
10. [网络、浏览器与会话 API](api-reference/network-and-browser.md) — `http` (1)、`protocol` (5)、`proxy` (10)、`browser` (64)、`controlNodes` (12)、`webSession` (10)。
11. [业务资源与自动化设备 API](api-reference/resources.md) — `accountPool` (27)、`mail` (2)、`sms` (5)、`totp` (1)、`captchaVlm` (4)、`emulator` (31)、`nexbrowser` (4)、`whatsapp` (5)。
12. [内置通用工具与运行时配额](api-reference/utilities.md) — `crypto` (8)、`compress` (2)、`blob` (3)、`html` (3)、`domain` (2)、`sandbox` (1)、Web 全局对象与调用配额。

### 前端、调试与发布
13. [工作台 UI 与宿主样式继承](workbench-ui.md) — `manifest.workbench` 注册、`hostSlot` 槽位挂载、`am-plugin` 双向桥接协议与宿主 CSS 变量及公共类继承规范。
14. [单元测试与在线调试指南](debugging-and-testing.md) — `@am/sdk/testing` 单元测试、热上传重载、控制节点手动调试与录制、单步断点调试及调试产物管理。
15. [常见错误与故障排查](troubleshooting-errors.md) — 网络/代理/TLS 瞬态故障、冷启动就绪、主机错误码矩阵、侧载字段不显示、跨插件节点缺省与 ES2020 语法陷阱。
16. [构建、打包与发布规范](packaging-and-release.md) — `esbuild` 编译参数、`.amplugin` ZIP 打包约束、静态资源校验、单文件 UI 构建与上传更新 API。

---

## 官方插件索引（15 个）

| 插件 ID | 源码目录 | 目标受众 | 核心能力与特性 | 插件说明 |
|---------|----------|----------|----------------|----------|
| `workbuddy` | `plugins/workbuddy` | `all` | 网关 OAuth 授权，暴露可被其他插件复用的授权节点 | [plugins/workbuddy/README.md](../plugins/workbuddy/README.md) |
| `whatsapp` | `plugins/whatsapp` | `all` | `whatsapp.*` + `sms.*` 驱动 wa-app 注册与接码 | [plugins/whatsapp/README.md](../plugins/whatsapp/README.md) |
| `x` | `plugins/x` | `all` | 多模式代理切换、邮箱收码与 X 自动注册 | [plugins/x/README.md](../plugins/x/README.md) |
| `oracle` | `plugins/oracle` | `all` | 云账号注册（hCaptcha / 账单区号）与免费实例 API 自动开机（资源缓存、多 AD 防并发、本地防重复开机与成功回灌） | [plugins/oracle/README.md](../plugins/oracle/README.md) |
| `wool_zone` | `plugins/wool_zone` | `all` | 羊毛专区：Intern 账号注册激活、邮件链接解析与 API Key 提取 | [plugins/wool_zone/README.md](../plugins/wool_zone/README.md) |
| `mirasim` | `plugins/mirasim` | `all` | 注册后由插件经 `http.request` 自行对接平台 | [plugins/mirasim/README.md](../plugins/mirasim/README.md) |
| `grok` | `plugins/grok` | `all` | 协议/浏览器注册、`authorizeGrokSSO` 与 Turnstile 诊断 | [plugins/grok/README.md](../plugins/grok/README.md) |
| `microsoft` | `plugins/microsoft` | `all` | Outlook OAuth 刷新、别名创建、`updateOutlookToken` | [plugins/microsoft/README.md](../plugins/microsoft/README.md) |
| `node_fetch` | `plugins/nodefetch` | `all` | Resin 节点同步、`nexbrowser` 额度领取与持久化计数 | [plugins/nodefetch/README.md](../plugins/nodefetch/README.md) |
| `general_automation` | `plugins/general_automation` | `all` | 通用自动化：Resin IP 信息采集（IPPure / ping0 评分与纯净度聚合） | [plugins/general_automation/README.md](../plugins/general_automation/README.md) |
| `runtime_diagnostics` | `plugins/runtime_diagnostics` | `all` | 运行诊断：浏览器与控制节点探测、GPU 队列、能力验证、混合会话诊断、验证码诊断、`hcaptcha_dataset_collection`（`adminOnly` 宿主机落盘采集）与 hCaptcha 测试 3X3 | [plugins/runtime_diagnostics/README.md](../plugins/runtime_diagnostics/README.md) |
| `public_welfare_automation` | `plugins/public_welfare_automation` | `all` | 公益站签到：多站点公益签到、ChatFlows 签到、Casa 签到与兼容 API 保活 | [plugins/public_welfare_automation/README.md](../plugins/public_welfare_automation/README.md) |
| `umgc` | `plugins/umgc` | `all` | UMGC 申请、本地 QR 解码与 `totp.generate` 绑定、选课 | [plugins/umgc/README.md](../plugins/umgc/README.md) |
| `openai` | `plugins/openai` | `all` | 注册/登录、Sentinel `sandbox.eval` PoW、工作空间字段合并 | [plugins/openai/README.md](../plugins/openai/README.md) |
| `google` | `plugins/google` | `all` | 多工作流、模拟器 Gemini、Blob 流式资源、`onTick` 与 5 页工作台 | [plugins/google/README.md](../plugins/google/README.md) |
