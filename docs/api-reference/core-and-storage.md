# 核心运行时、存储与落盘 API 参考

本文档涵盖以下 6 个命名空间共 **48 项**主机能力：`runtime` (19)、`state` (6)、`documents` (6)、`persistentData` (2)、`tasks` (11)、`fs` (4，仅管理员)。

> **通用调用约定**：除文档明确标注「默认开放」的能力外，其余能力均需在 `manifest.json` 的 `capabilities` 中声明对应命名空间。宿主机异常统一抛出带 `.code` 属性的错误（可通过 `@am/sdk` 的 `getErrorCode(err)` 提取）。

---

## 1. `runtime` 命名空间（19 项）

- **默认开放方法**（仅此 3 项，无需在 `manifest.capabilities` 声明 `"runtime"`，且在任务节点、工作台 `action`、`onTick` 等任意钩子均可用）：`runtime.now`、`runtime.sleep`、`runtime.readAsset`
- **受控方法（共 16 项，均需在 `manifest.capabilities` 声明 `"runtime"`，实际可用性取决于宿主为当前回调挂载的上下文）**：
  - **可在 `executeNode` 及 `action`、`onTick`、`onTaskFinished`、`resetTaskState` 中调用（2 项）**：`runtime.log`、`runtime.logEvent`（含 `am.log.*` 快捷方法）。在 `action`、`onTick`、`onTaskFinished`、`resetTaskState` 中，宿主机通过 `adapter.go` 将其路由到插件日志回调 `onLog(pluginID, ownerScope, level, message)`（无需任务执行流上下文）；其他无对应日志回调的钩子仍会返回 `CAPABILITY_UNAVAILABLE`。
  - **仅任务节点 `executeNode` 可用（14 项，依赖任务运行态上下文）**：`runtime.exportLine`、`runtime.reportIssue`、`runtime.setRunAccount`、`runtime.setRunProxy`、`runtime.setLastProxy`、`runtime.setPhoneVerification`、`runtime.addSummaryCounter`、`runtime.saveDebugArtifact`、`runtime.patchModuleSettings`、`runtime.waitSignal`、`runtime.stateGet`、`runtime.stateSet`、`runtime.stepOutputGet`、`runtime.claimRunIndex`。

> **重要上下文边界**：需区分「能力声明（`manifest.capabilities`）」与「回调上下文挂载」两层校验。声明 `"runtime"` 后，`action`、`onTick`、`onTaskFinished`、`resetTaskState` 可调用 `runtime.log` / `runtime.logEvent`（经宿主 `onLog` 输出）；`resetTaskState` 另行挂载 `persistentData.get` / `persistentData.update`（仍需声明 `"persistentData"`）。但在上述非 `executeNode` 钩子、`describe` 或配置钩子中调用其余 14 项任务态 `runtime.*` 能力时，宿主机直接返回 `CAPABILITY_UNAVAILABLE: host capability is unavailable: runtime.<method>`。工作台与后台钩子应改用 `state.*` / `documents.*`，被工作台与任务节点共用的纯协议/工具函数调用 `runtime.stateGet`/`stateSet`/`claimRunIndex` 会返回 `CAPABILITY_UNAVAILABLE`。

### `runtime.log`
- **能力名**：`runtime.log`
- **权限**：需声明 `"runtime"`（`am.log.info` / `am.log.warn` / `am.log.error` 底层同样调用 `runtime.log`；在 `action`、`onTick`、`onTaskFinished`、`resetTaskState` 中经宿主 `onLog` 输出）
- **签名**：
  ```ts
  am.runtime.log(params: {
    level?: string;
    message: string;
    kind?: 'normal' | 'progress';
    slot?: string;
    overviewMessage?: string;
  }): null
  ```
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.logEvent`
- **能力名**：`runtime.logEvent`
- **权限**：需声明 `"runtime"`（在 `action`、`onTick`、`onTaskFinished`、`resetTaskState` 中经宿主 `onLog` 输出）
- **签名**：
  ```ts
  am.runtime.logEvent(params: {
    level?: string;
    message: string;
    kind?: 'normal' | 'progress';
    slot?: string;
    overviewMessage?: string;
  }): null
  ```
- **说明**：向任务执行事件流写入日志或进度条目（`kind: "progress"` 时按 `slot` 归并替换）。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.exportLine`
- **能力名**：`runtime.exportLine`
- **权限**：需声明 `"runtime"`
- **签名**：`am.runtime.exportLine(params: { line: string }): null`
- **说明**：追加一行结果文本到当前任务的导出输出中。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.reportIssue`
- **能力名**：`runtime.reportIssue`
- **权限**：需声明 `"runtime"`
- **签名**：
  ```ts
  am.runtime.reportIssue(params: {
    code: string;
    resource?: string;
    message?: string;
  }): null
  ```
- **说明**：上报任务级运行时资源问题或异常事件。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.setRunAccount`
- **能力名**：`runtime.setRunAccount`
- **权限**：需声明 `"runtime"`
- **签名**：
  ```ts
  am.runtime.setRunAccount(params: {
    account: { pool: string; id: string };
    email: string;
  }): null
  ```
