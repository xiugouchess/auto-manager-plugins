# Oracle 插件

Oracle 插件包含三个工作流：
1. `registration`（注册）：Oracle Cloud（`signup.cloud.oracle.com`）云账号注册的浏览器自动化流程。
2. `launch_instance`（实例开机）：Oracle Cloud 免费实例（AMD `VM.Standard.E2.1.Micro` / ARM `VM.Standard.A1.Flex`）纯 API 自动开机工作流，支持一键填写 OCI `[DEFAULT]` 配置片段、多行明文私钥输入、代理池接入、多区域防并发随机间隔、区域资源（AD / 公网子网 / 镜像）持久化缓存、开机成功后回灌设置与本地记录防重复开机短路跳过及任务重置清理。
3. `registration_diagnostic`（运行诊断）：从 `registration` 复制出的精简诊断流程，只走「初始化 → 打开 Oracle 注册页 → 填写注册身份 → 通过 hCaptcha 并拿到 token」，此时立即成功退出，不执行邮箱验证、资料、支付或提交注册步骤。

> 该诊断模块的 taskType 与 moduleId 都是 `oracle_registration_diagnostic`，独立账号插件 ID 为 `oracle_registration_diagnostic`，避免与 Oracle 注册的 `oracle` 冲突。节点组和模块标签为「运行诊断」。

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

Oracle 插件共注册 22 个工作流内部节点（`registration` 17 个 + `launch_instance` 5 个，见 4.5 节分表），均无 `exported: true` 外部节点。本节列出 `registration` 工作流的 17 个节点：

| 节点 ID (`node.id`) | 处理器 | 依赖能力 | 信号与幂等状态 |
| --- | --- | --- | --- |
| `initialize` | `oracle.registration.initialize` | `account_pool`, `browser`, `proxy`, `web_session` | `default` / `failed`；调用 `clearRuntimeResources()` 清空 13 个运行时状态键（含 9 个注册键与 4 个开机运行键） |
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

- **纯 API 执行（`executionKind: "api"`）**：仅接入代理池（`runtimeRequirements: { proxy: true }`），不接入账号池、不启动浏览器与 WebSession；既支持单次执行配合定时任务，也支持开启「持续重试开机」在单次任务内按间隔轮询直至开机成功（配合 `progressLogProjectionStrategy: "replace_by_slot"` 原地替换进度日志，避免高频定时产生大量任务事件或冲刷开机成功后的日志与 SSH 密钥）。
- **机型、系统与硬盘**：支持 ARM 免费机型（`VM.Standard.A1.Flex`，默认 2C / 12G，参数范围保留 1–4 核与 6–24 GB）与 AMD 免费机型（`VM.Standard.E2.1.Micro`），默认系统镜像为 **Ubuntu 24.04 Minimal**（同时提供 Ubuntu 24.04、Ubuntu 22.04 Minimal、Ubuntu 22.04、Oracle Linux 9/8、Debian 12），引导卷硬盘支持 50–200 GB（默认 50 GB，OCI API 要求引导卷不小于 50 GB）。
- **免费账号额度说明（与插件校验边界区分）**：依据 Oracle 官方 [Always Free Resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) 文档，Always Free 的 A1（`VM.Standard.A1.Flex`）月度免费额度为 **1,500 OCPU 小时** 与 **9,000 GB 小时**，启动卷与块卷合计免费容量为 **200 GB**（实际租户可用额度以 Oracle 官方页面及目标租户控制台为准）。插件自身仅按固定默认值与输入范围做本地校验（ARM 默认 `2` 核 / `12` GB、输入范围 `1–4` 核 / `6–24` GB；引导卷默认 `50` GB、输入范围 `50–200` GB），不读取租户配额，也不收紧参数上限。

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
| 实例配置（`oracle_instance_spec`） | `module.launchRetryUntilSuccess` | 持续重试开机 | `switch` | 默认关闭（单次运行）；开启后单次任务内持续按轮次间隔重试直至开机成功或遇致命错误/手动停止，进度日志按 `oracle-launch-loop` 槽位原地替换 |
| 实例配置（`oracle_instance_spec`） | `module.launchRetryMinSeconds` / `launchRetryMaxSeconds` | 轮次最小 / 最大间隔(秒) | `number` | 仅开启「持续重试开机」时显示；默认 `60`–`120` 秒，范围 `5–86400` 秒（最大需 `>= 最小`；相等即固定间隔，超过 10 分钟自动分段可中断休眠） |
| 资源覆盖（`oracle_instance_advanced`） | `module.launchAvailabilityDomain` / `launchSubnetId` / `launchImageId` | 指定 AD / 子网 / 镜像 | `input` | 留空自动探测并持久化缓存；仅在开机成功后将实际命中的值回灌至对应留空项 |
| 资源覆盖（`oracle_instance_advanced`） | `module.launchSshPublicKey` / `launchSshPrivateKey` | SSH 公钥 / SSH 私钥 | `textarea` (`raw`) | 公钥留空时自动生成 OpenSSH Ed25519 密钥对；仅开机成功后回灌公私钥到此处供随时查看复制 |

