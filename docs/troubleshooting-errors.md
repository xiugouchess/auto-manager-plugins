# 常见错误与故障排查

本指南归纳插件开发与实跑阶段的高频根因、宿主机错误码含义及标准修复方案。

## 1. 首跳导航瞬态网络/代理/TLS 故障

**典型症状**：
- `browser.openURL` 报 `NS_ERROR_NET_RESET`、`ERR_HTTP2_PROTOCOL_ERROR`、`ERR_CONNECTION_RESET`、`PROXY_CONNECTION_REFUSED` 或协议请求 TLS 握手失败。
- 常见于全新节点刚绑定代理的首次外网连接、低质量动态住宅节点切换瞬间或冷门 HTTP/2 边缘节点。

**根因与排查处理**：
1. **代理可用性与租约核查**：先从 `req.task` 提取 `task = req.task as { id?: string; config?: { proxy?: Record<string, unknown> } } | undefined`（`taskId = task?.id ?? ''`），确认已通过 `am.proxy.resolveBrowser({ request: { taskId, workerId: req.workerId, ...(task?.config?.proxy ?? {}) } })` 获取有效的 `ProxyBinding`；向 `am.http.request` 传 `proxy` 时必须传有效代理字符串（proxy URL 或绑定代理引用串），否则会触发 `INVALID_PROXY_REF`。
2. **有界首跳重连与出口冷却**：对浏览器首跳导航或协议初始请求遇到明确的瞬态网络重置码时，允许在节点内做有限次退避重试（例如 `am.runtime.sleep({ ms: 1000 })` 后重试 1 次）；若连续失败则调用 `am.proxy.cooldownExit({ request: { taskId, workerId: req.workerId, source: binding.source, ipAddress: binding.ipAddress } })` 冷却当前出口，并通过 `am.proxy.switchWorker({ request: { taskId, workerId: req.workerId, candidate } })` 切换代理节点，切勿死循环无限刷新消耗 `HOST_CALL_LIMIT`。

## 2. 冷启动浏览器就绪与延迟加载 DOM

**典型症状**：
- `browser.openURL` 刚返回，立刻调用 `browser.click` 或 `browser.fill` 报错元素未找到或未就绪。
- 单页应用（React/Next/Angular）在文档初始挂载后仍需数秒异步渲染输入框。

**解决策略**：
- 对关键交互控件**禁止裸查一次就断言失败**，使用 `@am/compat` 的 `waitUntil(timeoutMs, pollMs, () => ...)` 轮询 `browser.queryElements({ node, query: { selector } })`（从返回值 `.elements` 读取元素列表）或多分支页面状态探针，同时兼顾检测是否直接跳转到了已登录态、异常风控页或人机验证分支。

## 3. 导航超时（Navigation Timeout）

**典型症状**：
- `browser.openURL({ node, url })` 等待全部静态资源与第三方埋点脚本阻塞触发超时。

**解决策略**：
- `browser.openURL` 不接受额外等待策略参数；对只关注核心 DOM 渲染或需由插件自行轮询控制的重型站点，改用 `am.browser.openURLNoWait({ node, url })` 配合 `@am/compat` 的 `waitUntil(timeoutMs, pollMs, () => ...)` 轮询 `browser.getState({ node })` / `browser.queryElements({ node, query })`。
- 需要留存异常现场时，调用 `am.runtime.saveDebugArtifact({ name, extension, payloadBase64 })` 保存截图或 HTML 快照（返回 `{ fileName, scopeId, url }`）。

---

## 4. 宿主机核心错误码对照矩阵

