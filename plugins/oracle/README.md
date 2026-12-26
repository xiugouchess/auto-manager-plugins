# Oracle 插件

Oracle 插件包含两个工作流：
1. `registration`（注册）：Oracle Cloud（`signup.cloud.oracle.com`）云账号注册的浏览器自动化流程。
2. `launch_instance`（实例开机）：Oracle Cloud 免费实例（AMD `VM.Standard.E2.1.Micro` / ARM `VM.Standard.A1.Flex`）纯 API 自动开机工作流，支持一键填写 OCI `[DEFAULT]` 配置片段、多行明文私钥输入、代理池接入、多区域防并发随机间隔、区域资源（AD / 公网子网 / 镜像）持久化缓存、开机成功后回灌设置与本地记录防重复开机短路跳过及任务重置清理。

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
- **错误脱敏**：所有节点错误均经过 `redactOracleSecrets`，把注册工作流的 `password`、`cardNumber`、`cardCVN` 以及开机工作流的 `ociPrivateKey`、`launchSshPrivateKey` 替换为 `[敏感资料]`，将验证完整链接替换为 `[Oracle 验证链接]`、`verify_email` 参数值替换为 `[验证令牌]`。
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

### 4.1 免费账号额度与工作流定位

- **纯 API 执行（`executionKind: "api"`）**：仅接入代理池（`runtimeRequirements: { proxy: true }`），不接入账号池、不启动浏览器与 WebSession，适合挂载定时任务（如每 1–2 分钟高频尝试开机）。
- **机型、系统与硬盘**：支持 ARM 免费机型（`VM.Standard.A1.Flex`，默认 2C / 12G，参数范围保留 1–4 核与 6–24 GB）与 AMD 免费机型（`VM.Standard.E2.1.Micro`），默认系统镜像为 **Ubuntu 24.04 Minimal**（同时提供 Ubuntu 24.04、Ubuntu 22.04 Minimal、Ubuntu 22.04、Oracle Linux 9/8、Debian 12），引导卷硬盘支持 50–200 GB（默认 50 GB，OCI API 要求引导卷不小于 50 GB）。
- **免费账号额度说明（仅说明，插件不收紧代码上限）**：当前 Oracle 免费账号的 ARM（`VM.Standard.A1.Flex`）月度免费额度已减半为 **1,500 OCPU 小时**（对应内存免费额度同步砍半，即 9,000 GB 小时；按全月 7×24 小时常开折算相当于 **2 核 / 12 GB**，这也是插件默认配置为 2C / 12G 的原因）；若按上限 4C / 24G 开机虽接口与插件校验允许，但会在半个月内耗尽免费额度。**AMD 免费机型与硬盘总额度不变**，账号总块存储/引导卷免费容量仍为 **200 GB**。

### 4.2 任务设置项

