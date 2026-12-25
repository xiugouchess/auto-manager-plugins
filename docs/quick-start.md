# 快速开始与 Manifest 规范

本指南介绍如何创建一个可编译、可单元测试、可直接打包上传至 AutoManager 宿主机的 TypeScript 插件。

> **规范总纲**：全部加载校验规则、唯一性约束、配置预热、运行上下文边界与 `verify-contracts` 自动化门禁详见 [插件严格契约与加载校验规范](plugin-specification.md)。

## 标准插件目录结构

每个插件位于 `plugins/<dir>/` 下，推荐采用以下文件布局：

```text
plugins/<dir>/
├── manifest.json       # 必填：插件元数据、权限声明、资源与工作台入口
├── README.md           # 推荐：插件功能、工作流与配置说明
├── src/
│   ├── index.ts        # 必填：构建入口，调用 registerPlugin(def)
│   └── ...             # 工作流、节点实现、配置与工具模块
├── test/
│   └── *.test.ts       # 推荐：基于 node:test 与 @am/sdk/testing 的单元测试
├── assets/             # 可选：随包分发的静态资源（需在 manifest.assets 声明）
└── ui/                 # 可选：工作台单页或嵌入式前端源码（Vite 打包为单文件 HTML）
```

## manifest.json 完整 Schema

宿主机解包 `.amplugin` 后首先读取根目录下的 `manifest.json`，并严格校验各字段：

```json
{
  "schemaVersion": 1,
  "id": "my_plugin",
  "name": "My Plugin",
  "version": "1.0.0",
  "description": "插件功能简介",
  "runtime": "js",
  "entry": "plugin.js",
  "audience": "all",
  "capabilities": [
    "http",
    "browser",
    "controlNodes",
    "accountPool",
    "proxy",
    "webSession",
    "runtime"
  ],
  "assets": [
    "assets/script.js",
    "assets/agent.apk"
  ],
  "workbench": {
    "title": "My Plugin 工作台",
    "icon": "puzzle",
    "pages": [
      {
        "id": "overview",
        "label": "控制台",
        "entry": "ui/index.html"
      },
      {
        "id": "pool_widget",
        "label": "快速入库",
        "entry": "ui/index.html#intake",
        "hostSlot": {
          "kind": "accountPool",
          "pool": "google",
          "placement": "above"
        }
      }
    ]
  },
  "hooks": {
    "tickIntervalSeconds": 5,
    "onTaskFinished": true
  }
}
```

### 字段说明

| 字段 | 类型 | 必填 | 约束与说明 |
|------|------|------|------------|
| `schemaVersion` | `number` | 是 | 固定填 `1`。 |
| `id` | `string` | 是 | 插件唯一 ID，必须满足正则 `^[a-z0-9][a-z0-9_-]{0,63}$`（1~64 位小写字母、数字、下划线或连字符，且以小写字母或数字开头）。 |
| `name` | `string` | 是 | 插件显示名称，非空。 |
| `version` | `string` | 是 | 语义化版本号（如 `"1.0.0"`），非空。 |
| `description` | `string` | 否 | 插件说明文本。 |
| `runtime` | `string` | 是 | 固定填 `"js"`。 |
| `entry` | `string` | 是 | 编译后的 JS 入口文件路径，固定填 `"plugin.js"`。 |
| `audience` | `string` | 否 | 访问受众：仅支持 `""`、`"all"`（省略或空串时默认归一化为 `"all"`，所有登录用户可用）或 `"admin_only"`（仅管理员可见与调用）。 |
| `capabilities` | `string[]` | 否 | 插件需请求的受控主机能力命名空间列表。省略或为空时仅可使用默认开放能力（`crypto.*`、`compress.*`、`blob.*`、`html.*`、`domain.*`、`sandbox.eval` 以及 `runtime.now`、`runtime.sleep`、`runtime.readAsset`）。**注意：`runtime.log`（含 `am.log.*`）及除上述三项外的全部 `runtime.*` 均必须在 `capabilities` 中声明 `"runtime"`**。 |
| `assets` | `string[]` | 否 | 打包在 `.amplugin` 内的只读静态资源相对路径列表（必须位于 `assets/` 下，不得以 `/` 开头或含 `..`），运行时通过 `runtime.readAsset` 读取。 |
| `workbench` | `object` | 否 | 插件工作台页面配置：`{ title, icon?, pages: [{ id, label, entry, hostSlot? }] }`。`entry` 必须位于 `ui/` 目录下（可带 `#hash`）。若插件目录存在 `ui/`，打包器要求必须在 `manifest.workbench.pages` 中静态声明页面才会打包 UI 产物。详见 [工作台 UI 与宿主样式继承](workbench-ui.md)。 |
| `hooks` | `object` | 否 | 后台与生命周期钩子：`tickIntervalSeconds`（`> 0` 时宿主机定期调用 `onTick`），`onTaskFinished`（为 `true` 时任务结束触发 `onTaskFinished`）。 |

