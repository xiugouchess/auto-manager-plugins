# 常见错误与故障排查

本指南归纳插件开发与实跑阶段的高频根因、宿主机错误码含义及标准修复方案。

## 1. 首跳导航瞬态网络/代理/TLS 故障

**典型症状**：
- `browser.openURL` 报 `NS_ERROR_NET_RESET`、`ERR_HTTP2_PROTOCOL_ERROR`、`ERR_CONNECTION_RESET`、`PROXY_CONNECTION_REFUSED` 或协议请求 TLS 握手失败。
- 常见于全新节点刚绑定代理的首次外网连接、低质量动态住宅节点切换瞬间或冷门 HTTP/2 边缘节点。

**根因与排查处理**：
1. **代理可用性与租约核查**：先从 `req.task` 提取 `task = req.task as { id?: string; config?: { proxy?: Record<string, unknown> } } | undefined`（`taskId = task?.id ?? ''`），确认已通过 `am.proxy.resolveBrowser({ request: { taskId, workerId: req.workerId, ...(task?.config?.proxy ?? {}) } })` 获取有效的 `ProxyBinding`；向 `am.http.request` 传 `proxy` 时必须传有效代理字符串（proxy URL 或绑定代理引用串），否则会触发 `INVALID_PROXY_REF`。
2. **有界首跳重连与出口冷却**：对浏览器首跳导航或协议初始请求遇到明确的瞬态网络重置码时，允许在节点内做有限次退避重试（例如 `am.runtime.sleep({ ms: 1000 })` 后重试 1 次）；若连续失败则调用 `am.proxy.cooldownExit({ request: { taskId, workerId: req.workerId, source: binding.source, ipAddress: binding.ipAddress } })` 冷却当前出口，并通过 `am.proxy.switchWorker({ request: { taskId, workerId: req.workerId, candidate } })` 切换代理节点，调用时应避免死循环无限刷新消耗 `HOST_CALL_LIMIT`。
3. **普通用户默认出网脱敏错误与故障判定边界**：
   - 在 `am.http.request` 中，若默认出口不可用或请求失败，非管理员上下文（`!call.Admin`）会收到脱敏报错，避免泄漏管理员网关地址与凭据：默认出口未解析成功时返回 `tenant default outbound proxy unavailable`；默认出口（`adminDefault`）请求失败或非管理员报错消息含 `proxy` 时统一返回 `tenant outbound request failed`。
   - **单站失败与代理网关故障严格区分**：目标站点自身异常（HTTP 4xx/5xx、业务错误或站点断连）以及请求上下文取消（`context.Canceled` / `context.DeadlineExceeded`）均由当次请求处理，**不会**触发默认出口故障反馈；仅当宿主机确认发生代理网关拨号或网关 TLS 握手故障（`*netguard.ProxyGatewayError`，且未取消）时，才会触发 `OnEgressFailure` 将该故障出口严格隔离 2 分钟。

## 2. 冷启动浏览器就绪与延迟加载 DOM

**典型症状**：
- `browser.openURL` 刚返回，立刻调用 `browser.click` 或 `browser.fill` 报错元素未找到或未就绪。
- 单页应用（React/Next/Angular）在文档初始挂载后仍需数秒异步渲染输入框。

**解决策略**：
- 对关键交互控件**应先通过状态轮询确认就绪后再判定**，使用 `@am/compat` 的 `waitUntil(timeoutMs, pollMs, () => ...)` 轮询 `browser.queryElements({ node, query: { selector } })`（从返回值 `.elements` 读取元素列表）或多分支页面状态探针，同时兼顾检测是否直接跳转到了已登录态、异常风控页或人机验证分支。

## 3. 导航超时（Navigation Timeout）

**典型症状**：
- `browser.openURL({ node, url })` 等待全部静态资源与第三方埋点脚本阻塞触发超时。

