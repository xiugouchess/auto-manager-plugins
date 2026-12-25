# Grok / xAI 插件契约说明

Grok / xAI 插件提供三条工作流：`protocol_registration`（注册，混合协议与借用浏览器）、`browser_registration`（注册(浏览器)，纯浏览器模式）与 `turnstile_protocol_token_diagnostic`（Turnstile 协议 Token 诊断），用于完成 xAI 邮箱注册、Cloudflare Turnstile 验证、`.grok.com` SSO 会话获取以及向 `codex2api` / `sub2api` 授权平台提交 OAuth 账号创建。

## 1. 设计结构

### 模块与工作流
- **任务类型与模块**：`taskType = "grok"`，`module = "grok"`
- **工作流列表**：
  1. `protocol_registration`（默认，标签：**注册**，执行模式：`browser`）：协议与 WebSession 初始化后借用浏览器完成注册并回收 `.grok.com` `sso`，再交平台授权并落库。
  2. `browser_registration`（标签：**注册(浏览器)**，执行模式：`browser`）：拆分为细粒度浏览器节点逐步完成注册、授权与落库。
  3. `turnstile_protocol_token_diagnostic`（标签：**Turnstile协议Token诊断**，执行模式：`browser`，不启用 WebSession 持久化）：实时抓取 xAI 注册页 Turnstile `siteKey` 并评测点击方式与通过耗时。

### 节点清单（共 15 个）
- **`protocol_registration`（5 节点）**：`protocol-initialize` → `protocol-complete-registration` → `authorize-platform` → `protocol-persist-registration` → `protocol-complete`
- **`browser_registration`（8 节点）**：`browser-initialize` → `browser-open-signup` → `browser-submit-email` → `browser-verify-email-code` → `browser-submit-profile` → `authorize-platform` → `browser-persist-registration` → `browser-complete`
- **`turnstile_protocol_token_diagnostic`（3 节点，含共享的授权节点外共 15 个唯一节点 ID）**：`turnstile-protocol-diagnostic-initialize` → `turnstile-protocol-diagnostic-run` → `turnstile-protocol-diagnostic-complete`

### 信号流转
- 常规流转采用线性信号流转：正常返回 `default` 进入下一节点；除终止收尾节点外任一节点返回或抛出失败均发出 `failed` 信号（`resultCode = "failure"`），跳过后续所有业务节点直接进入各自收尾节点（`protocol-complete` / `browser-complete` / `turnstile-protocol-diagnostic-complete`）记录状态并释放资源。
- **待授权续跑分支**：当账号侧载字段 `registrationStatus` 为 `pending_authorization` 且具备非空 `sso` 时，`protocol-initialize` 与 `browser-initialize` 恢复 `sso`、`grokPassword` 与 `registrationTime`（若历史侧载缺少则回填当前时间），输出 `pending_authorization` 信号直接跳过注册步骤进入 `authorize-platform`。

### 账号侧载字段（`pluginId = "grok"`）
支持邮箱池：`outlook`、`outlook_alias`、`qq`、`qq_alias`、`cloudflare`、`icloud`、`umgc`。
- `registrationStatus`（默认显示，`badge`）：`pending`（未注册）、`pending_authorization`（待授权，已取得 `sso` 但尚未完成授权平台导入）、`registered`（已注册）、`no_mail`（无法收件，邮箱验证码超时标定）、`failed`（失败）
- `registrationIp`：注册使用的出口 IP 或主机端口
- `registrationCountry`：注册出口代理国家代码
- `registrationIpSource`（枚举映射：`none` / `manual` / `resin` / `nex`）：注册代理来源
- `registrationTime`：注册完成时间戳（本地 `YYYY-MM-DD HH:MM:SS`）
- `sso`（默认隐藏，`password`）：从 `.grok.com` Cookie 提取的有效 `sso` 凭证
- `grokPassword`（默认隐藏，`password`）：随机生成的注册密码（前缀 `Gk1!` + 20 字节 Base64URL 随机串）
- `lastProxySource` / `lastProxyIdentity`：粘性代理回溯字段

---

## 2. 运行与配置

### 任务设置项
- **账号 (`account`)**：支持 `outlook`、`outlook_alias`、`qq`、`qq_alias`、`cloudflare`、`icloud`、`manual`；`emailCodeTimeoutSeconds` 默认 `120` 秒。
- **状态筛选 (`status_filter`)**：仅非手动、非生成模式显示：`module.statusFilterMode`（`include` / `exclude`）与 `module.registrationStatusFilters`（默认 `["pending", "pending_authorization"]`）。
- **代理设置 (`proxy`)**：通用代理配置块；自动携带账号侧载中的 `lastProxyIdentity` 以支持粘性出口恢复。
- **授权平台 (`authorization_platform`)**：`module.authPlatform` 选择 `codex2api` 或 `sub2api`，并配置 `module.authPlatformUrl` 与 `module.authPlatformAdminKey`。插件通过 `am.http.request` 独立调用对应平台。
- **注册等待 (`verification`)**：`module.verificationTimeoutSeconds`（验证等待秒数，默认 `180`，校验范围为 `1..600` 的正整数）。
- **Turnstile 诊断 (`turnstile_diagnostic`)**：`module.turnstileClickMethod`（`dom` / `native` / `human` / `vnc`，默认 `native`）与 `module.turnstileTimeoutSeconds`（20~300 秒，默认 `60`）。