- **说明**：更新当前工作线程的运行账号信息。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.setRunProxy`
- **能力名**：`runtime.setRunProxy`
- **权限**：需声明 `"runtime"`
- **签名**：`am.runtime.setRunProxy(params: { binding: BrowserProxy }): null`
- **说明**：设置当前线程正在使用的代理绑定信息（支持直接传入 `proxy.*` 返回的 `ProxyBinding` 对象，包括不透明代理引用）。
- **错误码**：`INVALID_PROXY_REF`、`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.setLastProxy`
- **能力名**：`runtime.setLastProxy`
- **权限**：需声明 `"runtime"`
- **签名**：`am.runtime.setLastProxy(params: { binding: BrowserProxy }): null`
- **说明**：记录本任务最近一次使用的代理绑定信息（支持直接传入 `proxy.*` 返回的 `ProxyBinding` 对象，包括不透明代理引用）。
- **错误码**：`INVALID_PROXY_REF`、`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.setPhoneVerification`
- **能力名**：`runtime.setPhoneVerification`
- **权限**：需声明 `"runtime"`
- **签名**：`am.runtime.setPhoneVerification(params: { phoneNumber: string; code: string }): null`
- **说明**：向任务运行时更新当前接码手机号与验证码状态。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.addSummaryCounter`
- **能力名**：`runtime.addSummaryCounter`
- **权限**：需声明 `"runtime"`
- **签名**：`am.runtime.addSummaryCounter(params: { counter: string; delta: number }): null`
- **说明**：对工作流自定义统计计数器增量累加。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.saveDebugArtifact`
- **能力名**：`runtime.saveDebugArtifact`
- **权限**：需声明 `"runtime"`
- **签名**：
  ```ts
  am.runtime.saveDebugArtifact(params: {
    name: string;
    extension: string;
    payloadBase64: string;
  }): {
    fileName: string;
    scopeId: string;
    url: string;
  }
  ```
- **说明**：保存调试产物（截图、页面快照等）并返回安全访问信息（`fileName`、`scopeId`、`url`，不包含宿主机本地路径）。
- **错误码**：`PAYLOAD_TOO_LARGE`、`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.patchModuleSettings`
- **能力名**：`runtime.patchModuleSettings`
- **权限**：需声明 `"runtime"`（仅任务节点 `executeNode` 可用）
- **签名**：
  ```ts
  am.runtime.patchModuleSettings(params: {
    set?: Record<string, unknown>;
    delete?: string[];
    fillIfEmpty?: Record<string, unknown>[];
  }): Record<string, unknown>
  ```
- **说明**：仅回灌修改**当前运行任务自身**的 `config.module` 字段（不接受 `taskId` 参数，宿主机按当前任务的 `parentTaskID` 严格隔离，绝不跨任务写入）。同一运行代次内按父任务写锁串行提交并经标准 `Normalize/Prune` 落盘，自动裁剪未声明字段，不改写任务状态、节点、代理筛选索引、`PersistentData` 或定时计划；旧代次或写入失败整笔回滚且不发布更新。
  - **锁内执行顺序**：先按数组顺序逐组处理可选的 `fillIfEmpty`，已写入的值会参与后续组判空；再应用显式 `set`，最后执行 `delete`（显式操作优先级最高）。
  - **按组判空规则**：`fillIfEmpty` 中每个对象代表独立一组，仅当该组内**全部目标键**在当前最新 `config.module` 中均缺失、为 `null` 或为空白字符串时，才一次写入整组深拷贝；已有 `0`、`false`、数组或对象均视为有值并跳过整组，不影响其余独立组。键名沿用 `TrimSpace` 且忽略空键。
  - **同代次可见性**：补丁提交后，**随后进入的节点（含最终节点）与后续并发迭代**会读取到最新已提交的 `config.module`（含输入映射与任务 JSON 序列化），而在途节点保持当次入参快照；并行结果聚合与最终汇总会保留已提交配置，不会用旧快照覆盖新字段或复活已删键。返回值是提交时的独立拷贝，修改该对象不会回写宿主状态，变更必须再次调用 `runtime.patchModuleSettings`。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.waitSignal`
