# 插件严格契约与加载校验规范

本文档是 AutoManager 插件平台的权威契约总纲，汇总宿主机加载校验、注册表唯一性、工作流图闭环、配置预热、运行期上下文边界、热重载并发保护与官方插件仓自动化门禁的**当前唯一生效规则**。

---

## 1. 总原则

- **唯一当前实现**：平台与官方插件库只维护当前唯一契约，不保留历史回退、静默补全或猜测式修复。
- **零猜测、零隐式补全**：缺失必填字段、类型越界、节点/步骤失配、重复 ID 或越权能力声明均直接报错拒载。
- **清晰失败状态**：
  - 加载期描述/预热/契约校验失败时，插件进入 `error` 状态（`PluginStatusError`）并记录明确错误信息；
  - 同 `ownerScope` 注册表归属冲突触发 `RegistryConflictError` 并拒绝挂载；
  - 同目录出现重复 `manifest.id` 的插件包时，冲突包会被隔离到 `loadConflicts`，不覆盖已加载实例。

---

## 2. `manifest.json` 与 `.amplugin` 包硬校验

### 2.1 清单字段硬约束

| 字段 | 约束 |
|------|------|
| `schemaVersion` | 必填，固定为 `1`。 |
| `id` | 必填，满足正则 `^[a-z0-9][a-z0-9_-]{0,63}$`（1~64 位小写字母、数字、下划线或连字符，且以小写字母或数字开头）。 |
| `name` | 必填，非空字符串。 |
| `version` | 必填，非空语义化版本字符串（如 `"1.0.0"`）。 |
| `runtime` | 必填，固定为 `"js"`。 |
| `entry` | 必填，固定为 `"plugin.js"`。 |
| `audience` | 可选，仅允许 `""`、`"all"` 或 `"admin_only"`（省略或空串归一化为 `"all"`）。 |
| `capabilities` | 可选，字符串数组，仅允许声明平台收录的 20 个受控命名空间。 |
| `assets` | 可选，仅允许声明位于 `assets/` 下的只读相对路径，不得包含 `manifest.json`、`plugin.js` 或 `ui/*`。 |
| `workbench` | 可选，`pages[].entry` 必须位于 `ui/` 目录下（允许附带 `#hash`）。 |
| `hooks` | 可选，`tickIntervalSeconds > 0` 启用 `onTick`；`onTaskFinished: true` 启用 `onTaskFinished`。 |

### 2.2 `.amplugin` 压缩包约束

- 标准确定性 ZIP 包，路径统一使用正斜杠 `/`，不包含前导 `/` 或 `..` 路径穿越片段。
- **不包含符号链接（Symlink）**，打包或解包遇到软链接立即失败。
- 单包体积与解压后总体积上限 **`64 MiB`**，文件总数上限 **`2048` 个**。
- `manifest.assets` 声明的每个文件必须真实存在于包内；未声明的资产文件无法通过 `runtime.readAsset` 读取。

### 2.3 宿主能力命名空间模型（26 个命名空间 / 249 项能力）

- **20 个受控命名空间**（必须在 `manifest.capabilities` 中显式声明，否则调用返回 `CAPABILITY_DENIED`）：
  `http`、`protocol`、`proxy`、`browser`、`controlNodes`、`accountPool`、`mail`、`sms`、`totp`、`captchaVlm`、`webSession`、`documents`、`persistentData`、`runtime`、`tasks`、`state`、`emulator`、`nexbrowser`、`whatsapp`、`fs`。
- **默认开放能力（6 个命名空间 + 3 项 `runtime` 方法）**（无需在 `manifest.capabilities` 声明）：
  - 命名空间：`crypto`、`compress`、`blob`、`html`、`domain`、`sandbox`
  - 方法：`runtime.now`、`runtime.sleep`、`runtime.readAsset`
  - 注意：`am.log.*` 底层派发为 `runtime.log`，必须声明 `"runtime"`。
- **`fs` 管理员专属限制**：`fs.mkdir` / `fs.writeFile` / `fs.appendFile` / `fs.stat` 仅允许**管理员全局插件**调用，普通用户与个人插件在网关层一律硬返 `FORBIDDEN`。涉及宿主机落盘的工作流必须同时标记 `adminOnly: true`。
- **`browser.evalMainWorld` 来源门禁**：`browser.evalMainWorld` 以及通过 `browser.executeAction` 调用 `eval_main_world` 仅允许**管理员全局插件**或**官方仓库来源插件（`sourceKind == "official"`）**调用；普通用户上传或自定义 URL 安装的插件在网关/分发层一律硬返 `FORBIDDEN`。

