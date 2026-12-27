# WorkBuddy 插件

WorkBuddy 插件负责将账号池中的账号通过 Google OAuth 完成 WorkBuddy 平台授权，并向其它任务插件提供可复用的授权节点 `workbuddy:authorize`。

---

## 1. 设计结构

### 1.1 模块与任务类型

| 字段 | 值 |
| --- | --- |
| 模块 ID（`moduleId`） | `workbuddy` |
| 任务类型 ID（`taskType`） | `workbuddy` |
| 默认工作流（`defaultWorkflow`） | `authorize` |
| 执行方式（`executionKind`） | `browser` |
| 持久化命名空间 | `workbuddy` |
| 并发支持 | 支持并发执行（`runtimePolicy.supportsConcurrency: true`） |
| 声明能力（`manifest.capabilities`） | `http`、`browser`、`controlNodes`、`accountPool`、`proxy`、`webSession`、`runtime` |

### 1.2 工作流与节点清单

`authorize` 工作流包含 3 个编排步骤，完整执行范围 `full` 对应业务步骤 `workbuddy-authorize`：

1. `initialize`（处理器 `workbuddy.authorize.initialize`）：校验网关配置与登录方式，从账号池解析并占用目标账号（默认池为 `google`）；若账号已完成 WorkBuddy 授权则直接发送跳过信号（不调用 `proxy.resolveBrowser` 或 `controlNodes.initBrowser`）。其余运行无论任务 `proxy.source` 为空、`none` 或显式模式，均向宿主 `proxy.resolveBrowser` 透传探测目标 `https://accounts.google.com/generate_204` 与 `https://www.workbuddy.ai/login`；仅显式代理模式要求返回启用绑定，默认路径允许宿主返回直连（`enabled: false`），且仅在获得启用绑定时调用 `runtime.setRunProxy`、保存运行代理绑定并传给浏览器控制节点。
2. `workbuddy-authorize`（引用导出节点 `authorize`，处理器 `workbuddy.authorize`）：通过 `inputMapping` 接收网关与账号上下文，检查去重状态后在浏览器中完成授权页登录、确认与网关状态轮询，并将授权结果写入账号侧载字段。
3. `complete`（处理器 `workbuddy.authorize.complete`）：汇总前置节点结果（前置节点失败即使 `resultMessage` 为空或非字符串也回退为 `WorkBuddy 授权失败`，不误判为成功），释放浏览器控制节点、任务代理以及账号占用。

### 1.3 信号流转

```
initialize
  ├─ ok                 -> workbuddy-authorize
  ├─ already_authorized -> complete
  └─ failed             -> complete

workbuddy-authorize
  ├─ authorized         -> complete
  ├─ already_authorized -> complete
  └─ failed             -> complete

complete
  ├─ ok     -> 结束流程（success）
  └─ failed -> 结束流程（failure）
```

### 1.4 账号侧载字段与支持账号池

插件向账号池注册命名空间为 `workbuddy`、分组为 `WorkBuddy` 的 4 个侧载字段，作用于以下 8 个账号池：
`google`、`outlook`、`outlook_alias`、`qq`、`qq_alias`、`cloudflare`、`icloud`、`umgc`。

| 字段键（`key`） | 显示名称 | 默认值 | 默认可见 | 展示与枚举值 |
| --- | --- | --- | --- | --- |
| `authorizationStatus` | 授权状态（`WorkBuddy授权状态`） | `pending` | 是 | `badge`：`pending`（未授权，`muted`）、`authorized`（已授权，`success`）、`failed`（未授权，`danger`） |
| `uid` | UID（`WorkBuddy UID`） | — | 是 | 文本徽章，记录网关返回的用户唯一标识 |
| `region` | 地区（`WorkBuddy 地区`） | — | 否 | 国际版区码枚举（`SG`、`US`、`AU`、`DE`、`GB`、`ID`、`IN`、`JP`、`MY`、`PH`、`RU`、`TH`、`VN`、`HK`、`TW`、`CN`、`OTHER`） |
| `authorizedAt` | 授权时间（`WorkBuddy 授权时间`） | — | 否 | RFC3339 时间戳 |