- **能力名**：`runtime.waitSignal`
- **权限**：需声明 `"runtime"`
- **签名**：
  ```ts
  am.runtime.waitSignal(params?: Record<string, never>): {
    actionId: string;
    signal: string;
    value?: string;
    nodeId?: string;
    submittedAt: number;
  }
  ```
- **说明**：阻塞等待宿主机人工操作或控制信号，直至收到信号。配合工作流 `runtimeActions`（须填写非空 `signal`）接收运行期提交的信号与可选输入值。任务取消或超时时宿主机通过 `vm.Interrupt` 中断执行，JavaScript `try/catch` 不可捕获，后续宿主调用均拒绝执行，插件无需检测取消错误码。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.stateGet`
- **能力名**：`runtime.stateGet`
- **权限**：需声明 `"runtime"`（仅任务节点 `executeNode` 可用）
- **签名**：`am.runtime.stateGet(params: { key: string }): { value: string; exists: boolean }`
- **说明**：读取当前单轮执行运行期上下文中的临时键值对（按执行隔离，不同并发子执行互不共享，随单轮执行清理回收）。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.stateSet`
- **能力名**：`runtime.stateSet`
- **权限**：需声明 `"runtime"`（仅任务节点 `executeNode` 可用）
- **签名**：`am.runtime.stateSet(params: { key: string; value: string }): null`
- **说明**：写入当前单轮执行运行期上下文中的临时键值对（适用于同一执行内跨节点/新 VM 交接本轮临时状态或计划，不跨迭代持久化）。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.stepOutputGet`
- **能力名**：`runtime.stepOutputGet`
- **权限**：需声明 `"runtime"`
- **签名**：`am.runtime.stepOutputGet(params: { stepId: string }): Record<string, unknown> | null`
- **说明**：读取当前工作流指定前置节点 `stepId` 的完整输出映射。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `runtime.claimRunIndex`
- **能力名**：`runtime.claimRunIndex`
- **权限**：需声明 `"runtime"`（仅任务节点 `executeNode` 可用，且必须绑定活动任务执行上下文；宿主机按 `call.PluginID`、规范化 `CallContext.OwnerScope` 与 `RuntimeContext.OwnerScope` 及当前任务运行代次核对身份与权限，脚本入参不得指定或覆盖归属、父任务、执行、插件或代次）
- **签名**：
  ```ts
  am.runtime.claimRunIndex(params: {
    key: string;
    limit: number;
    peek?: boolean;
  }): number
  ```
  `@am/compat` 强类型透传：`runtimeClaimRunIndex(key: string, limit: number, peek?: boolean): number`。
- **说明**：
  - 在当前父运行内存 `runState` 中，按宿主 `(pluginID, key)` 隔离维护单调递增的零基数字游标（初值 `0`），在 Runner 单一临界区内原子完成上界比较、领取与递增。
  - `key` 须为去空白后非空字符串，`limit` 须为非负整数；当 `limit === 0` 或游标已达到 `limit` 时返回 `-1` 且保持原位；仅当当前游标小于 `limit` 时返回当前零基序号并推进游标。
  - `peek: true` 仅只读查看下一个待领序号（耗尽时同样返回 `-1`），不推进游标；后续真正领取仍以新一次调用返回值为准。
  - 过期运行代次、已停止或已取消运行的迟到回调一律拒绝，不能推进新运行。
  - **三类状态生命周期与边界对比**：
    - **父运行数字游标（`runtime.claimRunIndex`）**：存活于父任务 `runState` 内存实例，跨子执行收尾、串行轮间资源回收与同一调试任务单步切换保留；在父运行完整停止、移除父条目、新启动或进程重启时自然清零（不落盘持久化，也不接收原始候选列表或业务凭据）。
    - **单执行临时状态（`runtime.stateGet` / `runtime.stateSet`）**：绑定当前单轮执行容器，跨节点（每次节点调用均为独立新 VM）共享但并发子执行间隔离，随单轮执行收尾回收。
    - **任务持久化数据（`persistentData.get` / `persistentData.update`）**：落盘保存于任务记录，跨停止、重启与多次启动长期保留。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`、`FORBIDDEN`、`INVALID_ARGUMENT`

