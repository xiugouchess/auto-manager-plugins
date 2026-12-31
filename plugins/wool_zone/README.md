# 羊毛专区（`wool_zone`）插件契约说明

羊毛专区（`wool_zone`）插件用于承载各类羊毛/福利类自动化工作流；当前包含 Intern（书生·浦语）账号注册工作流（`intern_registration`），驱动浏览器完成 OpenXLab 账号注册、激活邮件解析与账户激活、SSO 密码登录及阿里云验证码处理、Discovery 平台免费额度领取以及 API Key 创建与侧载落库。

## 1. 设计结构

### 模块与工作流
- **插件标识与展示名**：`manifest.id = "wool_zone"`，`manifest.name = "羊毛专区"`
- **任务类型与模块**：`taskType = "wool_zone"`，`module = "wool_zone"`（展示名：**羊毛专区**）
- **默认工作流**：`intern_registration`（名称与标签：**intern注册**，执行模式：`browser`，支持高并发与 `task_type` 共享作用域）
- **WebSession 持久化模式**：默认并仅支持按账号恢复（`account`）

### 节点清单（共 13 个）
1. `intern-initialize` — 初始化：取号、代理与浏览器
2. `intern-open-register` — 打开 OpenXLab 注册页
3. `intern-register` — 提交邮箱注册
4. `intern-read-activation` — 读取激活邮件
5. `intern-activate` — 激活账号并保存凭据
6. `intern-open-login` — 打开登录页并切到密码登录
7. `intern-fill-login` — 填写账号密码并勾选协议
8. `intern-submit-login` — 提交登录并处理阿里云验证码
9. `intern-extract-jwt` — 提取并校验登录 JWT
10. `intern-claim-grant` — 领取免费额度
11. `intern-create-key` — 创建 API Key
12. `intern-persist-account` — 保存账号侧载数据
13. `intern-complete` — 结束并释放资源

### 信号流转
- **常规流转**：除终止节点外，所有节点输出默认信号 `default` 顺延推进下一节点；任何节点抛出错误时，由统一错误包装器捕获并输出 `failed` 信号（`resultCode = "failure"`），跳过剩余业务节点直接进入收尾节点 `intern-complete` 释放资源并标为流程失败。
- **待激活续跑分支**：当账号侧载字段 `internRegistrationStatus` 为 `pending_activation`（且具备 `internSsoUid`、`internPassword` 与 `internRegistrationRequestedAtUnixMilli`）时，`intern-initialize` 输出 `pending_activation` 信号，跳过 `intern-open-register`、`intern-register` 两个节点并直接进入 `intern-read-activation`（若当前页非 SSO 同源，`intern-activate` 会先打开注册页对齐 origin）。
- **已注册/待登录跳过分支**：当账号侧载字段 `internRegistrationStatus` 为 `pending_login` 或 `registered` 时，`intern-initialize` 输出 `already_registered` 信号，跳过 `intern-open-register`、`intern-register`、`intern-read-activation`、`intern-activate` 四个节点并直接进入 `intern-open-login`。
- **IP 注册配额触顶分支**：当 `intern-register` 节点收到 OpenXLab SSO 业务码 `B0000`（出口 IP 累计配额触顶）时，记录配额阻断状态，输出 `quota_blocked` 信号并携带结果码 `quota_blocked` 跳过剩余业务节点直接进入 `intern-complete` 单独统计（不记为账号 `failed`）。

