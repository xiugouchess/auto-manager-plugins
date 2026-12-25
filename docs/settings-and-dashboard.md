# 任务设置与运行仪表盘

AutoManager 通过声明式配置系统驱动前端表单渲染、显隐联动、参数标准化及任务运行期间的实时监控指标。

## 任务配置钩子与持久化约定

插件通过以下配置钩子参与任务配置的初始化、标准化与启动检查：

1. **加载期按模块预热**：`NewExternalPlugin` 初始化时会针对 `describe().modules` 中的每个模块调用一次 `defaultConfig({ module })` 与 `normalizeConfig({ module, config })`；若返回非 `UNSUPPORTED_OPERATION` 异常或非法 JSON，插件直接拒载。预热验证后的默认配置会被缓存在适配器的 `defaultConfigCache` 中；运行期 `normalizeConfig` 失败时，宿主机记录错误并回退到已验证的默认配置。
2. **创建与保存阶段**：由 `defaultConfig` 提供初始默认配置，保存时经 `DefaultConfig + MergeCommonTaskConfig + Normalize + Prune` 全量覆盖模板（不与数据库中的旧配置合并）。保存阶段**不做业务阻断校验**，也不会清空已存在的 `persistentData`、WebSession 会话数据或未变更筛选条件下的代理状态；不支持的 `webSession.persistenceMode` 会被归一化回 `defaultWebSessionPersistenceMode`。
3. **`settingsSchema` 键对齐约束**：工作流 `settingsSchema` 中声明的所有 `module.<key>` 必须存在于 `defaultConfig().module` 中或能被 `normalizeConfig()` 显式保留，且不包含未展开的 `${...}` 模板键名。
4. **启动校验阶段**：任务启动时依次执行静态选项校验（不调用远端 `settingOptions`）、`bound_account` 非空校验、`validateConfig` 与 `normalizeConfig` 幂等性校验（归一化前后序列化结果不一致时返回 `task config is not in the current format`）。**`validateConfig` 的返回值被宿主机丢弃**，仅靠抛出 `Error` / `AmError` 拒绝启动；录入内容的细粒度字段校验交由初始化节点在执行时完成。

---

## 顶层 `runtime` 设置与 4 大内置通用设置块

宿主机在每条工作流设置的最前方自动生成顶层「运行设置」分区，并支持在 `WorkflowDefinition.settingsSchema` 中通过 `settingsSection({ id, label, block: SETTING_BLOCK.* })` 复用以下 4 个标准内置设置块（`SETTING_BLOCK`：`account`、`proxy`、`sms`、`emulator`）。

### 1. 顶层运行设置（`runtime` & `webSession`）

控制执行范围、异常行为、调试模式、释放截图与会话持久化策略：

| 键名 | 控件 | 说明 |
|------|------|------|
| `runtime.workflow` | `select` | 当前执行的工作流 ID（创建任务时选定并写入 `config.runtime.workflow`） |
| `runtime.executionRange` | `select` | 执行区间（当工作流声明了 `executionRanges` 时自动渲染，默认 `full`） |
| `runtime.autoErrorAction` | `select` | 异常处理：`none`（无操作）或 `pause`（暂停） |
| `runtime.executionMode` | `select` | 调试运行模式：`auto`（关闭）、`debug`（开启单步断点）或 `log`（仅日志） |
| `runtime.releaseScreenshot` | `select` | 释放浏览器前截图策略：`none`（关闭）、`failed`（仅失败时）、`always`（每次），仅 `executionKind === "browser"` 工作流显示 |
| `webSession.persistenceMode` | `select` | 会话持久化策略：`temporary`（临时数据）、`task`（按任务保存）、`account`（按账号保存）、`bound_account`（绑定账号，按所填账号对应的独立档案持久化），由工作流 `webSessionPersistenceModes` 驱动 |
| `webSession.boundAccount` | `input` | 绑定账号名（当 `webSession.persistenceMode === "bound_account"` 时由宿主机自动渲染「账号绑定」通用设置块，任务运行时自动挂载对应账号档案，便于用户先手动登录再由任务复用登录态） |