### `runtime.now`（默认开放）
- **能力名**：`runtime.now`
- **签名**：
  ```ts
  am.runtime.now(params?: {
    timezone?: string;
  }): {
    unixMs: number;
    timezone?: string;
    offsetMinutes?: number;
    zoneName?: string;
  }
  ```
- **说明**：省略 `timezone` 时仅返回 `{ unixMs }`；传入有效 IANA 时区名（如 `"America/Los_Angeles"`、`"UTC"`、`"Asia/Shanghai"`）时同时返回 `timezone`、`offsetMinutes` 与 `zoneName`。
- **错误码**：`INVALID_ARGUMENT`（无效 IANA 时区名称）

### `runtime.sleep`（默认开放）
- **能力名**：`runtime.sleep`
- **签名**：
  ```ts
  am.runtime.sleep(params: { ms: number } | { durationMs: number }): {
    sleptMs: number;
  }
  ```
- **说明**：休眠时长允许 `0..600000` 毫秒；宿主机上下文取消时提前中断并返回错误。
- **错误码**：`INVALID_ARGUMENT`

### `runtime.readAsset`（默认开放）
- **能力名**：`runtime.readAsset`
- **签名**：
  ```ts
  am.runtime.readAsset(params: {
    path: string;
    encoding?: 'base64' | 'utf8';
    offset?: number;
    limit?: number;
    outputMode?: 'base64' | 'utf8' | 'blob';
  }): {
    path: string;
    encoding?: string;
    data?: string;
    blobId?: string;
    size: number;
    totalSize: number;
    sha256: string;
    offset: number;
    eof: boolean;
  }
  ```
- **参数表**：
  - `path` (`string`, 必填)：已在 `manifest.assets` 中声明的资源相对路径
  - `encoding` (`"base64" | "utf8"`, 可选)：默认 `"base64"`
  - `outputMode` (`"base64" | "utf8" | "blob"`, 可选)：传 `"blob"` 时写入宿主机 Blob 池并返回 `blobId`；否则内联返回编码字符串（当 `encoding` 省略时可由 `outputMode` 指定 `"utf8"` / `"base64"`）
  - `offset` / `limit` (`number`, 可选)：分片读取起始偏移与字节上限
- **错误码**：`ASSET_ERROR`、`CAPABILITY_UNAVAILABLE`、`PAYLOAD_TOO_LARGE`

```ts
// 示例 1：获取时区时间、休眠并记录日志（调用 am.log.info 需在 manifest.capabilities 声明 "runtime"）
const clock = am.runtime.now({ timezone: 'America/Los_Angeles' });
am.log.info('当前时间上下文', { unixMs: clock.unixMs, offsetMin: clock.offsetMinutes });
am.runtime.sleep({ ms: 1200 });

// 示例 2：在任务节点内使用父运行数字游标领取下标，并经单执行临时状态交接给下一节点
// 需声明 "runtime"；@am/compat 亦提供 runtimeClaimRunIndex(key, limit, peek?)
const hasMore = am.runtime.claimRunIndex({ key: 'batch_item', limit: 4, peek: true }) >= 0;
if (hasMore) {
  const idx = am.runtime.claimRunIndex({ key: 'batch_item', limit: 4 });
  if (idx >= 0) {
    am.runtime.stateSet({ key: 'current_plan_index', value: String(idx) });
  }
}
```

---

## 2. `state` 命名空间（6 项）