**解决策略**：
- `browser.openURL` 不接受额外等待策略参数；对只关注核心 DOM 渲染或需由插件自行轮询控制的重型站点，改用 `am.browser.openURLNoWait({ node, url })` 配合 `@am/compat` 的 `waitUntil(timeoutMs, pollMs, () => ...)` 轮询 `browser.getState({ node })` / `browser.queryElements({ node, query })`。
- 需要留存异常现场时，调用 `am.runtime.saveDebugArtifact({ name, extension, payloadBase64 })` 保存截图或 HTML 快照（返回 `{ fileName, scopeId, url }`）。

---

## 4. 协议客户端初始化、环境校验与任务上下文能力边界

### 4.1 `Error: protocol client identity is not initialized`
- **触发原因**：调用 `am.protocol.open({ config })` 或 `openProtocolClient(...)` 时既未传入包含有效 `identity` 的 `snapshot`，也未在 `config.identity` 显式提供客户端身份（常见于先空开句柄再试图调用 `client.replaceWebSession(snap)` 的错误写法）。宿主机按强契约拒绝隐式伪造身份。
- **正确做法**：
  - 已有保存会话（如 `webSession.load` / `webSession.prepare` / `controlNodes.initProtocol` / `controlNodes.initBrowserProtocol` 返回的 `snapshot`）时，直接通过 `openProtocolClient({ proxy, snapshot })` 或 `am.protocol.open({ config: { proxy }, snapshot })` 一步开句柄，宿主机自动经 `NewClientWithSnapshot` 完成身份校验、代理环境解析与会话导入。
  - 纯临时协议任务（`persistenceMode: 'temporary'`）需先通过 `controlNodes.initProtocol({ request: { persistenceMode: 'temporary', proxy } })` 获取合法临时 `snapshot`（内含宿主机生成的 `identity`），再传入 `openProtocolClient({ proxy, snapshot })`。

### 4.2 `browser and protocol client have different network exits`
- **触发原因**：换代理或独立打开协议客户端时，错误地把旧会话里的 `snapshot.environment` 塞进了 `config.environment`。宿主机在 `config.environment` 非空时会严格校验当前代理出口 IP/时区/语言与传入环境一致。
- **正确做法**：仅在与正在运行的浏览器共享同一代理出口（`initBrowserProtocol`）时传入 `session.environment`；工作台操作、纯协议初始化或换代理场景只传 `snapshot`（不要额外把 `snapshot.environment` 塞进 `config.environment`），由宿主机基于当前代理重新解析当次环境。

### 4.3 `Error: host capability is unavailable: runtime.stateGet`（及非任务上下文误调）
- **触发原因**：需先区分两类错误——未在 `manifest.capabilities` 声明命名空间会报 **`CAPABILITY_DENIED`**；已声明但当前回调上下文未挂载对应宿主能力才会报 **`CAPABILITY_UNAVAILABLE`**（典型如在工作台 `action`、`onTick`、`onTaskFinished`、`resetTaskState`、`describe` 或配置钩子中误调了仅任务节点 `executeNode` 可用的能力，例如共享协议函数内部调用了 `runtime.stateGet` / `runtime.stateSet`、`syncProtocolSnapshot()` 等）。
- **各钩子上下文能力边界**：

