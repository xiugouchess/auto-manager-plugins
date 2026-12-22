# Mirasim 插件契约说明

Mirasim 插件提供两条注册与授权工作流：基于浏览器的 `registration_authorization`（注册授权）与基于纯协议请求的 `registration_new`（注册授权(协议)），覆盖账号邮箱验证码登录、Turnstile 人机验证（浏览器模式）、邀请码绑定与邀请人数追踪、Onboarding / BYO 新人礼信号上报、永久访问令牌签发以及面向 `codex2api` 平台的应用 OAuth 环回授权。

## 1. 设计结构

### 模块与工作流
- **任务类型与模块**：`taskType = "mirasim"`，`module = "mirasim"`
- **默认工作流**：`registration_authorization`（标签：**注册授权**，执行模式：`browser`）
- **协议工作流**：`registration_new`（标签：**注册授权(协议)**，执行模式：`protocol`）
- **执行范围（`executionRanges`）**：两条工作流均支持 `full`（仅注册）、`token`（获取令牌）、`own_invite_code`（获取自身邀请码）与 `authorization`（注册授权）。
- **WebSession 持久化模式**：两条工作流均默认且仅支持按账号恢复（`account`）。

### 节点清单（共 14 个）
**`registration_authorization` 工作流（7 节点）**：
1. `initialize` — 初始化并获取授权地址
2. `submit-email` — 提交邮箱与 Cloudflare
3. `verify-email-code` — 填写邮箱验证码
4. `skip-authorization-pages` — 跳过附加页面
5. `finish-platform-login` — 纯协议授权
6. `persist-account` — 保存账号侧载数据
7. `complete` — 任务完成

**`registration_new` 工作流（7 节点）**：
1. `registration-new-initialize` — 初始化协议登录
2. `registration-new-send-email-code` — 发送邮箱验证码
3. `registration-new-verify-email-code` — 验证邮箱验证码
4. `registration-new-reward` — 完成新人礼与邀请码绑定
5. `registration-new-persist` — 保存登录凭据
6. `registration-new-authorize` — 纯协议授权
7. `registration-new-complete` — 注册授权(协议)完成

### 信号流转
- 两条工作流均为线性链式流转：正常执行输出 `default` 推进下一节点；除收尾节点外任意业务节点抛出异常或返回失败均发出 `failed` 信号（`resultCode = "failure"`），跳过中间业务节点直接流向对应的收尾节点（`complete` / `registration-new-complete`）完成资源清理、失败状态落库与结果归档。
- 在协议工作流 `registration_new` 中，当执行范围为 `full` 且 `verify-email-code` 已完成登录时，后续额度/邀请/令牌节点的可选异常降级为警告日志并继续计为 `success`（`loggedInWarning`）。

### 账号侧载字段（`pluginId = "mirasim"`）
支持邮箱池：`outlook`、`outlook_alias`、`qq`、`qq_alias`、`google`、`cloudflare`、`icloud`、`umgc`（其中协议模式 `registration_new` 限制使用前 7 个邮箱池）。
- `mirasimRegistrationStatus`（默认显示，`badge`）：`pending`（未注册）、`registered`（已注册）、`failed`（注册失败）
- `mirasimInviteStatus`（默认显示，`badge`）：`unfilled`（未填写）、`filled`（已填写）
- `mirasimAuthorizationStatus`（默认显示，`badge`）：`unauthorized`（未授权）、`authorized`（已授权）
- `mirasimInvitedCount`（默认显示，`number`）：已成功邀请的人数计数（默认 `"0"`）
- `mirasimRegisteredAtUnixMilli`：注册完成时间戳（毫秒）
- `mirasimAccessToken` / `mirasimRefreshToken`（`password`）：站点访问令牌与轮换刷新令牌
- `mirasimTokenUpdatedAtUnixMilli`：令牌最近更新时间戳（毫秒）
- `mirasimInviteCode`：账号自身的邀请码
- `mirasimPermanentAccessToken`（`password`）：`/api/publish/tokens` 创建的永久访问令牌
- `proxySource` / `proxyIdentity`：粘性代理回溯所需的代理来源与出口标识