需在 `manifest.capabilities` 声明 `"state"`。提供纯内存、按 `(ownerScope, pluginID)` 隔离的临时 KV、CAS 原子比较交换与互斥锁能力（不持久化落盘，支持 TTL 毫秒过期；服务重启后清空）。

### `state.get`
- **能力名**：`state.get`
- **签名**：`am.state.get(params: { key: string }): { value: unknown; exists: boolean }`
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `state.set`
- **能力名**：`state.set`
- **签名**：`am.state.set(params: { key: string; value: unknown; ttlMs?: number }): null`
- **说明**：`value` 为任意合法 JSON 值；`ttlMs` 传 `0` 或省略表示不过期。
- **错误码**：`PAYLOAD_TOO_LARGE`、`CAPABILITY_DENIED`

### `state.delete`
- **能力名**：`state.delete`
- **签名**：`am.state.delete(params: { key: string }): { deleted: boolean }`
- **错误码**：`CAPABILITY_DENIED`

### `state.cas`
- **能力名**：`state.cas`
- **签名**：
  ```ts
  am.state.cas(params: {
    key: string;
    expected?: unknown;
    next: unknown;
    ttlMs?: number;
  }): {
    swapped: boolean;
  }
  ```
- **说明**：在 `(ownerScope, pluginID)` 内存分区内原子比较并交换当前值：
  - **省略 `expected`（`undefined` / 空 JSON）**：仅匹配键不存在或已 TTL 过期（若当前键存在且存储值为 JSON `null`，返回 `{ swapped: false }`）。
  - **传入 `expected: null`**：匹配键不存在/已过期，或当前存储值即为 JSON `null`（便于原子使用 `cur.exists ? cur.value : null` 写法）。
  - **比较规则**：基于规范化 JSON 比较——数字按有理数等价（如 `1` 与 `1.0` 等价），对象比较与键顺序无关。
  - **`next` 与 `ttlMs`**：`next` 必填且须为合法 JSON；`ttlMs` 传 `0` 或省略表示永不过期，`> 0` 为毫秒级 TTL（覆盖旧 TTL），`< 0` 表示写入后立即过期。
- **错误码**：`CAPABILITY_DENIED`

### `state.lock`
- **能力名**：`state.lock`
- **签名**：`am.state.lock(params: { key: string; ttlMs?: number }): { token: string; acquired: boolean }`
- **说明**：非阻塞尝试获取锁，成功时返回随机十六进制解锁凭据 `token`（失败时 `token` 为空字符串、`acquired` 为 `false`）。
- **错误码**：`CAPABILITY_DENIED`

### `state.unlock`
- **能力名**：`state.unlock`
- **签名**：`am.state.unlock(params: { key: string; token: string }): null`
- **说明**：凭 `token` 释放互斥锁；锁不存在、已过期或 `token` 不匹配时抛出 `LOCK_TOKEN_MISMATCH`。
- **错误码**：`LOCK_TOKEN_MISMATCH`、`CAPABILITY_DENIED`

```ts
// 示例：CAS 原子递增（键不存在时不传 expected）
const cur = am.state.get({ key: 'daily_quota' });
const nextVal = Number(cur.exists ? cur.value : 0) + 1;
const cas = am.state.cas({
  key: 'daily_quota',
  ...(cur.exists ? { expected: cur.value } : {}),
  next: nextVal,
  ttlMs: 86400 * 1000,
});
```

---

## 3. `documents` 命名空间（6 项）

需声明 `"documents"`。提供按模块隔离的持久化 JSON 文档集合接口；原生接口要求显式提供 `collection` 与 `key`（`@am/compat` 封装层对 `collection` 提供 `'default'` 默认值）。其中 `documents.deleteWithTask` 与 `documents.replaceAndClearTaskProfile` 为事务组合操作，**同时要求** `manifest.capabilities` 声明 `"documents"`、`"tasks"`、`"webSession"` 三项能力，且仅允许在宿主核实的当前用户、插件与模块作用域内执行（禁止通过脚本参数覆盖 `ownerScope`、`pluginId`、`moduleId` 或档案键）。