### 1.5 跨插件依赖与被调用关系

- **向外提供能力**：声明并导出 `workbuddy:authorize`（`exported: true`），供外部工作流（例如 `google`、`x` 等插件的注册或养号流程）通过跨插件节点引用直接复用 WorkBuddy OAuth 授权能力。
- **协议模式浏览器借用**：当 `workbuddy:authorize` 运行在协议工作流（如 `runtime.workflow` 包含 `protocol`、或传入 `executionKind: "protocol"` / `borrowBrowser: true`）或当前任务未预先初始化浏览器控制节点时，节点自动通过 `controlNodes.borrowBrowserForProtocol` 临时借用并同步浏览器控制节点完成页面授权，无需调用方手动切换执行模式。

---

## 2. 运行与配置

### 2.1 任务设置项

| 设置块 | 配置键 | 标签 | 控件类型 | 默认值与说明 |
| --- | --- | --- | --- | --- |
| 账号（`account`） | `account.source` | 账号来源 | `select` | 默认 `google`；侧载字段与导出节点覆盖 8 个账号池，但独立 `authorize` 工作流 `validateConfig` 仅允许 `google`（其它来源抛 `UNSUPPORTED_ACCOUNT_POOL`） |
| 账号（`account`） | `account.statusFilters` | 账号池状态 | `multiSelect` | 默认 `["normal"]`，动态来源 `accountStatus` |
| 账号（`account`） | `account.groupFilters` | 分组筛选 | `multiSelect` | 默认 `[]`，动态来源 `accountGroup` |
| 代理（`proxy`） | `proxy.*` | 代理服务 | 标准代理块 | 默认 `source: "none"`，`rotationInterval: 1` |
| WorkBuddy 授权（`workbuddy_auth`） | `module.workBuddyGatewayUrl` | WorkBuddy 网关 | `text` | 必填，支持 `http://` 或 `https://` 基地址 |
| WorkBuddy 授权（`workbuddy_auth`） | `module.workBuddyApiToken` | 访问令牌 | `secret` | 必填，网关 Bearer 鉴权令牌 |
| WorkBuddy 授权（`workbuddy_auth`） | `module.workBuddyRegion` | 注册地区 | `select` | 默认 `SG`，动态选项 `workbuddyRegions`（国际版 15 个常用国家/地区） |
| WorkBuddy 授权（`workbuddy_auth`） | `module.workBuddyLoginMethod` | 登录方式 | `select` | 默认 `google`，动态选项 `workbuddyLoginMethods` 仅提供 `google`（`normalizeLoginMethod` 拒绝非 `google` 值） |

`workbuddyRegion` 经 `normalizeRegionForConfig` 归一化为国际版大区码（缺省 `SG`）；调用网关创建授权会话时仅允许 `SG` 与 `US`（其余有效 ISO 两位代码会在授权请求中映射或提示地区说明）。

### 2.2 外部能力与网络前置

1. **WorkBuddy 网关接口**：插件通过 `http.request` 调用 `GET {gatewayUrl}/api/auth/start`、轮询 `GET {gatewayUrl}/api/auth/status?state=...`，请求头携带 `Authorization: Bearer {apiToken}`。
2. **账号池与持久化**：从账号池获取目标邮箱账号，授权成功后通过 `accountPool.setPluginData` 写入 `authorizationStatus=authorized`、`uid`、`region`、`authorizedAt`。
3. **浏览器控制与网络预检**：非跳过运行下，`initialize` 始终在调用 `proxy.resolveBrowser` 时传入探测目标 `https://accounts.google.com/generate_204` 与 `https://www.workbuddy.ai/login`（即使任务 `proxy.source` 为空或 `none`）；宿主返回直连（`enabled: false`）且任务为默认模式时初始化成功但不调用 `runtime.setRunProxy`、不保存代理绑定，并将浏览器会话持久化模式默认设为 `account`。

### 2.3 并发与调试方式

