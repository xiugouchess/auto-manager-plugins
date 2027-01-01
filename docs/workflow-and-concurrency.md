# 工作流、节点编排与多线程并发

AutoManager 的核心任务编排模型由 **Module（模块）**、**TaskType（任务类型）**、**Workflow（工作流）** 与 **Node（节点）** 四层构成，支持单线程步进、多线程并发、执行区间裁剪及跨插件节点复用。

> **严格校验规则**：完整加载校验规则、唯一性约束、拓扑闭环与自动化门禁详见 [插件严格契约与加载校验规范](plugin-specification.md)。

## 模块、任务类型与工作流

在 `describe()` 返回的 `DescribeResponse` 中：

- **`modules` (`ModuleDefinition[]`)**：顶层模块组织单元，包含 `id`、`name`、`type`、`typeDefinition`、`defaultWorkflow`、`workflows`。
- **`taskTypes` (`TaskTypeDefinition[]`)**：任务类型定义，关键属性：
  - `id`、`label` / `name`
  - `accountPluginId`、`accountPluginPools?: string[]`、`persistenceNamespace`
  - `runtimePolicy?: TaskRuntimePolicy`：
    - `supportsConcurrency?: boolean`：开启后允许用户在启动或定时任务中配置 `concurrency > 1`
    - `smsServiceCodes?: Record<string, string>`：各 SMS 服务商对应的业务编码映射
    - `sharedScopes?: { accountLease?: string; proxyAllocation?: string }`：跨任务共享作用域（`task` / `task_type` / `workflow`）
  - `observations?: TaskObservationDefinition[]`
  - `accountPluginFields?: AccountFieldDefinition[]`
- **`workflows` (`WorkflowDefinition[]`)**：有向图工作流定义：
  - `id`、`moduleId`（**必填**，必须命中本插件已声明的 `modules[].id`，宿主不再回退 `modules[0]` 或捏造 `"default"`）、`name` / `label`
  - `executionKind`（**必填**，`WorkflowExecutionKind`，无默认 `"api"` 回退）：
    - `"browser"`：浏览器工作流，使用 `controlNodes` + `browser` 驱动浏览器
    - `"protocol"`：纯协议工作流，使用 `protocol` + `webSession`（可在中途借用临时浏览器）
    - `"api"`：纯 API/HTTP/第三方接口工作流，不占用浏览器或协议会话槽位
    - `"emulator"`：Android 模拟器工作流，使用 `emulator` 控制实例
  - `adminOnly?: boolean`：设为 `true` 时标记为管理员专属工作流，仅管理员可见、创建与启动（适用于需要 `fs.*` 写盘采集数据等管理员专用流程）；必须与 `modules[].workflows` 摘要中的对应项保持一致
  - `webSessionPersistenceModes?: string[]` 与 `defaultWebSessionPersistenceMode?: string`：声明工作流支持的持久化 WebSession 策略（仅允许 `"task"`、`"account"`、`"bound_account"`）。`"temporary"` 为 `"browser"` / `"protocol"` 工作流的隐式内置模式，不可写入 `webSessionPersistenceModes`（写入会导致加载期校验失败）；`"api"` 与 `"emulator"` 工作流不可声明 `webSessionPersistenceModes` 或 `defaultWebSessionPersistenceMode`。此外，核心拥有 `workflow` / `boundAccount` 设置区、`runtime` / `webSession` 作用域、`runtime.*` / `webSession.*` 设置项及静态 `runtimeRequirements.webSession`，插件声明会被拒绝，且核心会在 `normalizeConfig` 前后对 `runtime` / `webSession` 执行快照保护。
  - `nodes: TaskFlowNodeRef[]`：工作流步骤引用列表
  - `lifecycle: { initializeNodeId: string; finalizeNodeId: string }`：**必填**的起止生命周期节点。构建器（`flow_build.go`）强制要求 `initializeNodeId === workflow.nodes[0].id`、`finalizeNodeId === workflow.nodes[workflow.nodes.length - 1].id`，且 `finalizeNodeId` 必须具备显式 `endFlow: true` 出边（宿主不做隐式首尾推断，也不为无出边节点补 `endFlow: true`）
  - `transitions: FlowTransition[] | Record<string, Record<string, FlowTransition>>`：节点退出信号转移表（推荐使用 `@am/compat` 的 `workflowTransitions([...])` 构造）
  - `executionRanges?: FlowExecutionRange[]`：预设执行子区间
  - `runtimeRequirements?: RuntimeRequirements`：声明工作流静态运行需求（亦可配合 `PluginDefinition.runtimeRequirements(req)` 按任务配置动态补充）。其中 `controlNodeCapacityUnits?: number` 用于声明单个浏览器控制节点在目标 Agent 上占用的容量槽位数（缺省为 `1`，合法范围 **`1..16` 的正整数**）。
  - `runtimeActions?: TaskRuntimeAction[]`、`runStatistics`、`runSummary`、`runPolicy`、`settingsSchema`（`runInfo` 由宿主机按 `runStatistics` 与固定 `completed` / `threads` / `average` 指标自动派生，忽略插件自定义 `workflow.runInfo`）

