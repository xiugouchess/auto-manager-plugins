# Mirasim 插件契约说明

Mirasim 插件（对齐官方 Mira v0.1.2）提供两条注册与授权工作流：基于浏览器的 `registration_authorization`（注册授权）与基于纯协议请求的 `registration_new`（注册授权(协议)），覆盖账号邮箱验证码登录、Turnstile 人机验证（浏览器模式）、同源设备身份与客户端登录上报（`client-signin`）、邀请码绑定与邀请人数追踪、Onboarding / BYO 新人礼信号上报、永久访问令牌签发、额度流水汇总以及面向 `codex2api` 平台的应用 OAuth 环回授权。

## 1. 设计结构

### 模块与工作流
- **任务类型与模块**：`taskType = "mirasim"`，`module = "mirasim"`（插件版本 `1.0.1`）
- **默认工作流**：`registration_authorization`（标签：**注册授权**，执行模式：`browser`）
- **协议工作流**：`registration_new`（标签：**注册授权(协议)**，执行模式：`protocol`）
- **执行范围（`executionRanges`）**：两条工作流均支持 `full`（仅注册）、`token`（获取令牌）、`own_invite_code`（获取自身邀请码）与 `authorization`（注册授权）。
- **WebSession 持久化模式**：两条工作流均默认且仅支持按账号恢复（`account`）。

### 传输层职责分离与设备身份同源
- **桌面客户端 API（`https://auth.mirasim.ai`、`https://relay.mirasim.ai`）**：统一经 `am.http.request` 发送，仅附带官方桌面客户端头 `User-Agent: mirasim-host/0.1.2 (Linux; x64)` 及接口必需的 `Accept` / `Accept-Language` / `Authorization` / `Content-Type`，支持明文代理 URL 与租户密封代理引用（`am-proxy-ref:`），不发送浏览器 `Origin`、`Referer`、`Sec-Fetch-*` 或 Cookie。
- **网页会话站点接口（`https://mira.pro`）**：`/api/auth/me`、`/api/publish/tokens`、`/signin/app`、`/api/app-signin/code` 继续经 `MirasimProtocolClient`（`am.protocol`）执行，显式区分 `kind: "document"`（页面导航）与 `kind: "api"`（JSON 接口）。
- **设备身份全链路同源**：每个账号使用 `am.crypto.generateKeyPair({ algorithm: "ed25519" })` 与 `am.crypto.hash` 生成独立且持久化的 `{ deviceId, deviceFp, hw }`（存入侧载字段 `mirasimDeviceProfile`），`/auth/verify`、`/auth/client-signin` 与 `/api/invite/signals`（`device = sha256_hex(deviceId)`）全链路共用同一设备身份，跨运行复用不漂移。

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

### 信号流转与落库保护
- 两条工作流均为线性链式流转：正常执行输出 `default` 推进下一节点；除收尾节点外任意业务节点抛出异常或返回失败均发出 `failed` 信号（`resultCode = "failure"`），跳过中间业务节点直接流向对应的收尾节点（`complete` / `registration-new-complete`）完成资源清理、失败状态落库与结果归档。
- **先落库后上报 `client-signin`**：
  - 协议流 `registration-new-verify-email-code` 在 `/auth/verify` 成功后先写运行态并置 `loggedIn = true`，先持久化令牌、`mirasimDeviceProfile` 与（注册范围下的）`registered` 状态，再调 `POST /auth/client-signin`；若首次上报失败，在注册范围记录告警保持 `clientSignedIn = false` 并由 `registration-new-reward` 补调一次，`token` 范围仅记告警推进，`own_invite_code` 范围直接失败终止且不覆盖 `registered`。
  - 浏览器流 `finish-platform-login` 在 `/api/auth/me` 校验通过后先落库令牌、`mirasimDeviceProfile` 与（注册范围下的）`registered` 并置 `loggedIn = true`，再调 `POST /auth/client-signin`；`complete` 仅在 `failed && !loggedIn` 时回写 `mirasimRegistrationStatus = failed`。