### 账号侧载字段（`pluginId = "wool_zone"`，`group = "Intern"`）
支持邮箱池：`outlook`、`outlook_alias`、`qq`、`qq_alias`、`google`、`cloudflare`、`icloud`。
- `internRegistrationStatus`（默认显示，`badge`）：`pending`（未注册）、`pending_activation`（待激活）、`pending_login`（待登录）、`registered`（已注册）、`failed`（注册失败）
- `internApiKey`（默认隐藏，`password`）：Discovery 平台创建的明文 API Key
- `internUsername`：OpenXLab 用户名（截取邮箱 `@` 前缀最多 10 个字符）
- `internPassword`（`password`）：随机生成的 12 位高强度登录密码
- `internSsoUid`：OpenXLab SSO 唯一用户 ID
- `internJwt`（`password`）：经服务端校验通过的 `uaa-token` JWT
- `internKeyId`：API Key 标识 ID
- `internKeyIdempotencyKey`（默认隐藏）：创建 API Key 前预落盘的 UUID v4 幂等键，在 `intern-persist-account` 保存成功后清零
- `internRegistrationRequestedAtUnixMilli`（默认隐藏）：注册提交时间戳（毫秒，供 `pending_activation` 续跑校验激活邮件时效）
- `internRegisteredAtUnixMilli`：激活完成时间戳（毫秒）
- `proxySource` / `proxyIdentity`：注册完成时绑定的代理来源与出口标识（用于粘性代理回溯）

---

## 2. 运行与配置

### 任务设置项
- **账号 (`account`)**：支持 `outlook`、`outlook_alias`、`qq`、`qq_alias`、`google`、`cloudflare`、`icloud` 与 `manual`（手动填写）；默认 `outlook`，`emailCodeTimeoutSeconds` 默认 `90` 秒。
- **Intern 状态筛选 (`intern_status_filter`)**：仅非手动、非自动生成模式下显示，包含：
  - `module.statusFilterMode`：`include`（正向，默认） / `exclude`（反向）
  - `module.internRegistrationStatusFilters`：多选侧载注册状态，默认 `["pending", "pending_activation", "pending_login"]`，以便一次任务既注册新号也接续待激活与待登录的账号。
- **代理设置 (`proxy`)**：通用代理配置块；初始化阶段无论任务配置为显式代理、`none` 还是省略，均会携带 `sso.openxlab.org.cn/login`、`discovery.intern-ai.org.cn/token-plan/home` 以及微信登录脚本域名 `res.wx.qq.com` 三个目标调用 `proxy.resolveBrowser` 交由宿主决定（显式代理未获有效绑定时报错；关闭/省略且宿主返回直连时以空代理初始化，不写运行代理绑定）。支持基于 `proxyIdentity` 的粘性恢复。

### 依赖能力与运行约束
- **依赖能力（7 项）**：`accountPool`、`browser`、`controlNodes`、`mail`、`proxy`、`webSession`、`runtime`，以及宿主内置的 `crypto`（RSA PKCS#1 v1.5 密码加密、安全随机数）与 `html`（激活邮件 HTML 链接解析）。
- **并发与统计策略**：`supportsConcurrency: true`；`accountLease` 与 `proxyAllocation` 均为 `task_type` 级共享作用域（代理分配作用域 `wool_zone`）；统计聚合策略为 `result_code`（`success` / `failure` / `quota_blocked`），进度日志按槽位覆盖（`replace_by_slot`）。

---

## 3. 节点与对外调用契约

以下所有节点均通过 `executeNode` 分发执行，运行态状态保存在任务运行键值 `wool_zone.intern_registration.runtime`（及 `wool_zone.runtime.*`），并在异常信息中自动对密码、JWT 与 API Key 进行 `[敏感信息]` 脱敏。