---

## 节点能力 vs 清单能力边界（重要）

插件开发中存在**两套用途完全不同的能力枚举**，调用时应避免混用：

| 维度 | `TaskNodeRegistration.capabilities`（Runner 节点能力） | `manifest.json` 的 `capabilities`（Host 宿主能力命名空间） |
|------|---------------------------------------------------------|-------------------------------------------------------------|
| **用途** | 声明工作流节点在任务运行期依赖的运行时能力 | 声明 `plugin.js` 运行时允许调用的 `am.<namespace>.*` 宿主 API |
| **校验时机** | 插件加载时校验；**传入未收录标识会直接校验失败报错** | 每次 `am.<namespace>.*` 调用时校验，未声明返回 `CAPABILITY_DENIED` |
| **规范写法** | 蛇形命名（`@am/compat` 的 `CAPABILITY.*`） | 驼峰命名（除全小写词外） |
| **完整枚举（数量）** | **仅限以下 10 项**：<br>`account_pool`、`browser`、`emulator`、`mail`、`nexbrowser`、`protocol`、`proxy`、`sms`、`web_session`、`whatsapp` | **共 26 个命名空间（249 项能力）**：<br>• 20 个受控命名空间：`http`、`protocol`、`proxy`、`browser`、`controlNodes`、`accountPool`、`mail`、`sms`、`totp`、`captchaVlm`、`webSession`、`documents`、`persistentData`、`runtime`、`tasks`、`state`、`emulator`、`nexbrowser`、`whatsapp`、`fs`（仅管理员）<br>• 6 个默认开放命名空间：`crypto`、`compress`、`blob`、`html`、`domain`、`sandbox` |

> **能力枚举边界说明**：
> - `totp`、`http`、`controlNodes`、`captchaVlm`、`runtime`、`state`、`documents`、`tasks`、`persistentData`、`fs` **仅能**写在 `manifest.json` 的 `capabilities` 中，不可写入 `TaskNodeRegistration.capabilities`（例如 TOTP 节点在 `TaskNodeRegistration.capabilities` 中只写 `browser` / `account_pool`，而把 `"totp"` 放在 `manifest.capabilities`）。
> - `TaskNodeRegistration.capabilities` 必须使用蛇形 `account_pool`、`web_session`，不要写成驼峰 `accountPool`、`webSession`。

---

## 节点契约与执行信号

### 节点定义 `TaskNodeRegistration`

每个独立执行单元通过 `describe().nodes` 注册（推荐使用 `@am/compat` 的 `nodeDefinition` 与 `observation`）：