| 钩子类型 | 可用能力 | 不可用（调用即报 `CAPABILITY_UNAVAILABLE`） |
|----------|----------|----------------------------------------------|
| `executeNode`（任务节点） | 全部已声明受控能力（含全部 19 项 `runtime.*`、`browser.*`、`controlNodes.*`、`persistentData.*` 等）+ 全部默认开放能力 | 宿主机未配置的外部服务（如未配 SMS/VLM） |
| `action`（工作台动作）、`onTick`、`onTaskFinished` | `state.*`、`documents.*`、`tasks.*`、`accountPool.*`、`webSession.*`、`protocol.*`、`proxy.*`、`http.*`、`mail.*`、`totp.*`、`fs.*`（仅管理员）+ 声明 `"runtime"` 后可用的 `runtime.log`/`runtime.logEvent`（含 `am.log.*`，路由至宿主 `onLog`）+ 默认开放能力（`runtime.now`/`sleep`/`readAsset`、`crypto.*` 等） | 其余 14 项任务态 `runtime.*` 能力（`runtime.stateGet`/`stateSet`、`runtime.exportLine`/`reportIssue`、`runtime.setRun*`/`setLastProxy`/`setPhoneVerification`/`addSummaryCounter`、`runtime.saveDebugArtifact`、`runtime.patchModuleSettings`、`runtime.waitSignal`、`runtime.stepOutputGet`、`runtime.claimRunIndex`）、`persistentData.*`、`controlNodes.initBrowser*`/`initProtocol`/`borrowBrowserForProtocol`/`finalizeProtocol` |
| `resetTaskState`（任务重置） | 同上，且宿主机**额外挂载 `persistentData.get` / `persistentData.update`**（仍须在 `manifest.capabilities` 声明 `"persistentData"`）以及 `runtime.log`/`runtime.logEvent`（须声明 `"runtime"`） | 其余 14 项任务态 `runtime.*` 能力、`controlNodes.initBrowser*`/`initProtocol`/`borrowBrowserForProtocol`/`finalizeProtocol` |
| `describe` / 配置钩子（`defaultConfig` 等） | 仅纯计算与默认开放工具能力 | 领域与任务运行时能力（含 `runtime.log`/`logEvent`、`persistentData.*`） |

- **排查与修正**：
  - **正例**：在 `action` / `onTick` / `onTaskFinished` / `resetTaskState` 中声明 `"runtime"` 后可正常调用 `am.log.info(...)` / `am.runtime.logEvent(...)`；在 `resetTaskState` 中声明 `"persistentData"` 后可调用 `am.persistentData.get` / `am.persistentData.update` 清理本任务持久状态；跨调用状态统一使用 `state.*`（KV/CAS/锁）和 `documents.*`。
  - **反例**：被工作台和任务节点复用的共享协议辅助函数（如 `batchexecute`、页面解析、请求序号生成）**不可**依赖 `runtime.stateGet`/`stateSet` 等仅节点态能力（在工作台调用会返回 `CAPABILITY_UNAVAILABLE`）；递增序列号应使用模块内计数器，会话同步由各自外层（工作台 `cleanup` 或任务运行态）负责。

### 4.4 `browser.clearCookies` 拒绝清空全部 Cookie
- **典型报错**：`clearCookies 需要指定明确的 http(s) 目标站点 URL；全量清空请在档案管理中执行` / `clearCookies 需要指定明确的 http(s) 目标站点 URL（不支持通配域名）` / `clear_web_session 全量清空请在档案管理中执行；任务中按站点清理请使用 browser.clearCookies、browser.removeLocalStorage 或 webSession.saveWithRemovedSites`。
- **根因与修正**：为避免任务误伤账号档案（尤其是 `bound_account` 绑定账号模式）里其他站点的登录态，宿主机在 `browser.clearCookies` 硬拦截空 `url`、非 `http(s)` 或含 `*` 通配主机。任务中必须传入明确的站点 URL（例如 `https://anyrouter.top`）；如需清空整个档案数据，由用户在档案管理页面手动操作。

### 4.5 `fs.*` 权限拒绝与路径校验失败
- **典型报错**：`FORBIDDEN`（普通用户或个人插件调用）、`INVALID_ARGUMENT`（`path must be absolute` / `path must not be a filesystem root` / `specify either data or dataBase64, not both`）、`FS_ERROR`。
- **根因与修正**：`fs.*` 仅对管理员全局插件开放，网关层硬拒绝普通用户与个人插件；涉及写盘的工作流须同时设置 `adminOnly: true`。所有路径必须为绝对路径且不得指向根目录。普通用户交付文件应走流式传输，调试截图/快照走 `runtime.saveDebugArtifact`。

