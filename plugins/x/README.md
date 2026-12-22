# X 插件

X 插件提供面向 `x.com` 网页端的自动化邮箱注册工作流，支持账号池侧载状态筛选、单代理 / 轮询代理 / 双代理切换策略、邮箱验证码轮询提取及账号凭据落库。

---

## 1. 设计结构

### 1.1 模块与任务类型

| 字段 | 值 |
| --- | --- |
| 模块 ID（`moduleId`） | `x` |
| 任务类型 ID（`taskType`） | `x` |
| 默认工作流（`defaultWorkflow`） | `registration` |
| 执行方式（`executionKind`） | `browser` |
| 会话持久化模式 | 支持 `account`、`task`，默认 `temporary` |
| 并发与作用域 | `supportsConcurrency: true`；`accountLease: "task_type"`，`proxyAllocation: "task_type"` |
| 声明能力（`manifest.capabilities`） | `browser`、`controlNodes`、`accountPool`、`mail`、`proxy`、`webSession`、`runtime` |

### 1.2 工作流与 12 个节点清单

`registration` 工作流包含以下 12 个节点：

1. `initialize`（`x.registration.initialize`）：按正向/反向与 `registrationStatus` 筛选条件占用邮箱账号，解析首条代理并初始化浏览器控制节点；若账号侧载已为 `registered`，立即发射 `already_registered` 跳过后续步骤。否则生成随机姓名、用户名（`x` + 12 位安全字符）与 18 位避开邮箱前缀的强密码。
2. `open-signup`（`x.registration.open_signup`）：导航至 `https://x.com/` 等待邮箱输入框就绪；支持双代理模式预热后切换主代理或轮询模式打不开时自动冷却并切换下一出口。
3. `submit-email`（`x.registration.submit_email`）：原生逐字输入邮箱并点击 `Continue`，识别跳转后的页面分支并分流；轮询/双代理模式下遇入口无响应或页面报错时冷却切换代理并发射 `probe_retry`。
4. `confirm-email`（`x.registration.confirm_email`）：若进入二次确认邮箱页则重新输入邮箱并提交。
5. `verify-email-code`（`x.registration.verify_email_code`）：从绑定邮箱轮询提取 6–8 位确认码并填入表单，等待自动跳转或补点 `Continue`。
6. `birthday`（`x.registration.birthday`）：选择成年人生日（`1994-03-14`）并提交。
7. `fill-profile`（`x.registration.fill_profile`）：通过原生键盘输入填充生成的显示名、用户名与密码并提交。
8. `privacy-preferences`（`x.registration.privacy_preferences`）：在隐私偏好页点击 `Continue`（若已跳过则直接完成）。
9. `finish-onboarding`（`x.registration.finish_onboarding`）：连续跳过引导提示（`Skip for now` / `Skip` / `Not Now`）直到进入 `x.com/home`。
10. `check-registration`（`x.registration.check_registration`）：确认稳定进入首页；若开启 `workBuddyHandoff`，在保存等待状态后按失败收尾以保留现场及 WebSession 供后续手工接入 WorkBuddy。
11. `persist-account`（`x.registration.persist_account`）：写入账号侧载字段并保存当前运行时 WebSession；若来自已存在账号确认分支（`alreadyRegistered`）则仅写 `registrationStatus=registered`，不覆盖虚假用户名/密码。
12. `complete`（`x.registration.complete`）：统一兜底清理：非人脸风控失败更新账号状态（`failed` 或 `risk_control`）、保存并脱敏清理 WebSession、释放浏览器节点；仅单代理成功时将最后使用代理写回账号 `lastProxyIdentity`；释放代理与账号占用并清空运行状态。

### 1.3 信号流转

- 任一业务节点 `failed` -> 直接跳转到 `complete`（跳过中间业务节点，`failFlow: true`）。
- `initialize`：`already_registered` -> `complete`（跳过所有业务步骤）。
- `submit-email`：
  - `email_confirmation_required` -> `confirm-email`
  - `email_code_required` -> `verify-email-code`（跳过 `confirm-email`）
  - `profile_required` -> `fill-profile`（跳过 `confirm-email`、`verify-email-code`、`birthday`）
  - `already_registered` -> `persist-account`
  - `probe_retry` -> 跳回 `open-signup` 重试
- `confirm-email`：支持 `email_code_required` -> `verify-email-code`、`profile_required` -> `fill-profile`、`already_registered` -> `persist-account`。
- `verify-email-code`：支持 `default` -> `birthday`、`profile_required` -> `fill-profile`。

### 1.4 账号侧载字段与支持账号池

支持账号池（8 个）：`outlook`、`outlook_alias`、`qq`、`qq_alias`、`google`、`cloudflare`、`icloud`、`umgc`。