### 允许声明的 `capabilities` 命名空间

除默认开放能力外，可在 `capabilities` 中按需声明以下全部 20 个受控命名空间：

`http`、`protocol`、`proxy`、`browser`、`controlNodes`、`accountPool`、`mail`、`sms`、`totp`、`captchaVlm`、`webSession`、`documents`、`persistentData`、`runtime`、`tasks`、`state`、`emulator`、`nexbrowser`、`whatsapp`、`fs`。

> - 默认开放能力仅包含：`crypto.*`、`compress.*`、`blob.*`、`html.*`、`domain.*`、`sandbox.eval`，以及 `runtime.now`、`runtime.sleep`、`runtime.readAsset`。调用 `am.log.info`/`warn`/`error`（底层派发为 `runtime.log`）必须声明 `"runtime"`。
> - `fs`（`fs.mkdir` / `fs.writeFile` / `fs.appendFile` / `fs.stat`）为**管理员专属宿主机落盘能力**，网关层无条件拒绝普通用户与个人插件（返回 `FORBIDDEN`）；涉及宿主机落盘的工作流应同时标记 `adminOnly: true`。

---

## 第一个 TypeScript 插件

在 `plugins/hello_demo/` 下创建两个最小文件即可完成一个可执行插件：

### 1. `plugins/hello_demo/manifest.json`

```json
{
  "schemaVersion": 1,
  "id": "hello_demo",
  "name": "Hello Demo",
  "version": "1.0.0",
  "description": "最小 HTTP 示例插件",
  "runtime": "js",
  "entry": "plugin.js",
  "audience": "all",
  "capabilities": ["http", "runtime"]
}
```

### 2. `plugins/hello_demo/src/index.ts`