---

## 3. `describe()` 全局唯一性与归属规则

宿主机加载 `describe()` 响应后，在同一个 `ownerScope` 内执行严格唯一性与归属校验，任何冲突均触发 `RegistryConflictError` 并拒载：

- **`plugin.id`**：同一目录或作用域内不得重复（启动扫描发现重复包时隔离到 `loadConflicts`）。
- **`taskTypes[].id`**：同一 `ownerScope` 内全局唯一。
- **`taskTypes[].accountPluginId`**：若声明，在同一 `ownerScope` 内全局唯一。
- **`modules[].id`**：同一 `ownerScope` 内全局唯一。
- **`modules[].type`**：必填且必须命中本插件已声明的 `taskTypes[].id`（或模块自身携带合法 `typeDefinition`）。
- **`(workflow.moduleId, workflow.id)`**：二元组必须唯一。
- **`workflow.moduleId`**：必填且必须命中本插件已声明的 `modules[].id`（宿主不再回退 `modules[0]`，也不再捏造 `"default"` 模块）。
- **`workflow.executionKind`**：必填，仅限 `"browser" | "protocol" | "api" | "emulator"`（不再默认填 `"api"`）。
- **`workflow.adminOnly`**：必须与 `modules[].workflows` 摘要中的对应项保持一致。
- **`workflow.webSessionPersistenceModes`**：`"temporary"` 为 `"browser"` 与 `"protocol"` 的隐式内置模式，不可写入该数组（写入会导致加载校验失败）；`"api"` 与 `"emulator"` 工作流不可声明该数组或 `defaultWebSessionPersistenceMode`。
- **`workflow.runtimeRequirements` 与 `runtimeRequirements(req)`**：声明工作流静态或按任务配置动态派生的运行能力需求。
  - `controlNodeCapacityUnits?: number`：可选，声明单个浏览器控制节点在目标 Agent 上占用的容量槽位数；缺省时由宿主机视为 `1`（仅对浏览器工作流生效），显式声明时必须为 **`1..16` 的正整数**（越界、零、负数或非整数在宿主机校验与门禁均直接报错，不做静默截断）。单节点多容量要求**严格同机原子分配**（目标单台 Agent 必须同时具备至少 `controlNodeCapacityUnits` 个空闲容量，不可跨机拼凑），单机最大容量不足的 Agent 或云平台不会承接也不会被该任务触发扩容。例如 `google` 插件在 `protocol_login` / `browser_login` 勾选刷油管保活（`keepAliveYoutubeEnabled: true`）时动态返回 `controlNodeCapacityUnits: 2`。
- **`workflow.runInfo`**：由宿主机按 `runStatistics` 加固定指标（`completed`、`threads`、`average`）自动派生，忽略插件自定义 `workflow.runInfo`。
- **`workbench`**：工作台页面与槽位归属唯一。
- **`accountFields` 归属与三元组唯一**：
  - `field.pluginId` 必须是本插件的 `manifest.id` 或本插件某 `taskTypes[].accountPluginId`；
  - `(pluginId, pool, key)` 在同一 `ownerScope` 内全局唯一；
  - 同一 `(pluginId, pool, key)` 不可在 `describe().accountFields` 与 `taskTypes[].accountPluginFields` 中重复声明（否则加载期校验失败）。

---

## 4. 节点定义与步骤严格 1:1 契约

### 4.1 节点注册表（`desc.nodes`）

- 每个节点 `id` 非空且在**本插件内严格唯一**。
- 每个节点 `handler` 非空且在**本插件内严格唯一**（不带 `.` 或 `:` 时由宿主补全为 `<pluginId>.<rawHandler>`；不再做 `_2` 自动改名或重复克隆）。
- `taskType` 必填且必须命中本插件已声明的 `taskTypes[].id`。
- 节点 `observations[].source` 必须非空。

### 4.2 宿主机校验 vs 官方插件仓门禁（两层边界）

清晰区分两层校验职责：