```ts
import {
  CAPABILITY,
  NODE_RESULT,
  OBSERVATION_SOURCE,
  nodeDefinition,
  observation,
} from '@am/compat';

nodeDefinition({
  taskType: 'google',
  id: 'open_login_page',
  name: '打开登录页',
  group: '登录流程',
  handler: 'google.open_login_page',
  capabilities: [CAPABILITY.BROWSER],
  observations: [
    observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['google_sign_in', 'logged_in']),
    observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
  ],
  dataContract: {
    resultCodes: [
      { code: NODE_RESULT.SUCCESS, label: '成功' },
      { code: NODE_RESULT.FAILURE, label: '失败' },
    ],
    dataFields: [
      { key: 'email', label: '邮箱', type: 'string' },
      { key: 'url', label: '页面地址', type: 'string' },
    ],
  },
  exported: true,
  publicId: 'google:open_login_page',
  description: '打开登录入口页并识别当前页面状态',
  inputFields: ['entryURL', 'email', 'mode'],
  outcomes: [
    {
      signal: 'logged_in',
      label: '已在登录态',
      description: '跳过密码输入直接进入后续步骤',
      outputFields: ['email', 'url'],
    },
  ],
});
```

- **公开全局节点 ID 与 plugin 内唯一性**：同一插件内 `node.id` 与 `handler` 均必须唯一（无 `_2` 自动改名或克隆）。**仅 `exported: true` 的节点**会生成全局 `publicId`（未显式指定时默认为 **`<pluginId>:<nodeId>`**）且在同一 `ownerScope` 内全局唯一；非导出节点的 `PublicID` 强制为空，不可被 `nodeRef` 引用。同插件内部编排节点直接写局部 `id` 与 `handler`；跨插件引用则必须写 `nodeRef: "<pluginId>:<nodeId>"`。
- **`observations`（观察契约）**：每条观察声明为 `{ source: string, states?: string[] }`（使用 `observation(OBSERVATION_SOURCE.*, [...])` 构造）。宿主机规范了以下 **8 个 `OBSERVATION_SOURCE` 常量**：
  - `browser_page`（`OBSERVATION_SOURCE.BROWSER_PAGE`）
  - `browser_state`（`OBSERVATION_SOURCE.BROWSER_STATE`）
  - `emulator_ui`（`OBSERVATION_SOURCE.EMULATOR_UI`）
  - `http_response`（`OBSERVATION_SOURCE.HTTP_RESPONSE`）
  - `remote_api`（`OBSERVATION_SOURCE.REMOTE_API`）
  - `database_state`（`OBSERVATION_SOURCE.DATABASE_STATE`）
  - `internal_calculation`（`OBSERVATION_SOURCE.INTERNAL_CALCULATION`）
  - `command_output`（`OBSERVATION_SOURCE.COMMAND_OUTPUT`）
- **`dataContract`**：通过 `resultCodes`（`{ code, label, description? }[]`）和 `dataFields`（`{ key, label, type?, description? }[]`）约束节点允许返回的结果码与输出字段（声明了 `outcomes[].outputFields` 或 `outcomes[].resultCodes` 时，适配器会自动合并进 `dataContract`）。若节点返回未声明的 `resultCode` 或 `data` 键，宿主机将校验报错。

### 节点执行请求与返回结构

`executeNode(req: NodeRequest): NodeOutcome` 接收上下文对象：

| 属性 | 类型 | 说明 |
|------|------|------|
| `task` | `unknown` | 当前任务对象（已水合运行身份字段、配置与节点状态；内部子函数委托时不得丢弃 `req`） |
| `nodeId` | `string` | 当前工作流**步骤 ID**（`workflow.nodes[].id`） |
| `definitionNodeId` | `string` | 底层**定义节点 ID**（`desc.nodes[].id`） |
| `handler` | `string` | 当前节点绑定的处理器标识 |
| `input` | `Record<string, unknown>` | 按 `inputMapping` 解析后的显式输入参数字典 |
| `stepOutputs` | `Record<string, unknown>` | 前序节点产出的输出字典（按步骤 `id` 索引） |
| `batchAccount` | `unknown` | 批量账号信息（若当前为批量运行） |
| `parentTaskId` | `string` | 父任务 ID |
| `executionId` | `string` | 本次单轮执行的唯一 UUID |
| `workerId` | `string` | 当前执行线程工作器标识 |
| `runGeneration` | `number` | 当前运行代次 |
| `runIndex` | `number` | 当前运行序号 |