> - 并发线程数 `concurrency` 与执行次数 `runCount` 属于任务启动参数 `RunOptions`（在点击启动弹窗或定时计划 `TaskSchedule` 中配置），不存储在 `config.runtime` 下。
> - **核心拥有边界**：`workflow` / `boundAccount` 设置区、`runtime` / `webSession` 作用域、`runtime.*` / `webSession.*` 设置项及静态 `runtimeRequirements.webSession` 均由任务核心拥有，插件不可自行声明；核心会在 `normalizeConfig` 前后对 `runtime` 与 `webSession` 做快照保护。
> - **持久化模式声明约束**：`"temporary"` 为 `"browser"` / `"protocol"` 的隐式内置模式，不可写入 `webSessionPersistenceModes`（写入将导致加载期校验失败）；`"api"` 与 `"emulator"` 不可声明 `webSessionPersistenceModes` 或 `defaultWebSessionPersistenceMode`。保存时不支持的模式会归一化回 `defaultWebSessionPersistenceMode`；启动时当模式为 `"bound_account"` 时校验 `webSession.boundAccount` 非空。

### 2. 账号设置块（`SETTING_BLOCK.ACCOUNT` = `"account"`）

在 `settingsSchema` 中声明 `block: SETTING_BLOCK.ACCOUNT` 后（插件通常在此分区内提供 `account.source` 下拉项），宿主机自动补全以下标准取号字段：

| 键名 | 控件 | 说明 |
|------|------|------|
| `account.source` | `select` | 账号源（由插件按业务需要声明选项，如各账号池名称及 `"manual"` 手动填写） |
| `account.statusFilters` | `multiSelect` | 账号池状态过滤（`optionsSource: "accountStatus"`） |
| `account.groupFilters` | `multiSelect` | 分组过滤（`optionsSource: "accountGroup"`，支持搜索） |
| `account.accountSelectionMode` | `select` | 获取方式：`auto`（自动获取）或 `generate`（自动生成，仅 `cloudflare` / `icloud` 账号源可用） |
| `account.accountDomain` | `select` | 域名选择（仅 `account.source === "cloudflare"` 时可见） |
| `account.mailReceiverId` | `select` | 收件账号（`optionsSource: "icloudMailReceiver"`，仅 `icloud` + `generate` 模式可见） |
| `account.manualAccounts` | `textarea` | 手动批量账号输入（支持弹窗批量编辑，自动触发 `preflightBatchAccounts`） |
| `account.batchResumeEnabled` | `switch` | 批量续跑模式：仅 `manual` 账号源可见，跳过本批次已完成账号 |
| `account.emailCodeTimeoutSeconds` | `number` | 邮件验证码等待超时秒数（默认 `90`） |

### 3. 代理设置块（`SETTING_BLOCK.PROXY` = `"proxy"`）

声明 `block: SETTING_BLOCK.PROXY`（可选指定 `configScope` 如 `"primeProxy"` 支持双代理，或 `proxySettingsMode: "selection"` 仅保留来源/节点选择项而不包含轮换参数）后注入：

| 键名 | 控件 | 说明 |
|------|------|------|
| `proxy.source` | `select` | 代理来源：`none`（关闭）、`resin`、`resin_manual`（Resin 手选）、`manual`（手动填写）、`nex`（Nex 短效代理） |
| `proxy.manualMode` | `select` | 手动填写模式：`single`（单节点）或 `multiple`（多节点） |
| `proxy.manualProxy` / `proxy.manualProxies` | `input` / `textarea` | 单节点代理地址或每行一个的多节点代理列表 |
| `proxy.manualTimezone` | `select` | 手动代理关联时区（`optionsSource: "kernel.timezones"`） |
| `proxy.resinSelectedIp` | `select` | Resin 手选出口 IP（`optionsSource: "proxy.resinEgressIPs"`） |
| `proxy.resinSubscriptionIds` | `select` | Resin 订阅源（`optionsSource: "proxy.resinSubscriptions"`） |
| `proxy.resinCountryCode` / `resinRegionPlaceId` / `resinCityPlaceId` | `select` | Resin 国家 / 省份 / 城市级联筛选 |
| `proxy.resinResidentialOnly` | `select` | 仅家宽出口开关（`"false"` / `"true"`） |
| `proxy.nexCountryCode` | `select` | Nex 代理国家选择（`optionsSource: "country"`） |
| `proxy.rotationInterval` | `number` | 运行更换次数（最小 `1`） |
| `proxy.cooldownMinutes` | `number` | 失败/限流冷却分钟数 |
| `proxy.stickyEnabled` | `select` | 粘性代理开关（`"false"` / `"true"`） |