```ts
import {
  outcomeComplete,
  outcomeFailed,
  registerPlugin,
  type DescribeResponse,
  type NodeOutcome,
  type NodeRequest,
} from '@am/sdk';
import {
  EXECUTION_KIND,
  NODE_RESULT,
  NODE_SIGNAL,
  OBSERVATION_SOURCE,
  SETTING_CONTROL,
  STATS_AGGREGATION_STRATEGY,
  configHelpers,
  nodeDefinition,
  normalizeCommonConfig,
  observation,
  settingsField,
  settingsSection,
  workflowTransitions,
  type TaskConfig,
} from '@am/compat';

const MODULE_ID = 'hello_demo';
const WORKFLOW_ID = 'hello_ping';
const NODE_PING = 'ping_endpoint';
const HANDLER_PING = 'hello_demo.ping_endpoint';

function defaultTaskConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_ID,
      executionRange: 'full',
    },
    module: {
      targetUrl: 'https://httpbin.org/get',
    },
  };
}

function normalizeTaskConfig(rawCfg: unknown): TaskConfig {
  const cfg = normalizeCommonConfig(rawCfg, defaultTaskConfig());
  const rawModule = cfg.module ?? {};
  const targetUrl =
    configHelpers.getString(rawModule, 'targetUrl') || 'https://httpbin.org/get';
  cfg.module = {
    ...rawModule,
    targetUrl,
  };
  return cfg;
}

function describe(): DescribeResponse {
  const stats = [
    { code: NODE_RESULT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: NODE_RESULT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const taskType = {
    id: MODULE_ID,
    name: 'Hello Demo',
    label: 'Hello Demo',
    persistenceNamespace: MODULE_ID,
    runtimePolicy: {
      supportsConcurrency: true,
    },
    observations: [
      observation(OBSERVATION_SOURCE.HTTP_RESPONSE, ['health_check']),
    ],
  };
  const workflow = {
    id: WORKFLOW_ID,
    moduleId: MODULE_ID,
    name: '基础探活流程',
    label: '基础探活流程',
    executionKind: EXECUTION_KIND.API,
    nodes: [{ id: NODE_PING, handler: HANDLER_PING }],
    lifecycle: {
      initializeNodeId: NODE_PING,
      finalizeNodeId: NODE_PING,
    },
    transitions: workflowTransitions([
      { from: NODE_PING, signal: NODE_SIGNAL.DEFAULT, endFlow: true },
      { from: NODE_PING, signal: NODE_SIGNAL.FAILED, endFlow: true, failFlow: true },
    ]),
    settingsSchema: [
      settingsSection({
        id: 'api',
        label: '接口设置',
        items: [
          settingsField({
            key: 'module.targetUrl',
            label: '目标 URL',
            controlType: SETTING_CONTROL.INPUT,
            placeholder: 'https://example.com/health',
          }),
        ],
      }),
    ],
    runStatistics: stats,
    // runInfo 由宿主机按 runStatistics + 固定 completed / threads / average 自动派生，插件自定义 runInfo 会被忽略
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
  };

  return {
    taskTypes: [taskType],
    modules: [
      {
        id: MODULE_ID,
        name: 'Hello Demo',
        type: MODULE_ID,
        typeDefinition: taskType,
        defaultWorkflow: WORKFLOW_ID,
        workflows: [workflow],
      },
    ],
    workflows: [workflow],
    nodes: [
      nodeDefinition({
        taskType: MODULE_ID,
        id: NODE_PING,
        name: '请求目标接口',
        handler: HANDLER_PING,
        observations: [
          observation(OBSERVATION_SOURCE.HTTP_RESPONSE, ['health_check']),
        ],
        dataContract: {
          resultCodes: [
            { code: NODE_RESULT.SUCCESS, label: '成功' },
            { code: NODE_RESULT.FAILURE, label: '失败' },
          ],
          dataFields: [{ key: 'statusCode', label: '状态码', type: 'string' }],
        },
      }),
    ],
  };
}

function executeNode(req: NodeRequest): NodeOutcome {
  const handler = String(req.handler ?? '').trim();
  if (handler !== HANDLER_PING) {
    return outcomeFailed(`未知节点处理器: ${handler}`);
  }
  const taskObj = (req.task ?? {}) as { config?: { module?: Record<string, unknown> } };
  const url = configHelpers.getString(taskObj.config?.module, 'targetUrl');
  if (!url) {
    return outcomeFailed('未配置目标 URL');
  }
  const res = am.http.request({
    method: 'GET',
    url,
    timeoutMs: 15000,
  });
  am.log.info('探活结果', { url, status: res.status });
  if (res.status >= 200 && res.status < 300) {
    return outcomeComplete(
      { statusCode: String(res.status) },
      { resultCode: NODE_RESULT.SUCCESS },
    );
  }
  return outcomeFailed(`请求返回状态码 ${res.status}`);
}

export const helloDemoPlugin = registerPlugin({
  describe,
  executeNode,
  defaultConfig: () => ({ config: defaultTaskConfig() }),
  normalizeConfig: (req) => {
    const payload = (req as { config?: unknown } | undefined)?.config;
    return { config: normalizeTaskConfig(payload) };
  },
});
```

---

## `globalThis.plugin` 导出契约

`registerPlugin(def)` 会调用 `am.register(def)`（或在无 `am.register` 时写入 `globalThis.plugin = def`）。平台按以下方法名识别与调用插件导出钩子：