---

## 2. 运行与配置

### 任务设置项
- **账号 (`account`)**：支持常规邮箱池与 `manual`（`registration_authorization` 可用）；`emailCodeTimeoutSeconds` 默认 `90` 秒；当执行范围为 `token` 或 `own_invite_code` 时禁止 `accountSelectionMode = "generate"`。
- **状态筛选 (`status_filter`，`registration_new` 专用)**：支持按 `mirasimRegistrationStatus`（`registrationStatusFilters`）与 `mirasimAuthorizationStatus`（`authorizationStatusFilters`）进行多选过滤。
- **平台设置 (`authorization_platform`)**：仅当 `runtime.executionRange === "authorization"` 时可见并必填：`authPlatform.platform` 固定为 `codex2api`，需提供合法的 `authPlatform.url` 与 `authPlatform.adminKey`。
- **邀请码设置 (`invite`)**：包含 `module.inviteEnabled`（开关）、`module.inviteLimit`（大于 0 的整数）、`module.inviteCodeFetchEnabled`（读取自身邀请码开关）。开启 `inviteEnabled` 时会从已注册账号池占用一个 `invitedCount < inviteLimit` 的账号作为邀请人并原子递增计数。
- **永久访问令牌 (`permanent_token`)**：`module.permanentAccessTokenEnabled` 开关；在 `token` 范围下强制创建且在 `own_invite_code` 范围下跳过。
- **代理设置 (`proxy`)**：通用代理配置，支持按 `proxyIdentity` 粘性复用并将在任务结束时上报结果、释放租约。

### 依赖能力与运行要求
- **依赖能力**：`accountPool`、`mail`、`browser`、`controlNodes`、`protocol`、`proxy`、`webSession`、`platformApi`、`runtime`。
- **动态运行需求（`runtimeRequirements`）**：
  - `registration_authorization`：声明 `accountPool`、`mail`、`proxy`、`browser`、`protocol`；仅在 `executionRange === "authorization"` 时需要 `platformAccount: true`。
  - `registration_new`：声明 `accountPool`、`mail`、`proxy`、`protocol`；仅在 `executionRange === "authorization"` 时需要 `platformAccount: true`。
- **并发与统计**：`supportsConcurrency: true`；`accountLease` 与 `proxyAllocation` 均为 `task_type` 级共享作用域；结果按 `result_code` 统计（`success` / `failure`）。

---

## 3. 节点与对外调用契约

### A. 浏览器模式节点 (`registration_authorization`)
| 节点 ID (`taskType:nodeId`) | Handler | 主要输入 | 输出字段 / 副作用 | 信号与结果码契约 |
| :--- | :--- | :--- | :--- | :--- |
| `mirasim:initialize` | `mirasim.registration_authorization.initialize` | 账号筛选配置、代理、邀请上限、`authPlatform` | 占号、占邀请人、初始化浏览器控制节点并导航打开 `https://mirasim.ai/signin?next=%2Faccount` | `default` / `failed` |
| `mirasim:submit-email` | `mirasim.registration_authorization.submit_email` | `state.accountEmail`、登录页节点 | 完成 Cloudflare Turnstile 验证、填入 `#si-email`、记录发码时间并点击发送验证码 | `default` / `failed` |
| `mirasim:verify-email-code` | `mirasim.registration_authorization.verify_email_code` | `account.emailCodeTimeoutSeconds` | 同时查收 `INBOX` 与 `Junk` 提取 4~8 位数字验证码，填入 `#si-code` 提交登录 | `default` / `failed` |
| `mirasim:skip-authorization-pages` | `mirasim.registration_authorization.skip_authorization_pages` | 登录后向导页面、可选邀请码 | 若出现邀请码页且开启绑定则填 `#si-istep-code` 提交，其余情况点击「跳过/Skip」直至离开登录段 | `default` / `failed` |
| `mirasim:finish-platform-login` | `mirasim.registration_authorization.finish_platform_login` | 浏览器导出的 WebSession Cookie | 提取 `msim_at`/`msim_rt` 落库，校验 `/api/auth/me`，按范围补绑邀请码、发 Onboarding/BYO 信号、建永久令牌、汇总新人礼额度，若需授权则经 `codex2api` 完成 OAuth 环回登录 | `default` / `failed` |
| `mirasim:persist-account` | `mirasim.registration_authorization.persist_account` | 运行态状态与代理绑定 | 按执行范围写入 `mirasimRegistrationStatus`、`mirasimInviteStatus`、`mirasimAuthorizationStatus`、`mirasimInviteCode`、`mirasimInvitedCount` 等侧载字段 | `default` / `failed` |
| `mirasim:complete` | `mirasim.registration_authorization.complete` | 失败标志与资源绑定 | 失败时在注册/授权范围内置侧载 `failed`；释放浏览器、报告/释放代理与账号租约 | `complete`（`resultCode`: `success` / `failure`） |

