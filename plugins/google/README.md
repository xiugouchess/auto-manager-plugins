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
| `antigravity_appeal` | 反重力申诉 | `protocol` | 协议登录态校验后直连 Antigravity 页面申诉并按需提交 Google Forms 申诉表单；`x1XYxc` 资格响应严格对齐官方前端（仅 `state=1` 为未封禁、`state=3` 为家庭管理员封禁、其余正整数状态一律按封禁/受限处理，并在日志记录原始 `state`）。 |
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
- 代理记忆：`proxySource`、`proxyIdentity`（仅记录显式代理；仅当本次执行**真正进入登录流程**——如打开登录交互/填写账号密码/二次验证、MuMu 新增账号或 Gemini 登录新增账号——且任务成功时，才在 `finalizeProxy` 中写回账号粘性代理，复用已有 WebSession 直达已登录时**不更新**账号原有粘性代理；来自管理员默认出网的 `adminDefault` 与 `startup_env` 绑定跳过回写，仍正常释放租约与任务占用；若油管保活开启并发生代理故障热切，按 `keepAliveYouTubeStickyProxyPolicy` 通过 `preserveProxyBinding: true` 显式选择更新为热切后最新 IP `use_latest` 或保留登录初始 IP `keep_initial`）

代理故障处理与业务切换边界：
- 非保活节点（登录、查地区、改语言、改国家、查家庭组、查 GCP、反重力申诉等）不内置隐式故障热切：初始化阶段选好可用代理，任务运行期的通用自动故障热切统一由任务代理设置「网络故障处理（`proxy.networkFaultPolicy`）」在安全边界内控制。
- 确定性业务主动切换（扫码验证页临时切换代理并切回、家庭组按目标区切换代理）与故障转移完全解耦并照常保留；扫码临时代理已升级为可配置次级代理块 `qrProxy`（在开启 `module.qrSwitchHKProxy` 时可见，支持默认 Resin 香港回退 `none`、Resin 高级筛选 `resin`、Resin 手选 `resin_manual`、手动单/多代理 `manual`、Nex 全局已有池 `nex`；受宿主隔离约束暂不支持 `pool` 与次级 `bridgeMode`），全程不污染主任务 `ProxyProvenance` / 故障计数 / 账号粘性 IP，并在 `finally` 中严格恢复原代理（与主仓 D3 `PoolRoute` 恢复协同）及独立释放临时租约。
- 油管保活节点支持独立开关 `keepAliveYouTubeNetworkFaultSwitch`，接入底座统一 `proxy.failover` 原语（明确代理/连接错误直接热切；页面加载超时、`get_state timed out` 等模糊超时必须先经 `probeCurrentFirst: true` 探活，仅证实当前代理确实不通时才切换，探活连通正常则如实报错）。

任务初始化 `resolveProxyForTask` 无条件向宿主透传 `googleProxyValidationTargets()`（包含任务代理为 `none` 或省略的情况），由宿主决定走默认出网策略或返回直连 `{ enabled: false }`；直连时 `executeInitialize` 正常完成且不调用 `runtime.setRunProxy` 或持久化有效绑定。`emulatorProxySpecFromBinding` 在启用时透传封缄引用 `key`（仅宿主解封），且在 `adminDefault` 绑定遇 `mode="none"` 时按 `transparent` 交接同一绑定避免丢弃后重复分配。上述行为由 `test/google_cleanup.test.ts` 与 `test/keep_alive_and_proxy.test.ts` 合成用例覆盖。

工作台任务档案键（`taskWebSessionKey`）只使用运行期 `parentTaskId` 或本机 `task.id` 搭配模块标识交由宿主解析命名空间，不再回退 `syncUid`；站点文档继续保留 `taskSyncUid` 用于跨节点关联与筛选当前 `google` 模块的绑定任务（`findIntakeSiteTask` 不再吞掉任务列表读取错误）。上号站点列表（`safeIntakeSiteView` / `handleIntakeSitesListWithState`）仅在 `webSessionLoad` 返回 `found` 且含真实会话数据时报告 `hasSession: true`（无任务、缺档、仅初始环境均为 `false`，不再凭站点 `READY` 状态推断），加载错误原样向上抛出，列表读取不调用 `Prepare` / `Save`。站点删除（`handleIntakeSitesDelete`）统一在站点锁下读取原始未补齐文档并按 `taskSyncUid`（无该标识时仅核对本模块 `persistentData.intakeSiteId`）调用宿主 `documents.deleteWithTask`（已删除站点仍以 `expected: null` 触发待清日志重放），仅确认删除后清理检查与冷却状态并记录操作日志；站点修改（`handleIntakeSitesSave`）先完成参数校验与下一份文档构造，用户名变更时不再提前删档，而是调用 `documents.replaceAndClearTaskProfile` 同事务替换文档并清除旧任务会话（同名与新增仍走普通保存）。轮询、检查、状态更新与摘要刷新均在持有站点锁后重读最新文档。上述行为由 `test/workbench_ui_logic.test.ts` 合成用例覆盖。

