# 单元测试与在线调试指南

本章介绍如何在本地使用模拟运行时编写高速单元测试，以及如何在运行中的宿主机上热更新插件、使用单步断点调试器、操控控制节点和导出调试产物。

## 1. 本地 TypeScript 单元测试（`@am/sdk/testing`）

所有插件都应在 `plugins/<dir>/test/*.test.ts` 下编写毫秒级单元测试，覆盖 `describe` 契约完整性、信号转移闭环、`normalizeConfig`/`validateConfig`、字段合并、协议/状态解析等纯逻辑。

### `withMockAm` 与 `loadPluginForTest` 用法

`withMockAm(handlers, fn, options?)` 接收能力 Mock 映射表与回调，并在回调执行期间通过 `AsyncLocalStorage` 与共享属性访问器安装冻结的模拟运行时（覆盖全部 26 个能力命名空间与 249 项标准方法）；`loadPluginForTest(pluginOrRegisterFn)` 用于加载插件并获取其 `PluginDefinition`：

> **测试运行时契约要点**：
> - **同步契约**：Mock 处理器与 `loadPluginForTest` 的注册/返回均要求同步执行；返回 Promise/thenable 时分别抛出 `ASYNC_MOCK_UNSUPPORTED` 与 `ASYNC_PLUGIN_UNSUPPORTED`。
> - **并发作用域隔离**：`withMockAm` 基于 Node `AsyncLocalStorage`（仅测试库使用，不进入插件产物）维护活动控制器栈，支持并发重叠调用与幂等 `uninstall()`。
> - **深拷贝隔离与 `undefined` 归一化**：每次 `am.call` 对参数 JSON 仅序列化一次，并向 `ctrl.calls`、`ctrl.logs` 及处理器/回退函数分别传入独立克隆体；按 JSON 序列化规则，`undefined` 返回值会被归一化为 `null`。
> - **自定义 `runtime.log` 覆盖默认收集**：未提供 `runtime.log` handler 时，`am.log.*` 自动收集到 `ctrl.logs`；若显式传入了自定义 `runtime.log` handler，则替代默认 `ctrl.logs` 收集行为。

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPluginForTest, withMockAm } from '@am/sdk/testing';
import { bytesToBase64, utf8ToBytes } from '@am/compat';
import { helloDemoPlugin } from '../src/index.ts';