### B. 协议模式节点 (`registration_new`)
| 节点 ID (`taskType:nodeId`) | Handler | 主要输入 | 输出字段 / 副作用 | 信号与结果码契约 |
| :--- | :--- | :--- | :--- | :--- |
| `mirasim:registration-new-initialize` | `mirasim.registration_new.initialize` | 账号与双状态筛选、代理、邀请上限、`authPlatform` | 占号、初始化协议 WebSession（`controlNodes.initProtocol`），复用并刷新既有 AT/RT 验证登录态，必要时占用邀请人 | `default` / `failed` |
| `mirasim:registration-new-send-email-code` | `mirasim.registration_new.send_email_code` | `state.accountEmail`、`state.loggedIn` | 若未复用登录态，记录发码时间戳并调用 `POST https://auth.mirasim.ai/auth/code` | `default` / `failed` |
| `mirasim:registration-new-verify-email-code` | `mirasim.registration_new.verify_email_code` | 邮箱验证码、发码时间 | 若未复用登录态，读取 6 位数字验证码并调用 `POST /auth/verify` 获取 `refresh_token`，立即写入侧载并标记 `registered` | `default` / `failed` |
| `mirasim:registration-new-reward` | `mirasim.registration_new.reward` | `state.refreshToken`、邀请开关、执行范围 | 刷新/轮换 AT/RT 并落库；按范围执行邀请码补绑、邀请人计数递增、`agent_installed`/`onboarded` 与随机 3~5 轮 `byo_turn`/`turns_day` 信号上报 | `default` / `failed`（已登录注册范围降级警告） |
| `mirasim:registration-new-persist` | `mirasim.registration_new.persist` | `state.accessToken`、`state.refreshToken`、配置开关 | 按范围签发永久访问令牌并落库、读取自身邀请码（`token` 除外），等待 5 秒查询并汇总新人礼 `onboarding` / `BYO` 额度 | `default` / `failed` |
| `mirasim:registration-new-authorize` | `mirasim.registration_new.authorize` | `executionRange`、`authPlatform`、协议 Cookies | 非 `authorization` 范围直接跳过；否则确保站点会话有效，调用 `platformApi.mirasimLogin` (`start`/`finish`) 与 `/api/app-signin/code` 完成授权并将 `mirasimAuthorizationStatus` 设为 `authorized` | `default` / `failed` |
| `mirasim:registration-new-complete` | `mirasim.registration_new.complete` | 失败标志、协议快照与资源绑定 | 若未登录且失败置侧载 `failed`；调用 `controlNodes.finalizeProtocol` 并保存最新协议快照、释放代理与账号占用 | `complete`（`resultCode`: `success` / `failure`，含额度/警告摘要） |