| 层级 | 校验位置 | 非 `nodeRef` 步骤规则 |
|------|----------|----------------------|
| **宿主机运行时加载校验** | `backend/pluginhost/adapter.go` | `step.id` 必须严格匹配本插件 `desc.nodes` 中的同 `id` 节点；`base.TaskType` 必须与所属模块 `taskType` 一致；若步骤显式填写了 `step.handler`，则必须命中并指向该同 `id` 节点（`base.ID === step.id`）。不再克隆步骤或按 handler 改名。 |
| **官方插件仓契约门禁** | `scripts/verify-contracts.mjs` | 在宿主规则之上，进一步强制要求每个非 `nodeRef` 步骤**显式声明 `handler`**，且 `step.handler` 与对应 `node.handler` 完全一致。 |

### 4.3 导出节点与 `publicId`

- 仅 `exported: true` 的节点会生成全局 `publicId`（未显式指定时默认为 `<pluginId>:<nodeId>`），且在 `ownerScope` 内全局唯一。
- 非导出节点（`exported` 未设或为 `false`）的 `PublicID` 强制为空，**不可**被任何 `nodeRef` 引用；文档中也只使用本地 `node.id` 标识非导出节点，不伪造 `<pluginId>:<nodeId>`。
- 跨插件引用步骤必须填写 `nodeRef: "<pluginId>:<nodeId>"`：
  - `onMissing: "fail"`（默认）：目标导出节点不存在时拒绝创建/校验工作流；
  - `onMissing: "skip"`：目标导出节点缺失时跳过执行，并触发 `missingSignal`（省略或为空串时触发 `"default"`）。

### 4.4 两套能力枚举的区分

- **`TaskNodeRegistration.capabilities`（Runner 节点能力，仅限 10 项蛇形名称）**：
  `account_pool`、`browser`、`emulator`、`mail`、`nexbrowser`、`protocol`、`proxy`、`sms`、`web_session`、`whatsapp`。
- **`manifest.capabilities`（Host 宿主能力命名空间，共 26 命名空间 / 249 项能力）**：
  如 `http`、`controlNodes`、`totp`、`captchaVlm`、`runtime`、`state`、`documents`、`tasks`、`persistentData`、`fs` 等**仅能**写在 `manifest.capabilities` 中，不可写入 `TaskNodeRegistration.capabilities`（否则加载期校验失败）。

---

## 5. 工作流图闭环、`transitions`、`executionRanges` 与 `inputMapping`

### 5.1 生命周期起止节点（`workflow.lifecycle`）

- `lifecycle: { initializeNodeId, finalizeNodeId }` 为**必填**字段，且两个节点均必须存在于 `workflow.nodes` 中（宿主不做隐式首尾推断）。
- 工作流构建器（`backend/task/flow_build.go`）额外强制以下拓扑约束：
  1. `lifecycle.initializeNodeId === workflow.nodes[0].id`（初始化节点必须位于首位）；
  2. `lifecycle.finalizeNodeId === workflow.nodes[workflow.nodes.length - 1].id`（收尾节点必须位于末位）；
  3. `lifecycle.finalizeNodeId` 必须存在至少一条显式 `endFlow: true` 的出边（宿主不再为无出边节点自动补 `endFlow: true`）。

### 5.2 转移表（`transitions`）

- 支持边数组（`FlowTransition[]`）或嵌套映射（`Record<nodeId, Record<signal, FlowTransition>>`）两种序列化形态。
- 以下声明会在加载期校验失败并拒绝加载：
  - 空 `from`、空 `signal`；
  - 同一工作流内重复的 `(from, signal)` 边；
  - `from`、`to`/`nextNode`、`skipNodeIds`、`resetNodeIds` 引用不在 `workflow.nodes` 中的越界节点；
  - `intent === "normal"` 时携带 `skipNodeIds`。
- 合法 `intent` 仅限 5 值：`"normal" | "jump" | "retry" | "exit" | "failed"`。
- **关于 `resultCode` 的重要说明**：`FlowTransition` 结构体本身**不承载 `resultCode`**，节点结果码统一由节点执行返回的 `NodeOutcome.resultCode` 生效；宿主机仅消费转移字段 `nextNode`、`intent`、`skipNodeIds`、`resetNodeIds`、`endFlow`、`failFlow`。
- 所有终结分支必须显式声明 `endFlow: true`（失败终结同时配 `failFlow: true`）。

