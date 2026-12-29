# 浏览器与协议混合编排

AutoManager 既支持由托管浏览器节点驱动的自动化工作流，也支持纯 HTTP 协议会话（`protocol`），并原生支持在纯协议流程中**临时借用浏览器完成人机挑战后将 Cookie/WebSession 无缝回写给协议客户端**。

## 1. 浏览器工作流编排（`controlNodes` + `browser`）

标准浏览器节点由宿主机按当前运行上下文绑定作用域，传入 `{ request }` 初始化后返回一个包含 `node` 与 `session` 的对象；后续所有 `browser.*` 与 `controlNodes.releaseBrowser` 调用均将该 `node` 对象传入：

```ts
import { waitUntil, type AccountRecord } from '@am/compat';

const task = req.task as {
  id?: string;
  config?: { proxy?: Record<string, unknown> };
} | undefined;
const taskId = task?.id ?? '';

// 从前置初始化节点写入的运行时状态读取账号，并通过 proxy.resolveBrowser 解析代理绑定
const accountState = am.runtime.stateGet({ key: 'account' });
const account = accountState.exists
  ? (JSON.parse(accountState.value) as AccountRecord)
  : undefined;
const proxyBinding = am.proxy.resolveBrowser({
  request: {
    taskId,
    workerId: req.workerId,
    ...(task?.config?.proxy ?? {}),
  },
});

// 1. 初始化或复用浏览器实例（persistenceMode 支持全部 4 种：'temporary' | 'task' | 'account' | 'bound_account'）
const initRes = am.controlNodes.initBrowser({
  request: {
    persistenceMode: 'account',
    accountRef: account ? { pool: account.pool, id: account.id } : undefined,
    proxy: proxyBinding,
  },
});
const node = initRes.node;

// 2. 导航与页面状态检查（openURL 接收 { node, url }；若不等待导航完成请使用 openURLNoWait）
am.browser.openURL({
  node,
  url: 'https://accounts.google.com/',
});

// 3. 轮询等待关键输入框出现（@am/compat waitUntil 参数顺序为 timeoutMs, intervalMs, fn）
const found = waitUntil(15000, 500, () => {
  const st = am.browser.getState({ node });
  if (st.url.includes('/signin/v2/challenge')) {
    return { state: 'challenge' as const };
  }
  const res = am.browser.queryElements({
    node,
    query: {
      selector: 'input[type="email"]',
      visibleOnly: true,
      max: 1,
    },
  });
  return res.elements.length > 0
    ? { state: 'ready' as const, selector: 'input[type="email"]' }
    : null;
});

if (found.state === 'ready') {
  am.browser.fill({
    node,
    selector: found.selector,
    value: account?.email ?? '',
  });
  am.browser.click({
    node,
    request: { selector: '#identifierNext button' },
  });
}
```

### 常用浏览器高级动作

