# 公益站签到 (`public_welfare_automation`)

面向公益站点与兼容 API 账号的自动签到、ChatFlows 签到、Casa 签到与兼容 API 保活插件（Pure ES2020 JS 运行时）。

---

## 一、设计结构

### 1. 模块与工作流总览

插件注册单一任务类型 `public_welfare_automation` 与单一模块 `public_welfare_automation`（展示名均为「公益站签到」），包含 **4 条工作流** 与 **15 个节点**，统一采用 `statsAggregationStrategy: "result_code"`（基于终态节点 `resultCode` 聚合任务成功 / 失败 / 异常计数）：

| 工作流 ID | 名称 / 用途 | 执行模式 (`executionKind`) | 会话持久化模式 (`webSessionPersistenceModes`) |
|---|---|---|---|
| `public_welfare_checkin` *(默认)* | 多站点公益签到 | `browser` | `task` / `bound_account` |
| `chatflows_checkin` | ChatFlows 公益签到 | `browser` | `task` / `bound_account` |
| `any_keepalive` | OpenAI / Claude 兼容协议保活（`any保活`） | `api` | `—` |
| `casa_checkin` | Casa (`apikey.casa`) 协议每日签到 | `api` | `—` |

### 2. 节点清单与信号流转

#### (1) `public_welfare_checkin`（多站点公益签到）
```
initialize ──[default]──▶ checkin (AnyRouter)
    │                         ├─[default | site_exception]──▶ hotaru-checkin
    └─[failed]────────┐       └─[failed]────────────────────▶ complete (skip 后继, failFlow)
                      ▼
hotaru-checkin ──[default | site_exception]──▶ nhh-checkin
                      └─[failed]─────────────▶ complete (skip 后继, failFlow)
nhh-checkin ─────[default | site_exception]──▶ ciallo-checkin
                      └─[failed]─────────────▶ complete (skip 后继, failFlow)
ciallo-checkin ──[default | site_exception]──▶ runanytime-checkin
                      └─[failed]─────────────▶ complete (skip 后继, failFlow)
runanytime-checkin ─[default | site_exception]▶ agentrouter-checkin
                      └─[failed]─────────────▶ complete (skip 后继, failFlow)
agentrouter-checkin ─[default | site_exception]▶ complete
                      └─[failed]─────────────▶ complete (failFlow)
```
- 支持人工干预动作 `submit_information`（信号 `continue`），用于手动登录与安全验证放行。
- 当启用 `checkinPlanMode`（计划模式）时，单站点异常发出 `site_exception`（`intent: "normal"`）以继续后续站点，最终在 `complete` 产出 `resultCode: "exception"`。

#### (2) `chatflows_checkin`
`chatflows-initialize` ─▶ `chatflows-checkin` ─▶ `chatflows-complete`；任一前置节点 `failed` 跳转并跳过后续节点至 `chatflows-complete`（`failFlow: true`）。

#### (3) `any_keepalive`
`any-keepalive` ─▶ `any-keepalive-complete`；使用 `progressLogProjectionStrategy: "replace_by_slot"`（按节点槽位替换实时进度日志）。

#### (4) `casa_checkin`
`casa-checkin` ─▶ `casa-complete`；纯 HTTP 协议登录 `https://apikey.casa`（`POST /api/v1/auth/login`）、检查并执行 `/api/v1/redeem/checkin` 每日签到、回读 `/api/v1/auth/me` 最新余额。

---

## 二、运行与配置

### 1. 任务设置项概览

- **多站点公益签到 (`public_welfare_checkin`)**：
  - `module.checkinPlanMode`：计划模式开关（默认 `true`），单站点报错仅记异常并继续后续站点。
  - `module.linuxDoLoginMethod` / `linuxDoUsername` / `linuxDoPassword`：LinuxDo 公共 OAuth 凭证（支持 `disabled` / `password` / `manual`）。
  - 各站点独立登录配置：`anyRouterLoginMethod`、`hotaruLoginMethod`、`nhhLoginMethod`、`cialloLoginMethod`（含 `cialloTurnstileTimeoutSeconds`）、`runAnyTimeLoginMethod`、`agentRouterLoginMethod` 及对应账号密码字段。