### `documents.get`
- **能力名**：`documents.get`
- **签名**：`am.documents.get(params: { collection: string; key: string }): { value: unknown; exists: boolean }`
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `documents.list`
- **能力名**：`documents.list`
- **签名**：
  ```ts
  am.documents.list(params: {
    collection: string;
  }): Array<{
    ownerScope?: string;
    moduleId: string;
    collection: string;
    docKey: string;
    valueJson: string;
    updatedAt: number;
  }>
  ```
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `documents.put`
- **能力名**：`documents.put`
- **签名**：
  ```ts
  am.documents.put(params: {
    collection: string;
    key: string;
    value: unknown;
  }): {
    ownerScope?: string;
    moduleId: string;
    collection: string;
    docKey: string;
    valueJson: string;
    updatedAt: number;
  }
  ```
- **错误码**：`PAYLOAD_TOO_LARGE`、`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `documents.delete`
- **能力名**：`documents.delete`
- **签名**：`am.documents.delete(params: { collection: string; key: string }): { deleted: boolean }`
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `documents.deleteWithTask`
- **能力名**：`documents.deleteWithTask`
- **权限**：需同时声明 `"documents"`、`"tasks"`、`"webSession"`（仅经宿主核实当前用户、插件、模块与关联任务归属；禁止脚本传入 `owner` / `plugin` / `module` / `profileKey` 覆盖）
- **签名**：
  ```ts
  am.documents.deleteWithTask(params: {
    collection: string;
    key: string;
    expected: Record<string, unknown> | null;
    taskId: string;
    expectedTaskSyncUid: string;
  }): { deleted: boolean }
  ```
- **说明**：在同一数据库事务内比对 `expected` 原文档与关联任务（`taskId` / `expectedTaskSyncUid`），原子删除文档、关联任务、计划、任务档案（含 pending）并写入本机待清日志凭据；`expected: null` 且两个任务标识均为空时仅用于重放已提交的待清日志收尾并核实文档不存在。`@am/compat` 对应 `documentDeleteWithTask`。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `documents.replaceAndClearTaskProfile`
- **能力名**：`documents.replaceAndClearTaskProfile`
- **权限**：需同时声明 `"documents"`、`"tasks"`、`"webSession"`（授权边界同 `documents.deleteWithTask`）
- **签名**：
  ```ts
  am.documents.replaceAndClearTaskProfile(params: {
    collection: string;
    key: string;
    expected: Record<string, unknown>;
    taskId: string;
    expectedTaskSyncUid: string;
    value: Record<string, unknown>;
  }): { updated: boolean }
  ```
- **说明**：在同一数据库事务内校验 `expected` 原文档与关联任务一致性，替换文档为 `value` 并清除该任务的正式与 pending 档案（保留任务、计划与运行数据）。`@am/compat` 对应 `documentReplaceAndClearTaskProfile`。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

```ts
// 示例：保存工作台批处理历史记录
am.documents.put({
  collection: 'intake_history',
  key: `batch_${am.runtime.now().unixMs}`,
  value: { createdAt: am.runtime.now().unixMs, imported: 25, pool: 'google' },
});
```

---

## 4. `persistentData` 命名空间（2 项）

需声明 `"persistentData"`。读写**当前运行任务上下文**（含任务节点 `executeNode` 与任务重置钩子 `resetTaskState`）关联的持久化键值字典。

### `persistentData.get`
- **能力名**：`persistentData.get`
- **签名**：`am.persistentData.get(params?: Record<string, never>): Record<string, unknown>`
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

### `persistentData.update`
- **能力名**：`persistentData.update`
- **签名**：
  ```ts
  type PersistentDataUpdateParams = {
    set?: Record<string, unknown>;
    delete?: string[];
    append?: {
      key: string;
      field: string;
      items: unknown[];
      set?: Record<string, unknown>;
    };
  };

  am.persistentData.update(params?: PersistentDataUpdateParams): Record<string, unknown>
  ```
- **说明**：
  - 在宿主同一更新闭包内原子修改当前任务的 `persistentData` 并返回更新后的完整快照字典。
  - 保留顶层 `set` 与 `delete`（先 `set` 后 `delete`），支持省略全部字段。
  - 可选 `append` 按 JSON 字面键（不拆分点号或斜线）在最新根对象的 `data[key][field]` 数组尾部原子追加整个 `items` 批次，并在同一 `data[key]` 子对象内写入 `append.set` 指定的同级字段；保留未知键与原数组顺序。
  - **缺失与类型规则**：缺少 `data[key]` 时创建空对象，缺少 `data[key][field]` 时创建空数组；已存在的 `null`、非对象、非数组值一律报错。
  - **冲突与错误边界**：`key` 与 `field` 必填，`items` 必须为数组；`append.key` 不得与顶层 `set` 或 `delete` 冲突，`append.set` 不得命中 `append.field`。保存或校验失败时回滚并返回真实错误（错误文本不含原文内容）。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

```ts
// 示例：累加任务级跨轮次游标
const pd = am.persistentData.get({});
const cursor = Number(pd.lastOffset ?? 0) + 50;
am.persistentData.update({ set: { lastOffset: cursor } });
```

---

## 5. `tasks` 命名空间（11 项）

需声明 `"tasks"`。管理当前可见范围内的任务分组、任务 CRUD、启停调度及查询运行快照与日志。**注意：任务主键 `id` 为字符串 `string`**。

### `tasks.listGroups`
- **能力名**：`tasks.listGroups`
- **签名**：`am.tasks.listGroups(params?: Record<string, never>): TaskGroup[]`

### `tasks.createGroup`
- **能力名**：`tasks.createGroup`
- **签名**：`am.tasks.createGroup(params: { name: string }): TaskGroup`

### `tasks.createTask`
- **能力名**：`tasks.createTask`
- **签名**：
  ```ts
  am.tasks.createTask(params: {
    task: {
      id?: string;
      name: string;
      moduleId: string;
      groupId?: number;
      syncUid?: string;
      runnerNodeId?: string;
      config?: {
        runtime?: Record<string, unknown>;
        module?: Record<string, unknown>;
      };
    };
  }): TaskRecord
  ```

### `tasks.getTask`
- **能力名**：`tasks.getTask`
- **签名**：`am.tasks.getTask(params: { id: string }): TaskRecord`

### `tasks.updateTask`
- **能力名**：`tasks.updateTask`
- **签名**：
  ```ts
  am.tasks.updateTask(params: {
    task: {
      id: string;
      name: string;
      moduleId: string;
      groupId?: number;
      syncUid?: string;
      runnerNodeId?: string;
      config?: {
        runtime?: Record<string, unknown>;
        module?: Record<string, unknown>;
      };
    };
  }): TaskRecord
  ```

### `tasks.deleteTask`
- **能力名**：`tasks.deleteTask`
- **签名**：`am.tasks.deleteTask(params: { id: string }): { deleted: boolean }`

### `tasks.startTask`
- **能力名**：`tasks.startTask`
- **签名**：
  ```ts
  am.tasks.startTask(params: {
    id: string;
    options: TaskStartOptions; // { runCount: number; concurrency: number }
  }): TaskRecord
  ```
- **说明**：`@am/sdk` 与宿主机普通启动契约均要求 `options` 必填，且 `runCount` 须为 `1..10000`、`concurrency` 须为正整数（`backend/task/store_config.go:459-470`、`backend/task/store_core.go:19`）。仅两类场景不同：`paused` 暂停态任务直接走 `ResumeFromPause` 恢复；批量续跑任务（`AccountConfigUsesBatchResume`）会由宿主临时将 `runCount` 重算置为 `1`（预检后按有效账号数覆盖），但仍须传入正整数 `concurrency`（`backend/task/runner_control.go:61-71`）。

### `tasks.stopTask`
- **能力名**：`tasks.stopTask`
- **签名**：`am.tasks.stopTask(params: { id: string }): TaskRecord`

### `tasks.forceStopTask`
- **能力名**：`tasks.forceStopTask`
- **签名**：`am.tasks.forceStopTask(params: { id: string }): TaskRecord`

### `tasks.snapshot`
- **能力名**：`tasks.snapshot`
- **签名**：
  ```ts
  am.tasks.snapshot(params?: Record<string, never>): {
    nodes: Array<Record<string, unknown>>;
    modules: ModuleDefinition[];
    tasks: TaskRecord[];
    groups: TaskGroup[];
  }
  ```

### `tasks.runtimeLogs`
- **能力名**：`tasks.runtimeLogs`
- **签名**：
  ```ts
  am.tasks.runtimeLogs(params: {
    id: string;
    sessionId?: string;
    workerIndex?: number;
  }): {
    sessions: TaskRuntimeLogSession[];
    session?: TaskRuntimeLogSession;
    workers: TaskRuntimeLogWorker[];
    selectedWorkerIndex: number;
    version: number;
    reset?: boolean;
    logs: TaskRuntimeLogEntry[];
    exportedOutputs?: TaskRuntimeExportedOutput[];
  }
  ```

- **`tasks.*` 常见错误码**：`FORBIDDEN`、`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`、`PLUGIN_ERROR`

```ts
// 示例：从插件工作台动作创建并启动普通新任务（须显式传入 options.runCount 与 options.concurrency）
const created = am.tasks.createTask({
  task: {
    name: '工作台批量检活',
    moduleId: 'google',
    config: {
      runtime: { workflow: 'browser_login' },
    },
  },
});
am.tasks.startTask({
  id: created.id,
  options: { runCount: 1, concurrency: 1 },
});
```
---

## 6. `fs` 命名空间（4 项，仅管理员可用）

需在 `manifest.capabilities` 声明 `"fs"`。提供受限的宿主机本地文件系统写入与状态查询能力，专用于管理员任务的数据集采集与结果落盘。

> **安全边界与权限硬门禁**：
> - 网关层无条件校验调用者为管理员且非个人插件（`Admin && ownerScope == admin && !PersonalPlugin`）；普通用户与个人插件即使运行未标记 `adminOnly` 的工作流也会直接返回 `FORBIDDEN`，无法向宿主机写盘。
> - 涉及 `fs.*` 写盘的工作流应同时在 `WorkflowDefinition` 上标记 `adminOnly: true`，使普通用户不可见、不可创建或启动。
> - 普通用户需要交付下载文件时应走流式传输；调试截图/HTML 快照应统一走 `runtime.saveDebugArtifact`（受控隔离空间），而非 `fs.*`。
> - 所有路径必须为**绝对路径**且不得包含 NUL 字节；`fs.mkdir`、`fs.writeFile`、`fs.appendFile` 目标不得是文件系统根目录。

### `fs.mkdir`
- **能力名**：`fs.mkdir`
- **签名**：
  ```ts
  am.fs.mkdir(params: { path: string }): {
    path: string;
    created: boolean;
  }
  ```
- **说明**：递归创建目录（等同 `mkdir -p`）；若目标路径已存在且为非目录文件则返回 `FS_ERROR`。

### `fs.writeFile`
- **能力名**：`fs.writeFile`
- **签名**：
  ```ts
  am.fs.writeFile(params: {
    path: string;
    data?: string;
    dataBase64?: string;
    createParents?: boolean;
    atomic?: boolean;
  }): {
    path: string;
    bytesWritten: number;
    sha256: string;
  }
  ```
- **说明**：`data`（UTF-8 文本）与 `dataBase64`（二进制 Base64）必须二选一；`createParents` 默认 `true`（自动创建父目录）；`atomic` 默认 `true`（先写同目录临时文件再原子重命名替换目标文件）。

### `fs.appendFile`
- **能力名**：`fs.appendFile`
- **签名**：
  ```ts
  am.fs.appendFile(params: {
    path: string;
    data?: string;
    dataBase64?: string;
    createParents?: boolean;
  }): {
    path: string;
    bytesWritten: number;
  }
  ```
- **说明**：向目标文件末尾追加写入内容（文件不存在时自动创建）；`createParents` 默认 `true`。

### `fs.stat`
- **能力名**：`fs.stat`
- **签名**：
  ```ts
  am.fs.stat(params: { path: string }): {
    path: string;
    exists: boolean;
    isDir: boolean;
    size: number;
    modTimeUnixMs: number;
  }
  ```
- **说明**：查询目标路径状态；路径不存在时返回 `{ path, exists: false, isDir: false, size: 0, modTimeUnixMs: 0 }`（不抛错）。

- **`fs.*` 常见错误码**：`FORBIDDEN`、`CAPABILITY_DENIED`、`INVALID_ARGUMENT`、`FS_ERROR`、`PAYLOAD_TOO_LARGE`