### 4. 短信设置块（`SETTING_BLOCK.SMS` = `"sms"`）

声明 `block: SETTING_BLOCK.SMS` 后注入：

| 键名 | 控件 | 说明 |
|------|------|------|
| `sms.enabled` | `select` | 是否启用短信接码（`"false"` / `"true"`） |
| `sms.provider` / `sms.country` | `select` | 服务商（`sms.providers`）与国家选择（`sms.countries`） |
| `sms.countryMode` | `select` | 国家模式：`normal`（正常）或 `exclude`（排除国家） |
| `sms.excludeVirtualNumbers` | `select` | 禁用虚拟号码（`"false"` / `"true"`，仅 `exclude` 模式可见） |
| `sms.minPrice` / `sms.maxPrice` / `sms.tier` | `input` | 最低购买价、价格上限、指定档位 |
| `sms.resendLimit` / `sms.timeoutSeconds` / `sms.pollInterval` | `number` | 验证码重发上限、超时秒数与轮询间隔 |
| `sms.reuseLimit` / `sms.acquireLimit` / `sms.acquireTimeoutSeconds` | `number` | 复用次数、取号次数与取号超时 |

### 5. Android 模拟器设置块（`SETTING_BLOCK.EMULATOR` = `"emulator"`）

声明 `block: SETTING_BLOCK.EMULATOR` 后注入（适用于 `executionKind: "emulator"` 工作流）：

| 键名 | 控件 | 说明 |
|------|------|------|
| `emulator.mode` | `select` | 实例来源：`clone_template`（克隆模板）、`reuse_instance`（复用实例）、`create_fresh`（全新新建） |
| `emulator.targetAgentId` | `select` | 目标宿主 Agent（`optionsSource: "emulatorAgent"`，空为自动） |
| `emulator.templateIndex` | `select` | 模板实例索引（仅 `clone_template` 可见，`optionsSource: "emulatorInstance"`） |
| `emulator.vmIndex` | `select` | 指定复用的实例索引（仅 `reuse_instance` 可见，`optionsSource: "emulatorInstance"`） |
| `emulator.androidVersion` | `select` | `"15"`（Android 15）或 `"12"`（Android 12）（仅 `create_fresh` 可见） |
| `emulator.proxyMode` | `select` | 单机代理模式：`transparent`（透明代理 Root）或 `http_proxy`（HTTP 代理 非 Root） |
| `emulator.hideWindow` | `switch` | 是否隐藏模拟器窗口 |
| `emulator.onSuccess` / `onFailure` / `onException` | `select` | 成功、失败或异常释放后的实例处置策略：`shutdown_delete`（关闭并删除）、`shutdown_keep`（关闭并保留）、`keep_running`（保持运行） |

---

## 自定义模块设置（`settingsSchema`）

使用 `@am/compat` 的 `settingsSection` 与 `settingsField` 声明工作流设置分区（`WorkflowDefinition.settingsSchema`），所有配置项以 `<scope>.<field>` 形式映射（通常为 `module.<key>`）。

### 支持的控件类型（`SETTING_CONTROL` & `controlType`）

`SETTING_CONTROL` 导出以下 **8 个标准控件常量**，赋值到 `TaskSettingItem.controlType`：