### 5.3 执行区间（`executionRanges`）

- 若声明，必须为合法数组，每项包含非空 `id` 与非空 `label`，且 `id` 不得重复；格式错误直接拒载。
- 必须包含 `id: "full"` 的全量区间。
- 每个区间（无论是 `segments` 还是 `nodeIds`）至少选中一个业务节点，且**不得包含** `lifecycle.initializeNodeId` 或 `lifecycle.finalizeNodeId`。
- `segments` 中 `fromNode` 必须位于 `toNode` 之前或同一位置，反向区间会触发加载期校验错误。

### 5.4 步骤输入映射（`inputMapping`）

宿主机按以下顺序解析步骤 `inputMapping` 值：

- `literal:<value>`：直接注入字面量字符串；
- `config.<section>.<key>`：读取当前任务配置点分路径（如 `config.module.gatewayUrl`）；
- `step.<localNodeId>.<key>`：读取同工作流前置局部步骤产出（`step.` 前缀可选去除后按 `<nodeId>.<field>` 索引）；
- `account.<field>`：读取当前任务账号对象的对应字段路径。

> 宿主不做 `input.*` 路径改写，也不自动合成表单输入区；引用模块配置项必须显式写成 `config.module.<key>`。

---

## 6. 配置链路与加载期预热

1. **加载期按模块预热（`NewExternalPlugin`）**：
   - 插件完成 `describe()` 解析后，宿主机对 `modules` 中的**每个模块**预热调用一次 `defaultConfig({ module: module.id })` 与 `normalizeConfig({ module: module.id, config })`；
   - 若返回非 `UNSUPPORTED_OPERATION` 错误或非法 JSON，插件直接拒载；
   - 预热验证通过后的默认配置会被缓存在适配器的 `defaultConfigCache` 中。
2. **保存期规范化与覆盖**：
   - 任务保存走 `DefaultConfig + MergeCommonTaskConfig + Normalize + Prune` 全量模板覆盖，不与数据库中旧配置合并；
   - 保存阶段不做业务阻断校验，且不会清空已存在的 `persistentData`、`webSession` 或未变更筛选条件下的代理状态；
   - 不支持的 `webSession.persistenceMode` 在保存时归一化回 `defaultWebSessionPersistenceMode`；核心在 `normalizeConfig` 前后对 `runtime` 与 `webSession` 执行快照保护。
3. **运行期 `normalizeConfig` 异常容错**：
   - 若运行期触发 `normalizeConfig` 异常，宿主机记录错误并回退到已通过预热验证的默认配置。
4. **`settingsSchema` 键对齐约束**：
   - `settingsSchema` 中所有 `module.<key>` 必须存在于 `defaultConfig().module` 中，或能被 `normalizeConfig()` 显式保留；
   - 不包含未展开的 `${...}` 模板键名（出现未展开占位符会在加载期报错）。
5. **启动校验（`validateConfig`）**：
   - 启动链路依次校验静态选项（不调用远端 `settingOptions`）、`bound_account` 非空、`validateConfig` 及 `normalizeConfig` 幂等性（不一致时返回 `task config is not in the current format`）；
   - `validateConfig` 的返回值被宿主机丢弃，仅在抛出错误（`Error` / `AmError`）时拒绝启动；业务录入内容的细粒度校验交由初始化节点在执行时完成。

---

## 7. 运行期执行载荷、上下文边界与关键能力

### 7.1 `executeNode(req)` 完整 12 字段

| 字段 | 类型 | 说明 |
|------|------|------|
| `task` | `unknown` | 当前任务对象（已水合运行身份字段、配置与节点状态） |
| `nodeId` | `string` | 当前工作流**步骤 ID**（`workflow.nodes[].id`） |
| `definitionNodeId` | `string` | 底层**节点定义 ID**（`desc.nodes[].id`） |
| `handler` | `string` | 当前节点处理器标识 |
| `input` | `Record<string, unknown>` | 按 `inputMapping` 解析后的显式输入字典 |
| `stepOutputs` | `Record<string, unknown>` | 前序步骤产出字典（按步骤 `id` 索引） |
| `batchAccount` | `unknown` | 批量账号信息（若为批量运行） |
| `parentTaskId` | `string` | 父任务 ID |
| `executionId` | `string` | 本次单轮执行的唯一 UUID |
| `workerId` | `string` | 当前并发执行线程工作器标识 |
| `runGeneration` | `number` | 当前运行代次 |
| `runIndex` | `number` | 当前运行序号 |