- **ChatFlows 签到 (`chatflows_checkin`)**：`module.chatflowsUsername`、`module.chatflowsPassword`。
- **Any 协议保活 (`any_keepalive`)**：
  - `module.anyKeepAlivePlatformUrl`：兼容上游基础 URL（自动规范化为 `/v1/responses` 或 `/v1/messages`）。
  - `module.anyKeepAliveApiKeys`：单条 API Key（每次任务限定单个 Key）。
  - `module.anyKeepAliveModel`：支持动态选项源 `openAICompatibleModel`，自动拉取上游 `/v1/models`。
  - `module.anyKeepAliveAgent`：客户端 UA / Profile（根据模型自动匹配 `codex` 或 `claude_code` 规则并校验协议）。
  - `module.anyKeepAliveClaude1MContext`：为 Claude 启用 `context-1m-2025-08-07` 与 `?beta=true`。
  - `module.anyKeepAliveSessionMode`：`per_run`（每次新会话）或 `persistent`（通过 `persistentData` 缓存单会话并在累计 `>= 100,000` tokens 后自动轮换）。
  - `module.anyKeepAliveMessages` / `anyKeepAliveRandomMessage` / `anyKeepAliveTryUntilSuccess` / `anyKeepAliveRandomAppendText`。
- **Casa 签到 (`casa_checkin`)**：`module.casaEmail`、`module.casaPassword` 与可选代理设置。

### 2. 外部依赖与运行时需求

- 所需能力声明（`manifest.json`，7 项）：`http`、`browser`、`controlNodes`、`proxy`、`webSession`、`persistentData`、`runtime`（受控命名空间；默认开放能力仅含 `crypto`、`compress`、`blob`、`html`、`domain`、`sandbox` 及 `runtime.now`/`sleep`/`readAsset`）。
- 浏览器依赖：签到站点与 LinuxDo OAuth 使用宿主机 `browser.solveTurnstile` 完成 Turnstile 验证；LinuxDo 登录页优先调用 `browser.solveHcaptcha` 处理 hCaptcha，无法自动通过时在非计划模式下等待人工处理并提交继续。

### 3. 测试与构建验证

```bash
npm run typecheck
node --import tsx --test "plugins/public_welfare_automation/test/**/*.test.ts"
node ./scripts/build-plugins.mjs public_welfare_automation
```

---

## 三、节点与对外调用契约

所有节点由宿主传入 `NodeRequest`（`handler` 与任务配置 `task`），运行期状态通过 `runtime.stateGet/stateSet` 键 `__pwa_runtime_resources` 跨节点传递，均按 `NodeOutcome` 返回 `status` / `signal` / `resultCode` / `resultMessage`。

| 节点 ID (`node.id`) | Handler 标识 (`handler`) | 声明能力 | 输出信号 (`signal`) | 结果码 (`resultCode`) |
|---|---|---|---|---|
| `initialize` | `public_welfare_automation.public_welfare_checkin.initialize` | `browser`, `proxy` | `default` / `failed` | `failure` |
| `checkin` | `public_welfare_automation.public_welfare_checkin.anyrouter` | `browser` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `hotaru-checkin` | `public_welfare_automation.public_welfare_checkin.hotaru` | `browser` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `nhh-checkin` | `public_welfare_automation.public_welfare_checkin.nhh` | `browser` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `ciallo-checkin` | `public_welfare_automation.public_welfare_checkin.ciallo` | `browser` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `runanytime-checkin` | `public_welfare_automation.public_welfare_checkin.runanytime` | `browser` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `agentrouter-checkin` | `public_welfare_automation.public_welfare_checkin.agentrouter` | `browser` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `complete` | `public_welfare_automation.public_welfare_checkin.complete` | `browser`, `proxy` | `default` / `failed` | `success` / `failure` / `exception` |
| `chatflows-initialize` | `public_welfare_automation.chatflows.initialize` | `browser` | `default` / `failed` | `failure` |
| `chatflows-checkin` | `public_welfare_automation.chatflows.checkin` | `browser` | `default` / `failed` | `failure` |
| `chatflows-complete` | `public_welfare_automation.chatflows.complete` | `browser` | `default` / `failed` | `success` / `failure` |
| `any-keepalive` | `public_welfare_automation.any_keepalive.call` | `—` | `default` / `failed` | `failure` |
| `any-keepalive-complete` | `public_welfare_automation.any_keepalive.complete` | `—` | `default` / `failed` | `success` / `failure` |
| `casa-checkin` | `public_welfare_automation.casa.checkin` | `—` | `default` / `failed` | `failure` |
| `casa-complete` | `public_welfare_automation.casa.complete` | `—` | `default` / `failed` | `success` / `failure` |