| 导出函数 | 触发时机 | 入参 / 返回契约 |
|----------|----------|------------------|
| `describe()` | 插件加载时调用一次，缓存模块、任务类型、工作流、节点、账号侧载字段与工作台定义 | `{}` -> `DescribeResponse` |
| `executeNode(req)` | 任务调度器推进单个工作流节点时触发 | `NodeRequest` (`{ task, nodeId, definitionNodeId, handler, input, stepOutputs, batchAccount, parentTaskId, executionId, workerId, runGeneration, runIndex }`) -> `NodeOutcome` |
| `action(req)` | 工作台 UI 或模块接口调用 `POST /api/module-actions/:moduleId/:action` 时触发 | `{ action, payload }` -> 结果对象（或 `{ result }`） |
| `defaultConfig(req)` | 任务创建或查询默认配置时触发；**加载期（`NewExternalPlugin`）会按模块预热执行一次**，非 `UNSUPPORTED_OPERATION` 错误或非法 JSON 直接拒载 | `{ module }` -> `{ config: TaskConfig }` 或 `TaskConfig` |
| `normalizeConfig(req)` | 任务保存与执行前标准化配置时触发；**加载期（`NewExternalPlugin`）会按模块预热执行一次**，非 `UNSUPPORTED_OPERATION` 错误或非法 JSON 直接拒载 | `{ module, config }` -> `{ config: TaskConfig }` 或 `TaskConfig` |
| `validateConfig(req)` | 任务启动校验阶段触发 | `{ module, config }` -> 返回值被宿主机丢弃，仅在抛出 `Error` / `AmError` 时拒绝启动 |
| `settingConfigValues(req)` | 根据当前配置读取设置表单字段值时触发 | `{ module, config, key }` -> `{ values: unknown[], handled: boolean }` |
| `runtimeRequirements(req)` | 按当前配置动态解析运行前置依赖时触发 | `{ module, config }` -> `{ requirements: RuntimeRequirements, handled: boolean }` |
| `settingOptions(req)` | 表单下拉框触发未内置的自定义 `optionsSource` 时调用 | `{ module, config, item }` -> `{ options: SettingOption[], handled: boolean }` |
| `quickFill(req)` | 表单分区声明 `quickFills` 且用户提交粘贴文本时调用，用于解析并批量回填草稿字段 | `{ module, workflow, quickFillId, text, config }` -> `{ values: Record<string, unknown>, handled?: boolean }` |
| `mergeAccountField(req)` | 在 `describe().accountFields` 声明 `hasMerge: true` 且需增量合并侧载字段时触发 | `{ pool, pluginId, key, current, incoming }` -> `{ value: unknown }` |
| `preflightBatchAccounts(req)` | 手动批量输入账号在启动或预览前预检时触发 | `{ module, config, rawLines }` -> `{ result: BatchAccountPreflightResult, handled: boolean }` |
| `classifyBatchResume(req)` | 任务开启 `account.batchResumeEnabled` 并重跑时判定已完成/跳过迭代 | `{ iteration }` -> `{ skip: boolean }` |
| `classifyFailureSnapshot(req)` | 节点失败时决定是否跳过失败 HTML 快照采集 | `{ task, nodeId, outcome }` -> `{ skip: boolean }` |
| `resetTaskState(req)` | 任务点击「重置」动作时触发，支持通过 `am.persistentData.get/update` 清理本任务持久状态（需声明 `persistentData` 能力） | `{ task }` -> `{}` 或 `void` |
| `onTick(req)` | `manifest.hooks.tickIntervalSeconds > 0` 时周期调用；返回 `{ sleep: true }` 进入休眠 | `{}` -> `void \| { sleep?: boolean }` |
| `onTaskFinished(req)` | `manifest.hooks.onTaskFinished === true` 时在任务结束时调用 | `{ task }` -> `{}` 或 `void` |

> - 账号侧载字段（`accountFields`）通过 `describe().accountFields` 或 `describe().taskTypes[].accountPluginFields` 静态声明。`field.pluginId` 必须是本插件 `manifest.id` 或本插件某 `taskTypes[].accountPluginId`，且不可在 `describe().accountFields` 与 `taskTypes[].accountPluginFields` 中重复声明同一 `(pluginId, pool, key)`。
> - `registerPlugin(def)` 注册后，插件内可直接调用 `am.log.info`、`am.log.warn`、`am.log.error`（需在 `manifest.capabilities` 中声明 `"runtime"`），并用 `AmError` 携带标准错误码。
> - 新增插件如需纳入官方批量构建，需在 `scripts/build-plugins.mjs` 的 `OFFICIAL_PLUGINS` 数组中登记 `{ dir, id, uiDir? }`；独立或外部插件也可直接调用 `bundlePlugin({ dir, id })` 打包。详见 [构建、打包与发布规范](packaging-and-release.md)。