### 4.3 防重复开机、防死循环与防刷接口机制

1. **防重复开机（待确认意图持久化 + 只读对账 + 本地成功记录短路跳过 + 任务重置重开）**：
   - 依据 `src/launch.ts` 实际执行次序：每次准备发起 `POST /20160918/instances` 前，先以 `randomHex(16)` 生成无业务含义的唯一标识，将 `opc-retry-token` 请求头与 `freeformTags.autoManagerLaunchIntent` 设为同一标识，并**先单次落盘**待确认记录 `oracle.launch.pendingLaunch`（含来源 `region`/`tenancy`/`compartmentId`、AD、显示名、规格、自动生成时的 SSH 对与 `pendingPatchSources` 字段名列表，不保存 API 私钥/令牌/签名/代理等凭据）。持久化失败直接中断且零 POST。
   - **明确拒绝 vs 未知结果**：仅结构化 OCI 错误（`ociCode` 非空）且 HTTP 为 `400`/`401`/`403`/`404`/`409`/`412`/`429`，或 `500` + `InternalError` + `trim()` 后的 `message` 为 `Out of host capacity` / `Out of host capacity.` 时，才先删除待确认记录（删除失败即中止）后走原有资源刷新冷却、中止本轮或换 AD 延迟逻辑。网络断连、2xx 无有效非空 `id`、无效 JSON、未知 5xx、无结构 4xx（含无结构 429）等未知结果一律保留 `oracle.launch.pendingLaunch` 并立即报错停止，绝不换 AD 或刷缓存。
   - **分阶段恢复、只读对账与宽限期后自动解锁**：下次 `launch-initialize`（或手动进入 `launch-create-instance`）优先检查 `oracle.launch.pendingLaunch`（畸形记录直接报错并保留原状，绝不按缺键新建）。待确认存在时跳过资源探测（经 `launch-acquire-proxy` 重新获取本轮代理），核对当前 `region`/`tenancy`/`compartmentId` 与发起时一致后，分页 `GET /20160918/instances`（检查重复 `opc-next-page` 页码）按同一意图标签匹配唯一实例 ID（禁止按同名匹配）；身份不符、多条、坏页或查询错误均保留未决并停止，绝不重发创建。当全分页干净完成且零条匹配时：若距发起不足 60 秒保护期（含时钟回拨）仍保留未决并报错；若已满 60 秒则自动删除 `oracle.launch.pendingLaunch`（保留 `cachedResources`）并结束本轮对账（本轮零 POST），下次运行自动恢复正常开机尝试。
   - **原子转成功与按组补空**：创建返回 ID 或对账唯一命中后，立即在**一次** `persistentDataUpdate` 中 `set` `oracle.launch.launchedInstance` 并 `delete` `oracle.launch.pendingLaunch`，写入 `pendingPublicIpLookup: true`、`tenancy`/`compartmentId` 与 `pendingPatchSources`（先于任何公网 IP 查询、输出与回灌）。随后按需补查公网 IP（成功后移除附加来源字段），再调用 `runtime.patchModuleSettings({ fillIfEmpty })` 按组条件补空（AD、子网、镜像各一组，自动生成 SSH 公私钥同为一组；手填项排除；全部完成或无待办后清除 `pendingPatchSources`）。仅补配置时无需申请代理；若 `oracle.launch.launchedInstance` 已无待办（含旧版无恢复标记记录），`launch-initialize` 短路跳过并发出 `already_launched` 信号直达 `launch-complete`（手动进 `create` 走 default 边返回 `already_launched`）。
   - 如确需同一任务重新开机，需先在 Oracle 控制台核实远端实例状态，再点击任务「重置」（触发 `resetTaskState` 清理本任务的 `oracle.launch.pendingLaunch`、`oracle.launch.launchedInstance` 与 `oracle.launch.cachedResources`，仅清本地记录，不影响远端实例或其它持久键）或新建任务。
   - 任务间隔离：`PersistentData` 与 `runtime.patchModuleSettings` 均按宿主闭包绑定当前任务 ID，任务 A 的记录或回灌不会写入任务 B。