| 设置块 | 配置键 | 标签 | 控件类型 | 默认值与说明 |
| --- | --- | --- | --- | --- |
| 代理设置（`proxy`） | `proxy.*` | 代理设置 | 标准代理块 | 默认 `source: "none"`，`rotationInterval: 1`；支持关闭、手动代理（`http(s)` / `socks5(h)`）、Resin、Nex 等 |
| Oracle API 凭据（`oracle_oci_credentials`） | `quickFill: oci_config` | 一键填写 | 快速填充弹窗 | 粘贴标准 OCI `[DEFAULT]` INI 配置片段自动识别填充 `user`、`fingerprint`、`tenancy`、`region` 及可选 `compartment_id` |
| Oracle API 凭据（`oracle_oci_credentials`） | `module.ociUser` / `ociFingerprint` / `ociTenancy` / `ociRegion` | 用户 / 指纹 / 租户 / 区域 | `input` | 启动校验必填，`ociRegion` 自动转小写（如 `us-sanjose-1`、`us-phoenix-1`） |
| Oracle API 凭据（`oracle_oci_credentials`） | `module.ociPrivateKey` | API 私钥 (PEM) | `textarea` (`raw`) | 无密码保护的 RSA/PKCS#8 PEM 私钥，明文多行便于粘贴查看，报错日志自动脱敏 |
| Oracle API 凭据（`oracle_oci_credentials`） | `module.ociCompartmentId` | 区间 OCID（可选） | `input` | 留空默认使用 `ociTenancy` |
| 实例配置（`oracle_instance_spec`） | `module.launchShapeType` | 免费机型 | `select` | 默认 `arm`（`VM.Standard.A1.Flex`），可选 `amd`（`VM.Standard.E2.1.Micro`） |
| 实例配置（`oracle_instance_spec`） | `module.launchOcpus` / `launchMemoryInGBs` | 核心数 / 内存 GB | `number` | 仅 ARM 显示；默认 `2` 核 / `12` GB，范围 `1–4` 核、`6–24` GB |
| 实例配置（`oracle_instance_spec`） | `module.launchBootVolumeGBs` | 硬盘 GB (50-200) | `number` | 默认 `50` GB，范围 `50–200` GB |
| 实例配置（`oracle_instance_spec`） | `module.launchOsPreset` | 系统镜像 | `select` | 默认 `ubuntu_24_04_minimal`（Ubuntu 24.04 Minimal），另含 Ubuntu 24.04 / 22.04 (Minimal)、Oracle Linux 9/8、Debian 12 |
| 实例配置（`oracle_instance_spec`） | `module.launchDisplayName` | 实例名称（可选） | `input` | 留空自动命名（如 `oracle-arm-2c12g` / `oracle-amd-micro`） |
| 实例配置（`oracle_instance_spec`） | `module.launchMultiAdDelayEnabled` | 多区域防并发 | `switch` | 默认关闭；开启后在多可用区区域尝试相邻 AD 间自动插入随机间隔 |
| 实例配置（`oracle_instance_spec`） | `module.launchMultiAdDelayMinSeconds` / `launchMultiAdDelayMaxSeconds` | 随机最小 / 最大秒数 | `number` | 仅开启「多区域防并发」时显示；默认 `3`–`5` 秒，范围 `0–300` 秒（最大需 `> 0` 且 `>= 最小`） |
| 资源覆盖（`oracle_instance_advanced`） | `module.launchAvailabilityDomain` / `launchSubnetId` / `launchImageId` | 指定 AD / 子网 / 镜像 | `input` | 留空自动探测并持久化缓存；仅在开机成功后将实际命中的值回灌至对应留空项 |
| 资源覆盖（`oracle_instance_advanced`） | `module.launchSshPublicKey` / `launchSshPrivateKey` | SSH 公钥 / SSH 私钥 | `textarea` (`raw`) | 公钥留空时自动生成 OpenSSH Ed25519 密钥对；仅开机成功后回灌公私钥到此处供随时查看复制 |

### 4.3 防重复开机、防死循环与防刷接口机制

1. **防重复开机（本地记录短路跳过 + 任务重置重开）**：
   - 任意一次开机成功后，插件立即将完整实例记录（`launched: true`、`instanceId`、`displayName`、`region`、`availabilityDomain`、`shape`、规格、引导卷大小、`publicIp`、`imageId`/`imageName`、`subnetId`、`sshUsername`、`sshPublicKey`、自动生成时的 `sshPrivateKey` 与 `launchedAt`）持久化到本任务 `PersistentData` 的 `oracle.launch.launchedInstance`。
   - 后续无论是定时任务自动触发还是手动点击运行，首节点 `launch-initialize` 都会优先检查该本地记录：一旦命中，**不申请代理、不发任何 Oracle 远端 API 请求**，直接记录摘要日志并通过 `runtime.exportLine` 重新导出实例与自动生成的 SSH 密钥（防止运行日志 20 次会话轮转后丢失），随后发出 `already_launched` 信号跳过 `launch-acquire-proxy`、`launch-discover-resources`、`launch-create-instance` 直达收尾（统计码 `already_launched`）。
   - 如确需同一任务重新开机，需点击任务「重置」（触发 `resetTaskState` 清理本任务的 `oracle.launch.launchedInstance` 与 `oracle.launch.cachedResources`）或新建任务。
   - 任务间严格隔离：`PersistentData` 与 `runtime.patchModuleSettings` 均按宿主闭包绑定当前任务 ID，任务 A 已开机或回灌设置不会影响任务 B。