test('hello_demo describe 与 executeNode 契约', async () => {
  const { plugin } = loadPluginForTest(helloDemoPlugin);

  await withMockAm(
    {
      'http.request': (params) => ({
        status: 200,
        headers: { 'content-type': ['application/json'] },
        bodyBase64: bytesToBase64(utf8ToBytes(JSON.stringify({ ok: true }))),
        finalUrl: String((params as { url?: string }).url ?? ''),
      }),
    },
    () => {
      const desc = plugin.describe();
      assert.ok(desc.workflows && desc.workflows.length > 0);

      // NodeRequest 完整支持 12 个字段，含 definitionNodeId、parentTaskId、runGeneration、runIndex
      const out = plugin.executeNode!({
        task: {
          id: 'task_1',
          config: { module: { targetUrl: 'https://example.com/health' } },
        },
        nodeId: 'ping_endpoint',
        definitionNodeId: 'ping_endpoint',
        handler: 'hello_demo.ping_endpoint',
        input: {},
        stepOutputs: {},
        parentTaskId: 'task_1',
        executionId: 'exec-1',
        workerId: 'worker-1',
        runGeneration: 1,
        runIndex: 1,
      });

      assert.equal(out.status, 'complete');
      assert.equal(out.resultCode, 'success');
      assert.equal(out.data?.statusCode, '200');
    },
  );
});
```

在仓库根目录执行：

```bash
npm run typecheck
npm test
```

`npm test` 会在全部单元测试完成后自动执行全仓语义契约门禁 `node --import tsx ./scripts/verify-contracts.mjs`（以运行时输出的 `loadedPlugins`、`totalWorkflows`、`exportedNodesByPublicId` 实际统计为准），校验全部官方插件的唯一 ID/handler/`accountPluginId`/`publicId`、显式 `moduleId`/`executionKind`/`lifecycle`、transition 闭环与无重边、`settingsSchema` 与 `defaultConfig().module` 对齐、`inputMapping` 与跨插件 `nodeRef` 导出契约、`accountFields` 归属去重、受控 `am.*` 能力声明及 `browserExecuteAction` 动作白名单。

`@am/sdk/testing` 内置与宿主机一致的 26 个命名空间、249 项能力白名单校验，调用未声明名称会抛出 `UNKNOWN_CAPABILITY`，未 Mock 的受控能力默认抛出 `CAPABILITY_UNAVAILABLE`（`runtime.log` / `am.log.*` 会自动收集到 `ctrl.logs`）。

---

## 2. 本地打包上传、热重载与并发保护

宿主机提供完整热部署 HTTP API，无需重启宿主机进程即可迭代调试 `.amplugin`：

| 接口 | 方法 / 参数 | 说明 |
|------|-------------|------|
| 上传并安装/覆盖本地包 | `POST /api/plugins/upload` (`multipart/form-data`: `file`, `expectedPluginId?`, `force?`) | 校验 `manifest.json` 与包大小上限（`64 MiB`），安装并立即生效 |
| 远程 URL 原地更新 | `POST /api/plugins/install-url` (`{ url, expectedPluginId?, force? }`) | 从 HTTP URL 拉取 `.amplugin` 包并原地升级插件 |
| 触发重新加载 | `POST /api/plugins/reload` (`{ pluginId, force? }`) | Stage-first 原子重新加载目标插件（可选 `force: true` 中止运行中任务并强制切换）；冲突包隔离入 `loadConflicts` |
| 卸载删除 | `POST /api/plugins/delete` (`{ pluginId }`) | 卸载非运行中的插件包 |
| 绑定后台 `onTick` 执行节点（管理员） | `POST /api/plugins/runner-node` (`{ pluginId, runnerNodeId }`) | 设置管理员插件后台 `onTick` 循环的执行节点并唤醒 Tick 调度 |

### 运行中更新保护与队列双向互斥（`409 PLUGIN_TASKS_RUNNING` / `409 PLUGIN_UPDATE_QUEUED`）

当目标插件当前有正在运行（或等待继续）的任务时，上传升级默认返回 `409 Conflict`：

```json
{
  "error": "插件存在正在运行的任务，无法直接覆盖",
  "code": "PLUGIN_TASKS_RUNNING",
  "details": {
    "runningTasks": [ { "id": "task_12", "name": "...", "status": "running" } ]
  }
}
```

调试期间若确认强行中止旧任务并覆盖安装，可在表单或 JSON 请求中传入 `force=true`。此外：

- **`409 PLUGIN_UPDATE_QUEUED`**：当目标插件已在当前 `ownerScope` 更新队列中执行或排队时，并发的上传、URL 安装或重载请求会被拒绝并返回 `PLUGIN_UPDATE_QUEUED`，实现手动操作与队列更新的双向互斥。
- **Stage-first 原子回滚与 `loadConflicts`**：安装与热重载均先在暂存区解包并完成校验/预热，前置失败对旧运行实例零损伤；磁盘目录若存在多个包声明同一 `manifest.id`，冲突包会被隔离到 `loadConflicts`。

---

## 3. 在线控制节点（Browser / Emulator）手工调试与动作录制

宿主机控制节点 API 允许直接获取、交互、检查浏览器与模拟器节点而不经过完整任务调度。

### 获取与释放测试控制节点

- 调用 `POST /api/control-nodes/create` 创建/绑定测试浏览器，支持三种 `dataMode`：
  - `"temporary"`：完全临时隔离环境，不关联任何账号池数据
  - `"account"`：按 `accountPool` + `accountId`（及可选 `taskType`）挂载指定账号的 WebSession（适合调试登录后半段页面）
  - `"task"`：关联指定 `taskType` / `taskId` 的上下文，可附带 `proxy` 配置
- 调用 `GET /api/control-nodes` 查看活跃控制节点快照；调试完毕后调用 `POST /api/control-nodes/release` 释放节点。

### 向活跃节点下发调试指令

通过 `POST /api/control-nodes/commands` 发送实时诊断动作（目标 `nodeId` 支持 `<scope>_<16hex>`、`task_N`、`task_N#thread`、`tmp_N` 或正整数任务索引 `N`）：