### 4.6 `当前浏览器 Agent 不支持未知动作: <action>`
- **触发原因**：插件调用 `browser.executeAction({ commandType })` 传入了当前浏览器 Agent / NimboBrowser 版本未实现的底层动作名。浏览器 Agent 已对页面 JS 动作实施白名单校验，不再将未知动作静默回退到页面内执行。
- **排查与修正**：核对 `commandType` 拼写并确认目标运行节点上的 Agent / NimboBrowser 已升级至包含该动作的版本。另外注意 `browser.executeAction` 返回的是指令信封 `{ id, nodeId?, type, status, result?, error? }`，消费业务载荷前必须先校验 `status`/`error` 并解包 `.result`。

### 4.7 插件加载期严格校验失败与冲突隔离
- **`invalid describe response`**：宿主机严格拒绝缺失或不合法的描述声明，常见报错包括：
  - `duplicate node id` / `duplicate handler`：同一插件内 `desc.nodes` 的 `id` 或 `handler` 重复；
  - `workflow module is required` / `workflow ... references undeclared module`：工作流缺失 `moduleId` 或引用未声明模块；
  - `workflow ... executionKind is required` / `invalid executionKind`：工作流缺失或填错 `executionKind`（仅限 `browser | protocol | api | emulator`）；
  - `workflow ... lifecycle is required` / `lifecycle initialize node must be first` / `lifecycle finalize node must be last` / `lifecycle finalize node must end flow`：未显式声明首尾节点或 `finalizeNodeId` 缺少 `endFlow: true` 出边。
- **`RegistryConflictError`**：同 `ownerScope` 内 `taskType.id`、`accountPluginId`、`module.id`、`(moduleId, workflow.id)`、`exported` 节点的 `publicId`、`workbench` 或 `(pluginId, pool, key)` 账号侧载字段重复/越权声明。
- **加载期 `defaultConfig` / `normalizeConfig` 预热失败**：`NewExternalPlugin` 会在加载时对每个模块预热执行一次 `defaultConfig` 与 `normalizeConfig`，非 `UNSUPPORTED_OPERATION` 异常或非法 JSON 会直接拒载；运行期 `normalizeConfig` 异常会记录错误并回退已验证的默认配置。
- **`loadConflicts` 冲突隔离**：启动扫描发现同目录存在多个包声明相同 `manifest.id` 时，重复包会被隔离到 `loadConflicts` 而不会覆盖既有实例；请检查插件安装目录并移除重复或残留包。
- **`task config is not in the current format`**：任务启动阶段校验 `normalizeConfig` 幂等性时，若归一化前后的配置 JSON 序列化结果不一致则拒绝启动；请检查 `normalizeConfig` 是否对已归一化对象仍做了字段改写或键顺序/类型漂移。
- **`invalid WebSession persistence mode: temporary`**：`"temporary"` 为 `"browser"` / `"protocol"` 工作流的隐式内置模式，不可写入 `webSessionPersistenceModes`（写入将导致加载期校验失败）。

---

## 5. 宿主机核心错误码对照矩阵