2. **防资源探测刷接口与死循环（指纹缓存 + 单次重探 + 10 分钟冷却）**：
   - 首次运行时，对留空的可用区 AD、公网子网（优先非 private 公网子网）与严格匹配架构及标准/Minimal 变体的最新官方镜像执行一次探测，按配置指纹（`tenancy` / `compartmentId` / `region` / `shape` / `osPreset` / 手动覆盖项）写入 `oracle.launch.cachedResources`。
   - 后续高频定时重试期间，只要配置指纹未变，常规开机失败（库存不足 `500 Out of host capacity`、限流 `429`、配额上限 `LimitExceeded` / `QuotaExceeded`、网络波动等）**始终复用本地缓存，零远端探测请求**。
   - 仅当「命中本地缓存」且 `LaunchInstance` 返回资源失效类错误（HTTP `404`，或涉及子网/镜像/可用区的 `400` 且排除配额上限错误）时，才触发一次受控重探：
     - **冷却拦截**：若距离上次探测/重探不足 **10 分钟**（`LAUNCH_RESOURCE_REFRESH_COOLDOWN_MS = 600,000ms`），直接报错跳过重探，防止定时任务每分钟反复刷探测接口；
     - **新鲜探测失败不二次刷**：若本轮刚新鲜探测出的资源本身就报资源错，记录 `lastRefreshAt` 进入冷却并直接失败，不重复探测；
     - **结果无变化不重发开机**：重探后若 AD / 子网 / 镜像与缓存一致，直接报错停止，不发起重复 `POST /instances`；
     - **至多重试 1 次**：仅当重探结果确实变化时，当轮用新资源立即重试 1 次开机；若仍报资源错直接终止，绝不递归死循环。
3. **防认证/参数错误刷爆所有可用区（4xx 快速熔断）**：
   - 当 `POST /20160918/instances` 返回 HTTP `400` / `401` / `403` / `404`（如密钥指纹不匹配、权限不足、参数非法、配额超限等）时，首个 AD 即刻中断整轮循环，不再无意义尝试其余 AD，也不进入多区域等待。
4. **防多区域突发并发（多 AD 自动识别随机间隔）**：
   - 开启 `launchMultiAdDelayEnabled` 后自动识别当前区域是否含多个可用区（`availabilityDomains.length > 1`，如凤凰城 3 个 AD）：仅在相邻 AD 尝试之间（AD-1 → AD-2、AD-2 → AD-3）调用主机 `am.crypto.randomBytes` 真随机等待 `[最小, 最大]` 秒后再发起下一次请求，平摊突发并发。
   - 单 AD 区域（如圣何塞）、手动指定单个 AD、最后一个 AD、提前开机成功或触发 4xx 熔断时均不产生多余等待。
5. **防失败误改写设置（仅开机成功回灌 + 仅填原留空项）**：
   - 任何失败或库存不足重试期间均不回灌任务设置；仅在开机真正成功后，才将原表单留空且由插件自动探测/生成的 AD、子网 OCID、镜像 OCID 以及自动生成的 Ed25519 SSH 公私钥通过 `runtime.patchModuleSettings` 写回当前任务自身设置，不覆盖用户显式填写的字段。

### 4.4 信号流转与统计口径

```
launch-initialize
  ├─ default          -> launch-acquire-proxy -> launch-discover-resources -> launch-create-instance -> launch-complete
  ├─ already_launched -> launch-complete (跳过代理、探测与创建节点，统计码 already_launched)
  └─ failed           -> launch-complete (跳过后续业务节点, failFlow=true, 统计码 failure)

launch-acquire-proxy / launch-discover-resources / launch-create-instance
  └─ failed           -> launch-complete (跳过剩余业务节点并归还代理租约, failFlow=true, 统计码 failure)

launch-complete
  ├─ default -> 结束流程（success / already_launched / failure）
  └─ failed  -> 结束流程（含代理清理错误, failFlow=true）
```

统计项定义三个结果码：`success`（开机成功）、`already_launched`（已开机跳过）、`failure`（失败）。

### 4.5 节点清单（5 个）

| 节点 ID (`node.id`) | 处理器 | 依赖能力 | 说明 |
| --- | --- | --- | --- |
| `launch-initialize` | `oracle.launch.initialize` | 无 | 读取本地开机记录（命中即重导实例/SSH 信息并发 `already_launched` 跳过远端），否则校验 OCI 凭据、规格与多区域防并发参数 |
| `launch-acquire-proxy` | `oracle.launch.acquire_proxy` | `proxy` | 代理来源非 `none` 时从任务代理池申请代理并记录运行代理 |
| `launch-discover-resources` | `oracle.launch.discover_resources` | `proxy` | 优先命中 `oracle.launch.cachedResources` 指纹缓存，未命中时查 AD / 首个公网子网 / 最新兼容镜像并落盘缓存（不回灌设置） |
| `launch-create-instance` | `oracle.launch.create_instance` | `proxy` | 按 AD 顺序签发 OCI `LaunchInstance`（留空 SSH 公钥自动生成 Ed25519 密钥对；支持多 AD 随机防并发间隔、4xx 熔断及缓存资源单次冷却重探）；仅成功后落盘 `launchedInstance`、按需回灌留空设置并导出 |
| `launch-complete` | `oracle.launch.complete` | `proxy` | 上报代理结果、归还租约、清理临时状态并输出最终统计码（`success` / `already_launched` / `failure`） |