| 节点 ID (`node.id`) | Handler | 主要输入 | 输出字段 / 副作用 | 信号与结果码契约 |
| :--- | :--- | :--- | :--- | :--- |
| `intern-initialize` | `wool_zone.intern_registration.initialize` | `task.config`（账号池、状态筛选、代理、WebSession 模式） | 占号、统一携带校验目标请求宿主解析代理（仅有效绑定写运行态并传给浏览器，直连传空代理，仅显式请求未获绑定时报错）、初始化浏览器控制节点并初始化运行态 | `default`；待激活输出 `pending_activation`；若已注册/待登录输出 `already_registered`；异常返回 `failed` |
| `intern-open-register` | `wool_zone.intern_registration.open_register` | 运行态浏览器节点 | 导航至 `https://sso.openxlab.org.cn/register` 并等待 SSO 同源文档就绪（最多 3 次 × 45 秒重试） | `default` / `failed` |
| `intern-register` | `wool_zone.intern_registration.register` | `state.accountEmail` | 检查用户名可用性、RSA 加密密码提交 `register/byEmail`（429/5xx 最多退避 4 次），写入 `username`、`password`、`ssoUid`、`registrationRequestedAtUnixMilli`；站点明确拒绝则写账号侧载为 `failed` | `default`；遇到 `B0000` 输出信号 `quota_blocked` 与结果码 `quota_blocked`；其余异常返回 `failed` |
| `intern-read-activation` | `wool_zone.intern_registration.read_activation` | `account.emailCodeTimeoutSeconds`、`state.registrationRequestedAtUnixMilli` | 轮询收件箱与垃圾箱，校验发件人包含 `openxlab` 且时间晚于注册提交时间，提取含 `token` 与 `sign` 的 `*.openxlab.org.cn` 激活链接写入 `state.activationUrl` | `default` / `failed` |
| `intern-activate` | `wool_zone.intern_registration.activate` | `state.activationUrl` | 同源请求 `/register/active` 激活账号，写入 `registeredAtUnixMilli` 并立即将 `pending_login` 状态及凭据持久化至账号侧载 | `default` / `failed` |
| `intern-open-login` | `wool_zone.intern_registration.open_login` | 浏览器及恢复会话 | 优先核验既有 SSO/Discovery 登录态；未登录时打开 `/login` 切换至「密码登录」表单 | `default` / `failed` |
| `intern-fill-login` | `wool_zone.intern_registration.fill_login` | `state.accountEmail`、`state.password` | 校验若已登录则跳过，否则填表 `#normal_login_account` / `#normal_login_password` 并勾选协议复选框 | `default` / `failed` |
| `intern-submit-login` | `wool_zone.intern_registration.submit_login` | 表单页与验证码元素 | 点击「登录」，在 30 秒等待窗口内轮询校验服务端用户信息接口并支持最多 3 次拟人点击阿里云验证码（间隔 12 秒），超时失败最多刷新重登 1 次；成功后保存 `state.jwt` 与按账号 WebSession | `default` / `failed` |
| `intern-extract-jwt` | `wool_zone.intern_registration.extract_jwt` | `state.jwt` | 导航至 `discovery.intern-ai.org.cn/token-plan/home`，写入 `uaa-token` Cookie，向 `getUserInfo` 核验邮箱一致后保存跨站 WebSession | `default` / `failed` |
| `intern-claim-grant` | `wool_zone.intern_registration.claim_grant` | `state.jwt` | Bearer 鉴权查询 `free-grant-status`，未领取则调用 `free-grant` 并读取 `credits/balance` | `default` / `failed` |
| `intern-create-key` | `wool_zone.intern_registration.create_key` | `state.jwt` | 携带 UUID v4 `Idempotency-Key` 调用 `tokenplan/v1/keys` 创建 Key，写入 `state.apiKey`、`state.keyId` | `default` / `failed` |
| `intern-persist-account` | `wool_zone.intern_registration.persist_account` | 完整运行态及可选代理绑定 | 将 `internRegistrationStatus = "registered"`、凭据、JWT、API Key、Key ID 及非 `adminDefault` 代理绑定的 `proxySource`/`proxyIdentity` 批量写入 `pluginId = "wool_zone"` 账号侧载（`adminDefault` 时保留账号已有个人代理偏好） | `default` / `failed` |
| `intern-complete` | `wool_zone.intern_registration.complete` | 运行态失败标志、前置节点状态、资源绑定 | 保存并关闭浏览器会话、上报最后成功代理并释放代理租约/任务配额、释放账号占用并清理运行态 | `complete` 搭配 `resultCode`：`success`、`quota_blocked` 或 `failure`；清理失败返回 `failed` |