> 内部子函数委托时请直接透传 `req`（或完整保留上述身份字段），不得构造残缺副本丢弃 `definitionNodeId`、`parentTaskId`、`runGeneration`、`runIndex` 等字段。

### 7.2 三类钩子上下文边界

- **`executeNode`（任务节点）**：可使用全部已声明受控能力（含 `runtime.*`、`persistentData.*`、`controlNodes.initBrowser*`/`initProtocol`/`borrowBrowserForProtocol`/`finalizeProtocol`）及默认开放能力。
- **`action`（工作台动作）、`onTick`、`onTaskFinished`、`resetTaskState`**：可使用 `state.*`、`documents.*`、`tasks.*`、`accountPool.*`、`webSession.*`、`protocol.*`、`proxy.*`、`http.*`、`mail.*`、`totp.*`、`fs.*`（仅管理员）及默认开放能力。声明 `"runtime"` 后，这四类回调均挂载 `runtime.log` / `runtime.logEvent`（含 `am.log.*`，经宿主 `adapter.go` 路由至 `onLog(pluginID, ownerScope, level, message)`）；其中 `resetTaskState` 另行挂载 `persistentData.get` / `persistentData.update`（仍需声明 `"persistentData"`）。其余 14 项任务态 `runtime.*` 能力（`runtime.stateGet`/`stateSet`、`runtime.exportLine`、`runtime.reportIssue`、`runtime.setRun*`/`setLastProxy`/`setPhoneVerification`/`addSummaryCounter`、`runtime.saveDebugArtifact`、`runtime.patchModuleSettings`、`runtime.waitSignal`、`runtime.stepOutputGet`、`runtime.claimRunIndex`）、非 `resetTaskState` 下的 `persistentData.*` 以及 `controlNodes.initBrowser*`/`initProtocol`/`borrowBrowserForProtocol`/`finalizeProtocol` 均不可调用（返 `CAPABILITY_UNAVAILABLE`）。
- **`describe` / 配置钩子（`defaultConfig`、`normalizeConfig`、`validateConfig` 等）**：仅限纯计算与默认开放工具能力。

### 7.3 关键能力调用说明

- **`runtime.claimRunIndex`**：需声明 `"runtime"` 且仅 `executeNode` 可用，接收 `{ key, limit, peek? }`（非空 `key`、非负整数 `limit`），在父运行内存 `runState` 中按宿主 `(pluginID, key)` 隔离维护并原子领取零基游标（`limit === 0` 或耗尽返回 `-1` 且不推进，`peek: true` 只读查看）。宿主仅采信 `call.PluginID`、规范化 `CallContext.OwnerScope` 与 `RuntimeContext.OwnerScope` 及当前运行代次，脚本入参不得覆盖身份或归属；游标跨子执行、串行轮间回收及同一调试任务单步切换保留，随完整停止、父条目删除、新启动或进程重启清零（区分单执行临时状态 `runtime.stateGet`/`stateSet` 与落盘持久化 `persistentData.*`）。
- **`browser.executeAction`**：仅允许 Agent 白名单内的动作名（未知动作直接报错，不静默回退页面 JS）；返回值为指令信封 `{ id, nodeId?, type, status, result?, error? }`，消费业务载荷前必须先校验 `status` / `error` 并解包 `.result`。
- **`browser.clearCookies`**：`url` 必填且须为明确的 `http(s)` 站点 URL（不接受空串或 `*` 通配主机）。
- **`fs.*`**：仅管理员全局插件可用，路径必须为绝对路径且不得为文件系统根目录，写入时 `data` 与 `dataBase64` 二选一。

### 7.4 ES2020 同步单 VM 运行约束