- **坐标交互、元素详情与跨标签跟随**：`browser.locateElement({ node, query })` 返回元素可见状态、边界坐标及命中元素详情 `element`，配合 `browser.clickPoint({ node, request })`、`browser.hoverPoint({ node, request })`、`browser.wheel({ node, request })` 适用于常规 DOM 点击不易触发的坐标交互场景；点击会弹出新标签或跨上下文跳转时可使用 `browser.clickAndFollow({ node, request, timeoutMs? })`，配合 `browser.captureFollowContext({ node })` / `browser.restoreFollowContext({ node, source })` 在操作后回到原标签。
- **跨 Frame 精准定向与排除**：当页面存在多个同域名 `iframe`（如 hCaptcha 的 checkbox iframe 与 challenge iframe）时，先通过 `browser.frames.inspect({ node, request })` 读取每个 frame 的 `targetId` / `lifecycleId` 与视口尺寸，再通过 `browser.frames.click({ node, request: { hostname, method, targetIds?, excludedTargetIds?, ... } })` 精准锁定目标 frame 或排除干扰 frame；只读读取 frame DOM、截图与在目标 frame 内触发真实网络请求可分别使用 `browser.frames.query`、`browser.frames.screenshot` 与 `browser.frames.fetch`。
- **通用网络响应捕获与受控主世界求值（Agent Hub v14）**：需要采集页面/iframe 的原始网络响应字节时，先调用 `browser.networkCapture.start({ node, request: { rules } })` 开启捕获会话，再由工作流自行决定是否在当前页交互或导航，随后通过 `browser.networkCapture.list({ node, request: { captureId, stop: true } })` 排空并读取资源清单、`browser.networkCapture.readChunk` 按 32 KiB 分块读取 Base64 字节，并在 `finally` 中调用 `browser.networkCapture.release` 清理临时目录。需要在主世界执行脚本（例如使用已捕获的 `hsw.js`）时使用 `browser.evalMainWorld({ node, request: { targetId?, script, args?, preloadCapture } })`（支持直接从 Agent 本地预加载已捕获脚本；网关层仅放行管理员全局插件或官方来源插件 `sourceKind == "official"`）。旧版写死 `openURL` 的 `capture_hcaptcha_dataset` / `read_hcaptcha_dataset_chunk` / `release_hcaptcha_dataset_capture` 已在 Agent Hub v14 移除。
- **底层人机验证与环境诊断原语**：除高层求解器（`solveTurnstile` / `solveRecaptchaV2` / `solveHcaptcha` / `inspectHcaptcha`）外，需要细粒度编排时可直接调用 `browser.prepareChallengePageContext`、`ensureLoopbackPage`、`prepareTurnstile`、`prepareRecaptchaV2`、`getRecaptchaToken`、`clickRecaptchaCheckbox`、`captureRecaptchaGrid`、`clickRecaptchaGridCells`、`reloadRecaptchaGrid`、`getHcaptchaToken`、`hcaptchaStatus`、`captureHcaptchaChallenge`、`refreshHcaptchaChallenge`，以及 `browser.getEnvironmentDiagnostics`、`browser.exportBrowserPlaces` 与 `browser.waitControlNodeReady`（完整签名见 [网络、浏览器与会话 API](../api-reference/network-and-browser.md)）。
- **站点数据清理边界**：全量清空整个档案在底座档案管理中执行；任务内按明确域名清理站点数据请使用 `browser.clearCookies` / `browser.removeLocalStorage` / `webSession.saveWithRemovedSites`（均受 `ownerScope` 租户隔离）。
- **页面内上下文请求**：`browser.pageFetch({ node, request })` 与 `browser.fetchJSON({ node, request })` 直接在页面 JS 上下文发送 `fetch()`，自动携带页面的 TLS 指纹、Cookie 与同源头信息。
- **内置验证码求解器**：
  - `browser.solveTurnstile({ node, request })`：支持页面已有挂件（`mode: 'existing_page'`，含 `presentation: 'embedded' | 'popup'`）与预置挂件（`mode: 'prepared_widget'`，传 `siteKey` 与 `allowedOrigin`），通过 `clickMethod`（`'dom' | 'native' | 'human' | 'vnc'`）指定交互方式；`embedded`/`popup` 成功返回 `phase === 'token_ready'`，`existing_page` + `embedded` 的整页拦截返回 `phase === 'page_ready'`，允许无挑战时返回 `phase === 'not_present'`，Cloudflare 封禁页 `#cf-error-details` 抛错（完整参数与返回字段见 [网络、浏览器与会话 API](../api-reference/network-and-browser.md)）
  - `browser.solveRecaptchaV2({ node, request, profile? })`：自动触发 reCAPTCHA v2 校验与图片九宫格交互
  - `browser.solveHcaptcha({ node, request })` / `browser.inspectHcaptcha({ node, request })`：驱动 hCaptcha 识别与刷新闭环
- **浏览器扩展通信**：通过 `browser.addons.call({ node, action, ... })` 向预加载的页面插件/扩展发送调用指令并取得结果。
- **`browser.executeAction` 契约要点**：仅允许调用 Agent 白名单内的动作名（未知动作直接报错，不会静默回退到页面 JS 执行）；其返回值为指令信封 `{ id, nodeId?, type, status, result?, error? }`，消费业务载荷前必须先校验 `status` / `error` 并解包 `.result`。

### 释放浏览器、自动回收层级与 WebSession 落盘

流程正常结束或节点显式清理时调用 `controlNodes.releaseBrowser({ node })`（返回 `{ released }`）或 `controlNodes.releaseScope({ scopeId })`；宿主机自动依据 `initBrowser` 时声明的 `persistenceMode` 与作用域策略保存 WebSession 并回收节点。异常退出时，宿主机按三层自动回收机制兜底：

- **单次 JS 钩子调用级**：释放当次 `webSession.acquire` / `tryAcquire` 租约、关闭 `protocol.open` 句柄、清理当次 `blob` 池；
- **单次迭代 / 运行代际级**：按序执行 `FinalizeRuntimeProfile` → `ReleaseBrowserControlNode` → 关闭执行级 `ProtocolClient` → `Emulator.ReleaseScope(taskID)` → 非 `"/run/"` 任务的 `ControlNodes.ReleaseScope(taskID)` → `DeleteTaskTree`；
- **任务树级**：额外执行 `ReleaseTaskProxy`。

完整边界（含宿主不自动回收的 3 类资源）见 [工作流、节点编排与多线程并发](../workflow-and-concurrency.md)。

```ts
am.controlNodes.releaseBrowser({ node });
```

---

## 2. 纯协议会话编排（`protocol` + `webSession`）

`executionKind: "protocol"` 工作流不启动完整浏览器进程，而是通过 `controlNodes.initProtocol` 加载已有 `snapshot`，再通过 `protocol.open` 打开带指纹与独立 CookieJar 的协议句柄 `handle`：

