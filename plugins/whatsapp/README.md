# WhatsApp 插件

WhatsApp 插件通过对接本地或远程 `wa-app` HTTP 服务，与短信接码平台（SMS）及代理服务协同完成 WhatsApp 账号注册探测、验证码请求、OTP 提交与登录态激活验证。

---

## 1. 设计结构

### 1.1 模块与任务类型

| 字段 | 值 |
| --- | --- |
| 模块 ID（`moduleId`） | `whatsapp` |
| 任务类型 ID（`taskType`） | `whatsapp` |
| 默认工作流（`defaultWorkflow`） | `registration` |
| 执行方式（`executionKind`） | `api` |
| 持久化命名空间 | `whatsapp` |
| 账号侧载字段 | 无（账号最终登录态由 `wa-app` 托管） |
| 声明能力（`manifest.capabilities`） | `whatsapp`、`sms`、`proxy`、`runtime` |

### 1.2 工作流与节点清单

`registration` 工作流按固定顺序执行以下 8 个节点：

1. `initialize`（`whatsapp.registration.initialize`）：清空遗留运行态、校验 `wa-app` 健康检查与 Basic Auth、解析并发放任务级代理。
2. `acquire-phone`（`whatsapp.registration.acquire_phone`）：检查 SMS 服务已启用后租用手机号并标准化 E.164 号码信息，记录当前号码到运行上下文。
3. `submit-phone`（`whatsapp.registration.submit_phone`）：调用 `whatsapp.probePhoneSMS` 探测号码可用性；若遇到小于 180 秒的短冷却则睡眠等待后重新探测一次，若号码被封禁、格式不符、无通道或长冷却则上报 SMS 状态并触发重试。
4. `request-sms`（`whatsapp.registration.request_sms`）：调用 `whatsapp.startRegistration` 发送短信验证请求并记录 `wa_account_id` 与 `verification_request_id`。
5. `acquire-code`（`whatsapp.registration.acquire_code`）：调用 `sms.waitCode` 轮询获取短信验证码并更新任务验证码展示。
6. `submit-code`（`whatsapp.registration.submit_code`）：调用 `whatsapp.submitRegistrationOTP` 向 `wa-app` 提交 OTP 完成远端注册。
7. `verify-login`（`whatsapp.registration.verify_login`）：调用 `whatsapp.checkLoginState` 确认客户端登录态激活（默认远端超时 `30s`）。
8. `complete`（`whatsapp.registration.complete`）：根据前序节点及登录验证结果向短信平台上报 `success` 或 `failure`，若成功且启用了代理则记录最后一次出口代理，并清理运行状态。

### 1.3 信号流转

```
initialize
  ├─ default -> acquire-phone
  └─ failed  -> complete (failFlow=true)

acquire-phone
  ├─ default -> submit-phone
  └─ failed  -> complete (failFlow=true)

submit-phone
  ├─ default        -> request-sms
  ├─ phone_rejected -> acquire-phone (intent=retry, 重置 acquire-phone..verify-login)
  └─ failed         -> complete (failFlow=true)

request-sms
  ├─ default        -> acquire-code
  ├─ phone_rejected -> acquire-phone (intent=retry, 重置 acquire-phone..verify-login)
  └─ failed         -> complete (failFlow=true)

acquire-code -> submit-code -> verify-login -> complete
  └─ 任一节点 failed -> complete (failFlow=true)

complete
  ├─ default -> 结束流程
  └─ failed  -> 结束流程 (failFlow=true)
```

### 1.4 跨插件依赖

WhatsApp 插件不依赖其它业务插件，仅依赖宿主提供的 `whatsapp`（对接 `wa-app`）、`sms`、`proxy` 与 `runtime` 基础能力。

---

## 2. 运行与配置

### 2.1 任务设置项

