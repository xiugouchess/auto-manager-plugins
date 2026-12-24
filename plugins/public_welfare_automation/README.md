# Public Welfare Automation (`public_welfare_automation`)

面向公益 API / 站点账号的自动化巡检、签到、协议保活与 Keyruo 批量注册插件（Pure ES2020 JS 运行时）。

---

## 一、设计结构

### 1. 模块与工作流总览

插件注册单一任务类型 `public_welfare_automation` 与单一模块 `public_welfare_automation`，包含 **7 条工作流** 与 **26 个节点**，统一采用 `statsAggregationStrategy: "result_code"`（基于终态节点 `resultCode` 聚合任务成功 / 失败 / 异常计数）：

| 工作流 ID | 名称 / 用途 | 执行模式 (`executionKind`) | 会话持久化模式 (`webSessionPersistenceModes`) |
|---|---|---|---|
| `public_welfare_checkin` *(默认)* | 多站点公益签到 | `browser` | `task` / `bound_account` |
| `chatflows_checkin` | ChatFlows 公益签到 | `browser` | `task` / `bound_account` |
| `any_keepalive` | OpenAI / Claude 兼容协议保活 | `api` | `—` |
| `teleagent_keepalive` | 星辰体电脑（TeleAgent）云电脑保活 | `browser` | `task` / `bound_account` |
| `keyruo_registration` | Keyruo 注册 + Key 生成 + Sub2API 推送 | `protocol` | `account` |
| `boring_cloud_check` | 无聊云站点巡检与容器自动重启 | `api` | `—` |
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

#### (4) `teleagent_keepalive`
`teleagent-initialize` ─▶ `teleagent-keepalive` ─▶ `teleagent-complete`；支持 `submit_information` (`continue`)。优先尝试复用已保存浏览器态发起协议保活，失效时自动回退浏览器 iframe 登录、心跳保活与云电脑页面悬停。

#### (5) `keyruo_registration`
`keyruo-initialize` ─▶ `keyruo-register` ─▶ `keyruo-create-api-keys` ─▶ `keyruo-persist` ─▶ `keyruo-push-sub2api` ─▶ `keyruo-complete`；线性失败短路至 `keyruo-complete`。若使用账号池且前置失败或正在停止，收尾节点回写 `registrationStatus = "failed"`（已成功落库时保持 `"registered"`）并释放账号租约。

#### (6) `boring_cloud_check`
`boring-cloud-check` ─▶ `boring-cloud-complete`。

#### (7) `casa_checkin`
`casa-checkin` ─▶ `casa-complete`；纯 HTTP 协议登录 `https://apikey.casa`（`POST /api/v1/auth/login`）、检查并执行 `/api/v1/redeem/checkin` 每日签到、回读 `/api/v1/auth/me` 最新余额。

### 3. 账号侧载字段（`accountFields`）

挂载于 Google (`google`) 账号池，命名空间 `pluginId = "keyruo"`：

| 字段 Key | 显示名称 | 分组 | 默认可见 | 取值集合 / 说明 |
|---|---|---|---|---|
| `registrationStatus` | Keyruo注册 | `Keyruo` | 是 | `pending`（待注册）、`registered`（已注册）、`failed`（失败） |
| `password` | Keyruo密码 | `Keyruo` | 否 | 注册使用的登录密码 |
| `openaiKey` | Keyruo OpenAI Key | `Keyruo` | 否 | 自动创建的 OpenAI 分组 API Key |
| `claudeKey` | Keyruo Claude Key | `Keyruo` | 否 | 自动创建的 Anthropic/Claude 分组 API Key |
| `lastProxySource` | 上次代理来源 | `代理` | 否 | 最近成功执行绑定的代理来源标识 |
| `lastProxyIdentity` | 上次代理标识 | `代理` | 否 | 最近成功执行绑定的代理节点标识 |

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
- **TeleAgent 保活 (`teleagent_keepalive`)**：`module.teleAgentUsername`、`module.teleAgentPassword`。
- **Keyruo 批量注册 (`keyruo_registration`)**：
  - `account`：来源支持 `google` 账号池或 `manual`；支持 `auto` / `generate`（临时随机邮箱生成，不写入本地数据库，但强制开启 Sub2API 推送）。
  - `authPlatform`：`platform = "sub2api"`、目标面板 URL 与 `adminKey`。
  - `module.keyruoRegistrationStatusFilters`、`module.keyruoPassword`、`module.keyruoSub2APIEnabled`、`module.keyruoSub2APIProxyId`（动态选项源 `authPlatformProxy`）。
- **无聊云检测 (`boring_cloud_check`)**：`module.boringCloudSiteDomain`、`module.boringCloudPanelUrl`（默认 `https://la2-cp.lxd.pp.ua`）、`module.boringCloudAccessHash`。
- **Casa 签到 (`casa_checkin`)**：`module.casaEmail`、`module.casaPassword` 与可选代理设置。

### 2. 外部依赖与运行时需求

- 所需能力声明（`manifest.json`）：`http`、`browser`、`controlNodes`、`proxy`、`protocol`、`accountPool`、`platformApi`、`persistentData`、`webSession`（外加核心默认开放的 `crypto` / `html` / `runtime`）。
- 动态能力需求（`runtimeRequirements`）：`keyruo_registration` 依据 `account.accountSelectionMode === "generate"` 及 `keyruoSub2APIEnabled` 动态开启/关闭 `accountPool` 与 `platformAccount`。
- 浏览器依赖：签到站点 Cloudflare Turnstile 挑战走浏览器原生点击过盾；LinuxDo 登录人机验证（hCaptcha）与 TeleAgent 滑块在计划模式下直接报站点异常，非计划模式下等待人工处理并提交继续。

