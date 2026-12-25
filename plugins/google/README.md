# Google 插件（`google`）

面向 AutoManager JavaScript 运行时的 Google 账号全生命周期自动化插件，统一承载 Google 浏览器/协议/模拟器登录、账号维护与 OAuth 授权、Antigravity 授权与申诉、Google One 家庭组与 Workspace Teams 管理、Gemini 模拟器开通以及五页工作台 UI。

---

## 一、设计结构

### 1.1 任务类型与模块定义

- **插件 / 模块 / 任务类型 ID**：`google`（`audience: "all"`，默认工作流 `protocol_login`）。
- **运行时入口**：`plugin.js`（由 `src/index.ts` 编译打包为 ES2020 IIFE），静态资产打包于插件包 `assets/` 目录。
- **核心目录结构**：
  - `src/contract.ts`：模块、工作流、节点、设置项、信号、账号字段与状态常量。
  - `src/country.ts` / `src/us_states.ts`：ISO2 国家码与美国州列表及归一化查找表。
  - `src/runtime.ts`：任务运行时上下文、账号池读写、会话状态、本地 TOTP、短信/邮件/OAuth/WebSession 辅助工具。
  - `src/config/`：模块与 8 条工作流配置 schema、默认值、归一化、校验、批量账号预检与失败恢复分类。
  - `src/workflows/`：8 条工作流节点编排、状态转移与执行区间定义。
  - `src/nodes/`：浏览器登录、协议登录、MuMu 登录、账号维护、家庭组、WorkAccount 与 Gemini 节点处理器，并导出 6 个可被其他插件复用的 Google 登录节点。
  - `src/antigravity/`、`src/colabauth/`、`src/oauth/`：Antigravity 与 Google Colab PKCE OAuth 及凭证校验逻辑。
  - `src/gemini/`：资产读取、Play Store `library.db` 纯 TS SQLite B-Tree 解析器、`blob` + `xz -> gzip` 流式部署、`frida-inject` 与计费线路编排。
  - `src/workbench/`：工作台 48 个动作路由、`onTick` 上号巡检与 `onTaskFinished` 家庭组文档同步引擎。
  - `ui/`：React 单文件工作台前端（`ui/dist/index.html`）。

### 1.2 8 条工作流与核心节点流转

| 工作流 ID | 名称 | 执行类型 | 默认起点 / 特性 |
| :--- | :--- | :--- | :--- |
| `protocol_login` | 谷歌账号管理（默认） | `protocol` | 协议优先校验登录态，失败时借用浏览器登录并执行维护、OAuth、Antigravity/Colab、可选 `workbuddy:authorize`、自动开通、保活与收尾。 |
| `browser_login` | 谷歌账号管理（弃用） | `browser` | 完整浏览器登录 + 维护、OAuth、Antigravity/Colab、可选 `workbuddy:authorize`、自动开通与保活链路。 |
| `mumu_login` | 谷歌管理(mumu) | `emulator` | 模拟器内打开系统登录页完成账号密码、本地 2FA 与短信验证，写回 Google 账号池状态。 |
| `family_protocol` | 家庭管理 | `protocol` | 协议优先的家庭组管理，支持全流程以及 `manager` / `member` / `remove` / `delete` 执行区间。 |
| `family_setup` | 家庭管理（弃用） | `browser` | 浏览器版家庭组建、成员邀请、子号加入、成员移除与家庭组解散。 |
| `antigravity_appeal` | 反重力申诉 | `protocol` | 协议登录态校验后直连 Antigravity 页面申诉并按需提交 Google Forms 申诉表单。 |
| `gemini` | Gemini | `emulator` | MuMu Root + GMS/Google Installer + Frida 注入 + Google One 订阅线路（`us289` 等）开通与 `library.db` 订单校验。 |
| `work_account` | 工作账号管理 | `browser` | Google Workspace 商业试用注册与域名配置、管理员账号创建及凭证入库。 |

### 1.3 对外复用登录节点与跨插件编排

- **通用 Google 登录节点**：`google` 插件实现并导出 6 个可复用登录节点（`publicId: "google:<nodeId>"`，`exported: true`），`google` 自身工作流直接使用本地处理器，同时供其他业务插件通过 `nodeRef` 编排复用。
- **可选跨插件引用 `workbuddy:authorize`**：在 `protocol_login` 与 `browser_login` 的 `antigravity-authorize` / `colab-authorize` 之后编排 `workbuddy-authorize` 节点：
  - `nodeRef: "workbuddy:authorize"`
  - `onMissing: "skip"`
  - `missingSignal: ""`（当未安装 `workbuddy` 插件时沿默认流转直接跳过并进入 `auto-provision`）
  - `inputMapping`：`loginMethod: "literal:google"`、`gatewayUrl`、`apiToken`、`region` 及账号/会话上下文。