| 设置块 | 配置键 | 标签 | 控件类型 | 默认值与校验规则 |
| --- | --- | --- | --- | --- |
| `wa-app` 服务（`wa_app`） | `module.baseUrl` | 地址 | `input` | 默认 `http://127.0.0.1:8082`；须为无查询参数、无片段、无用户信息的 `http` 或 `https` 地址 |
| `wa-app` 服务（`wa_app`） | `module.basicAuthPassword` | Basic Auth 密码 | `secret` | 默认空字符串；配置后请求 `wa-app` 时携带 Basic Auth 密码 |
| 代理服务（`proxy`） | `proxy.*` | 代理服务 | 标准代理块 | 默认 `source: "none"`；若启用，构造代理 URL 传给 `wa-app` 供其出站访问 |
| 短信服务（`sms`） | `sms.*` | 短信服务 | 标准 SMS 块 | 默认 `enabled: false`、`service: "wa"`、`acquireTimeoutSeconds: 120`；`acquireLimit` / `reuseLimit` / `resendLimit` 均不得为负数 |

内置短信服务代码映射（`smsServiceCodes`）：
- `5sim`: `"whatsapp"`
- `local`、`hero-sms`、`smsbower`、`nexsms`、`nexsms-v2`、`nexsms-premium`: `"wa"`

### 2.2 外部能力要求

- **wa-app**：需提前启动并可在配置的 `baseUrl` 上响应健康检查及注册接口；若配置了代理，代理 URL 支持所有常见代理协议（含将密码中的特殊字符做百分比编码）。
- **SMS**：必须在任务配置中启用短信服务并配置对应平台凭据。

### 2.3 运行统计与状态缓存

- **运行统计（`runStatistics`）**：定义 `success` 与 `failure` 两项指标，按节点返回 `resultCode` 聚合。
- **临时运行状态**：
  - `whatsapp.registration.runtime`：保存手机号目标、`smsLease`、`waAccountId`、`verificationRequestId`、`otp` 与错误摘要，流程结束由 `complete` 清空。
  - `whatsapp.runtime.proxy`：缓存当前运行的代理绑定，成功收尾时写入 `runtime.setLastProxy`。

---

## 3. 节点与对外调用契约

所有 8 个节点均属 `whatsapp` 模块内部工作流节点（未对外导出 `exported: true`），入参直接来源于任务运行时上下文 `req.task` 与运行态缓存 `whatsapp.registration.runtime`：

| 节点 ID | 处理器 | 依赖能力 | 输出信号与结果码 |
| --- | --- | --- | --- |
| `whatsapp:initialize` | `whatsapp.registration.initialize` | `whatsapp`, `proxy` | 成功无信号（`default`）；失败 `failed`（`resultCode: "failure"`） |
| `whatsapp:acquire-phone` | `whatsapp.registration.acquire_phone` | `sms` | 成功无信号；失败 `failed`（解析号码失败自动上报 `sms.reportUsage(..., "failure")`） |
| `whatsapp:submit-phone` | `whatsapp.registration.submit_phone` | `whatsapp`, `sms`, `proxy` | 探测通过无信号；被拒触发 `phone_rejected`（封号/格式错上报 `rejected`，其余上报 `failure`）；异常 `failed` |
| `whatsapp:request-sms` | `whatsapp.registration.request_sms` | `whatsapp`, `sms`, `proxy` | 成功保存 `waAccountId`/`verificationRequestId`；冷却/封号/无通道触发 `phone_rejected`；异常 `failed` |
| `whatsapp:acquire-code` | `whatsapp.registration.acquire_code` | `sms` | 成功写入 `otp` 并更新 `runtime.setPhoneVerification`；空码或超时触发 `failed` |
| `whatsapp:submit-code` | `whatsapp.registration.submit_code` | `whatsapp`, `proxy` | 成功无信号；接口失败触发 `failed` |
| `whatsapp:verify-login` | `whatsapp.registration.verify_login` | `whatsapp`, `proxy` | 登录激活后置 `loginVerified=true`；未激活触发 `failed` |
| `whatsapp:complete` | `whatsapp.registration.complete` | `sms` | 成功结束 `resultCode: "success"`；前序失败或未完成登录态验证则以 `resultCode: "failure"` 收尾并清理状态 |
