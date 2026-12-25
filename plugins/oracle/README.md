# Oracle 插件

Oracle 插件包含两个工作流：
1. `registration`（注册）：Oracle Cloud（`signup.cloud.oracle.com`）云账号注册的浏览器自动化流程。
2. `launch_instance`（实例开机）：Oracle Cloud 免费实例（AMD `VM.Standard.E2.1.Micro` / ARM `VM.Standard.A1.Flex`）纯 API 自动开机工作流，支持一键填写 OCI `[DEFAULT]` 配置片段、多行遮罩私钥输入、代理池接入、区域资源（AD / 公网子网 / 镜像）持久化缓存、开机成功后本地记录短路跳过及任务重置清理。

---

## 1. 设计结构

### 1.1 模块与任务类型

| 字段 | 值 |
| --- | --- |
| 模块 ID（`moduleId`） | `oracle` |
| 任务类型 ID（`taskType`） | `oracle` |
| 默认工作流（`defaultWorkflow`） | `registration` |
| 工作流清单 | `registration`（`browser`）、`launch_instance`（`api`） |
| 会话持久化模式（仅 `registration`） | 支持 `task`、`account`，默认 `task` |
| 支持账号池（仅 `registration`，7 个） | `outlook`、`outlook_alias`、`qq`、`qq_alias`、`google`、`cloudflare`、`icloud` |
| 账号侧载字段 | 无 |
| 声明能力（`manifest.capabilities`） | `http`、`browser`、`controlNodes`、`accountPool`、`mail`、`proxy`、`webSession`、`persistentData`、`runtime` |

### 1.2 工作流与 17 个节点清单

`registration` 工作流按以下顺序串联 17 个节点：

1. `initialize`（`oracle.registration.initialize`）：启动阶段校验 17 项注册必填配置（含账单国家为 `Japan` 时必填 `departmentName`、卡类型及有效期格式），占用邮箱账号，按需解析代理并创建浏览器控制节点。
2. `open-signup`（`oracle.registration.open_signup`）：打开 `https://signup.cloud.oracle.com/` 并等待身份输入框就绪。
3. `fill-identity`（`oracle.registration.fill_identity`）：选择 `billingCountry`（支持 205 个国家/地区选项）并填写 `firstName`、`lastName` 与占用邮箱。
4. `solve-captcha`（`oracle.registration.solve_captcha`）：调用 `browser.solveHcaptcha` 完成 hCaptcha 挑战并等待验证邮箱按钮就绪。
5. `send-verification`（`oracle.registration.send_verification`）：记录邮件发送时间戳（用于收件时间戳防旧校验），点击发送并确认页面提示发送成功。
6. `read-verification`（`oracle.registration.read_verification`）：按发送时间、发件人包含 `oracle`、收件人与 `accountId` 校验读取本轮邮件，使用 `am.html.parse` 提取并校验 `https://signup.cloud.oracle.com/?verify_email=...` 链接。
7. `open-verification`（`oracle.registration.open_verification`）：打开验证链接，检测是否存在过期/失效错误，等待账号密码设置表单就绪。
8. `fill-account`（`oracle.registration.fill_account`）：填写英文全名、密码及确认密码、选择个人客户类型（若账单国家为 `Japan` 同步填入部门与职位）。
9. `select-home-region`（`oracle.registration.select_home_region`）：选择主区域（覆盖 41 个 OCI 主区域），勾选确认复选框后进入地址步骤。
10. `fill-address`（`oracle.registration.fill_address`）：填写地址、城市、邮编、追加电话号码，兼容文本输入框或下拉列表模式填写省份并继续。
11. `open-payment`（`oracle.registration.open_payment`）：打开支付方式弹窗并在 `#opayifrm`（来源校验 `https://shop.oracle.com`）中选择信用卡方式。
12. `fill-payment`（`oracle.registration.fill_payment`）：在 `https://secureacceptance.cybersource.com` 帧来源下选择卡种、填卡号/CVN/有效期并提交；提交前持久化 `oracle.payment_submitted="true"` 防止金融验证重复提交。
13. `close-payment`（`oracle.registration.close_payment`）：在 `#opayifrm` 内最长等待 5 分钟识别 12 类支付失败文案或成功关闭按钮，关闭浮窗并写入 `oracle.payment_verified="true"` 后等待免费试用按钮。
14. `submit-registration`（`oracle.registration.submit_registration`）：校验支付已完成且尚未提交试用，勾选协议后持久化 `oracle.trial_submitted="true"` 并点击 `#startMyTrialBtn`。
15. `check-result`（`oracle.registration.check_result`）：检查邮箱验证失败与 ABC 拒注错误（`We're unable to complete your sign up` 等）；若无错误且连续 3 秒稳定停留在无加载/报错阻塞元素的 `*.oracle.com` 页面，发射 `possible_success`。
16. `wait-for-inspection`（`oracle.registration.wait_for_inspection`）：保留现场持续监控页面（每 2 秒轮询一次），直到发现延迟错误或由用户手动停止任务。
17. `complete`（`oracle.registration.complete`）：统一清理现场、保存脱敏清理后的 WebSession、释放浏览器、账号池与代理租约并无条件清空运行时状态键；若同时存在前置失败与清理错误，合并返回主失败原因与清理错误；否则将前置失败汇总为 `failure` 统计结果。