| 字段键（`key`） | 显示名称 | 默认值 | 默认可见 | 说明 |
| --- | --- | --- | --- | --- |
| `registrationStatus` | 注册状态（`X注册状态`） | `pending` | 是 | `badge`：`pending`（未注册，`muted`）、`registered`（已注册，`success`）、`failed`（注册失败，`danger`）、`risk_control`（风控，`warning`） |
| `username` | 用户名（`X用户名`） | — | 是 | 注册成功的 X 用户名 |
| `password` | 密码（`X密码`） | — | 否 | 控件类型 `password`，存储生成的登录密码 |

此外，在单代理模式注册成功时会将所用出口标识写入 `lastProxyIdentity` 供后续任务复用。

---

## 2. 运行与配置

### 2.1 任务设置项

| 设置块 | 配置键 | 标签 | 控件类型 | 默认值与说明 |
| --- | --- | --- | --- | --- |
| 运行模式（`run_mode`） | `module.runMode` | 运行模式 | `select` | `single`（单代理，默认）、`rotate`（轮询代理）、`dual`（双代理） |
| 运行模式（`run_mode`） | `module.primeClick` | 预热时也点击 | `switch` | 默认 `true`；仅 `runMode === "dual"` 时显示 |
| 运行模式（`run_mode`） | `module.workBuddyHandoff` | 接 WorkBuddy | `switch` | 默认 `false`；开启时注册进入首页后保留账号现场并以待接号失败提示停止本轮 |
| 账号（`account`） | `account.source` | 账号来源 | `select` | 默认 `outlook`，支持 8 个邮箱池与 `manual` |
| 状态筛选（`status_filter`） | `module.statusFilterMode` | 筛选作用 | `select` | `include`（正向，默认）或 `exclude`（反向）；手动或自动生成模式隐藏 |
| 状态筛选（`status_filter`） | `module.registrationStatusFilters` | 注册状态 | `multiSelect` | 默认 `["pending"]`；按 X 侧载 `registrationStatus` 过滤 |
| 主代理（`proxy`） | `proxy.*` | 代理设置 | 标准代理块 | 默认 `source: "none"`，`rotationInterval: 1` |
| 预热代理（`prime_proxy`） | `primeProxy.*` | 预热代理 | 标准代理块 | 独立 scope `primeProxy`，仅双代理模式显示，配置始终归一化保留 |

### 2.2 运行策略与安全处理

1. **三代理模式行为**：
   - `single`：沿用账号上次代理，失败即停止。
   - `rotate`：不沿用旧出口；打开页或入口提交失败时冷却当前出口并切换至多 400 条候选出口之一；一旦进入真实后续分支即锁定当前出口直到完成。
   - `dual`：先取 `primeProxy` 预热（若未配置退化回主代理）；当预热代理打开页或入口阶段受阻且尚未切换过，则冷却预热出口并回退主代理 `proxy` 再试一次。
2. **敏感信息脱敏**：业务节点包装器在落盘与上报异常前自动将运行时 `password` 与 `emailCode` 替换为 `[敏感信息]`。
3. **邮箱验证码检索**：并发查询关键字 `"X"`、`"Twitter"`、`"confirmation"` 与最新未过滤列表，仅采信发件人为 `@x.com` / `@twitter.com` 且时间戳在请求时间前 30 秒及之后的邮件。

---

## 3. 节点与对外调用契约

X 插件全部 12 个节点为 `x` 工作流内部节点（无 `exported: true` 公开节点），统一通过 `req.task` 读取任务配置并经运行时键值 `x.registration` 传递上下文状态：

| 节点 ID | 处理器 | 关键能力 | 结果码 / 主要信号 |
| --- | --- | --- | --- |
| `x:initialize` | `x.registration.initialize` | `account_pool`, `browser`, `proxy`, `web_session` | `already_registered` / `default` / `failed` |
| `x:open-signup` | `x.registration.open_signup` | `browser` | `default` / `failed` |
| `x:submit-email` | `x.registration.submit_email` | `browser` | `email_confirmation_required` / `email_code_required` / `profile_required` / `already_registered` / `probe_retry` / `failed` |
| `x:confirm-email` | `x.registration.confirm_email` | `browser` | `email_code_required` / `profile_required` / `already_registered` / `failed` |
| `x:verify-email-code` | `x.registration.verify_email_code` | `browser`, `mail` | `default`（进生日页）/ `profile_required` / `failed` |
| `x:birthday` | `x.registration.birthday` | `browser` | `default` / `failed` |
| `x:fill-profile` | `x.registration.fill_profile` | `browser` | `default` / `failed` |
| `x:privacy-preferences` | `x.registration.privacy_preferences` | `browser` | `default` / `failed` |
| `x:finish-onboarding` | `x.registration.finish_onboarding` | `browser` | `default` / `failed` |
| `x:check-registration` | `x.registration.check_registration` | `browser` | `default`（`success`）/ `failed`（`failure`） |
| `x:persist-account` | `x.registration.persist_account` | `account_pool`, `browser` | `default` / `failed` |
| `x:complete` | `x.registration.complete` | `account_pool`, `browser`, `proxy`, `web_session` | 终态 `resultCode: "success"` 或 `"failure"` |