| 错误码 (`getErrorCode(err)`) | 触发原因 | 排查与修正 |
|------------------------------|----------|------------|
| `CAPABILITY_DENIED` | 调用了未授权的受控能力 | 检查 `manifest.json` 的 `capabilities` 数组是否包含该命名空间；以及插件 `audience` 与调用者角色是否匹配 |
| `CAPABILITY_UNAVAILABLE` | 目标能力在当前宿主机环境未启用或未挂载 | 检查宿主机配置与当前节点生命周期（如非任务上下文调用受限能力、未配置 VLM 服务等） |
| `UNKNOWN_CAPABILITY` | 调用了不存在的能力方法名 | 核对能力命名空间与方法拼写（区分点分名如 `accountPool.resolvePool`） |
| `INVALID_PROXY_REF` | 传入的代理绑定、不透明引用（`am_proxy:...`）或 `proxy` 字符串无效或跨用户越权 | 直接传入 `proxy.*` 返回的完整 `ProxyBinding` 或有效代理 URL，不要手工伪造或跨上下文复用代理引用 |
| `EGRESS_PROXY_REQUIRED` / `EGRESS_PROXY_UNAVAILABLE` / `EGRESS_PROXY_ERROR` | 租户环境要求所有出站 HTTP 必须经由托管代理且当前无可用出口 | 确认账号/任务已绑定代理并在租户代理池中配置可用出口节点 |
| `HOST_CALL_LIMIT` | 单次执行调用宿主机能力超过 `10,000` 次 | 检查 `while` / `waitUntil` 轮询循环是否缺少 `am.runtime.sleep({ ms })` 退避（允许 `0..600,000 ms`）或死循环无退出条件 |
| `PAYLOAD_TOO_LARGE` | 单次能力 JSON 请求/响应超过 `16 MiB`，或 Blob 池总计超过 `64 MiB` | 下载大文件改用 `http.request({ responseMode: 'blob' })` + `blob.read` 分片；读取完毕后在 `finally` 中调用 `blob.delete` 释放配额 |
| `FORBIDDEN` | 当前用户无权操作目标任务、代理或账号池资源 | 核对目标任务归属或插件 `audience` 权限 |
| `PLUGIN_TASKS_RUNNING` | 覆盖上传、重载或卸载插件时仍有该插件的任务在运行（HTTP `409`） | 停止运行中任务后再更新，或仅在明确需要中止旧任务时传 `force=true` |
| `LOCK_TOKEN_MISMATCH` | `state.unlock` 的 `token` 与当前锁不匹配或锁已 TTL 超时失效 | 缩短锁临界区耗时，仅在 `lock.acquired === true` 分支的 `finally` 中凭当次 `lock.token` 释放 |
| `BLOB_NOT_FOUND` / `ASSET_ERROR` | 引用了已删除/不存在的 `blobId`，或 `runtime.readAsset` 访问未在 `manifest.assets` 声明的路径 | 确认 Blob 未被提前 `blob.delete` 清理，且资源相对路径已写入 `manifest.json` 的 `assets` 列表 |
| `PROTOCOL_HANDLE_NOT_FOUND` | 使用了已关闭或无效的 `protocol` 会话 `handle` | 确认 `protocol.open` 已返回有效 `handle` 且尚未调用 `protocol.close` |
| `TIMEOUT` | `@am/compat` `waitUntil` 轮询超时，或操作触及上下文/沙箱截止时间 | 适当放大操作 `timeoutMs`，确认 `am.sandbox.eval({ scripts: [...] })` 未超出 `30,000 ms` 最大上限（默认 `15,000 ms`）且无死循环 |

---

## 5. 账号侧载字段不显示或过滤查不到

**常见原因与核查**：
1. **`defaultVisible` 为 `false`**：辅助诊断列在账号池表格默认隐藏，用户需在前端列配置中勾选显示，或在重要字段声明中改为 `defaultVisible: true`。
2. **`pool` / `pools` 未覆盖目标池**：若任务可写入多个账号池（如同时操作 `google` 与 `outlook` 池），需在 `accountFields` 声明的 `pools` 数组中列出全部目标池 ID。
3. **非常规账号状态查询遗漏 `includeUnavailableAccounts`**：账号核心状态仅有 `"normal"`、`"disabled"`、`"invalid"`；调用 `accountPool.listAccounts({ request })` 或 `resolvePool({ request })` 时若不传 `accountStatusFilters` 或 `includeUnavailableAccounts: true`，默认只匹配常规可用账号；排查禁用或失效账号时务必显式传入相应字段。
4. **未设置初始 `defaultValue` 导致 `eq` 过滤漏掉存量老账号**：新增侧载字段后，历史老账号在未写入过该字段前可能为空，查询逻辑需兼容未赋值场景（或利用 `empty` / 显式入库赋值），不在业务节点临时补默认配置。

---

## 6. 跨插件节点缺失、能力粒度、观测与信号路由