- 在协议工作流 `registration_new` 中，当执行范围为 `full` 且 `loggedIn = true` 时，后续额度/邀请/令牌节点的可选异常降级为警告日志并继续计为 `success`（`loggedInWarning`）。

### 账号侧载字段（`pluginId = "mirasim"`，共 11 个插件字段）
支持邮箱池：`outlook`、`outlook_alias`、`qq`、`qq_alias`、`google`、`cloudflare`、`icloud`、`umgc`（其中协议模式 `registration_new` 限制使用前 7 个邮箱池）。
- `mirasimRegistrationStatus`（默认显示，`badge`）：`pending`（未注册）、`registered`（已注册）、`failed`（注册失败）
- `mirasimInviteStatus`（默认显示，`badge`）：`unfilled`（未填写）、`filled`（已填写）
- `mirasimAuthorizationStatus`（默认显示，`badge`）：`unauthorized`（未授权）、`authorized`（已授权）
- `mirasimInvitedCount`（默认显示，`number`）：已成功邀请的人数计数（默认 `"0"`）
- `mirasimRegisteredAtUnixMilli`：注册完成时间戳（毫秒）
- `mirasimAccessToken` / `mirasimRefreshToken`（`password`）：站点访问令牌与可选轮换刷新令牌
- `mirasimTokenUpdatedAtUnixMilli`：令牌最近更新时间戳（毫秒）
- `mirasimInviteCode`：账号自身的邀请码
- `mirasimPermanentAccessToken`（`password`）：`https://mira.pro/api/publish/tokens` 创建的永久访问令牌
- `mirasimDeviceProfile`（隐藏字段）：每账号独立的非敏感设备身份 JSON（`{ deviceId, deviceFp, hw }`）
- （宿主自动追加）`proxySource` / `proxyIdentity`：粘性代理回溯所需的代理来源与出口标识

---

## 2. 运行与配置

### 任务设置项
- **账号 (`account`)**：支持常规邮箱池与 `manual`（`registration_authorization` 可用）；`emailCodeTimeoutSeconds` 默认 `90` 秒；`token` 与 `own_invite_code` 范围仅支持已有账号模式。邮件匹配同时覆盖 `mira.pro` / `mirasim.ai` 发件域与 `Mira` / `Mirasim` 品牌词。
- **状态筛选 (`status_filter`，`registration_new` 专用)**：支持按 `mirasimRegistrationStatus`（`registrationStatusFilters`）与 `mirasimAuthorizationStatus`（`authorizationStatusFilters`）进行多选过滤。
- **平台设置 (`authorization_platform`)**：当执行范围为 `authorization` 时显示并必填 `module.authPlatformUrl` 与 `module.authPlatformAdminKey`。插件通过私有 HTTP 客户端以 `X-Api-Key` 调用 `codex2api`。
- **邀请码设置 (`invite`)**：包含 `module.inviteEnabled`（开关）、`module.inviteLimit`（大于 0 的整数）、`module.inviteCodeFetchEnabled`（读取自身邀请码开关）。开启 `inviteEnabled` 时会从已注册账号池占用一个 `invitedCount < inviteLimit` 的账号作为邀请人并仅在本次新绑定成功时递增计数。
- **永久访问令牌 (`permanent_token`)**：`module.permanentAccessTokenEnabled` 开关；在 `token` 范围下强制创建且在 `own_invite_code` 范围下跳过。
- **代理设置 (`proxy`)**：通用代理配置，支持按 `proxyIdentity` 粘性复用并将在任务结束时上报结果、释放租约。