| `SETTING_CONTROL` 常量 | 值 | 渲染形态 | 常用配置与 `meta` |
|------------------------|----|----------|-------------------|
| `SETTING_CONTROL.TEXT` | `"text"` | 单行文本输入框 | `placeholder`, `width`, `layout` |
| `SETTING_CONTROL.INPUT` | `"input"` | 单行文本输入框（与 `text` 渲染相同） | `placeholder`, `width`, `layout` |
| `SETTING_CONTROL.SECRET` | `"secret"` | 密钥/密码输入框（前端默认以 `type="password"` 遮罩渲染并提供显隐切换按钮；设 `meta.multiline: true` 时保留多行换行符并提供隐藏态粘贴覆盖与多行弹窗遮罩编辑；数据库仍按配置原值保存） | `placeholder`, `width`, `layout`, `meta: { multiline }` |
| `SETTING_CONTROL.NUMBER` | `"number"` | 数字输入框（前端渲染普通文本输入框，不做原生 `min`/`max`/`step` 限制；空值或非有限数转为 `0`，除非设 `preserveRawNumber: true`） | `validation: { min, max }`（仅元数据，不自动执行通用校验）, `meta: { noNumberSpinner, preserveRawNumber }` |
| `SETTING_CONTROL.TEXTAREA` | `"textarea"` | 多行文本域（支持弹窗批量编辑；省略 `meta.splitMode` 时默认按 `/\r?\n|,/` 切分为字符串数组） | `placeholder`, `meta: { splitMode: 'lines' \| 'raw' }`（`'lines'` 按 `/\r?\n/` 切分；`'raw'` 保留原字符串） |
| `SETTING_CONTROL.SELECT` | `"select"` | 单选下拉框 | `options`, `optionsSource`, `meta: { searchable, searchPlaceholder }` |
| `SETTING_CONTROL.MULTI_SELECT` | `"multiSelect"` | 多选标签下拉框 | `options`, `optionsSource`, `meta: { displayCountLabel, searchable, searchPlaceholder, placeholder }` |
| — | `"actionMultiSelect"` | 与 `multiSelect` 共用多选标签下拉渲染器 | 同 `multiSelect` |
| `SETTING_CONTROL.SWITCH` | `"switch"` | 布尔开关（值为 `boolean` / `"true"` / `"false"`） | — |

> - `"password"` 不是合法的 `controlType` 名称；需遮罩输入的敏感设置项应使用 `SETTING_CONTROL.SECRET`（`"secret"`）。
> - `validation` 字段仅作为元数据透传，宿主机前端不会基于 `validation` 自动执行通用范围或格式校验；最终业务校验由 `validateConfig` 或初始化节点完成。

### 分组同行布局（`layout: "grouped-inline"` 与 `meta.row`）

- 设置分区默认采用流式内联布局（`layout: "inline"`）；支持设置项通过 `width` / `layout` 指定预设尺寸类（`"small"`、`"medium"`、`"wide"`）或 CSS 长度值（如 `"160"` / `"220px"`）。
- 当分区声明 `layout: "grouped-inline"` 时，宿主机前端会按每个设置项的 `meta.row` 数值分组并按升序分行渲染（同一 `row` 值放于同一水平行）。
- 分区可声明 `quickFills?: TaskSettingQuickFill[]`（含 `id`、`label`、`title`、`placeholder`、`submitLabel`、`visibility`、`row`）挂载通用「一键填写」按钮与弹窗，提交后由宿主机经 `POST /api/task-runs/quick-fill` 调用插件 `quickFill()` 钩子解析并将返回的已声明字段批量写入内存草稿（宿主机强制拦截 `runtime.*`、`webSession.*` 与未声明字段）。

### 条件显隐（`visibility` & `VISIBILITY_OP`）

支持基于配置键（如 `module.mode`、`runtime.workflow`、`account.source`、`proxy.source` 等，以及特殊键 `task.module`）的布尔组合显隐控制：

```ts
import { OPTIONS_SOURCE, SETTING_CONTROL, VISIBILITY_OP, settingsField } from '@am/compat';

settingsField({
  key: 'module.oauthClientId',
  label: 'OAuth 客户端',
  controlType: SETTING_CONTROL.SELECT,
  optionsSource: 'googleOAuthClient',
  visibility: {
    all: [
      { key: 'runtime.workflow', op: VISIBILITY_OP.IN, values: ['protocol_login', 'browser_login'] },
      { key: 'module.manualAddOAuthMode', op: VISIBILITY_OP.NOT_IN, values: ['auto'] },
    ],
  },
});
```