返回 `NodeOutcome`（推荐使用 `@am/sdk` 辅助函数构造）：

| 辅助函数 | 生成字段 | 典型用途 |
|----------|----------|----------|
| `outcomeComplete(data?, options?)` | `status: "complete"`，可选 `signal`、`resultCode`、`resultMessage`、`data` | 节点常规成功，未设 `signal` 时宿主机按 `"default"` 推进 |
| `outcomeSignal(signal, data?, options?)` | `status: options?.status ?? "complete"`，`signal` | 自定义信号条件分支路由 |
| `outcomeFailed(resultMessage, options?)` | `status: "failed"`，`signal: options?.signal ?? "failed"`，`resultCode: options?.resultCode ?? "failure"`，`resultMessage` | 业务或环境失败，进入失败转移 |
| `outcomeSkipped(options?)` | `status: "skipped"`，可选 `signal`、`resultCode`、`resultMessage`、`data` | 当前步骤无需执行 |

---

## 信号与流程转移（`transitions`）

工作流图通过 `transitions[nodeId][signal]` 驱动（在 TypeScript 中可使用 `workflowTransitions([...])` 传入边数组，适配器会自动按 `from` 和 `signal` 组装为嵌套映射）。**无论数组或对象形态，加载期校验均会拒绝空 `from`、空 `signal`、重复 `(from, signal)` 以及 `from`/`to`/`skipNodeIds`/`resetNodeIds` 越界节点引用**。宿主机不再为无出边节点自动补 `endFlow: true`，终结边必须显式声明 `endFlow: true`；此外，**`FlowTransition` 本身不承载 `resultCode`**，节点结果码统一由节点返回的 `NodeOutcome.resultCode` 控制，宿主机仅消费转移字段 `nextNode`、`intent`、`skipNodeIds`、`resetNodeIds`、`endFlow`、`failFlow`。

- **`NodeSignalDefault` (`"default"`)**：节点正常完成且未显式返回 `signal` 时的默认转移键（对应 `NODE_SIGNAL.DEFAULT`）。
- **`NodeSignalFailed` (`"failed"`)**：节点状态为 `"failed"` 且未显式指定其他信号时的默认失败转移键（对应 `NODE_SIGNAL.FAILED`）。
- **自定义业务信号**：如 `already_logged_in`、`two_factor_required`、`phone_rejected`、`rate_limited` 等，必须在对应节点的 `transitions` 中声明转移目标，否则运行期触发路由错误。

### `FlowSignalIntent` 与 `FlowTransition` 字段说明

`FlowSignalIntent` 仅包含以下 **5 个合法枚举值**：

- `"normal"`：常规顺序推进到下一节点
- `"jump"`：条件跳转（可配合 `skipNodeIds` 跳过中间节点）
- `"retry"`：回环重试（配合 `resetNodeIds` 重置指定节点状态）
- `"exit"`：按正常路径提前结束流程（配合 `endFlow: true`）
- `"failed"`：失败分支转移或失败结束流程（配合 `failFlow: true`）

| 字段 | 类型 | 说明 |
|------|------|------|
| `from` | `string` | 源节点步骤 ID（使用 `workflowTransitions` 数组写法时必填） |
| `to` / `nextNode` | `string` | 目标节点 ID（使用 `workflowTransitions` 写法时可用 `to`，序列化映射键为 `nextNode`） |
| `signal` | `string` | 触发信号名；`workflowTransitions` 中省略时默认填 `"default"` |
| `intent` | `"normal" \| "jump" \| "retry" \| "exit" \| "failed"` | 转移意图（数组写法省略时由适配器按 `signal`/`to`/`endFlow`/`failFlow` 自动推断） |
| `skipNodeIds` | `string[]` | 跳转过程中标记为 `skipped` 的中间节点 ID 列表（`intent === "normal"` 时不设置 `skipNodeIds`） |
| `resetNodeIds` | `string[]` | 回环重试时重置为 `idle` 状态的节点 ID 列表 |
| `endFlow` | `boolean` | 为 `true` 时直接终止流程 |
| `failFlow` | `boolean` | 为 `true` 时以失败终止流程 |