2. **资源探测缓存与受控重探（指纹缓存 + 单次重探 + 10 分钟冷却）**：
   - 首次运行时，对留空的可用区 AD、公网子网（优先非 private 公网子网）与严格匹配架构及标准/Minimal 变体的最新官方镜像执行一次探测，按配置指纹（`tenancy` / `compartmentId` / `region` / `shape` / `osPreset` / 手动覆盖项）写入 `oracle.launch.cachedResources`。
   - 后续运行只要配置指纹未变，仅在明确的容量拒绝（`500` + `ociCode: "InternalError"` + `trim()` 后 `message` 为 `Out of host capacity` / `Out of host capacity.`）或结构化 `400`/`401`/`403`/`404`/`409`/`412`/`429`（`ociCode` 非空，如 `LimitExceeded` / `QuotaExceeded` / `TooManyRequests`）先删除待确认记录后，才复用指纹缓存而不重新发起远端探测。网络断连、2xx 缺失有效 `id`、无效 JSON、未知 5xx 或无结构 4xx（含无结构 429）等未知结果一律保留 `oracle.launch.pendingLaunch` 并立即报错停止，绝不走缓存后再次创建，下次运行仅做只读对账。
   - 仅当「命中本地缓存」且 `LaunchInstance` 返回 `ociCode` 非空的结构化资源失效类错误（HTTP `404`，或涉及子网/镜像/可用区的 `400` 且排除配额上限错误）并已删除待确认记录时，才触发一次受控重探：
     - **冷却拦截**：若距离上次探测/重探不足 **10 分钟**（`LAUNCH_RESOURCE_REFRESH_COOLDOWN_MS = 600,000ms`），直接报错跳过重探；
     - **新鲜探测失败不二次重探**：若本轮刚新鲜探测出的资源本身就报资源错，记录 `lastRefreshAt` 进入冷却并直接失败；
     - **结果无变化不重发开机**：重探后若 AD / 子网 / 镜像与缓存一致，直接报错停止，不发起重复 `POST /instances`；
     - **当轮至多重试 1 次**：仅当重探结果确实变化时，当轮用新资源立即重试 1 次开机；若仍报资源错直接终止，不在同一轮次内递归重复探测。
3. **4xx / 429 快速熔断**：
   - 当 `POST /20160918/instances` 返回 `ociCode` 非空的结构化 HTTP `400` / `401` / `403` / `404` / `409` / `412` / `429`（如密钥指纹不匹配、权限不足、参数非法、配额超限、触发限流 `TooManyRequests` 等）时，先删除 `oracle.launch.pendingLaunch` 并在当前 AD 即刻中断整轮循环，不再继续尝试其余 AD，也不进入多区域等待；无结构 4xx（含无结构 429）视为未知结果，保留 `pendingLaunch` 并停止以待只读对账。
4. **多区域防并发随机间隔（多 AD 自动识别）**：
   - 仅在已明确的容量拒绝（`500` + `InternalError` + `trim()` 后 `Out of host capacity` / `Out of host capacity.`）并已删除待确认记录时才继续切换下一个 AD；开启 `launchMultiAdDelayEnabled` 后自动识别当前区域是否含多个可用区（`availabilityDomains.length > 1`，如凤凰城 3 个 AD）：仅在相邻 AD 尝试之间（AD-1 → AD-2、AD-2 → AD-3）调用主机 `am.crypto.randomBytes` 随机等待 `[最小, 最大]` 秒后再发起下一次请求。
   - 未知结果（断连、未知 5xx、无结构 4xx）、单 AD 区域（如圣何塞）、手动指定单个 AD、最后一个 AD、提前开机成功或触发结构化 4xx/429 熔断时均不继续换 AD，也不产生多余等待。
5. **持续重试开机与槽位原地替换日志（单任务常驻抢机，零日志膨胀）**：
   - 工作流启用 `progressLogProjectionStrategy: "replace_by_slot"` 与 `progressLogScope: "task_run"`。开启 `launchRetryUntilSuccess` 后：
     - **进度日志原地替换**：循环内每轮尝试、多 AD 间隔、无容量、`429` 限流与只读对账状态统一发往 `runtime.logEvent({ kind: 'progress', slot: 'oracle-launch-loop' })`，在线程与总览视图中原地覆盖同一行，不追加历史也不产生日志膨胀；仅在开机成功时写入永久成功日志、导出实例信息与 SSH 公私钥、回灌设置并直接结束任务，避免高频定时任务将成功日志轮转冲走。
     - **可重试 vs 致命中止**：`500 Out of host capacity` 与结构化 `429 TooManyRequests`（后者立即跳过本轮剩余 AD）清锁后随机休眠 `[最小, 最大]` 秒进入下一轮；未知结果（断连/超时/未知 5xx/2xx 缺 ID）保留 `pendingLaunch` 并至少等待 60 秒后自动只读对账（远端查到唯一实例直接转成功，确认 0 匹配后自动清锁并继续下一轮，列表接口瞬时错误则休眠后重试只读对账）；结构化 `400`/`401`/`403`/`404`/`409`/`412`（非可刷新资源错）、对账异常（多匹配/坏页/来源不符/畸形记录）、持久化失败及手动停止均立即中止循环，不空转刷接口。
     - **分批自循环避免宿主机调用上限**：单次节点执行每完成 50 轮（`LAUNCH_RETRY_BATCH_ROUNDS = 50`）休眠后通过 `retry_later` 信号（`intent: "retry"`, `resetNodeIds: ["launch-create-instance"]`）自循环进入新 JS 虚拟机，累计轮次保存在 `oracle.launch.runtime.attempt_count`，避免长时间运行触及宿主机单次调用上限（`10,000`）。