- 组合逻辑：顶层或条件组支持 `all`（全部条件为真）与 `any`（任一条件为真），条件项自身也可使用 `op: 'all' | 'any'` 配合 `children` 嵌套。
- `VISIBILITY_OP`（`@am/compat` 导出的 5 个常量）：
  - `VISIBILITY_OP.IN` (`"in"`)：当前值（或数组任一元素）包含于 `values`
  - `VISIBILITY_OP.NOT_IN` (`"notIn"`)：当前值不包含于 `values`
  - `VISIBILITY_OP.EQUALS` (`"equals"`)：保留常量标识（实际支持的运算符为 `in`、`notIn`、`contains`、`notContains`、`nonEmpty`、`empty` 及分组 `all`、`any`；等值判断请优先使用 `VISIBILITY_OP.IN` 配合单元素 `values: ['...']`）
  - `VISIBILITY_OP.NON_EMPTY` (`"nonEmpty"`)：存在非空白字符值
  - `VISIBILITY_OP.EMPTY` (`"empty"`)：全部为空或空白字符

### 动态选项源（`OPTIONS_SOURCE`）

除静态 `options: [{ value, label, searchText?, visibility? }]` 外，`OPTIONS_SOURCE` 提供以下 **9 个标准常量**：

| `OPTIONS_SOURCE` 常量 | 值 | 数据来源 |
|-----------------------|----|----------|
| `OPTIONS_SOURCE.ACCOUNT_PLUGIN_FIELD` | `"accountPluginField"` | 从模块声明的 `accountPluginFields` 读取枚举选项（需配合 `meta: { pluginFieldKey: '<fieldKey>' }`） |
| `OPTIONS_SOURCE.ACCOUNT_STATUS` | `"accountStatus"` | 账号池基础状态枚举（`normal`、`disabled`、`invalid`） |
| `OPTIONS_SOURCE.ACCOUNT_GROUP` | `"accountGroup"` | 当前所选账号池（`account.source`）的分组列表 |
| `OPTIONS_SOURCE.CLOUDFLARE_DOMAIN` | `"cloudflareDomain"` | 系统设置的 Cloudflare 邮箱域名列表 |
| `OPTIONS_SOURCE.COUNTRY` | `"country"` | 宿主机内置国家/地区列表（ISO2 + 中文名 + 英文名） |
| `OPTIONS_SOURCE.ICLOUD_MAIL_RECEIVER` | `"icloudMailReceiver"` | 可用的 iCloud 收件器账号列表 |
| `OPTIONS_SOURCE.RESIN_COUNTRY` | `"resinCountry"` | Resin 代理可用国家列表 |
| `OPTIONS_SOURCE.EMULATOR_AGENT` | `"emulatorAgent"` | 就绪 Android 模拟器 Agent 列表 |
| `OPTIONS_SOURCE.EMULATOR_INSTANCE` | `"emulatorInstance"` | 目标 Agent 下的模拟器实例列表 |

此外，通用代理/短信设置块内部还会使用 `proxy.resinEgressIPs`、`proxy.resinSubscriptions`、`proxy.resinCountries`、`proxy.resinRegions`、`proxy.resinCities`、`sms.providers`、`sms.countries`、`kernel.timezones` 等专用选项源；**任何未命中上述内置分支的自定义 `optionsSource` 字符串**，都会透传给插件的 `settingOptions({ module, config, item })` 钩子动态拉取。

### 对接外部平台与动态选项

插件可在 `settingsSchema` 中声明自身的 `module.*` 配置字段，并在 `settingOptions({ module, config, item })` 钩子中根据当前配置动态生成下拉选项。需要随草稿字段变化刷新的远端下拉，可在该字段的 `meta.optionsDependsOn` 中填写依赖配置键数组，例如 `['module.platformType', 'module.platformUrl', 'module.adminKey']`。依赖键值变化时，远端选项缓存键随之变化，旧缓存不会被复用。缺少必填平台参数时，`settingOptions` 应直接抛出明确错误。插件通过 `am.http.request` 自行请求外部平台接口，并将响应映射为 `{ options: [{ value, label }], handled: true }`。

若配置值变化需要联动计算回填字段，可实现 `settingConfigValues({ module, config, key })` 钩子返回 `{ values, handled: true }`。

---

## 工作流运行仪表盘与策略声明