### 1.4 账号侧载字段（`accountFields`）

挂载于 `pool: "google"`（`pluginId: "google"`）的主要侧载字段包括：

- 风控与安全：`status`、`security_status`、`security_risk_status`、`gmail_status`
- 服务状态与凭证：`antigravity_status`、`antigravity_verification_status`、`gcp_verification_status`、`antigravity_rt`（默认隐藏，`password`）、`colab_rt`（默认隐藏，`password`）、`antigravity_ban_count`、`antigravity_banned_at`、`antigravity_appeal_submitted_at`、`appeal_submitted_at`
- 家庭组与区域：`family_role`、`family_group`、`family_plan`、`account_plan`、`family_joined_at`、`family_history`、`play_region`、`account_region`、`contact_email`
- 代理记忆：`proxySource`、`proxyIdentity`

### 1.5 五页工作台（`workbench`）

| 页面 ID | 标签 | 入口 | 宿主挂载 |
| :--- | :--- | :--- | :--- |
| `workbench` | 账号工作台 | `ui/index.html#workbench` | `accountPool` (`pool: "google"`, `placement: "below"`) |
| `intake` | 上号管理 | `ui/index.html#intake` | 工作台独立页 |
| `families` | 家庭管理 | `ui/index.html#families` | 工作台独立页 |
| `teams` | Teams 管理 | `ui/index.html#teams` | 工作台独立页 |
| `logs` | 操作日志 | `ui/index.html#logs` | 工作台独立页 |

---

## 二、运行与配置

### 2.1 任务设置项（`config.module`）

- **登录与 OAuth（`manualAdd` / `login`）**：
  - `manualAddOAuthMode`（`auto` / `select` / `manual`）、`manualAddOAuthClient`、`manualAddClientId`、`manualAddClientSecret`
  - `retryLoginOnOriginalEmail`、`loginAllowSMS`、`qrSwitchHKProxy`、`appealContactDomain`
- **区域、套餐与风控核查**：
  - `checkRegionEnabled`、`checkPlayRegionEnabled`、`checkRegionFailOnChina`
  - `changeLanguageEnabled`、`changeCountryEnabled`、`changeCountryCode`（ISO2）、`changeCountryState`（目标为 `US` 时必填）
  - `checkPersonalPlanEnabled`、`checkFamilyCooldownEnabled`、`checkFamilyEnabled`
  - `checkAntigravityEnabled`、`antigravityBanAppealEnabled`、`checkGcpEnabled`、`checkGcpEnablePlugin`
  - `clearSecurityAlertsEnabled`、`revokeAntigravityEnabled`、`signoutMobileDevicesEnabled`、`signoutBrowserSessionsEnabled`
- **密码与本地 2FA**：
  - `passwordChangeMode`（`off` / `auto` / `manual`）、`newPassword`
  - `twoFactorChangeEnabled`、`twoFactorEnsureEnabled`、`twoFactorAllowBindPhone`（2FA 生成与重置完全通过 `am.totp.generate` 与本地 `twoFactorSecret` 执行）
- **授权与自动开通**：
  - `oauthEnabled`、`antigravityAuthEnabled`、`antigravitySkipAccountVerification`、`colabAuthEnabled`
  - `workBuddyAuthEnabled`、`workBuddyGatewayUrl`、`workBuddyApiToken`、`workBuddyRegion`
  - `autoProvisionEnabled`、`autoProvisionGatewayUrl`、`autoProvisionCardLine`、`autoProvisionVerifyAntigravity`
  - `keepAliveYouTubeEnabled`、`keepAliveYouTubeDurationMinutes`、`keepAliveYouTubeAllowSMS`
- **家庭组与 Gemini / Workspace 工作账号**：
  - 家庭组：`familyMemberAccounts`、`familyJoinFailureMode`（`off` / `delete_payments` / `switch_play_country`）、`familyPaymentCard`
  - Gemini：`geminiRoute`、`geminiCards`、`geminiTrialSku`、`geminiExpectAmount`
  - 工作账号：`workAccountDomainMode`（`new` / `existing`）、`workAccountCountry`、`workAccountDomain`、`workAccountUsername`、`workAccountPassword` 及 Whois 地址字段

### 2.2 能力声明与静态资产