### 依赖能力与运行策略
- **依赖能力**：`accountPool`、`mail`、`browser`、`controlNodes`、`protocol`、`proxy`、`webSession`、`http`、`runtime`。
- **工作流 `runtimeRequirements`**：`protocol_registration` 声明全套 6 项核心运行需求；`browser_registration` 省略 `protocol`；`turnstile_protocol_token_diagnostic` 仅声明 `proxy`、`protocol`、`browser`。
- **并发与统计**：`supportsConcurrency: true`；`accountLease` 与 `proxyAllocation` 均为 `task_type` 级共享作用域；结果按 `result_code` 统计（`success` / `failure`）。

---

## 3. 节点与对外调用契约

运行态共享键：`grok.registration`（保存姓名、随机密码、请求码时间戳、验证码、`sso`、`registrationStatus`、`registrationTime` 与失败信息）。

| 节点 ID (`node.id`) | Handler | 主要输入 | 输出字段 / 副作用 | 信号与结果码契约 |
| :--- | :--- | :--- | :--- | :--- |
| `protocol-initialize` | `grok.protocol_registration.initialize` | 账号、状态筛选、代理、授权平台、WebSession 模式 | 占号、绑定代理、调用 `initBrowserProtocol` 并生成随机英文姓名与 `Gk1!` 密码 | `default` / `failed` |
| `protocol-complete-registration` | `grok.protocol_registration.complete_registration` | 借用浏览器上下文 | 调用 `borrowBrowserForProtocol` 依次执行开页、交邮箱、验码与提交资料，提取 `sso` 后释放临时浏览器 | `default` / `failed` |
| `browser-initialize` | `grok.browser_registration.initialize` | 同 `protocol-initialize` | 占号、绑定代理、调用 `initBrowser` 并初始化随机身份与运行态 | `default` / `failed` |
| `browser-open-signup` | `grok.browser_registration.open_signup` | 浏览器节点 | 打开 `https://accounts.x.ai/sign-up?redirect=grok-com`，勾选必选条款并点击邮箱注册入口 | `default` / `failed` |
| `browser-submit-email` | `grok.browser_registration.submit_email` | 账号邮箱 | 填入邮箱并提交，检测限流报错并最多重试 4 次等待验证码输入框就绪，记录请求码时间戳 | `default` / `failed` |
| `browser-verify-email-code` | `grok.browser_registration.verify_email_code` | 发码时间、`emailCodeTimeoutSeconds` | 监听来自 `noreply@x.ai` 或 `noreply_at_x_ai_*@icloud.com` 的主题 `Grok confirmation code: XXX-XXX` 邮件，超时标为 `no_mail`；成功则 `fillCode` | `default` / `failed` |
| `browser-submit-profile` | `grok.browser_registration.submit_profile` | 验证码、姓名密码、`verificationTimeoutSeconds` | 填写姓名与密码，拟人求解 Turnstile 并提交表单，轮询浏览器 WebSession 提取新 `.grok.com` `sso` | `default` / `failed` |
| `authorize-platform` | `grok.authorization_platform.authorize_sso` | `state.sso`、`module.authPlatform*` | 校验已注册且 `sso` 非空后经插件私有 HTTP 客户端创建 Grok OAuth 账号并取得平台账号 ID | `default` / `failed` |
| `protocol-persist-registration` / `browser-persist-registration` | `grok.protocol_registration.persist_registration` / `grok.browser_registration.persist_registration` | 完整运行态、代理元数据 | 写入 7 项 Grok 侧载字段及 `lastProxySource`/`lastProxyIdentity`，并按模式保存 WebSession | `default` / `failed` |
| `protocol-complete` / `browser-complete` | `grok.protocol_registration.complete` / `grok.browser_registration.complete` | 失败标志与资源绑定 | 失败时回写侧载状态（未收件保留 `no_mail`、已注册保留全部资料、其余置 `failed`）；落库/结束会话并释放浏览器、代理及账号 | `complete`（`resultCode`: `success` / `failure`） |
| `turnstile-protocol-diagnostic-initialize` | `grok.turnstile_diagnostic.initialize` | 诊断方式/超时、代理 | 校验参数并初始化 `temporary` 模式浏览器协议环境 | `default` / `failed` |
| `turnstile-protocol-diagnostic-run` | `grok.turnstile_diagnostic.run` | `turnstileClickMethod`、`turnstileTimeoutSeconds` | 协议抓 HTML 与 `/_next/static/chunks/` 提取实时 `siteKey`，采环境诊断并以 `prepared_widget` 求解 Turnstile，校验 `phase === "token_ready"` 且 token 长度 ≥ 40 | `complete`（`resultCode`: `success` / `failure`，含诊断摘要） |
| `turnstile-protocol-diagnostic-complete` | `grok.turnstile_diagnostic.complete` | 前置诊断状态与资源绑定 | 结束协议会话并释放诊断浏览器及代理资源 | `complete`（`resultCode`: `success` / `failure`） |