| 错误码 (`getErrorCode(err)`) | 触发原因 | 排查与修正 |
|------------------------------|----------|------------|
| `CAPABILITY_DENIED` | 调用了未授权的受控能力 | 检查 `manifest.json` 的 `capabilities` 数组是否包含该命名空间；以及插件 `audience` 与调用者角色是否匹配 |
| `CAPABILITY_UNAVAILABLE` | 目标能力在当前调用上下文未挂载或宿主机未配置（与未声明权限导致的 `CAPABILITY_DENIED` 不同） | 核对上文 4.3 上下文能力边界表（例如非 `executeNode` 上下文不可调 `runtime.stateGet`、`runtime.claimRunIndex` 等 14 项节点态能力，但声明 `"runtime"` 后 `action`/`onTick`/`onTaskFinished`/`resetTaskState` 可调 `runtime.log`/`logEvent`，`resetTaskState` 声明 `"persistentData"` 后可调 `persistentData.*`），以及宿主机 VLM/SMS 等服务配置 |
| `UNKNOWN_CAPABILITY` | 调用了不存在的能力方法名 | 核对能力命名空间与方法拼写（区分点分名如 `accountPool.resolvePool`） |
| `INVALID_ARGUMENT` | 传入参数缺失或不符合契约 | 核对必填字段与格式（如 `runtime.now` 无效 IANA 时区、`runtime.sleep` 超出 `0..600000 ms`、`runtime.claimRunIndex` 空 `key` 或非非负整数 `limit`、`fs.*` 非绝对路径/根目录/同时传 `data` 与 `dataBase64`） |
| `INVALID_PROXY_REF` | 传入的代理绑定、不透明引用（`am-proxy-ref:...`）或 `proxy` 字符串无效、已过期或跨用户越权 | 直接传入 `proxy.*` 返回的完整 `ProxyBinding` 或有效代理 URL，不要手工伪造或跨上下文复用代理引用 |
| `EGRESS_PROXY_REQUIRED` / `EGRESS_PROXY_UNAVAILABLE` / `EGRESS_PROXY_ERROR` | 租户环境要求所有出站 HTTP 必须经由托管代理且当前无可用出口 | 确认账号/任务已绑定代理并在租户代理池中配置可用出口节点 |
| `HOST_CALL_LIMIT` | 单次执行调用宿主机能力超过 `10,000` 次 | 检查 `while` / `waitUntil` 轮询循环是否缺少 `am.runtime.sleep({ ms })` 退避（允许 `0..600,000 ms`）或死循环无退出条件 |
| `PAYLOAD_TOO_LARGE` | 单次能力 JSON 请求/响应超过 `16 MiB`，或 Blob 池总计超过 `64 MiB` | 下载大文件改用 `http.request({ responseMode: 'blob' })` + `blob.read` 分片；读取完毕后在 `finally` 中调用 `blob.delete` 释放配额 |
| `FORBIDDEN` | 当前用户无权操作目标任务、代理、账号池或受限能力（如仅管理员可用的 `fs.*`、仅管理员/官方来源插件可用的 `browser.evalMainWorld`、未授权的管理员 Resin、`runtime.claimRunIndex` 缺插件身份或 `ownerScope` 不匹配） | 核对目标资源归属、插件 `sourceKind` / `audience`、工作流 `adminOnly` 与管理员权限 |
| `CONFLICT` | 工作台/业务状态冲突（如 `state.cas` 并发冲突、账号 Cookie 失效、账号被其他任务占用）或插件注册表归属冲突（`RegistryConflictError`） | 按业务提示重试、等待占用释放或切任务登录；使用 `state.cas` 时注意：省略 `expected`（`undefined`）仅匹配不存在或已过期键（已存 JSON `null` 会返回 `swapped: false`），而 `expected: null` 匹配不存在/已过期或当前值就是 JSON `null`；加载期出现 `RegistryConflictError` 时排查全局唯一 ID 与 `accountFields` 归属 |
| `PLUGIN_TASKS_RUNNING` | 覆盖上传、重载或卸载插件时仍有该插件的任务在运行（HTTP `409`） | 停止运行中任务后再更新，或仅在明确需要中止旧任务时传 `force=true` |
| `PLUGIN_UPDATE_QUEUED` | 目标插件已在当前作用域更新队列中执行或排队时，触发了并发上传、URL 安装或重载（HTTP `409`） | 等待当前更新队列完成后重试，或查看队列状态避免并发覆盖 |
| `LOCK_TOKEN_MISMATCH` | `state.unlock` 的 `token` 与当前锁不匹配或锁已 TTL 超时失效 | 缩短锁临界区耗时，仅在 `lock.acquired === true` 分支的 `finally` 中凭当次 `lock.token` 释放 |
| `BLOB_NOT_FOUND` / `ASSET_ERROR` | 引用了已删除/不存在的 `blobId`，或 `runtime.readAsset` 访问未在 `manifest.assets` 声明的路径 | 确认 Blob 未被提前 `blob.delete` 清理，且资源相对路径已写入 `manifest.json` 的 `assets` 列表 |
| `PROTOCOL_HANDLE_NOT_FOUND` | 使用了已关闭或无效的 `protocol` 会话 `handle` | 确认 `protocol.open` 已返回有效 `handle` 且尚未调用 `protocol.close` |
| `FS_ERROR` | 宿主机文件操作失败（如对同名普通文件调 `fs.mkdir`、磁盘权限或 IO 错误） | 检查目标路径类型、父目录权限与宿主机磁盘空间 |
| `CRYPTO_DECRYPT_FAILED` | `crypto.aesGcm` 解密认证失败（密钥、Nonce、AAD 或密文/Tag 不匹配） | 核对 12 字节 Nonce、AAD 与密文编码及 `tagBase64` |
| `TIMEOUT` | `@am/compat` `waitUntil` 轮询超时，或操作触及上下文/沙箱截止时间 | 适当放大操作 `timeoutMs`，确认 `am.sandbox.eval({ scripts: [...] })` 未超出 `30,000 ms` 最大上限（默认 `15,000 ms`）且无死循环 |