### 1.3 信号流转

```
initialize -> ... -> submit-registration -> check-result
  ├─ 任一前序节点 failed -> complete (跳过后续业务节点, failFlow=true)

check-result
  ├─ possible_success          -> wait-for-inspection
  ├─ email_verification_failed -> complete (failFlow=true, 跳过 wait-for-inspection)
  ├─ registration_rejected     -> complete (failFlow=true, 跳过 wait-for-inspection)
  ├─ default / failed          -> complete (failFlow=true, 跳过 wait-for-inspection)

wait-for-inspection
  ├─ failed -> complete (failFlow=true)
  └─ 人工手动停止

complete
  ├─ default -> 结束流程
  └─ failed  -> 结束流程 (failFlow=true)
```

---

## 2. 运行与配置

### 2.1 任务设置项

| 设置块 | 配置键 | 标签 | 控件类型 | 默认值与说明 |
| --- | --- | --- | --- | --- |
| 账号（`account`） | `account.source` | 账号来源 | `select` | 默认 `outlook`，支持 7 个邮箱池与 `manual` |
| 代理（`proxy`） | `proxy.*` | 代理设置 | 标准代理块 | 默认 `source: "none"`，`rotationInterval: 1` |
| 注册资料（`oracle_identity`） | `module.billingCountry` | 账单国家/地区 | `select` | 默认 `"Japan"`，共 205 项（支持按中文名及 `ISO2 ISO3` 搜索） |
| 注册资料（`oracle_identity`） | `module.firstName` | First Name | `input` | 默认 `""` |
| 注册资料（`oracle_identity`） | `module.lastName` | Last Name | `input` | 默认 `""` |
| 注册资料（`oracle_identity`） | `module.password` | 注册密码 | `secret` | 默认 `""` |
| 注册资料（`oracle_identity`） | `module.homeRegion` | 主区域 | `select` | 默认 `""`，共 41 个 OCI 主区域选项 |
| 注册资料（`oracle_identity`） | `module.departmentName` | 部门名称（日本必填） | `input` | `billingCountry === "Japan"` 时必填 |
| 注册资料（`oracle_identity`） | `module.jobTitle` | 职位（日本，可选） | `input` | 可选 |
| 地址资料（`oracle_address`） | `module.address1` / `city` / `province` / `postalCode` / `phoneNumber` | 地址与电话 | `input` | 均为启动时必填，电话不含国家区号（页面已预选拨号前缀） |
| 支付资料（`oracle_payment`） | `module.cardType` | 卡类型 | `select` | `visa` / `mastercard` / `amex` |
| 支付资料（`oracle_payment`） | `module.cardNumber` / `cardCVN` | 卡号 / CVN | `secret` | 敏感字段，报错消息自动脱敏 |
| 支付资料（`oracle_payment`） | `module.expiryMonth` / `expiryYear` | 有效期月 / 年 | `input` | 月份 `1–12`，年份支持 2 位或 4 位数字并严格唯一匹配页面选项 |