- 全同步执行模型（网络与 IO 由宿主能力阻塞完成），运行时不支持 `node:*`、`process.env`、`setTimeout`、顶层 `await`。
- 编译目标 `es2020`，避免 ES2022+ 新增方法（如 `Array.prototype.at`、`String.prototype.replaceAll`、`Object.hasOwn`）。
- 最大调用栈深度 **`1024`**；单次能力 JSON 负载上限 **`16 MiB`**（`MaxJSONBytes`）；单次执行宿主调用上限 **`10,000`**（`DefaultMaxHostCalls`）；Blob 池配额 **`64 MiB`**。
- 每次钩子调用独立执行，不应依赖模块级全局变量跨次保存业务状态。

---

## 8. 宿主生命周期、冲突隔离、更新队列与不可变发布

- **Stage-first 原子事务**：安装、上传与热重载按 `ownerScope` 串行化，先在暂存区解包、校验并初始化新实例，前置步骤失败时对旧运行实例**零损伤**。
- **强制重载**：热重载方法 `ReloadPluginWithForce`（`POST /api/plugins/reload`）支持可选 `force: true` 参数以中止运行中任务并强制切换。
- **重复 ID 隔离**：扫描磁盘目录发现多个包声明同一 `manifest.id` 时，将冲突条目隔离至 `loadConflicts`，通过管理接口可查看并排查。
- **双向更新互斥**：
  - `409 PLUGIN_TASKS_RUNNING`：目标插件存在运行中任务且未传 `force: true`；
  - `409 PLUGIN_UPDATE_QUEUED`：目标插件已在当前作用域更新队列中执行或排队时，拒绝并发上传/URL 安装/重载。
- **`.meta.json` 单一归一化**：记录插件来源元数据，包括 `sourceKind`（`"official" | "custom_url" | "upload"`）、`installedChannel`（`"latest" | "beta"`）与 `packageSha256`。
- **官方不可变内容寻址发布**：CI（`latest` / `beta`）生成 `<id>-<sha256前12位>.amplugin` 资产，遵循两阶段发布：先上传新不可变 `.amplugin` 资产，再更新 `SHA256SUMS.txt` 与 `plugins.json`，最后清理旧资产，消除 CDN 覆盖竞态。

---

## 9. 自动化契约门禁（`scripts/verify-contracts.mjs`）

在官方插件仓根目录执行 `npm test` 时，会在全部单元测试通过后自动运行 `node --import tsx ./scripts/verify-contracts.mjs`，覆盖以下静态与语义契约检查：

1. 全局唯一性：`module.id`、`taskType.id`、`accountPluginId`、`(moduleId, workflow.id)`、`exported` 节点的 `publicId`。
2. 插件内唯一性：`node.id`、`node.handler` 非空且不重复。
3. `accountFields` 归属与唯一性：`pluginId` 必须是 `manifest.id` 或本插件 `accountPluginId`；`(pluginId, pool, key)` 全局唯一。
4. 工作流必填项与摘要一致性：`moduleId` 已声明、`executionKind` 合法、`lifecycle.{initializeNodeId,finalizeNodeId}` 显式声明且在 `workflow.nodes` 内、`modules[].workflows[].adminOnly` 与顶层工作流一致。
5. 步骤与跨插件引用：所有非 `nodeRef` 步骤**显式声明 `handler`** 且匹配同 `id` 节点；所有 `nodeRef` 指向真实已导出的 `publicId`。
6. `transitions` 闭环：`from`、`to`、`skipNodeIds`、`resetNodeIds` 均在 `workflow.nodes` 内，无重复 `(from, signal)`。
7. `settingsSchema` 对齐：不包含未展开 `${...}` 模板键;所有 `module.<key>` 须存在于 `defaultConfig().module` 或被 `normalizeConfig()` 保留。
8. `inputMapping` 检查：`config.module.<key>` 存在；`step.<upId>.<field>` 指向真实前置步骤及其声明的 `outputFields`/`dataFields`。
9. `runtimeRequirements` 检查：静态 `workflow.runtimeRequirements`、`modules[].workflows[].runtimeRequirements` 与动态 `plugin.runtimeRequirements()` 返回的字段均须属于 SDK `RuntimeRequirements` 白名单；若声明 `controlNodeCapacityUnits`，必须为 `1..16` 的正整数。
10. 源码调用扫描：所有非默认开放的 `am.<ns>.*` 调用均在 `manifest.capabilities` 中声明；所有字面量 `browserExecuteAction("<action>", ...)` 均命中 `firefox_runtime.go` 动作白名单。