---

## 6. 账号侧载字段不显示或过滤查不到

**常见原因与核查**：
1. **`defaultVisible` 为 `false`**：辅助诊断列在账号池表格默认隐藏，用户需在前端列配置中勾选显示，或在重要字段声明中改为 `defaultVisible: true`。
2. **`pool` / `pools` 未覆盖目标池**：若任务可写入多个账号池（如同时操作 `google` 与 `outlook` 池），需在 `accountFields` 声明的 `pools` 数组中列出全部目标池 ID。
3. **非常规账号状态查询遗漏 `includeUnavailableAccounts`**：账号核心状态仅有 `"normal"`、`"disabled"`、`"invalid"`；调用 `accountPool.listAccounts({ request })` 或 `resolvePool({ request })` 时若不传 `accountStatusFilters` 或 `includeUnavailableAccounts: true`，默认只匹配常规可用账号；排查禁用或失效账号时务必显式传入相应字段。
4. **未设置初始 `defaultValue` 导致 `eq` 过滤漏掉存量老账号**：新增侧载字段后，历史老账号在未写入过该字段前可能为空，查询逻辑需兼容未赋值场景（或利用 `empty` / 显式入库赋值），不在业务节点临时补默认配置。

---

## 7. 跨插件节点缺失、能力粒度、观测与信号路由

- **区分 `manifest.capabilities`（26 个宿主命名空间，249 项能力）与 `TaskNodeRegistration.capabilities`（10 个工作流运行时能力）**：
  - `manifest.json` 的 `capabilities` 声明插件可调用的宿主 API 命名空间（共 26 个命名空间；其中 `crypto`、`compress`、`blob`、`html`、`domain`、`sandbox` 为默认开放命名空间，`runtime.now` / `runtime.sleep` / `runtime.readAsset` 为默认开放方法，其余 20 个命名空间需按需声明，其中 `fs` 仅管理员可用）。
  - 节点注册表 `TaskNodeRegistration.capabilities`（及 `@am/compat` `CAPABILITY` 常量）声明的是任务启动时的 **10 类工作流运行时依赖**（`account_pool`、`browser`、`emulator`、`mail`、`nexbrowser`、`protocol`、`proxy`、`sms`、`web_session`、`whatsapp`），用于任务启动前检查并准备对应的运行时能力依赖。