---

## 执行区间（`executionRanges`）

`executionRanges` 允许同一条工作流对外暴露多个可单独执行的区间（如 `full` 全流程、`manager_only`、`member_only` 等）。若声明 `executionRanges`，必须为合法数组且每项含非空 `id` 与非空 `label`（格式非法加载时直接报错拒载）；必须包含 `id: "full"` 的全量区间，且每个区间只能选择业务节点（不得显式包含 `lifecycle.initializeNodeId` 或 `lifecycle.finalizeNodeId` 节点，宿主机自动挂载首尾生命周期节点）。

```ts
executionRanges: [
  {
    id: 'full',
    label: '完整流程',
    segments: [{ fromNode: 'open_page', toNode: 'persist' }],
  },
  {
    id: 'verify_only',
    label: '仅校验',
    nodeIds: ['verify_account'],
  },
]
```

---

## 多线程并发模型与生命周期

要使任务支持并发，需在 `TaskTypeDefinition.runtimePolicy`（或工作流 `runtimePolicy`）中设置 `supportsConcurrency: true`，用户在启动任务或配置定时任务时即可指定 `concurrency > 1`。

1. **线程隔离字段**：每个工作线程拥有独立的 `workerId` 与每轮独立的 `executionId`。插件应将临时状态、控制节点作用域、代理租约绑定到当前执行上下文或 `task.id` + `workerId` / `executionId`，避免多线程共享固定硬编码键互相覆盖。
2. **单控制节点多 Agent 容量占用（`controlNodeCapacityUnits`）**：
   - 当重负载浏览器流程（例如高内存/高 CPU 的视频播放保活）需要单个控制节点占用多份 Agent 容量时，可在静态 `workflow.runtimeRequirements` 或动态 `runtimeRequirements(req)` 中声明 `controlNodeCapacityUnits`（合法范围 **`1..16` 的正整数**，缺省为 `1`；若通过动态钩子与静态声明合并，宿主机取较大值）。
   - **严格同机原子分配**：宿主机调度器与云平台扩容规划均要求**同一台 Agent 同时存在至少 `controlNodeCapacityUnits` 个空闲容量**才会分配，绝不跨机拼凑；单机最大容量小于所需容量单位的 Agent 与云平台既不会承接该任务，也不会被触发无效扩容。
   - **租户并发配额口径**：租户级 `nodeConcurrencyLimit` 仍按**物理控制节点数（1）**扣减，不因 `controlNodeCapacityUnits > 1` 翻倍扣减配额。
   - **动态声明示例（Google 刷油管占 2 容量）**：
     ```ts
     export function googleWorkflowControlNodeCapacityUnits(workflowID: string, config?: TaskConfig): number {
       if (workflowID !== WORKFLOW_PROTOCOL_LOGIN && workflowID !== WORKFLOW_BROWSER_LOGIN) {
         return 1;
       }
       return config?.module?.[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED] === true ? 2 : 1;
     }

     // 在 PluginDefinition.runtimeRequirements(req) 中按配置附加：
     const capacityUnits = googleWorkflowControlNodeCapacityUnits(wfId, normalized);
     if (capacityUnits > 1) {
       requirements.controlNodeCapacityUnits = capacityUnits;
     }
     ```