- **区分 `manifest.capabilities`（26 个宿主命名空间）与 `TaskNodeRegistration.capabilities`（11 个工作流运行时能力）**：
  - `manifest.json` 的 `capabilities` 声明插件可调用的宿主 API 命名空间（共 26 个命名空间；其中 `crypto`、`compress`、`blob`、`html`、`domain`、`sandbox` 为默认开放命名空间，`runtime.now` / `runtime.sleep` / `runtime.readAsset` 为默认开放方法，其余需按需声明）。
  - 节点注册表 `TaskNodeRegistration.capabilities`（及 `@am/compat` `CAPABILITY` 常量）声明的是任务启动时的 **11 类工作流运行时依赖**（`account_pool`、`browser`、`emulator`、`mail`、`nexbrowser`、`platform_api`、`protocol`、`proxy`、`sms`、`web_session`、`whatsapp`），用于任务启动前检查并准备对应的运行时能力依赖。
- **节点页面状态观测（`observations`）**：工作流可通过 `observations: [{ source, states }]`（其中 `source` 使用 `OBSERVATION_SOURCE` 常量如 `browser_state`）声明节点可感知的状态集合，用于编排器进行前置状态校验与自愈路由。
- **跨插件可选节点缺失策略（`onMissing: "skip"` 与 `missingSignal`）**：在流程步骤引用外部节点 `<pluginId>:<nodeId>` 时，若目标插件未安装且该步骤属于可选增强步，应在 `TaskFlowNodeRef` 中设置 `onMissing: "skip"` 并配置 `missingSignal`——其中 `missingSignal: ""`（空串）会自动映射到标准信号 `"default"`；若使用自定义缺失信号名，则必须在当前步骤 `transitions` 中显式配置对应跳转分支。
- **未声明信号错误**：节点运行返回 `outcomeSignal('custom_branch', ...)` 时，如果在 `nodes` 声明的 `outcomes` 与对应步骤 `transitions[stepId]` 中未配置 `custom_branch`，宿主机调度器无法找到转移边而报错失败。每次新增条件信号，必须同步更新 `transitions` 与节点 `outcomes`。

---

## 7. 大体积二进制处理与沙箱计算规范

- 若下载压缩包/APK 超过几兆字节，直接读取 `bodyBase64` 极易触发 `16 MiB` 单次 JSON 负载限制或造成 VM 内存暴涨。
- 正确姿势：全程采用 **`http.request({ responseMode: "blob" })`（读取 `res.status` / `res.blobId`）-> `compress.decompress({ algorithm, inputBlobId, outputFormat, outputMode: "blob" })` -> 循环 `blob.read({ blobId, offset, limit, encoding: "base64" })`（单块 `limit` <= `4 MiB`，以 `chunk.eof` 判定结束）-> `finally { blob.delete({ blobId }) }`**。
- 随包内置的大体积 `.apk` 也应通过 `runtime.readAsset({ path, outputMode: "blob" })` 写入 Blob 池后分片读取；若调用文本资源（如 JS/JSON 规则），记得 `runtime.readAsset` 默认 `encoding` 为 `"base64"`，需要文本时显式传入 `encoding: "utf8"` 与 `outputMode: "utf8"`。
- 隔离执行外部动态 JS 片段（如纯逻辑挑战计算）时，应调用 `am.sandbox.eval({ scripts: [scriptStr], globals, timeoutMs })`（参数键为字符串数组 **`scripts`**，`timeoutMs` 上限 `30,000 ms`），返回 `{ result }`。

---

## 8. ES2020 运行时兼容性注意事项

插件编译目标是 ES2020，编写插件与复用包代码时注意避开以下陷阱：
1. **避免 ES2022+ 新增实例方法**：如 `Array.prototype.at()`、`String.prototype.replaceAll()` 在未 polyfill 时应优先改用下标访问 `[arr.length - 1]`、`split(...).join(...)` 或正则 `/g`；避免使用 `Object.hasOwn()`，统一使用 `Object.prototype.hasOwnProperty.call(obj, key)`。
2. **禁止依赖异步/定时器/Node 原生模块**：插件主流程与 `executeNode` 为**全同步执行模型**（网络与 IO 阻塞由宿主能力内部完成），不得使用 `import fs from 'node:fs'`、`process.env`、`setTimeout` 或顶层 `await`（`async/await` 仅限于工作台浏览器前端 `ui/` 代码）。
3. **控制调用栈深度**：运行时最大调用栈限制为 **1024 帧**；解析深层嵌套 HTML/JSON 树时使用迭代栈（`while` 循环）代替深层递归。
4. **不要依赖全局变量跨次缓存**：切勿将业务数据缓存在模块级全局变量里期望下次 `executeNode` 自动读取，跨节点或跨次状态统一通过 `runtime.stateGet`/`stateSet`、`state.*`、`documents.*` 或 `persistentData.*` 存取。