### 3. 测试与构建验证

```bash
npm run typecheck
node --import tsx --test "plugins/public_welfare_automation/test/**/*.test.ts"
node ./scripts/build-plugins.mjs public_welfare_automation
```

---

## 三、节点与对外调用契约

所有节点由宿主传入 `NodeRequest`（`handler` 与任务配置 `task`），运行期状态通过 `runtime.stateGet/stateSet` 键 `__pwa_runtime_resources`（以及 Keyruo 状态键 `public_welfare_automation.keyruo.registration`）跨节点传递，均按 `NodeOutcome` 返回 `status` / `signal` / `resultCode` / `resultMessage`。

| 节点 ID | Handler 标识 (`handler`) | 声明能力 | 输出信号 (`signal`) | 结果码 (`resultCode`) |
|---|---|---|---|---|
| `public_welfare_automation:initialize` | `public_welfare_automation.public_welfare_checkin.initialize` | `browser`, `proxy` | `default` / `failed` | `failure` |
| `public_welfare_automation:checkin` | `public_welfare_automation.public_welfare_checkin.anyrouter` | `browser`, `proxy` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `public_welfare_automation:hotaru-checkin` | `public_welfare_automation.public_welfare_checkin.hotaru` | `browser`, `proxy` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `public_welfare_automation:nhh-checkin` | `public_welfare_automation.public_welfare_checkin.nhh` | `browser`, `proxy` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `public_welfare_automation:ciallo-checkin` | `public_welfare_automation.public_welfare_checkin.ciallo` | `browser`, `proxy` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `public_welfare_automation:runanytime-checkin` | `public_welfare_automation.public_welfare_checkin.runanytime` | `browser`, `proxy` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `public_welfare_automation:agentrouter-checkin` | `public_welfare_automation.public_welfare_checkin.agentrouter` | `browser`, `proxy` | `default` / `site_exception` / `failed` | `failure` / `exception` |
| `public_welfare_automation:complete` | `public_welfare_automation.public_welfare_checkin.complete` | `browser`, `proxy` | `default` / `failed` | `success` / `failure` / `exception` |
| `public_welfare_automation:chatflows-initialize` | `public_welfare_automation.chatflows.initialize` | `browser`, `proxy` | `default` / `failed` | `failure` |
| `public_welfare_automation:chatflows-checkin` | `public_welfare_automation.chatflows.checkin` | `browser`, `proxy` | `default` / `failed` | `failure` |
| `public_welfare_automation:chatflows-complete` | `public_welfare_automation.chatflows.complete` | `browser`, `proxy` | `default` / `failed` | `success` / `failure` |
| `public_welfare_automation:any-keepalive` | `public_welfare_automation.any_keepalive.call` | `http`, `proxy`, `persistentData` | `default` / `failed` | `failure` |
| `public_welfare_automation:any-keepalive-complete` | `public_welfare_automation.any_keepalive.complete` | `proxy` | `default` / `failed` | `success` / `failure` |
| `public_welfare_automation:teleagent-initialize` | `public_welfare_automation.teleagent.initialize` | `browser`, `proxy` | `default` / `failed` | `failure` |
| `public_welfare_automation:teleagent-keepalive` | `public_welfare_automation.teleagent.keepalive` | `browser`, `protocol`, `proxy`, `persistentData`, `webSession` | `default` / `failed` | `failure` |
| `public_welfare_automation:teleagent-complete` | `public_welfare_automation.teleagent.complete` | `browser`, `proxy` | `default` / `failed` | `success` / `failure` |
| `public_welfare_automation:keyruo-initialize` | `public_welfare_automation.keyruo.initialize` | `accountPool`, `proxy` | `default` / `failed` | `failure` |
| `public_welfare_automation:keyruo-register` | `public_welfare_automation.keyruo.register` | `protocol`, `proxy`, `webSession` | `default` / `failed` | `failure` |
| `public_welfare_automation:keyruo-create-api-keys` | `public_welfare_automation.keyruo.create_api_keys` | `protocol`, `proxy` | `default` / `failed` | `failure` |
| `public_welfare_automation:keyruo-persist` | `public_welfare_automation.keyruo.persist` | `accountPool` | `default` / `failed` | `failure` |
| `public_welfare_automation:keyruo-push-sub2api` | `public_welfare_automation.keyruo.push_sub2api` | `http`, `platformApi`, `proxy` | `default` / `failed` | `failure` |
| `public_welfare_automation:keyruo-complete` | `public_welfare_automation.keyruo.complete` | `accountPool`, `proxy`, `protocol`, `webSession` | `default` / `failed` | `success` / `failure` |
| `public_welfare_automation:boring-cloud-check` | `public_welfare_automation.boring_cloud_check.check` | `http`, `proxy` | `default` / `failed` | `failure` |
| `public_welfare_automation:boring-cloud-complete` | `public_welfare_automation.boring_cloud_check.complete` | `proxy` | `default` / `failed` | `success` / `failure` |
| `public_welfare_automation:casa-checkin` | `public_welfare_automation.casa.checkin` | `http`, `proxy` | `default` / `failed` | `failure` |
| `public_welfare_automation:casa-complete` | `public_welfare_automation.casa.complete` | `proxy` | `default` / `failed` | `success` / `failure` |