任务保存阶段允许不完整草稿（`validateConfig` 仅要求 `module` 为对象）；完整字段校验在节点 `initialize` 执行。

### 2.2 动态运行时需求与敏感脱敏

- **动态能力声明**：`runtimeRequirements(config)` 基础包含 `accountPool`、`browser`、`hcaptchaSolver`、`mail`、`proxy`；仅当 `webSession.persistenceMode !== "temporary"` 时动态附带 `webSession: true`。
- **错误脱敏**：所有节点错误均经过 `redactOracleSecrets`，把 `password`、`cardNumber`、`cardCVN` 替换为 `[敏感资料]`，将验证完整链接替换为 `[Oracle 验证链接]`、`verify_email` 参数值替换为 `[验证令牌]`。
- **统计口径**：工作流仅定义 `failure` 统计指标（`resultCodes: ["failure"]`），人工停在 `wait-for-inspection` 不产生成功计数。

---

## 3. 节点与对外调用契约

Oracle 插件所有 17 个节点均为工作流内部节点，无 `exported: true` 外部节点：

| 节点 ID (`node.id`) | 处理器 | 依赖能力 | 信号与幂等状态 |
| --- | --- | --- | --- |
| `initialize` | `oracle.registration.initialize` | `account_pool`, `browser`, `proxy`, `web_session` | `default` / `failed`；清空 9 个运行时状态键 |
| `open-signup` | `oracle.registration.open_signup` | `browser` | `default` / `failed` |
| `fill-identity` | `oracle.registration.fill_identity` | `browser` | `default` / `failed` |
| `solve-captcha` | `oracle.registration.solve_captcha` | `browser` | `default` / `failed`；调用 `browser.solveHcaptcha` |
| `send-verification` | `oracle.registration.send_verification` | `browser` | `default` / `failed`；写入 `oracle.verification_requested_at` |
| `read-verification` | `oracle.registration.read_verification` | `mail` | `default` / `failed`；写入 `oracle.verification_url` |
| `open-verification` | `oracle.registration.open_verification` | `browser` | `default` / `failed` |
| `fill-account` | `oracle.registration.fill_account` | `browser` | `default` / `failed` |
| `select-home-region` | `oracle.registration.select_home_region` | `browser` | `default` / `failed` |
| `fill-address` | `oracle.registration.fill_address` | `browser` | `default` / `failed` |
| `open-payment` | `oracle.registration.open_payment` | `browser` | `default` / `failed`；使用 `https://shop.oracle.com` 帧隔离 |
| `fill-payment` | `oracle.registration.fill_payment` | `browser` | `default` / `failed`；幂等标记 `oracle.payment_submitted` |
| `close-payment` | `oracle.registration.close_payment` | `browser` | `default` / `failed`；幂等标记 `oracle.payment_verified` |
| `submit-registration` | `oracle.registration.submit_registration` | `browser` | `default` / `failed`；幂等标记 `oracle.trial_submitted` |
| `check-result` | `oracle.registration.check_result` | `browser` | `possible_success` / `email_verification_failed` / `registration_rejected` / `failed` |
| `wait-for-inspection` | `oracle.registration.wait_for_inspection` | `browser` | 持续保持现场直至故障或人工停止 |
| `complete` | `oracle.registration.complete` | `account_pool`, `browser`, `proxy`, `web_session` | 终态 `complete`（失败时 `resultCode: "failure"`） |

---

## 4. 实例开机工作流（`launch_instance`）

### 4.1 特点与边界