6. **成功回灌与回灌失败边界（按组条件补空）**：
   - 任何开机失败或库存不足重试期间均不回灌任务设置；仅在 `oracle.launch.launchedInstance` 原子持久化并清除 `oracle.launch.pendingLaunch` 之后，才按 `pendingPatchSources` 通过 `runtime.patchModuleSettings({ fillIfEmpty })` 分组回灌（AD、子网、镜像各一组，自动生成 SSH 公私钥同为一组），初始手填项始终排除，不覆盖后续手改值或已核销后主动清空的字段。
   - 若回灌调用或核销失败，不会撤销已创建的远端实例，也不会回滚已写入的 `oracle.launch.launchedInstance`；`pendingPatchSources` 会保留至下次运行自动续补完成（纯配置补写不重新申请代理、不发远端请求）。

### 4.4 信号流转与统计口径

```
launch-initialize
  ├─ default          -> launch-acquire-proxy -> launch-discover-resources -> launch-create-instance -> launch-complete
  ├─ already_launched -> launch-complete (跳过代理、探测与创建节点，统计码 already_launched)
  └─ failed           -> launch-complete (跳过后续业务节点, failFlow=true, 统计码 failure)

launch-create-instance
  ├─ default     -> launch-complete (开机成功或已开机补查完成)
  ├─ retry_later -> launch-create-instance (持续重试每 50 轮分批自循环重置 JS 虚拟机，保持同槽位替换日志)
  └─ failed      -> launch-complete (跳过剩余业务节点并归还代理租约, failFlow=true, 统计码 failure)

launch-acquire-proxy / launch-discover-resources
  └─ failed           -> launch-complete (跳过剩余业务节点并归还代理租约, failFlow=true, 统计码 failure)

launch-complete
  ├─ default -> 结束流程（success / already_launched / failure）
  └─ failed  -> 结束流程（含代理清理错误, failFlow=true）
```

统计项定义三个结果码：`success`（开机成功）、`already_launched`（已开机跳过）、`failure`（失败）。

### 4.5 节点清单（5 个）

| 节点 ID (`node.id`) | 处理器 | 依赖能力 | 说明 |
| --- | --- | --- | --- |
| `launch-initialize` | `oracle.launch.initialize` | 无 | 优先读取 `oracle.launch.pendingLaunch`（畸形即停，存在则校验同源并进入只读对账）与 `oracle.launch.launchedInstance`（有 IP 待办则校验同源，仅配置待办则本地按组补空，无待办即重导并发 `already_launched` 跳过）；否则校验 OCI 凭据与规格参数 |
| `launch-acquire-proxy` | `oracle.launch.acquire_proxy` | `proxy` | 代理来源非 `none` 时从任务代理池申请本轮代理并记录运行代理 |
| `launch-discover-resources` | `oracle.launch.discover_resources` | `proxy` | 待确认对账或已开机恢复阶段跳过探测；否则优先命中 `oracle.launch.cachedResources` 指纹缓存，未命中时查 AD / 首个公网子网 / 最新兼容镜像并落盘缓存 |
| `launch-create-instance` | `oracle.launch.create_instance` | `proxy` | 优先只读对账未决意图或完成已有成功记录的 IP/配置待办（零 POST）；否则每次 POST 前先落盘 `pendingLaunch` 并携带同值 `opc-retry-token` 与标签，成功或唯一命中后原子替换 `launchedInstance`，再查公网 IP 与按 `fillIfEmpty` 组补空；开启「持续重试开机」时以 `oracle-launch-loop` 槽位原地替换进度日志并按 50 轮分批自循环直至开机成功或遇致命错误/手动停止 |
| `launch-complete` | `oracle.launch.complete` | `proxy` | 上报代理结果、归还租约并清理临时状态；结果顺序优先返回清理错误，其次 `failure`，最后 `already_launched` / `success` |