### 依赖能力与运行要求
- **依赖能力**：`accountPool`、`mail`、`browser`、`controlNodes`、`protocol`、`proxy`、`webSession`、`http`、`runtime`。
- **动态运行需求（`runtimeRequirements`）**：
  - `registration_authorization`：声明 `accountPool`、`mail`、`proxy`、`browser`、`protocol`。
  - `registration_new`：声明 `accountPool`、`mail`、`proxy`、`protocol`。
- **并发与统计**：`supportsConcurrency: true`；`accountLease` 与 `proxyAllocation` 均为 `task_type` 级共享作用域；结果按 `result_code` 统计（`success` / `failure`）。

---

## 3. 节点与对外调用契约

### A. 浏览器模式节点 (`registration_authorization`)
| 节点 ID (`node.id`) | Handler | 主要输入 | 输出字段 / 副作用 | 信号与结果码契约 |
| :--- | :--- | :--- | :--- | :--- |
| `initialize` | `mirasim.registration_authorization.initialize` | 账号筛选配置、代理、邀请上限 | 占号、占邀请人、初始化浏览器控制节点并导航打开 `https://mira.pro/signin?next=%2Faccount` | `default` / `failed` |
| `submit-email` | `mirasim.registration_authorization.submit_email` | `state.accountEmail`、登录页节点 | 完成 Cloudflare Turnstile 验证、填入 `#si-email`、若可见则勾选大陆合规复选框 `[data-signin-consent="box"] input[type="checkbox"]`、记录发码时间并点击发送验证码 | `default` / `failed` |
| `verify-email-code` | `mirasim.registration_authorization.verify_email_code` | `account.emailCodeTimeoutSeconds` | 同时查收 `INBOX` 与 `Junk` 提取 4~8 位数字验证码，填入 `#si-code` 并点击登录/验证邮箱提交 | `default` / `failed` |
| `skip-authorization-pages` | `mirasim.registration_authorization.skip_authorization_pages` | 登录后向导页面、可选邀请码 | 兼容 `mira.pro` 问卷页、plain/follow 邀请码页（含 `\u200b` 零宽空格与折叠输入框展开）及已绑定成功页；开启绑定则填 `#si-istep-code` 提交，否则跳过直至离开登录段 | `default` / `failed` |
| `finish-platform-login` | `mirasim.registration_authorization.finish_platform_login` | 浏览器导出的 WebSession Cookie | 优先从 `mira.pro`（兼容 `mirasim.ai`）提取 `msim_at`/`msim_rt`，校验 `https://mira.pro/api/auth/me` 邮箱一致后先落库令牌/`mirasimDeviceProfile`/（注册范围）`registered` 并置 `loggedIn = true`，再调 `POST /auth/client-signin`；随后经桌面协议探测 `/api/invite/config` 与 `/api/invite/me`，按范围补绑邀请码（完整解析 7 类业务码）、以同源 `deviceHash` 与 `agent: "claude"` 上报 Onboarding/动态轮数 BYO 信号、创建永久令牌、交叉汇总 `/api/invite/me` 与 `/v1/credits/activity?limit=50` 额度与可用余额，若需授权则经 `codex2api` 完成 `/signin/app` + `/api/app-signin/code` 环回登录 | `default` / `failed` |
| `persist-account` | `mirasim.registration_authorization.persist_account` | 运行态状态与代理绑定 | 按执行范围写入 `mirasimRegistrationStatus`、`mirasimInviteStatus`、`mirasimAuthorizationStatus`（`full` 写 `unauthorized`，`authorization` 校验 `gatewayAccountId` 非空后写 `authorized`）、`mirasimInviteCode`、`mirasimInvitedCount` 等侧载字段 | `default` / `failed` |
| `complete` | `mirasim.registration_authorization.complete` | 失败标志、`loggedIn` 与资源绑定 | 仅在 `failed && !loggedIn` 且处于注册/授权范围时回写 `mirasimRegistrationStatus = failed`；释放浏览器、释放代理与账号租约 | `complete`（`resultCode`: `success` / `failure`） |