- **纯 API 执行（`executionKind: "api"`）**：仅接入代理池（`runtimeRequirements: { proxy: true }`），不接入账号池、不启动浏览器与 WebSession。
- **一键填写（`quickFillId: "oci_config"`）**：粘贴标准 OCI `[DEFAULT]` INI 配置片段自动识别填充 `user`、`fingerprint`、`tenancy`、`region`（及可选 `compartment_id`），再手动输入无密码 PEM 私钥（多行明文 `textarea` + `splitMode: "raw"`，方便直接粘贴、查看与复制；报错日志中仍自动脱敏）。
- **机型、系统与硬盘**：支持 ARM 免费机型（`VM.Standard.A1.Flex`，默认 2C / 12G，支持 1–4 核与 6–24 GB）与 AMD 免费机型（`VM.Standard.E2.1.Micro`），默认系统镜像为 **Ubuntu 24.04 Minimal**（同时提供 Ubuntu 24.04、Ubuntu 22.04 Minimal、Ubuntu 22.04、Oracle Linux 9/8、Debian 12），引导卷硬盘支持 50–200 GB（默认 50 GB）。
- **多区域防并发（自动识别多 AD 随机间隔）**：提供「多区域防并发」开关（`launchMultiAdDelayEnabled`，默认关闭）及随机最小/最大间隔秒数（`launchMultiAdDelayMinSeconds` / `launchMultiAdDelayMaxSeconds`，默认 3–5 秒，最大 300 秒）。仅当区域实际探测到多个可用区（如凤凰城 3 个 AD）且开关开启时，在相邻可用区尝试之间使用主机真随机等待 `[最小, 最大]` 秒再发下一个 AD 的开机请求；单 AD 区域、最后一个 AD、开机成功或遇到 400/401/403/404 立即终止错误时不产生额外等待。
- **资源探测与持久化缓存（防刷接口）**：留空 AD / 子网 / 镜像时首次运行自动探测首个公网子网、全部 AD 与严格匹配标准/Minimal 变体及架构的最新官方镜像，按配置指纹缓存在任务 `PersistentData`（`oracle.launch.cachedResources`），后续定时重试（含库存不足 `500`、限流 `429`、配额上限 `LimitExceeded`）一直复用缓存，零远端探测；仅当命中本地缓存后发生资源类报错（HTTP `404` 或涉及子网/镜像/可用区的 `400`）时才重新探测一次——若探测结果变化则当轮立即用新资源重试一次开机，若结果未变化或仍在 10 分钟重查冷却期内则直接报错并保留缓存冷却，严防死循环与高频刷接口。
- **仅开机成功回灌设置 + 本地记录短路跳过**：失败或重试期间不改写任务设置；仅在开机成功后，才将原表单留空且自动探测/生成的可用区 AD、子网 OCID、镜像 OCID 与自动生成的 OpenSSH Ed25519 公私钥通过 `runtime.patchModuleSettings` 回灌至当前任务自身设置（`launchSshPrivateKey` 为多行明文 `textarea`，便于随时在任务设置中直接查看与复制），同时写入任务 `PersistentData`（`oracle.launch.launchedInstance`）并经 `exportLine` 导出；后续运行由首节点本地读记录直接发出 `already_launched` 信号跳过代理与远端请求，并同步重导实例摘要与自动生成的 SSH 密钥（防止 20 条运行日志会话轮转后丢失）。点击任务「重置」触发 `resetTaskState` 清理本任务开机记录与资源缓存。

### 4.2 节点清单（5 个）

| 节点 ID (`node.id`) | 处理器 | 依赖能力 | 说明 |
| --- | --- | --- | --- |
| `launch-initialize` | `oracle.launch.initialize` | 无 | 读取本地开机记录（命中即重导实例/SSH 信息并发 `already_launched` 跳至收尾），否则校验 OCI 凭据与规格参数 |
| `launch-acquire-proxy` | `oracle.launch.acquire_proxy` | `proxy` | 代理来源非 `none` 时从任务代理池申请代理并记录运行代理 |
| `launch-discover-resources` | `oracle.launch.discover_resources` | `proxy` | 优先命中 `oracle.launch.cachedResources` 缓存，未命中时查 AD / 首个公网子网 / 最新兼容镜像并落盘缓存（不回灌设置） |
| `launch-create-instance` | `oracle.launch.create_instance` | `proxy` | 按 AD 顺序签发 OCI `LaunchInstance`（留空 SSH 公钥自动生成 Ed25519 密钥对），失败返回 `failed` 且不回灌设置；成功后落盘、按需回灌任务设置并导出 |
| `launch-complete` | `oracle.launch.complete` | `proxy` | 上报代理结果、归还租约、清理临时状态并输出最终统计码（`success` / `already_launched` / `failure`） |