```ts
import { base64ToBytes, bytesToUtf8, type AccountRecord } from '@am/compat';

const task = req.task as {
  id?: string;
  config?: { proxy?: Record<string, unknown> };
} | undefined;
const taskId = task?.id ?? '';

const accountState = am.runtime.stateGet({ key: 'account' });
const account = accountState.exists
  ? (JSON.parse(accountState.value) as AccountRecord)
  : undefined;
const proxyBinding = am.proxy.resolveBrowser({
  request: {
    taskId,
    workerId: req.workerId,
    ...(task?.config?.proxy ?? {}),
  },
});

// 1. 初始化纯协议运行时上下文（persistenceMode 支持全部 4 种：'temporary' | 'task' | 'account' | 'bound_account'）
const protoInit = am.controlNodes.initProtocol({
  request: {
    persistenceMode: 'account',
    accountRef: account ? { pool: account.pool, id: account.id } : undefined,
    proxy: proxyBinding,
  },
});

// 2. 打开协议客户端句柄（返回 { handle }；传入 snapshot 时由宿主机经 NewClientWithSnapshot 一步初始化身份与会话）
const opened = am.protocol.open({
  config: {
    proxy: proxyBinding,
  },
  snapshot: protoInit.snapshot,
});

try {
  // 3. 发送协议 HTTP 请求（返回 { status, headers, bodyBase64, finalUrl, cookies }）
  const resp = am.protocol.request({
    handle: opened.handle,
    method: 'GET',
    url: 'https://myaccount.google.com/personal-info',
    headers: {
      Accept: 'text/html,application/xhtml+xml',
    },
    timeoutMs: 20000,
  });

  // 4. 解码 bodyBase64 后调用 html.parse / html.extractForms 解析页面
  const html = bytesToUtf8(base64ToBytes(resp.bodyBase64 ?? ''));
  const doc = am.html.parse({ html });
  const forms = am.html.extractForms({ html });
} finally {
  // 5. 关闭协议句柄并结束协议作用域（由宿主机按 persistenceMode 落盘 WebSession）
  am.protocol.close({ handle: opened.handle });
  am.controlNodes.finalizeProtocol({});
}
```

> 使用 `@am/compat` 提供的 `openProtocolClient(config)` 可获得面向对象的协议客户端封装（`ProtocolClientHandle`，仅提供 `handle`、`request`、`snapshot`、`replaceWebSession` 与 `close`）。

---

## 3. 协议中临时借用浏览器与会话回写

在纯协议登录或续期过程中遇到复杂 JS 挑战（如 Passkey 拦截、Captcha、动态指纹参数）时，无需退化为全程浏览器任务，可直接从宿主机**借用临时浏览器**接管当前账号 WebSession，完成验证后再同步回纯协议会话继续执行：

```ts
// 1. 直接基于当前任务协议上下文借用临时浏览器节点（返回 ControlNode）
const borrowedNode = am.controlNodes.borrowBrowserForProtocol({});

try {
  // 2. 在借用浏览器中导航并完成交互/人机验证
  am.browser.openURL({
    node: borrowedNode,
    url: 'https://accounts.google.com/ServiceLogin',
  });
  // ...执行表单提交、solveRecaptchaV2 等操作...

  // 3. 导出浏览器最新 WebSession 快照并替换写回原协议句柄
  const exportedSnapshot = am.browser.exportWebSession({
    node: borrowedNode,
  });

  am.protocol.replaceWebSession({
    handle: opened.handle,
    snapshot: exportedSnapshot,
  });
} finally {
  // 4. 归还临时借用的浏览器节点，继续使用 protocol 句柄跑后续接口
  am.controlNodes.releaseBrowser({ node: borrowedNode });
}
```

### 混合模式、`borrowBrowserForProtocol` 归属与双客户端区分

- **前置条件与复用**：`controlNodes.borrowBrowserForProtocol({})` 依赖当前登录所有权为 `LoginStateProtocol`；按需懒获取最多 **1 个**执行级 `BrowserNode`（挂在 `TaskRuntimeResources.Browser` 上），重复调用复用同一节点，不启动第二个浏览器。借用浏览器继承当前协议任务的 `proxy`、账号上下文与指纹环境。
- **双客户端区分（宿主执行级 vs 独立 `protocol.open` 句柄）**：
  - 调用 `controlNodes.releaseBrowser` 或 `controlNodes.finalizeProtocol` 时，宿主机自动将借用浏览器的 WebSession 回写至**宿主执行级 `TaskRuntimeResources.ProtocolClient`** 用于持久化落盘；异常退出时由 Runner `releaseExecutionResources` 兜底释放。
  - 若同次 `executeNode` 调用内仍需继续复用通过 `am.protocol.open` 打开的**独立 `handle`** 发请求，仍须像上方示例一样显式调用 `am.browser.exportWebSession({ node: borrowedNode })` + `am.protocol.replaceWebSession({ handle: opened.handle, snapshot })`。
- 若流程直接从浏览器起步并在同一任务内切换到高速纯协议并发请求，可使用 `am.controlNodes.initBrowserProtocol({ request })` 一次性初始化并返回 `{ node, session, webSessionKey, persistenceMode, snapshot }`。
- 需要手动锁住并操作指定 `webSession` 键时，使用 `am.webSession.acquire({ key })`（返回 `{ acquired, leaseId }`），结束后通过 `am.webSession.acquire({ action: 'release', leaseId })` 释放租约；若需精细剔除特定站点的旧状态，可配合 `am.browser.removeLocalStorage({ node, origin, key })` 与 `am.webSession.saveWithRemovedSites({ key, snapshot, removedSites })`。