- **`manifest.json` 能力列表**：
  `state`、`documents`、`tasks`、`proxy`、`emulator`、`http`、`protocol`、`browser`、`controlNodes`、`accountPool`、`mail`、`sms`、`totp`、`captchaVlm`、`webSession`、`persistentData`、`runtime`。
- **静态资产（`manifest.assets`）**：
  - `assets/billing.js`
  - `assets/googleinstaller.apk`（SHA-256 校验值 `2c920449e6b5aec923c487cd618f189768ae20734201d568672fd26f0caa6db3`）
  - `assets/module_billing910.apk`（SHA-256 校验值 `3888ec5764e93871df09685394e12c5f307b3d33ec8b38efe111feba1e9694c5`）
- **Gemini `frida-inject` 二进制流水线**：
  通过 `am.http.request({ responseMode: "blob" })` 下载 `.xz` 组件，使用 `am.compress.decompress` 校验前 20 字节 ELF 头与总大小，宿主侧转码为 `gzip` blob 并分 2 MiB 块推送安装，并在 `finally` 中通过 `am.blob.delete` 释放所有临时 blob。
- **并发与后台钩子**：
  - `runtimePolicy.supportsConcurrency: true`，批量账号预检按工作流规则校验格式并生成候选列表。
  - `hooks.tickIntervalSeconds: 5`：宿主每 5 秒触发 `onTick()` 驱动启用自动轮询的上号站点巡检与投递，并在未开启轮询时返回 `{ sleep: true }`。
  - `hooks.onTaskFinished: true`：当 `family_protocol` 或已完成的 `protocol_login` 任务结束时同步刷新关联家庭组文档及成员状态。

---

## 三、节点与对外调用契约

### 3.1 对外可复用登录节点（`exported: true`）

| `publicId` | 节点名 | `inputFields` | 输出信号（`outcomes`） | 成功输出字段 |
| :--- | :--- | :--- | :--- | :--- |
| `google:initialize` | 初始化网站登录浏览器 | `pool`, `accountId`, `email` | `continue`, `failed` | — |
| `google:open-login-page` | 打开登录页 | `entryURL`, `email`, `mode` | `identifier_required`, `password_required`, `two_factor_required`, `logged_in`, `failed` | `logged_in` 输出 `email`, `url` |
| `google:fill-identifier` | 填写账号 | `email` | `password_required`, `two_factor_required`, `logged_in`, `failed` | `logged_in` 输出 `email`, `url` |
| `google:fill-password` | 填写密码 | `password` | `two_factor_required`, `logged_in`, `failed` | `logged_in` 输出 `email`, `url` |
| `google:handle-two-factor` | 二次验证 | `accountId`, `email`, `twoFactorSecret` | `logged_in`, `retry_login_required`, `failed` | `logged_in` 输出 `email`, `url` |
| `google:login-success` | 登录成功 | `pool`, `accountId`, `email` | `logged_in`, `failed` | `logged_in` 输出 `email`, `url` |

### 3.2 工作台 Action 清单（`/api/module-actions/google/*`，共 48 项）

- **作业调度（2）**：`jobs/submit`、`jobs/stop`
- **家庭管理（22）**：`family-groups/list`、`family-groups/detail`、`family-groups/create`、`family-groups/update`、`family-groups/delete`、`family-groups/update-group-state`、`family-groups/stage-members`、`family-groups/member-detail`、`family-groups/update-member`、`family-groups/remove-member`、`family-groups/remove-history`、`family-groups/update-member-status`、`family-groups/refresh`、`family-groups/protocol-create`、`family-groups/protocol-invite`、`family-groups/protocol-remove`、`family-groups/confirm-invite`、`family-groups/check-antigravity`、`family-groups/dissolve`、`family-groups/queue-task`、`family-groups/auto-member-proxy/get`、`family-groups/auto-member-proxy/save`
- **Workspace Teams 管理（9）**：`teams/list`、`teams/create`、`teams/update`、`teams/delete`、`teams/refresh`、`teams/create-users`、`teams/delete-users`、`teams/queue-login`、`teams/resin-subscriptions`
- **上号管理与代理池（14）**：`account-intake/sites/list`、`account-intake/sites/save`、`account-intake/sites/delete`、`account-intake/sites/check`、`account-intake/auto-poll/save`、`account-intake/assignments/list`、`account-intake/assignments/save`、`account-intake/assignments/delete`、`account-intake/pushes/update`、`account-intake/proxies/list`、`account-intake/proxies/save`、`account-intake/proxies/status`、`account-intake/proxies/delete`、`account-intake/run`
- **操作日志（1）**：`operation-logs/list`