家庭组子号领取与跨节点计划交接：局部读取器 `createFamilyMemberQueue(task)` 在每次节点调用中通过宿主 `runtime.claimRunIndex` 按预检去重后的 `valid` 零基下标领取子号，并执行排除、预检与顺延补位；游标存活于父运行实例级，随运行树完整停止、重开或进程重启自然清零，`hasRemaining` 通过 `peek: true` 只读探测。管理者节点释放原账号后，仅在转入子号加入节点时经 `setFamilyRunPlan` 将最小计划投影（目标数量、管理者标识与区域、按邀请顺序的 `inputIndex`、规范邮箱及已有项稳定 ID，不复制原始输入、凭据或句柄）写入当前执行独立 `runtime.state` 键，并在原有执行级键还原管理者绑定与补位所需运行态快照。

子号加入节点通过 `takeFamilyRunPlan` 消费计划时，先取走并清除计划键，再核对当前管理者绑定与交接字段，取回后清空本次绑定及交接字段，最后按当前输入与稳定 ID 复原选中项（不领取新序号、不二次筛选）；显式空计划正常结束，缺失或损坏计划在浏览器与协议两个消费入口均明确返回失败。`executeComplete` 与 `executeProtocolComplete` 均在释放前调用 `clearFamilyRunPlan` 清理残留计划键，且不提前清除账号绑定。上述行为由 `test/family_queue.test.ts` 合成用例覆盖。

Gemini 支付卡片按执行序号选择：`src/gemini/cards.ts` 通过无状态纯函数 `selectCardForRunIndex(runIndex, cards)` 按当前一基执行序号取模 `(runIndex - 1) % cards.length` 选卡；单项固定返回索引 `0`，空表或多项缺少、无效 `runIndex` 直接报错而不回退首项。单次执行内所选卡片仅存活于当前执行临时状态并在收尾清理，任务停止重开随 `runIndex` 归位自动重置。上述行为由 `test/iteration_selection.test.ts` 合成用例覆盖。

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
  - `retryLoginOnOriginalEmail`、`loginAllowSMS`、`qrSwitchHKProxy`（开启时显示次级代理块 `qrProxy`，默认 `source: "none"` 回退 Resin 香港，可按需配置 `resin` / `resin_manual` / `manual` / `nex`，独立于主任务代理且完成后自动切回与释放租约）、`appealContactDomain`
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
  - `keepAliveYouTubeEnabled`、`keepAliveYouTubeDurationMinutes`、`keepAliveYouTubeAllowSMS`、`keepAliveYouTubeNetworkFaultSwitch`（刷油管节点独立网络故障切换代理开关，仅在代理源可轮换时生效，并与任务代理设置 `proxy.networkFaultPolicy: "auto_switch"` 联动）、`keepAliveYouTubeStickyProxyPolicy`（`use_latest` 默认 / `keep_initial`，在启用刷油管且开启本节点故障切换或任务级 `proxy.networkFaultPolicy` 为 `auto_switch` 时可见）
- **家庭组与 Gemini / Workspace 工作账号**：
  - 家庭组：`familyMemberAccounts`、`familyJoinFailureMode`（`off` / `delete_payments` / `switch_play_country`）、`familyPaymentCard`
  - Gemini：`geminiRoute`、`geminiCards`、`geminiTrialSku`、`geminiExpectAmount`
  - 工作账号：`workAccountDomainMode`（`new` / `existing`）、`workAccountCountry`、`workAccountDomain`、`workAccountUsername`、`workAccountPassword` 及 Whois 地址字段

### 2.2 能力声明与静态资产

- **reCAPTCHA GPU 启动预处理**：`protocol_login` 与 `browser_login` 仅在密码修改模式归一化后为 `auto` / `manual`，或启用了 `twoFactorChangeEnabled` / `twoFactorEnsureEnabled` 时动态声明 `recaptchaSolver`。家庭工作流与反重力申诉不前置 GPU；手动来源账号及 `webSession.persistenceMode: "temporary"` 本身不触发预处理，仍由上述高风险设置决定是否前置 GPU。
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
- **家庭管理（22）**：`family-groups/list`、`family-groups/detail`、`family-groups/create`、`family-groups/update`、`family-groups/delete`、`family-groups/update-group-state`、`family-groups/stage-members`、`family-groups/member-detail`、`family-groups/update-member`、`family-groups/remove-member`、`family-groups/remove-history`、`family-groups/update-member-status`、`family-groups/refresh`、`family-groups/protocol-create`、`family-groups/protocol-invite`、`family-groups/protocol-remove`、`family-groups/confirm-invite`、`family-groups/check-antigravity`、`family-groups/dissolve`、`family-groups/queue-task`、`family-groups/join-settings/get`、`family-groups/join-settings/save`
- **Workspace Teams 管理（9）**：`teams/list`、`teams/create`、`teams/update`、`teams/delete`、`teams/refresh`、`teams/create-users`、`teams/delete-users`、`teams/queue-login`、`teams/resin-subscriptions`
- **上号管理与代理池（14）**：`account-intake/sites/list`、`account-intake/sites/save`、`account-intake/sites/delete`、`account-intake/sites/check`、`account-intake/auto-poll/save`、`account-intake/assignments/list`、`account-intake/assignments/save`、`account-intake/assignments/delete`、`account-intake/pushes/update`、`account-intake/proxies/list`、`account-intake/proxies/save`、`account-intake/proxies/status`、`account-intake/proxies/delete`、`account-intake/run`
- **操作日志（1）**：`operation-logs/list`