| 指令 `type` | 核心参数与用途 |
|-------------|----------------|
| `open_url` | `{ url, waitUntilLoaded? }` — 导航至目标 URL |
| `get_state` | `{ maxTextLength? }` — 获取当前地址、标题、加载状态与可读正文文本 |
| `query_elements` | `{ selector, maxCount?, includeHidden? }` — 探测选择器匹配数量、文本、属性值与可见性 |
| `get_html` | `{ maxLength? }` — 获取当前页面 DOM HTML 与 `readyState` |
| `screenshot` | `{}` — 实时截取节点可视区域并自动保存排查截图产物，返回 `fileName` 与 `screenshotUrl` |
| `click_dom` / `click_native` | `{ selector }` / `{ x, y }` — 执行 DOM 点击或真实鼠标事件点击，排查弹窗或自定义组件 |
| `fill` | `{ selector, value }` — 向目标元素输入内容 |

#### 动作录制模式（`record`）

下发交互命令时可附带 `record` 参数捕获动作发生后的时序页面快照与状态变化：

```json
{
  "nodeId": "task_12#1",
  "type": "click_native",
  "params": { "selector": "#submit-btn" },
  "record": {
    "enabled": true,
    "delayMs": 200,
    "durationMs": 3000,
    "intervalMs": 500,
    "screenshot": true,
    "untilLoaded": true
  }
}
```

### 模拟器节点调试

对于 `executionKind: "emulator"` 工作流，宿主机同时提供针对模拟器实例的 `dumpUI`（获取实时 Accessibility XML 节点树）、`queryNodes`、`screenshot` 及 `shell` 调试能力，用于快速定位 Android 原生界面控件的 `resourceId` 与 `text`。

---

## 4. 任务单步断点调试模式（`executionMode: "debug"`）

在任务「运行设置」中将 **`runtime.executionMode`** 切换为 **`"debug"`**（调试模式强制单次单线程，建议配合 `runtime.releaseScreenshot: "always"`）：

1. 任务启动后在关键节点/异常暂停点会进入 **`debug`** / **`paused`** 状态，并保留现场浏览器/协议句柄不立即销毁。
2. 开发者可在界面或通过控制节点 API 对该活跃控制节点执行 `get_state`、`query_elements`、`screenshot` 查看未闭合的挑战框或报错文本。
3. 排查完后，在详情页点击「继续」或「终止」，宿主机按 `releaseScreenshot` 策略截图并清理节点资源。
4. 同一调试任务生命周期内跨单步手动执行时，父运行数字游标（`runtime.claimRunIndex`）会在父 `runState` 中保留，过期步代次的迟到回调会被拒绝；仅在任务完整停止、删除或重新启动后清零。

---

## 5. 调试产物保存与下载

节点运行时可调用 **`am.runtime.saveDebugArtifact`**（或 `@am/compat` 的 `runtimeSaveDebugArtifact`）将故障瞬间的页面 HTML、诊断数据或截图保存为调试产物：

```ts
import { bytesToBase64, utf8ToBytes } from '@am/compat';

try {
  const htmlRes = am.browser.getHTML({}) as { html?: string };
  const shot = am.browser.screenshot({}) as { data?: string };

  const htmlArtifact = am.runtime.saveDebugArtifact({
    name: 'login_error',
    extension: '.html',
    payloadBase64: bytesToBase64(utf8ToBytes(String(htmlRes.html ?? ''))),
  });

  const pngArtifact = am.runtime.saveDebugArtifact({
    name: 'login_error',
    extension: '.png',
    payloadBase64: String(shot.data ?? ''),
  });

  // 两者均返回 { fileName, scopeId, url }
  am.log.info('已保存调试产物', {
    htmlUrl: htmlArtifact.url,
    pngFile: pngArtifact.fileName,
  });
} catch (err) {
  am.log.warn('保存调试产物失败', { err: String(err) });
}
```

### 调试产物配额、淘汰与 HTTP 查询接口

- **隔离与配额淘汰**：调试产物按当前用户与 `scopeId` 隔离存储于临时目录（服务重启后清空）；管理员配额 **`512 MiB`**、普通用户配额 **`256 MiB`**，超额时自动跨作用域按时间从最旧产物滚动清理。
- **HTTP 查询、预览与清理接口**（仅当前用户读取自有范围或管理员查看）：
  - `GET /api/debug-artifacts?scopeId=` — 列出产物清单（`items`）、已用空间（`usedBytes`）与配额（`quotaBytes`）
  - `GET /api/debug-artifacts/file?scopeId=&file=` — 获取或预览单个产物（HTML 产物以沙箱隔离模式预览）
  - `POST /api/debug-artifacts/clear`（`{ scopeId }`）— 清空指定作用域的调试产物