3. **资源租约与三层自动回收边界**：
   宿主机按以下三个层级自动回收运行资源：

   | 回收层级 | 触发时机 | 宿主自动执行的回收动作 |
   |----------|----------|------------------------|
   | **单次 JS 钩子调用级** | 每次钩子（`executeNode`、`action` 等）返回或异常退出时 | 释放当次 `webSession.acquire` / `tryAcquire` 租约、关闭当次 `protocol.open` 句柄、清理当次 `blob` 池 |
   | **单次迭代 / 运行代际级** | 单轮执行完成或异常中止时（`releaseExecutionResources`） | 按序执行：`FinalizeRuntimeProfile` → `ReleaseBrowserControlNode`（幂等 claim、归还借用浏览器会话、保存非临时档案、截屏、清管理员代理、释放控制节点）→ 关闭执行级 `ProtocolClient` → `Emulator.ReleaseScope(taskID)`（**仅匹配 `scopeId === taskID`**）→ 父任务级 `ControlNodes.ReleaseScope(taskID)`（仅当 `taskID` 不含 `"/run/"`）→ `DeleteTaskTree` |
   | **任务树级** | 非运行态 `ForceStop` / `Delete` / `failTask` 及并发受管任务整体退出时（`releaseTaskTreeResources`） | 在执行上述单次迭代回收之外，叠加调用 `ReleaseTaskProxy` 清理父任务级代理内存态 |

   以下 **3 类资源宿主机不会自动回收**，必须由插件主动释放：
   - **`accountPool.claimAccount` 认领的账号租约**：必须在收尾/异常路径显式调用 `accountPool.releaseTaskAccounts({ taskId })`；
   - **逐迭代代理租约（`proxy.releaseLease`）**：串行模式与每轮迭代结束时宿主机不会自动调用 `releaseLease`（仅在任务树级退出时清除内存态且不触发冷却/计数），插件需按轮次显式调用 `proxy.releaseLease({ taskId: workerId })`；
   - **自定义 `scopeId` 的模拟器实例**：宿主机自动回收仅匹配 `scopeId === taskID`，如 `emu_${taskId}_w${workerId}` 等自定义作用域需由插件在 `finally` 或收尾节点调用 `emulator.releaseScope({ scopeId, release })` 释放。
4. **批次钩子与失败收尾**：
   - `preflightBatchAccounts(req)`：在批量任务启动或预览前校验输入行格式与合法性，返回 `{ result, handled }`。
   - `classifyBatchResume(req)`：当任务开启 `account.batchResumeEnabled` 时，在认领前判定当前迭代是否应跳过，返回 `{ skip }`。
   - `classifyFailureSnapshot(req)`：节点返回 `failed` 后判定是否跳过失败页面 HTML 快照采集，返回 `{ skip }`。
   - `resetTaskState(req)`：任务触发「重置」按钮时调用，用于清理插件侧载中间态。
5. **并行运行期模块配置补丁（`runtime.patchModuleSettings`）**：
   - 同代次内按父任务写锁串行提交并校验代次有效性（失效代次拒写且保存失败整笔回滚不发布）；
   - 锁内先按顺序逐组处理可选 `fillIfEmpty`（组内全部目标均缺失、`null` 或空白字符串时才一次写入整组深拷贝；`0`、`false`、数组、对象视为有值并跳过整组；已写入值参与后续组判空），再应用显式 `set`，最后执行 `delete`；提交经标准 `Normalize/Prune` 归一并裁剪未声明字段；
   - 补丁提交后，随后进入的节点（含最终节点）与后续并发迭代读取到最新 `config.module`（含输入映射与任务 JSON 序列化），已经在途执行的节点仍保留当次入参快照；
   - 并行结果聚合与最终完成汇总保留已提交的 `config.module`，不会用过期快照覆盖新字段或复活已删键；
   - 方法返回的 `module` 对象为返回时副本，本地原地修改不会生效，后续变更须经 `runtime.patchModuleSettings` 提交。
6. **父运行数字游标、单执行临时状态与持久化数据边界**：
   - **父运行数字游标（`runtime.claimRunIndex` / `@am/compat` `runtimeClaimRunIndex(key, limit, peek?)`）**：需声明 `"runtime"` 且仅在任务节点 `executeNode` 中可用。宿主机在父运行内存 `runState` 中按 `(pluginID, key)` 维护零基游标，并在单锁内完成与非负整数 `limit` 的比较、领取和递增（`limit === 0` 或达上界返回 `-1` 且不推进，`peek: true` 只读查看）。游标跨串行轮间资源回收、并发子执行与同一调试任务单步切换保留，随完整停止、父条目移除、新启动或进程重启自然清零；过期代次或跨 `ownerScope` 回调一律拒绝，脚本入参不得覆盖插件、归属或执行身份。
   - **单执行临时状态（`runtime.stateGet` / `runtime.stateSet`）**：绑定当前单轮执行容器，并发 worker 间隔离、串行轮间回收，适合同一执行内跨节点（每次节点调用均为新 VM）交接本轮计划或临时数据。
   - **持久化数据（`persistentData.get` / `persistentData.update`）**：落盘保存于任务记录并跨重启保留，支持同锁原子 `append`，用于需持久沉淀的结果与跨启停游标。