在 `WorkflowDefinition` 上声明以下字段，直接驱动任务详情页指标卡片、运行结束汇总日志、运行期信号交互及前置依赖检查：

### 1. `runStatistics` & `runInfo` & `runPolicy`

```ts
const stats = [
  { code: 'success', label: '成功', resultCodes: ['success'] },
  { code: 'failure', label: '失败', resultCodes: ['failure'] },
];

{
  runStatistics: stats,
  // runInfo 由宿主机按 runStatistics + completed / threads / average 自动派生，无需自定义
  runPolicy: {
    progressLogProjectionStrategy: 'replace_by_slot', // 'append' | 'replace_by_slot' | 'suppress'
    progressLogScope: 'node_run',                     // 'node_run' | 'task_run'
    statsAggregationStrategy: 'result_code',          // 'result_code'
  },
}
```

- **`runStatistics: RunStatisticDefinition[]`**：每项 `{ code, label, resultCodes?: string[] }`，宿主机按节点结果码累加到 `task.runStats[code]`。
- **`runInfo`（宿主自动派生）**：运行仪表盘指标由宿主机根据 `runStatistics` 加上固定三项指标（`completed`、`threads`（`visibility: "concurrent"`）、`average`）自动生成（`runInfoMetricsForStatistics`），插件在工作流上自定义的 `workflow.runInfo` 会被忽略。
- **`runPolicy: TaskRunPolicyDefinition`**：控制进度日志投影策略（`append` / `replace_by_slot` / `suppress`）、作用域（`node_run` / `task_run`）和统计聚合策略（`result_code`）。

### 2. `runSummary`

`RunSummaryDefinition` 格式为 `{ template?: string, includePhoneVerification?: boolean }`：

- `template` 中的 `{counterKey}` 占位符由宿主机在任务结束时从 `task.runSummaryCounters[counterKey]` 读取渲染（节点运行时通过 `am.runtime.addSummaryCounter({ counter, delta })` 累加）。

### 3. `runtimeActions`

`TaskRuntimeAction[]` 格式为 `[{ id, signal, nodeId? }]`（不含展示文案字段）：

- 宿主机在工作流设置栏右侧渲染「文本输入框 + 提交按钮」；提交后向任务（并发运行时按 `workerIndex` 定位）投递 `signal` 与可选输入值 `value`，节点调用 `am.runtime.waitSignal()` 接收 `{ actionId, signal, value?, nodeId?, submittedAt }`。
- `signal` 须填写非空字符串（例如 `signal: 'continue'`）；为空时 `Runner.SubmitSignal` 直接返回不入队。指定 `nodeId` 时，按钮仅在该节点 `running` 期间可点击。

```ts
// 在 WorkflowDefinition 中声明运行期动作
const runtimeActions = [
  { id: 'continue', signal: 'continue', nodeId: 'wait_input' },
];

// 在对应节点的 executeNode 中等待并消费信号
const sig = am.runtime.waitSignal() as {
  actionId: string;
  signal: string;
  value?: string;
  nodeId?: string;
  submittedAt: number;
};
// sig.signal === 'continue'，sig.value 为输入框提交的可选文本
```

### 4. `runtimeRequirements`

`RuntimeRequirements`（可声明在 `WorkflowDefinition.runtimeRequirements` 或由 `runtimeRequirements(req)` 钩子动态返回）：

支持布尔开关字段：`accountPool`、`workspaceInvite`、`browser`、`emulator`、`recaptchaSolver`、`recaptchaGPUOnly`、`hcaptchaSolver`、`mail`、`sms`、`proxy`、`protocol`、`webSession`、`whatsapp`（也可传 `capabilities: string[]` 由适配器自动映射）。

> **关于 WebSession 持久化**：只要工作流声明了 `webSessionPersistenceModes`（如 `['account', 'task']`，不含隐式内置的 `'temporary'`）且 `executionKind` 不为 `"api"` / `"emulator"`，宿主机即在运行设置区渲染 `webSession.persistenceMode`（以及支持 `'bound_account'` 时的 `webSession.boundAccount`），自动推导 `runtimeRequirements.webSession`，并在运行时按模式管理会话加载、落盘与代理/状态联动。