- **节点页面状态观测（`observations`）**：工作流可通过 `observations: [{ source, states }]`（其中 `source` 使用 `OBSERVATION_SOURCE` 常量如 `browser_state`）声明节点可感知的状态集合，用于编排器进行前置状态校验与自愈路由。
- **跨插件可选节点缺失策略（`onMissing: "skip"` 与 `missingSignal`）**：在流程步骤引用外部节点 `<pluginId>:<nodeId>` 时，若目标插件未安装且该步骤属于可选增强步，应在 `TaskFlowNodeRef` 中设置 `onMissing: "skip"` 并配置 `missingSignal`——其中 `missingSignal: ""`（空串）会自动映射到标准信号 `"default"`；若使用自定义缺失信号名，则必须在当前步骤 `transitions` 中显式配置对应跳转分支。
- **未声明信号错误**：节点运行返回 `outcomeSignal('custom_branch', ...)` 时，如果在 `nodes` 声明的 `outcomes` 与对应步骤 `transitions[stepId]` 中未配置 `custom_branch`，宿主机调度器无法找到转移边而报错失败。每次新增条件信号，必须同步更新 `transitions` 与节点 `outcomes`。

---

## 8. 大体积二进制处理与沙箱计算规范

- 若下载压缩包/APK 超过几兆字节，直接读取 `bodyBase64` 极易触发 `16 MiB` 单次 JSON 负载限制或造成 VM 内存暴涨。
- 正确姿势：全程采用 **`http.request({ responseMode: "blob" })`（读取 `res.status` / `res.blobId`）-> `compress.decompress({ algorithm, inputBlobId, outputFormat, outputMode: "blob" })` -> 循环 `blob.read({ blobId, offset, limit, encoding: "base64" })`（单块 `limit` <= `4 MiB`，以 `chunk.eof` 判定结束）-> `finally { blob.delete({ blobId }) }`**。
- 随包内置的大体积 `.apk` 也应通过 `runtime.readAsset({ path, outputMode: "blob" })` 写入 Blob 池后分片读取；若调用文本资源（如 JS/JSON 规则），记得 `runtime.readAsset` 默认 `encoding` 为 `"base64"`，需要文本时显式传入 `encoding: "utf8"` 与 `outputMode: "utf8"`。
- 隔离执行外部动态 JS 片段（如纯逻辑挑战计算）时，应调用 `am.sandbox.eval({ scripts: [scriptStr], globals, timeoutMs })`（参数键为字符串数组 **`scripts`**，`timeoutMs` 上限 `30,000 ms`），返回 `{ result }`。

---

## 9. ES2020 运行时兼容性注意事项

插件编译目标是 ES2020，编写插件与复用包代码时注意避开以下陷阱：
1. **避免 ES2022+ 新增实例方法**：如 `Array.prototype.at()`、`String.prototype.replaceAll()` 在未 polyfill 时应优先改用下标访问 `[arr.length - 1]`、`split(...).join(...)` 或正则 `/g`；避免使用 `Object.hasOwn()`，统一使用 `Object.prototype.hasOwnProperty.call(obj, key)`。
2. **执行模型不包含异步/定时器/Node 原生模块**：插件主流程与 `executeNode` 为**全同步执行模型**（网络与 IO 阻塞由宿主能力内部完成），不得使用 `import fs from 'node:fs'`、`process.env`、`setTimeout` 或顶层 `await`（`async/await` 仅限于工作台浏览器前端 `ui/` 代码）。
3. **控制调用栈深度**：运行时最大调用栈限制为 **1024 帧**；解析深层嵌套 HTML/JSON 树时使用迭代栈（`while` 循环）代替深层递归。
4. **不要依赖全局变量跨次缓存**：调用时应避免将业务数据缓存在模块级全局变量里期望下次 `executeNode` 自动读取，跨节点或跨次状态按寿命统一通过 `runtime.claimRunIndex`（父运行跨迭代零基数字游标）、`runtime.stateGet`/`stateSet`（单执行临时状态）、`state.*`、`documents.*` 或 `persistentData.*`（任务持久化状态）存取。