- **并发**：`authorize` 支持多任务并发占用账号并独立驱动浏览器节点完成授权。
- **调试**：节点日志通过 `am.log.info` / `am.log.warn` 输出账号占用、已授权跳过、页面跳转与 OAuth 回调详情；单测可直接通过 `@am/sdk/testing` 的 `withMockAm` 注入宿主桩运行。

---

## 3. 节点与对外调用契约

### 3.1 `initialize`（内部初始化节点）

- **处理器**：`workbuddy.authorize.initialize`
- **入参（`input` / `config.module`）**：`gatewayUrl`、`apiToken`、`region`、`loginMethod`
- **输出字段**：`pool`、`accountId`、`email`、`pluginData`
- **信号**：
  - `ok`（`resultCode: "success"`）：账号与浏览器就绪。
  - `already_authorized`（`resultCode: "success"`）：账号侧载 `authorizationStatus === "authorized"`，跳过后续授权步骤。
  - `failed`（`resultCode: "failure"`）：参数校验、账号取号或浏览器初始化失败。

### 3.2 `workbuddy:authorize`（对外导出授权节点）

- **公开节点 ID**：`workbuddy:authorize`（`id: "authorize"`、`exported: true`、`handler: "workbuddy.authorize"`）
- **所需能力**：`account_pool`、`browser`、`proxy`、`web_session`

#### 入参（`req.input` 与上下文回退）

当外部插件未显式传入某个账号字段时，节点按 `req.input` -> `req.batchAccount` -> `req.task.account` -> 运行时任务配置（`task.config` / `stepOutputs`）依次解析：

| 参数名 | 类型 | 必填 | 来源与说明 |
| --- | --- | --- | --- |
| `gatewayUrl` | `string` | 是 | WorkBuddy 网关地址（`http://` 或 `https://`）；未传时可从所属模块/环境变量配置传入 |
| `apiToken` | `string` | 是 | WorkBuddy 网关访问令牌（Bearer Token） |
| `region` | `string` | 否 | 国际版目标注册地区代码，默认 `SG` |
| `loginMethod` | `string` | 否 | 授权登录方式：仅支持 `google`（默认；传其它值将抛出 `UNSUPPORTED_LOGIN_METHOD`） |
| `pool` | `string` | 条件必填 | 账号池名称（例如 `google`、`outlook`）；在 `authorize` 自身流程由 `initialize` 传入 |
| `accountId` | `string` | 条件必填 | 账号池内的账号唯一 ID，用于回写 `accountPool.setPluginData` |
| `email` / `accountEmail` | `string` | 否 | 待授权账号邮箱地址；用于日志标识及 Google 账号选择 |
| `pluginData` | `object` | 否 | 账号当前侧载数据映射（支持 `{ workbuddy: {...} }` 或扁平字段映射），用于判断是否 `already_authorized` |
| `executionKind` | `string` | 否 | 当外部以 `"protocol"` 方式运行时用于识别协议模式 |
| `borrowBrowser` | `boolean` | 否 | 显式要求通过 `controlNodes.borrowBrowserForProtocol` 临时借用浏览器 |

#### 信号与输出字段

| 信号 | `resultCode` | 输出字段（`data`） | 说明 |
| --- | --- | --- | --- |
| `authorized` | `success` | `uid`、`region`、`nickname`、`regionNote` | 浏览器完成授权且网关确认登录成功，账号侧载写入 `authorized` |
| `already_authorized` | `success` | `uid`、`region` | 账号侧载已标记 `authorized`，直接跳过浏览器操作 |
| `failed` | `failure` | `error` | 参数无效、页面风控/错误、授权超时或回写异常，侧载更新为 `failed`（`pending` 除外） |

### 3.3 `complete`（收尾节点）

- **处理器**：`workbuddy.authorize.complete`
- **入参**：`failure`（可选错误摘要）、`signal`（可选上游信号）
- **行为**：释放浏览器控制节点、归还任务代理并释放占用账号。
- **信号**：`ok`（`resultCode: "success"`）、`failed`（`resultCode: "failure"`）。
