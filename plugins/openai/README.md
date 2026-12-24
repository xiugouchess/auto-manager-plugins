# OpenAI 插件契约说明

OpenAI 插件提供 7 条工作流（`registration_authorization`、`registration_authorization_v2`、`registration_authorization_browser`、`at_operations`、`at_operations_browser`、`deactivated_account_check`、`clean_platform_abnormal_accounts`），以协议模拟或浏览器控制完成 OpenAI / ChatGPT 账号注册、OAuth 授权入库、个人 Access Token（AT）维护、K12/Team/Agent Identity 工作区授权、0 元 Pro 价格探测、支付短链提取、PayPal 订阅开户与绑卡、账号禁用通知扫描及授权平台异常账号清理。

## 1. 设计结构

### 模块与工作流
- **任务类型与模块**：`taskType = "openai"`，`module = "openai"`，默认工作流为 `registration_authorization`。
- **支持并发与汇总策略**：`supportsConcurrency: true`（`clean_platform_abnormal_accounts` 的汇总维度独立）；`accountLease` 与 `proxyAllocation` 均为 `task_type` 级共享作用域；任务运行期汇总 `runSummary` 输出 `bannedCount`（封禁数）与 `rateLimitedCount`（限流数）。

| 工作流 ID | 标签 | 执行模式 | 执行范围 (`executionRanges`) | 节点数 | 生命周期 (`initialize` → `finalize`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `registration_authorization` | 注册授权（默认） | `protocol` | `full`、`oauth_only`、`registration_only`、`registration_pro_price` | 17 | `protocol-initialize` → `protocol-complete` |
| `registration_authorization_v2` | 注册授权(协议V2) | `protocol` | `full`、`oauth_only`、`registration_only`、`registration_pro_price` | 17 | `protocol-initialize` → `protocol-complete` |
| `registration_authorization_browser` | 注册授权(浏览器) | `browser` | `full`、`oauth_only`、`registration_only` | 16 | `browser-initialize` → `browser-complete` |
| `at_operations` | AT操作 | `protocol` | `update_free_refresh_days`、`stripe_link`、`paypal_full`、`full`、`team_authorization`、`identity_authorization`、`short_link` | 31 | `protocol-at-initialize` → `protocol-complete` |
| `at_operations_browser` | AT操作(浏览器) | `browser` | `update_free_refresh_days`、`full`、`team_authorization`、`identity_authorization`、`short_link` | 21 | `browser-at-initialize` → `browser-complete` |
| `deactivated_account_check` | 检查禁用账号 | `api` | — | 3 | `select-deactivated-check-account` → `deactivated-check-complete` |
| `clean_platform_abnormal_accounts` | 清理平台异常账号 | `api` | — | 2 | `clean-platform-abnormal-accounts` → `clean-platform-abnormal-complete` |

### 节点清单与信号流转
插件共注册 77 条唯一节点定义（全部节点 ID 插件内严格唯一），按能力分为七组：
1. **通用与维护节点**：`platform-account-processing`、`target-workspace-platform-account-resolve`、`free-refresh-days`、`prepare-link-proxy`、`select-deactivated-check-account`、`check-access-deactivated-mail`、`deactivated-check-complete`、`clean-platform-abnormal-accounts`、`clean-platform-abnormal-complete`。
2. **协议 V1 注册与授权（17 节点）**：`protocol-initialize` → `protocol-open-registration` → `protocol-submit-registration-email` → `protocol-fill-login-information` → `protocol-fill-registration-information` → `protocol-registration-success` → `protocol-refresh-oauth-url` → `protocol-select-authorization-account` → `protocol-submit-authorization-email` → `protocol-fill-authorization-login-information` → `protocol-fill-authorization-registration-information` → `protocol-phone-verification` → `protocol-confirm-oauth-workspace` → `protocol-platform-callback-verification` → `protocol-pro-price-check` → `platform-account-processing` → `protocol-complete`。
3. **协议 V2 注册（替代前置注册 5 节点）**：`protocol-v2-open-registration`、`protocol-v2-submit-registration-email`、`protocol-v2-fill-login-information`、`protocol-v2-fill-registration-information`、`protocol-v2-registration-success`（引入 ChatGPT 客户端 Bootstrap、Sentinel PoW / `am.sandbox.eval` SDK 与 Session Observer 流水线，后续复用共享授权阶段）。
4. **浏览器注册与授权**：对应以 `browser-` 为前缀的 14 个阶段节点（含 `browser-initialize`、`browser-complete`）及共享的 `platform-account-processing`。
5. **AT 操作（协议 / 浏览器）**：`protocol-at-initialize` / `browser-at-initialize` → `protocol-at-registration-success` / `browser-at-registration-success` → `protocol-prepare-at` / `browser-prepare-at` → `free-refresh-days` → K12（`protocol-k12-join`/`browser-k12-join`、`protocol-k12-session`/`browser-k12-session`、`protocol-k12-authorization`/`browser-k12-authorization`）/ Team（`protocol-team-join`/`browser-team-join`、`protocol-team-session`/`browser-team-session`、`protocol-team-create-codex-token`/`browser-team-create-codex-token`、`protocol-team-authorization`/`browser-team-authorization`）/ Identity（`protocol-identity-authorization`/`browser-identity-authorization`）/ 短链（`prepare-link-proxy`、`extract-short-link`）→ `protocol-complete` / `browser-complete`。
6. **PayPal 订阅与 PayPal 提链（9 节点，`at_operations`）**：`paypal-prepare-link-proxy` → `paypal-generate-stripe-link` → `paypal-extract-link` → `paypal-bootstrap` → `paypal-phone-verification` → `paypal-signup` → `paypal-authorize` → `paypal-return` → `paypal-verify`。
7. **关键信号流转**：
   - `default`：顺序进入下一节点；`failed`：携带错误进入终结收尾节点并释放已占用的控制节点、代理租约与账号租约。
   - 注册路由：`registration_not_required`（直跳注册成功/Pro 检查）、`phone_verification_required`（进入手机验证）、`account_registered`（账号已达注册终态，如已封禁或注册完成跳过中间步骤）、`registration_session_invalid`（会话过期回退重开注册页）。
   - 授权路由：`oauth_session_invalid`（重刷 OAuth URL）、`authorization_email_required` / `authorization_login_required` / `authorization_registration_required`（按落地页跳转对应表单提交节点）、`oauth_workspace_required` / `oauth_workspace_cycle_detected`（多工作区循环或确认）、`platform_callback_pending`（执行平台回调兑换并入库）。
   - AT 操作与 PayPal 路由：`at_ready`（复用到期未失效的侧载 AT 直接进入目标分支）、`at_invalid`（AT 401 时清理 AT 并回退重新登录）、`link_retry`（短链或 PayPal 提链按可重试次数重选候选代理并重试）、`paypal_relogin`（`paypal_full` 下 Checkout 返回 401 时清 AT 回退重登）、`paypal_payment_skipped`（`paypal_full` 未开启支付时完成提链即跳过付款）、`platform_account_state_ready`（`platform-account-processing` 检查已有平台账号后按目标工作区或异常状态分流）、`no_deactivated_check_account`（禁用检测遍历完成转入汇总收尾）。

### 账号侧载字段（`pluginId = "openai"`）
挂载账号池：`outlook`、`outlook_alias`、`qq`、`qq_alias`、`google`、`cloudflare`、`icloud`、`umgc`。字段变更通过 `mergeAccountField` 合并（其中 `joinedWorkspaces` 与 `authorizedWorkspaces` 按 JSON 映射递增合并，空入参清空；其余字段直接覆盖）：
- `registrationStatus`（默认显示，`badge`）：`pending`（未注册）、`registered`（已注册）、`empty_account`（空账号）、`banned`（封禁）、`invalid`（失效）、`rate_limited`（限流）、`missing_ac`（缺失 AC）、`no_mail`（无法收件）
- `authorizationStatus`（`badge`）：`pending`（未授权）、`authorized`（已授权）、`failed`（授权失败）
- `at`：个人空间 Access Token
- `personalWorkspaceId`：个人空间 ChatGPT Account ID
- `boundPhone`：最近一次绑定的手机号码
- `phoneBindingStatus`（`badge`）：`unbound`（未绑定）、`temporary`（临时号码）、`unknown`（未知）
- `freeRefreshDays`（默认显示，`badge`）：`unknown`（未知）、`7d`（7 天）、`30d`（30 天）
- `zeroPricePro`（`badge`）：`unknown`（未知）、`free`（0 元）、`paid`（收费）
- `paymentShortLink`：提取得到的 ChatGPT Checkout 短链 URL
- `registrationIp` / `registrationCountry` / `registrationIpSource` / `registrationTime`：注册出口 IP、国家代码、代理来源（`resin` / `resin_manual` / `manual` / `nex`）与本地注册时间
- `deactivationCheckStatus`（`badge`）：`unchecked`（未检测）、`normal`（正常）、`banned`（封禁）、`failed`（检测失败）
- `joinedWorkspaces` / `authorizedWorkspaces`：已加入工作区与已授权工作区 `{ workspaceId: name }` JSON 映射表（支持 `mergeAccountField` 增量合并）

---

## 2. 运行与配置

### 完整任务设置项
配置归一化经由 `normalizeConfig` 完成，`validateConfig` 在任务创建/启动校验与运行态执行前强制约束必需枚举与依赖字段：
- **基础账号 (`account`)**：支持邮箱池与平台虚拟源（`authorization_platform` 授权平台账号、`k12_unlinked_platform` 未授权至平台账号）；`deactivated_account_check` 强制 `accountSelectionMode = "auto"` 并剔除手工列表；`emailCodeTimeoutSeconds` 默认 `120` 秒。
- **账号状态筛选 (`module.statusFilterMode`, `registrationStatusFilters`, `authorizationStatusFilters`, `phoneBindingStatusFilters`, `freeRefreshDaysFilters`, `deactivationCheckStatusFilters`)**：支持 `include` / `exclude` 模式及多选枚举筛选；`deactivated_account_check` 通过 `resetTaskState` 在未显式过滤 `deactivationCheckStatusFilters` 时自动重置符合条件的已选账号 `deactivationCheckStatus` 字段。
- **登录与工作区策略 (`module.loginMode`, `ssoLoginMethod`, `ssoAuthCode`, `workspaceMode`, `authWorkspace`, `workspaceOnError`, `targetWorkspaceId`, `k12CompareAccountPools`)**：
  - `loginMode`：`email`（邮箱 OTP/密码）或 `sso`（支持 `password` 与 `auth_code`，`registration_only` 与 `registration_pro_price` 范围禁止 `sso`）；
  - `workspaceMode`：`direct_confirm` / `personal` / `all` / `specified`，配合 `workspaceOnError`（`direct_confirm` / `none`）。
- **代理与提链分域代理 (`proxy`, `linkProxy`, `shortLinkPaymentProxy`, `module.proxyMode`, `module.linkCountry`, `module.linkAttemptCount`)**：
  - 主代理 `proxy` 服务于注册、授权与常规 AT 操作（记录粘性 `proxySource` / `proxyIdentity`）；
  - `linkProxy` / `shortLinkPaymentProxy` 服务于短链与 PayPal 提链（`proxyMode` 支持 `fixed` 固定首个候选与 `rotate` 按尝试次数轮换候选；`linkAttemptCount` 须为非负整数，`0` 表示不限制，默认按工作流配置归一化）。
- **授权平台 (`authPlatform`)**：支持 `codex2api` 与 `sub2api`，需提供 `url`、`adminKey`、平台筛选规则（`accountFilterMode`、`accountStatusFilters`：`abnormal` / `at_only`、`accountGroupIds`）以及生命周期动作（`authSuccessActions`、`authSuccessGroupIds`、`bannedActions`、`bannedGroupIds`，含 `disable` / `move_group` / `clean_abnormal`；选择 `move_group` 时对应分组 ID 列表非空）。
- **PayPal 开户与卡信息 (`module.payPalPaymentEnabled`, `cardNumber`, `cardExpiration`, `cardSecurityCode`, `cardType`, `captchaApiUrl`, `captchaApiKey`)**：`at_operations` 执行范围为 `paypal_full` 且开启 `payPalPaymentEnabled` 时触发完整手机号验证、PayPal 开户、绑卡与 Billing Agreement 回跳验证。
- **短信与运行时环境**：手机号验证及 PayPal 手机 OTP 依赖系统 SMS 能力（`sms`）；本地通过 `am.totp.generate` 处理 TOTP 密钥；远程 Sentinel JS 与 Session Observer 通过 `am.sandbox.eval` 在隔离沙箱中求值；时区偏移与命名通过 `am.runtime.now({ timezone })` 查询。

### 依赖能力 (`manifest.json`)
声明能力：`http`、`protocol`、`proxy`、`browser`、`controlNodes`、`accountPool`、`mail`、`sms`、`totp`、`webSession`、`platformApi`、`runtime`、`state`（默认开放的 `crypto`、`compress`、`blob`、`html`、`domain`、`sandbox` 由运行时直接提供）。所有工作流 `runtimeRequirements` 均不主动声明 `webSession: true`，WebSession 持久化由核心按配置统一托管；`at_operations` / `at_operations_browser` 通过动态 `runtimeRequirements` 钩子按 `executionRange` 精准声明 `platformAccount`、`sms` 与 `protocol`。

### 并发与单节点调试
- 所有工作流均为并发安全（共享 `task_type` 租约作用域，协议会话与运行态通过 `am.runtime.stateGet` / `am.runtime.stateSet` 按 worker 隔离持久化）。
- 使用 `executeNode(req)` 进行单节点调试时，按目标节点的 `runtime` 状态键（如 `openai.runtime.account_binding`、`openai.chatgpt.session`、`openai.personal_access_token`、`openai.paypal.*`、`openai.protocol.<role>`）预置运行态即可独立触发对应 handler 并核验返回的 `NodeOutcome`（`status`、`signal`、`data`、`resultMessage`）。

---

## 3. 节点与对外调用契约

插件通过 `globalThis.plugin.executeNode({ handler, task, nodeId })` 分发节点执行；非导出节点仅通过本地 `node.id` 与 `handler` 绑定（不生成全局 `publicId`）。

### 核心生命周期与维护节点
| 节点 ID (`node.id`) | Handler | 主要输入 | 输出字段 / 副作用 | 信号契约 |
| :--- | :--- | :--- | :--- | :--- |
| `protocol-initialize` / `browser-initialize` | `openai.registration_authorization.protocol.initialize` / `openai.registration_authorization.browser.initialize` | `task.account`、`proxy`、`webSession`、`module.loginMode` | 占号并写运行账号；绑定代理；初始化协议客户端或浏览器控制节点并尝试恢复 WebSession；写 `account_binding` 与 `proxy_binding` | `default` / `failed` |
| `protocol-at-initialize` / `browser-at-initialize` | `openai.at_operations.protocol.initialize` / `openai.at_operations.browser.initialize` | 同上及 `module.linkAttemptCount`、`linkProxy` | 同上；若侧载 AT 匹配 `personalWorkspaceId` 则写入 `openai.personal_access_token`；在 PayPal 范围下复用侧载 AT 跳过登录 | `at_ready` / `default` / `account_registered` / `failed` |
| `protocol-complete` / `browser-complete` | `openai.registration_authorization.*.complete` | 运行态绑定与最终状态 | 关闭并保存协议/浏览器 WebSession；记录粘性代理、汇总计数（`banned` / `rate_limited`）；释放控制节点、代理租约（含提链代理）与账号租约 | `complete`（`resultCode`: `success` / `failure`） |
| `platform-account-processing` | `openai.registration_authorization.platform_account_processing` | 账号邮箱、`authPlatform`、`targetWorkspaceId` | 查询授权平台账号并按状态/工作区决定是否需要注册授权或直接就绪 | `default` / `platform_account_state_ready` / `failed` |
| `target-workspace-platform-account-resolve` | `openai.at_operations.target_workspace_platform_account_resolve` | `authPlatform`、`targetWorkspaceId`、账号邮箱 | 校验平台中唯一匹配该邮箱与目标工作区 ID 的账号并写 `openai.platform.account_id` | `default` / `failed` |
| `select-deactivated-check-account` | `openai.deactivated_account_check.select_account` | 账号池、状态/侧载筛选 | 跳过并发占用的 `in use` 候选并占有下一个未检测账号 | `default` / `no_deactivated_check_account` / `failed` |
| `check-access-deactivated-mail` | `openai.deactivated_account_check.check_access_deactivated_mail` | 已占账号、邮件查询窗口（近 50 封） | 检索主题 `OpenAI - Access Deactivated`；命中则标为 `banned` 否则标为 `normal` | `default` / `failed` |
| `deactivated-check-complete` | `openai.deactivated_account_check.complete` | 全池检测状态 | 输出正常/封禁/失败数量汇总并释放任务资源 | `complete`（`resultCode`: `success` / `failure`） |
| `clean-platform-abnormal-accounts` | `openai.clean_platform_abnormal_accounts.clean` | `authPlatform`、`accountGroupIds`、本地所有邮箱池 | 找出平台 `error`/`unauthorized` 且本地 `registrationStatus=banned` 的邮箱并从平台删除对应账号 | `default` / `failed` |
| `clean-platform-abnormal-complete` | `openai.clean_platform_abnormal_accounts.complete` | — | 结束异常账号清理流程 | `complete`（`resultCode`: `success` / `failure`） |

### 注册、授权与 AT 业务节点
| 节点 ID (`node.id`) | Handler 前缀 | 主要输入 | 输出字段 / 副作用 | 信号契约 |
| :--- | :--- | :--- | :--- | :--- |
| `protocol-open-registration` / `protocol-v2-open-registration` / `browser-open-registration` | `openai.registration_authorization.{protocol,protocol_v2,browser}.open_registration` | 客户端实例、`executionRange` | 访问 ChatGPT 首页与注册授权入口；V2 额外解析客户端版本号与匿名价格配置 | `default` / `registration_not_required` / `account_registered` / `registration_session_invalid` / `failed` |
| `*-submit-registration-email` | `*.submit_email` | `account.email` | 提交邮箱创建或继续注册会话，记录邮件发码起始时间 `emailCodeRequestedAtUnixMs` | `default` / `account_registered` / `registration_session_invalid` / `failed` |
| `*-fill-login-information` | `*.fill_login_information` | `account`、邮箱 OTP、`module.sso*` | 自动识别密码/OTP/SSO/重开页并提交验证；OTP 超时标记 `no_mail` | `default` / `account_registered` / `phone_verification_required` / `registration_session_invalid` / `failed` |
| `*-fill-registration-information` | `*.fill_registration_information` | 随机姓名与生日档案 | 提交注册 Profile（含 V2 Sentinel / PoW 校验头），捕获注册回调 URL | `default` / `account_registered` / `phone_verification_required` / `registration_session_invalid` / `failed` |
| `protocol-phone-verification` / `browser-phone-verification` | `*.phone_verification` | SMS 租约与验证码 | 请求并提交手机验证码；支持按错误码重发或自动换号并上报 SMS 结果，更新 `boundPhone` / `phoneBindingStatus` | `default` / `account_registered` / `oauth_session_invalid` / `registration_session_invalid` / `failed` |
| `*-registration-success` | `*.registration_success` | 注册回调 / ChatGPT Session | 完成注册回调登录、提取 `chatgpt.session` 与 `personalWorkspaceId` / `at`、补全 Free 刷新天数并将 `registrationStatus` 置为 `registered` | `default` / `phone_verification_required` / `registration_session_invalid` / `failed` |
| `protocol-pro-price-check` | `openai.registration_authorization.protocol.pro_price_check` | 个人 AT、注册国家代码 | 查询 `chatgptprolite` 创建/更新/税费响应以精准判定 `zeroPricePro`（`free` / `paid`） | `default`（`resultCode`: `success` / `failure`） |
| `*-refresh-oauth-url` | `*.refresh_oauth_url` | `authPlatform` | 调用 `platformApi.generateOAuthAuthURL` 生成并打开 OAuth 地址，路由首屏状态 | `default` / `authorization_email_required` / `authorization_login_required` / `authorization_registration_required` / `oauth_workspace_required` / `platform_callback_pending` / `oauth_session_invalid` / `failed` |
| `*-select-authorization-account` / `*-submit-authorization-email` / `*-fill-authorization-login-information` / `*-fill-authorization-registration-information` | `*.{select_authorization_account,submit_authorization_email,fill_authorization_login_information,fill_authorization_registration_information}` | 邮箱、密码/OTP/SSO、工作区上下文 | 完成授权登录与信息补齐；在页面跳转到回调时触发 `platform_callback_pending` | 同上授权路由信号集合 |
| `*-confirm-oauth-workspace` | `*.confirm_oauth_workspace` | `workspaceMode`、`authWorkspace`、`workspaceOnError` | 解析可选工作区并在需要时循环选择（`all` 模式）或按指定规则确认工作区 | `platform_callback_pending` / `oauth_workspace_cycle_detected` / `phone_verification_required` / `oauth_session_invalid` / `failed` |
| `*-platform-callback-verification` | `*.platform_callback_verification` | `callbackUrl`、`expectedState`、`workspaceMode` | 调用 `platformApi.exchangeOAuthCallback` 入库并记录 `authorized` 或 `authorizedWorkspaces` | `default` / `oauth_workspace_required` / `oauth_session_invalid` / `failed` |
| `*-prepare-at` | `*.prepare_at` | ChatGPT Session | 校验并提取个人空间 AT 写入 `at` 与 `personalWorkspaceId` | `default` / `phone_verification_required` / `failed` |
| `free-refresh-days` | `openai.at_operations.free_refresh_days` | 个人 AT、代理、`personalWorkspaceId` | 请求 `/backend-api/wham/usage` 按窗口 `reset_after_seconds` 更新 `7d` / `30d`；401 时清 AT 触发重登 | `default` / `at_invalid` / `failed` |
| `*-k12-join` / `*-k12-session` / `*-k12-authorization` | `*.{k12_join,k12_session,k12_authorization}` | 邀请 / `targetWorkspaceId`、`authPlatform` | 加入工作区、获取目标空间 Session 并向平台导入；记录 `joinedWorkspaces` 与 `authorizedWorkspaces` | `default` / `at_invalid` / `failed` |
| `*-team-join` / `*-team-session` / `*-team-create-codex-token` / `*-team-authorization` | `*.{team_join,team_session,team_create_codex_token,team_authorization}` | 目标 Team 工作区、`authPlatform` | 加入 Team、提取 Session、创建 Codex PAT 并导入授权平台 | `default` / `at_invalid` / `failed` |
| `*-identity-authorization` | `*.identity_authorization` | 个人 AT、`am.crypto.generateKeyPair({ algorithm: 'ed25519' })`、`authPlatform` | 生成 Ed25519 密钥对并在 ChatGPT 注册 Agent Identity 后同步至授权平台 | `default` / `at_invalid` / `failed` |
| `prepare-link-proxy` / `extract-short-link` | `openai.at_operations.{prepare_link_proxy,extract_short_link}` | 个人 AT、`linkCountry`、`linkProxy` | 提取 Stripe Checkout 短链写回 `paymentShortLink`；`dataFields`: `url`, `checkoutSessionId` | `default` / `link_retry` / `at_invalid` / `failed` |

### PayPal 专用节点契约 (`paypal-*`)
| 节点 ID (`node.id`) | Handler | 输出 `dataFields` | 核心职责与信号契约 |
| :--- | :--- | :--- | :--- |
| `paypal-prepare-link-proxy` | `openai.at_operations.paypal.prepare_link_proxy` | — | 按 `proxyMode`（`fixed` / `rotate`）准备或轮换 `linkProxy` 节点；`default` / `failed` |
| `paypal-generate-stripe-link` | `openai.at_operations.paypal.generate_stripe_link` | `url` (`Stripe 长链`), `checkoutSessionId` | 创建 Stripe Checkout 会话与长链并存 `openai.paypal.stripe_link`；401 触发 `paypal_relogin`，失败按次数触发 `link_retry` |
| `paypal-extract-link` | `openai.at_operations.paypal.extract_link` | `url` (`PP 链接`), `checkoutSessionId` | 在 Stripe 初始化并提取 PayPal BA `approveUrl`；`paypal_full` 关闭 `payPalPaymentEnabled` 时发 `paypal_payment_skipped` |
| `paypal-bootstrap` | `openai.at_operations.paypal.bootstrap` | `signupUrl` (`PayPal 开户地址`), `ecToken` | 打开 PayPal BA/开户页提取 `EC-*` token 与条款 `contentIdentifier`；遇挑战自动经 `solvePayPalChallenge` 提交 |
| `paypal-phone-verification` | `openai.at_operations.paypal.phone_verification` | — | 申请 SMS 手机号并调用 PayPal GraphQL 发送及确认 OTP，生成并保存开户档案 `openai.paypal.profile`；`default` / `failed` |
| `paypal-signup` | `openai.at_operations.paypal.signup` | — | `warmPayPalSignup` 后调用 `signupPayPal` 创建 PayPal 账户并可选绑卡，写入 `euat` 与 `userId` |
| `paypal-authorize` | `openai.at_operations.paypal.authorize` | — | 完成 `/checkoutweb/drop`、Hermes 与 `authorize` GraphQL 批准 Billing Agreement，得到 `returnUrl` |
| `paypal-return` | `openai.at_operations.paypal.return` | — | 跟随 `returnUrl` 回跳完成 Stripe 与 PayPal 协议关联确认 |
| `paypal-verify` | `openai.at_operations.paypal.verify` | — | 轮询 Stripe Checkout 终态并查询 ChatGPT 订阅计划激活状态；`default` / `failed` |