### B. 协议模式节点 (`registration_new`)
| 节点 ID (`node.id`) | Handler | 主要输入 | 输出字段 / 副作用 | 信号与结果码契约 |
| :--- | :--- | :--- | :--- | :--- |
| `registration-new-initialize` | `mirasim.registration_new.initialize` | 账号与双状态筛选、代理、邀请上限 | 占号、读取或生成 `mirasimDeviceProfile`、初始化 `mira.pro` 协议 WebSession；复用既有 AT 或经桌面 HTTP `/auth/refresh` 刷新后验 `/api/auth/me`（复用成功且为老账号新生成 `deviceProfile` 时立即落库），必要时占用邀请人 | `default` / `failed` |
| `registration-new-send-email-code` | `mirasim.registration_new.send_email_code` | `state.accountEmail`、`state.loggedIn` | 若未复用登录态，记录发码时间戳并经桌面 HTTP 调用 `POST https://auth.mirasim.ai/auth/code`（`{ email, locale }` + `Accept-Language`） | `default` / `failed` |
| `registration-new-verify-email-code` | `mirasim.registration_new.verify_email_code` | 邮箱验证码、发码时间、`deviceProfile` | 若未复用登录态，读取 6 位数字验证码并调用 `POST /auth/verify`（含 `device_id`/`device_fp`/`hw`/`client: "desktop"`/`device_confirm: true`，自动处理 409 `device_confirm_required` -> `/auth/device-confirm` 与 403 `mfa_required` / `device_account_limit`）；兼容可选空 `refresh_token`；先落库令牌/`mirasimDeviceProfile`/`registered` 并置 `loggedIn = true`，再调 `POST /auth/client-signin` | `default` / `failed` |
| `registration-new-reward` | `mirasim.registration_new.reward` | `state.accessToken`、`deviceProfile`、邀请开关、执行范围 | 缺 AT 时经桌面 HTTP 刷新并落库；`token` 范围跳过；按需补调 `POST /auth/client-signin`；先查 `/api/invite/config` 与 `/api/invite/me`，按范围判断 `invitedBy` 或调 `/api/invite/backfill`（7 类业务码）并仅在新绑定时递增邀请人计数，再以同源 `deviceHash` 与 `agent: "claude"` 上报 `agent_installed`/`onboarded` 与满足服务端 `needTurns` 的 `byo_turn`/`turns_day` 信号 | `default` / `failed`（已登录注册范围降级警告） |
| `registration-new-persist` | `mirasim.registration_new.persist` | `state.accessToken`、配置开关 | 仅要求 `accessToken` 非空；按范围经 `https://mira.pro/api/publish/tokens` 签发永久访问令牌并落库、从 `/api/invite/me` 的 `link`/`code` 提取自身邀请码，等待 5 秒同时查询 `/api/invite/me` 与 `/v1/credits/activity?limit=50` 汇总新人礼 `onboarding` / `BYO` 额度与可用余额 | `default` / `failed` |
| `registration-new-authorize` | `mirasim.registration_new.authorize` | `executionRange`、`module.authPlatformUrl`、`module.authPlatformAdminKey`、协议 Cookies | 非 `authorization` 范围直接跳过；否则确保 `mira.pro` 站点会话有效（兼容无 RT 仅用 AT，仅刷新时校验 RT），经 `codex2api` 获取 `/signin/app` 授权地址，解析 `{ challenge, state, loopback, client }` 并调用 `POST https://mira.pro/api/app-signin/code` 完成授权与状态落库 | `default` / `failed` |
| `registration-new-complete` | `mirasim.registration_new.complete` | 失败标志、协议快照与资源绑定 | 若未登录且失败置侧载 `failed`；调用 `controlNodes.finalizeProtocol` 并保存最新协议快照、释放代理与账号占用 | `complete`（`resultCode`: `success` / `failure`，含额度/余额/警告摘要） |