---

## 跨插件节点复用

任何插件在 `describe().nodes` 中声明 `exported: true` 并提供 `publicId: "<pluginId>:<nodeId>"` 的节点，均可被其他插件的工作流直接编排，无需构建中间代理插件（如 `workbuddy:authorize`、`google:open-login-page` 等）。

### 工作流步骤节点引用 (`TaskFlowNodeRef`)

```ts
{
  id: 'authorize_workbuddy',
  nodeRef: 'workbuddy:authorize',
  onMissing: 'skip',
  missingSignal: '',
  inputMapping: {
    email: 'step.initialize.email',
    gatewayUrl: 'config.module.workbuddyGatewayUrl',
    loginMethod: 'literal:google',
  },
  outputPrefix: 'wb_',
}
```

### 字段契约详解

| 属性 | 类型 | 说明 |
|------|------|------|
| `id` | `string` | 本工作流内的局部步骤 ID（`transitions`、`lifecycle` 与 `executionRanges` 使用此 ID）。 |
| `handler` | `string` | 引用本插件内部节点时使用。**宿主机（`adapter.go`）**要求非 `nodeRef` 步骤的 `step.id` 严格匹配本插件 `desc.nodes[].id` 且若传 `handler` 须与 `node.handler` 一致；**官方插件契约与 `verify-contracts.mjs`** 进一步要求所有非 `nodeRef` 步骤**显式声明 `handler`** 且与 `node.handler` 一致。 |
| `nodeRef` | `string` | 跨插件引用目标节点时必填，格式为 `"<pluginId>:<nodeId>"`。 |
| `inputMapping` | `Record<string, string>` | 从当前上下文提取参数注入目标节点的 `req.input`。支持：<br>• `literal:<value>`：直接注入字面量字符串（如 `"literal:google"`）<br>• `config.<section>.<key>`：读取任务配置字段（如 `config.module.gatewayUrl`，必须显式写全路径，宿主不做 `input.*` 改写）<br>• `step.<localNodeId>.<key>`：读取同工作流前置局部步骤产出<br>• `account.<field>`：读取当前任务账号对象的对应字段路径 |
| `outputPrefix` | `string` | 目标节点返回的 `data` 存入后续 `stepOutputs` 时自动添加前缀（如 `wb_`），防止与本工作流重名字段冲突。 |
| `onMissing` | `"fail" \| "skip"` | 当目标跨插件节点不存在或未安装时的处理策略：<br>• `"fail"`（默认）：宿主机拒绝创建/校验该工作流并报错<br>• `"skip"`：允许软依赖存在——目标节点缺失时跳过执行，并触发 `missingSignal` 指定信号继续流转。 |
| `missingSignal` | `string` | 配合 `onMissing: "skip"` 使用，指定目标节点缺失时发出的信号名；**当 `missingSignal` 为空字符串 `""` 或省略时，宿主机默认触发 `NodeSignalDefault`（`"default"`），而不是 `"skipped"`**。 |

> **最佳实践**：若工作流仅在目标插件已安装时附加步骤（如 Google 开通后可选同步 WorkBuddy 授权），配置 `onMissing: "skip"` 与 `missingSignal: ""` 后，应在 `transitions['authorize_workbuddy']` 中为 `default`（或你指定的非空 `missingSignal`）配置正常后继流转（例如 `{ from: 'authorize_workbuddy', to: 'auto-provision', signal: 'default' }`），确保目标插件未安装时主流程依然完整闭环。
