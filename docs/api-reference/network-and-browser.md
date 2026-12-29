# 网络、浏览器与会话 API 参考

本文档涵盖以下 6 个命名空间共 **102 项**主机能力：`http` (1)、`protocol` (5)、`proxy` (10)、`browser` (64)、`controlNodes` (12)、`webSession` (10)。

---

## 1. `http` 命名空间（1 项）

需在 `manifest.capabilities` 声明 `"http"`。

### `http.request`
- **能力名**：`http.request`
- **签名**：
  ```ts
  am.http.request(params: {
    method?: string;
    url: string;
    headers?: Record<string, string | string[]>;
    body?: string;
    bodyBase64?: string;
    timeoutMs?: number;
    followRedirects?: boolean;
    proxy?: string;
    responseMode?: 'base64' | 'blob';
  }): {
    status: number;
    headers: Record<string, string[]>;
    bodyBase64?: string;
    blobId?: string;
    size?: number;
    sha256?: string;
    finalUrl: string;
  }
  ```
- **参数重点**：
  - `method`：默认 `"GET"`；`timeoutMs` 默认 `30000`；`followRedirects` 默认 `true`。
  - `headers`：值支持单字符串 `string` 或多值数组 `string[]`。
  - `proxy`：**字符串**参数，可传代理地址 URL 或 `ProxyBinding.key` 引用字符串（含不透明引用 `am-proxy-ref:...`），与 `protocol.open`、`browser.setProxy`、`controlNodes.*`、`emulator.setProxy` 等接收 `ProxyBinding` **对象**的接口不同。
    - **默认代理回退**：省略 `proxy` 时，管理员访问本地/私网目标（`isLocalOrPrivateAdminTarget`）直连，访问其他目标在配置了 `EgressResolver` 时走默认代理；非管理员在配置了 `EgressResolver` 时走默认出网代理，若既无显式 `proxy` 也无可用默认代理则返回 `EGRESS_PROXY_REQUIRED`（`backend/pluginhost/capabilities.go:635-710`）。
    - **故障反馈与隔离边界**：运行中仅当使用默认代理、上下文未取消（`ctx.Err() == nil`）且错误被确认为 `*netguard.ProxyGatewayError`（默认网关拨号或网关 TLS 握手阶段失败）时，宿主机才触发一次 `OnEgressFailure` 将该出口严格隔离 2 分钟（`defaultStickyQuarantineTTL`）。分配前目标验证、请求取消/超时、目标站点自身异常以及模糊隧道响应均不触发运行期故障隔离。
    - **租户错误脱敏**：非管理员调用使用管理员默认代理（`adminDefault`）失败，或错误文本包含 `"proxy"` 时，宿主机统一脱敏返回 `tenant outbound request failed`（`backend/pluginhost/capabilities.go:719-724`）。
  - `responseMode`：默认 `"base64"`（返回 `bodyBase64`，响应体上限 `16 MiB`）；设为 `"blob"` 时将响应写入宿主机 Blob 池并返回 `blobId`、`size`、`sha256`（响应体上限 `64 MiB`）。
- **错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`、`INVALID_ARGUMENT`、`INVALID_PROXY_REF`、`EGRESS_PROXY_REQUIRED`、`PAYLOAD_TOO_LARGE`

```ts
const res = am.http.request({
  method: 'POST',
  url: 'https://api.example.com/v1/check',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ token: 'abc' }),
  timeoutMs: 15000,
});
```

---

## 2. `protocol` 命名空间（5 项）

需声明 `"protocol"`。为纯协议工作流提供持久化 CookieJar、拟真 TLS 指纹与会话句柄管理（句柄在单次插件调用结束时自动关闭清理）。

### `protocol.open`
- **能力名**：`protocol.open`
- **签名**：
  ```ts
  am.protocol.open(params?: {
    config?: {
      proxy?: Record<string, unknown>;
      ownerScope?: string;
      runtime?: Record<string, unknown>;
      identity?: Record<string, unknown>;
      environment?: Record<string, unknown>;
    };
    snapshot?: WebSessionSnapshot | Record<string, unknown>;
  }): {
    handle: string;
  }
  ```
- **强校验、默认代理与最佳实践**：
  - 宿主机不会自动伪造缺失的客户端身份。调用 `protocol.open` 时**必须提供包含有效 `identity` 的 `snapshot`**（宿主机自动走 `NewClientWithSnapshot` 一步初始化身份、解析当前代理环境并导入会话），或在纯无会话场景下显式传入有效的 `config.identity`；否则立即报错 `protocol client identity is not initialized`。
  - **省略或关闭代理时的策略**：`config.proxy.enabled` 为 `false` 或省略时，任务上下文内宿主机经 `ResolveBrowserProxy` 进行隐式默认代理解析（启用时会同步调用 `SetRunProxy`）；非任务上下文若配置了 `EgressResolver` 则回退至默认出网代理（`backend/pluginhost/capabilities.go:377-422`）。若工作流在初始化阶段已通过 `proxy.resolveBrowser` 传入声明的 `validationTargets` 并获得启用绑定，应直接复用该绑定；返回直连（`enabled: false`）时表示宿主机当前策略允许直连。
  - **换代理时应避免把旧 `snapshot.environment` 塞入 `config.environment`**——只有在需要与正在运行的浏览器共享同一出口（如 `initBrowserProtocol`）时才传入 `config.environment`，否则旧出口 IP 与新代理不一致会触发 `browser and protocol client have different network exits`。
  - 使用 `@am/compat` 的 `openProtocolClient({ proxy, snapshot })` 会自动将 `snapshot` 透传到 `am.protocol.open({ config, snapshot })`。

### `protocol.request`
- **能力名**：`protocol.request`
- **签名**：
  ```ts
  am.protocol.request(params: {
    handle?: string;
    id?: string;
    request?: {
      kind?: 'document' | 'xhr' | 'api' | 'script' | 'frame';
      method?: string;
      url: string;
      headers?: Record<string, string | string[]>;
      body?: string;
      bodyBase64?: string;
      followRedirects?: boolean;
      cookieContext?: {
        storeId?: string;
        firstPartyDomain?: string;
        topLevelSite?: string;
        hasCrossSiteAncestor?: boolean;
      };
      timeoutMs?: number;
    };
    // 也可省略嵌套 request，将上述请求字段平铺于顶层
    kind?: 'document' | 'xhr' | 'api' | 'script' | 'frame';
    method?: string;
    url?: string;
    headers?: Record<string, string | string[]>;
    body?: string;
    bodyBase64?: string;
    followRedirects?: boolean;
    cookieContext?: {
      storeId?: string;
      firstPartyDomain?: string;
      topLevelSite?: string;
      hasCrossSiteAncestor?: boolean;
    };
    timeoutMs?: number;
  }): {
    status: number;
    headers: Record<string, string[]>;
    bodyBase64: string;
    finalUrl: string;
    cookies: Cookie[];
  }
  ```

### `protocol.snapshot`
- **能力名**：`protocol.snapshot`
- **签名**：`am.protocol.snapshot(params: { handle?: string; id?: string }): WebSessionSnapshot`

### `protocol.replaceWebSession`
- **能力名**：`protocol.replaceWebSession`
- **签名**：`am.protocol.replaceWebSession(params: { handle?: string; id?: string; snapshot: WebSessionSnapshot | Record<string, unknown> }): null`

### `protocol.close`
- **能力名**：`protocol.close`
- **签名**：`am.protocol.close(params: { handle?: string; id?: string }): { closed: boolean }`

- **常见错误码**：`PROTOCOL_HANDLE_NOT_FOUND`、`INVALID_PROXY_REF`、`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

```ts
// 传入包含有效 identity 的 snapshot（或显式提供 config.identity）
const cli = am.protocol.open({
  config: { proxy: binding },
  snapshot: savedSnapshot,
});
try {
  const page = am.protocol.request({
    handle: cli.handle,
    kind: 'document',
    method: 'GET',
    url: 'https://example.com/',
  });
  am.log.info('协议响应', { status: page.status, finalUrl: page.finalUrl });
} finally {
  am.protocol.close({ handle: cli.handle });
}
```

---

## 3. `proxy` 命名空间（10 项）

需声明 `"proxy"`。提供任务代理租约分配、轮换计数与拉黑上报、出口冷却、候选切换及释放能力。非管理员上下文下，管理员默认代理（`adminDefault`）或受托管隐藏网关详情的代理（`hideGatewayDetail` / `trustedProxy`）会由宿主机密封为不透明引用 `am-proxy-ref:...` 并剥离网关地址与凭据（`backend/pluginhost/proxy_seal.go:15-17,87-187`）：

- **密封引用限制**：内存缓存 **TTL 为 30 分钟**，最大容量 **4096 条**，严格绑定签发时的 `ownerScope`（跨用户使用或过期返回 `INVALID_PROXY_REF`）。
- **字符串参数 vs 对象参数**：`http.request({ proxy })` 接收**字符串**（密封引用直接传 `binding.key`）；`protocol.open`、`browser.setProxy`、`controlNodes.acquire`/`init*`、`runtime.setRunProxy`/`setLastProxy`、`emulator.setProxy` 接收 `ProxyBinding` **对象**。

### `proxy.resolveBrowser`
- **能力名**：`proxy.resolveBrowser`
- **签名**：
  ```ts
  am.proxy.resolveBrowser(params: {
    request: {
      taskId?: string;
      parentTaskId?: string;
      workerId?: string;
      runId?: string;
      allocationScope?: string;
      enabled?: boolean;
      source?: string;
      manualTimezone?: string;
      manualMode?: string;
      manualProxy?: string;
      manualProxies?: string[];
      resinCountryCode?: string;
      resinRegionPlaceId?: number;
      resinCityPlaceId?: number;
      resinSubscriptionIds?: string[];
      resinResidentialOnly?: boolean;
      resinSelectedIp?: string;
      nexCountryCode?: string;
      rotate?: boolean;
      rotationInterval?: number;
      cooldownMillis?: number;
      exhaustionMode?: '' | 'stop';
      warmTargetSize?: number;
      stickyEnabled?: boolean;
      preferredProxySource?: string;
      preferredProxyIdentity?: string;
      validationTargets?: string[];
    };
  }): ProxyBinding
  ```
- **说明**：按请求参数解析并返回 `ProxyBinding` 对象。
  - **任务关闭、宿主直连与目标声明区分**：任务配置 `source` 为空或 `"none"` 仅表示任务未显式选择代理；工作流若在初始化阶段已声明 `validationTargets`，仍应调用 `proxy.resolveBrowser` 将声明交给宿主机，由宿主机按当前用户/管理员默认代理策略决定返回启用绑定（`enabled: true`）还是直连（`enabled: false`）。仅在返回启用绑定时调用 `runtime.setRunProxy`、持久化运行绑定并传给后续消费者；仅显式代理模式在未获得启用绑定时报错。这与未声明目标的隐式默认查询（`controlNodes.acquire`、`protocol.open` 等在无可用绑定时由宿主机触发 `ResolveBrowserProxy`）职责不同。

### `proxy.releaseTask`
- **能力名**：`proxy.releaseTask`
- **签名**：`am.proxy.releaseTask(params: { taskId: string }): null`
- **说明**：经 `proxyParentTaskID` 剥离 `/worker/` 后清除**整个父任务所有并发 worker** 的内存租约、inflight 状态、管理池、分配记录与计数，**不执行出口冷却与轮换计数 `usage+1`**。DB 级持久化冷却、黑名单与搜索游标保留至任务删除（`CleanupTaskProxyRuntime`）。并发子 worker 不应调用 `releaseTask`（仅用于任务整体退出或清理）。

### `proxy.releaseLease`
- **能力名**：`proxy.releaseLease`
- **签名**：`am.proxy.releaseLease(params: { taskId: string }): null`
- **说明**：传入当前 worker 标识（如 `req.workerId`），仅释放当前 worker 的租约，并在此刻执行出口冷却（`cooldownTaskIP`）与轮换计数 `usage+1`（`markProxyResult`），除非租约已标记 `BypassCooldown` 或 `SkipUsage`。串行模式与每轮迭代结束时宿主机不会自动调用 `releaseLease`，需由插件显式调用。

### `proxy.reportResult`
- **能力名**：`proxy.reportResult`
- **签名**：
  ```ts
  am.proxy.reportResult(params: {
    request: {
      taskId: string;
      parentTaskId?: string;
      workerId?: string;
      allocationScope?: string;
      key: string;
      skipUsage?: boolean;
      blacklist?: boolean;
    };
  }): null
  ```
- **说明**：仅接受 `taskId`、`parentTaskId`、`workerId`、`allocationScope`、`key`、`skipUsage`、`blacklist` 字段（**无 `success` 字段**，未知字段会被宿主机静默忽略）。该调用仅在匹配活跃租约上标记 `blacklist` 或 `skipUsage`，**不推进轮换计数**（轮换计数与冷却在 `proxy.releaseLease` 时执行）。

### `proxy.cooldownExit`
- **能力名**：`proxy.cooldownExit`
- **签名**：
  ```ts
  am.proxy.cooldownExit(params: {
    request: {
      taskId?: string;
      parentTaskId?: string;
      workerId?: string;
      source?: string;
      ipAddress: string;
      resinCountryCode?: string;
      resinRegionPlaceId?: number;
      resinCityPlaceId?: number;
      resinSubscriptionIds?: string[];
      resinResidentialOnly?: boolean;
    };
  }): null
  ```

### `proxy.listCandidates`
- **能力名**：`proxy.listCandidates`
- **签名**：
  ```ts
  am.proxy.listCandidates(params: {
    request: {
      source?: string;
      manualTimezone?: string;
      manualMode?: string;
      manualProxy?: string;
      manualProxies?: string[];
      resinCountryCode?: string;
      resinRegionPlaceId?: number;
      resinCityPlaceId?: number;
      resinSubscriptionIds?: string[];
      resinResidentialOnly?: boolean;
      resinSelectedIp?: string;
      nexCountryCode?: string;
    };
  }): Array<{
    source: string;
    id: string;
    label: string;
  }>
  ```

### `proxy.switchWorker`
- **能力名**：`proxy.switchWorker`
- **签名**：
  ```ts
  am.proxy.switchWorker(params: {
    request: {
      taskId: string;
      parentTaskId?: string;
      workerId?: string;
      runId?: string;
      candidate: { source: string; id: string; label?: string };
      manualTimezone?: string;
      manualMode?: string;
      manualProxy?: string;
      manualProxies?: string[];
      resinCountryCode?: string;
      resinRegionPlaceId?: number;
      resinCityPlaceId?: number;
      resinSubscriptionIds?: string[];
      resinResidentialOnly?: boolean;
      resinSelectedIp?: string;
      nexCountryCode?: string;
    };
  }): ProxyBinding
  ```

### `proxy.resolveEphemeralResin`
- **能力名**：`proxy.resolveEphemeralResin`
- **签名**：
  ```ts
  am.proxy.resolveEphemeralResin(params: {
    countryCode?: string;
    validationTargets?: string[];
  }): ProxyBinding
  ```
- **说明**：返回 `ProxyBinding` 对象。

### `proxy.listResinCountries`
- **能力名**：`proxy.listResinCountries`
- **签名**：
  ```ts
  am.proxy.listResinCountries(params?: Record<string, never>): Array<{
    country_code: string;
    country_name: string;
    display_name: string;
    available_nodes: number;
  }>
  ```

### `proxy.listResinSubscriptions`
- **能力名**：`proxy.listResinSubscriptions`
- **签名**：
  ```ts
  am.proxy.listResinSubscriptions(params?: Record<string, never>): Array<{
    id: string;
    name: string;
    format: string;
    enabled: boolean;
    node_count: number;
    healthy_node_count: number;
  }>
  ```

- **常见错误码**：`INVALID_PROXY_REF`、`FORBIDDEN`、`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

---

## 4. `browser` 命名空间（64 项）

需声明 `"browser"`。所有方法均通过可选的 `node` 对象（`ControlNode`，如省略则回退读取当前运行线程绑定的活动浏览器节点）定位目标控制节点。全量清空整个浏览器档案的 `ClearWebSession` 仅在底座档案管理中执行；插件按明确域名清理站点数据请使用 `browser.clearCookies` / `browser.removeLocalStorage` / `webSession.saveWithRemovedSites`，且全部操作严格受 `ownerScope` 租户隔离约束。

### 导航与输入控制（15 项）
- `browser.openURL`：`am.browser.openURL({ node?, url: string })` -> `{ url, title, status, followedContext }`
- `browser.openURLNoWait`：`am.browser.openURLNoWait({ node?, url: string })` -> `{ url, title, status, followedContext }`
- `browser.goBack`：`am.browser.goBack({ node? })` -> `{ url, title, status, followedContext }`
- `browser.click`：`am.browser.click({ node?, request: { selector?: string; text?: string; pattern?: string; method?: 'dom' | 'native' | 'human' | 'vnc' } })` -> `{ url, tagName, id, name, text, value, valueLength }`
- `browser.clickAndFollow`：`am.browser.clickAndFollow({ node?, request: { selector?: string; text?: string; pattern?: string; method?: 'dom' | 'native' | 'human' | 'vnc' }; timeoutMs?: number })` -> `{ url, title, status, followedContext }`（传入 `timeoutMs > 0` 时使用显式超时）
- `browser.captureFollowContext`：`am.browser.captureFollowContext({ node? })` -> `{ sourceTabId: string; beforeUrl: string }`
- `browser.restoreFollowContext`：`am.browser.restoreFollowContext({ node?, source: { sourceTabId: string; beforeUrl: string } })` -> `{ url, title, status, followedContext }`
- `browser.fill`：`am.browser.fill({ node?, selector: string; value: string })` -> `{ url, tagName, id, name, text, value, valueLength }`
- `browser.append`：`am.browser.append({ node?, selector: string; value: string })` -> `{ url, tagName, id, name, text, value, valueLength }`
- `browser.fillFirst`：`am.browser.fillFirst({ node?, selectors: string[]; value: string })` -> `{ url, tagName, id, name, text, value, valueLength }`
- `browser.getElement`：`am.browser.getElement({ node?, selector: string })` -> `{ url, tagName, id, name, text, value, valueLength }`
- `browser.queryElements`：`am.browser.queryElements({ node?, query: { selector?: string; selectors?: string[]; text?: string; pattern?: string; visibleOnly?: boolean; enabledOnly?: boolean; max?: number } })` -> `{ url, title, elements: Array<{ selector, index, tagName, id, name, type, text, value, placeholder, ariaLabel, title, visible, enabled }> }`
- `browser.fillCode`：`am.browser.fillCode({ node?, code: string })` -> `{ url, tagName, id, name, text, value, valueLength }`
- `browser.selectOption`：`am.browser.selectOption({ node?, request: { selector: string; value?: string; label?: string; pattern?: string; method?: 'dom' | 'native' | 'human' | 'vnc' } })` -> `{ url, tagName, id, name, text, value, valueLength }`
- `browser.submitForm`：`am.browser.submitForm({ node?, request: { selector: string; method?: 'dom' | 'native' | 'human' | 'vnc' } })` -> `{ url, tagName, id, name, text, value, valueLength }`

### DOM 查询与页面状态采集（6 项）
- `browser.getState`：`am.browser.getState({ node? })` -> `{ url, pendingUrl, title, readyState, text, lastNavigationError, lastNavigationErrorUrl, navigationHistory }`
- `browser.getNetworkState`：`am.browser.getNetworkState({ node?, idleMs?: number })` -> `{ url, title, status, pendingRequests, idleForMs, idle, requests }`
- `browser.getNetworkRequests`：`am.browser.getNetworkRequests({ node?, idleMs?: number; limit?: number })` -> `{ url, title, status, pendingRequests, idleForMs, idle, requests: Array<{ url, method, status, finished, failed }> }`
- `browser.getEnvironmentDiagnostics`：`am.browser.getEnvironmentDiagnostics({ node? })` -> `BrowserEnvironmentDiagnostics`（包含浏览器版本、二进制摘要、Runtime/Agent 架构、UA、平台、语言、时区、屏幕/视口尺寸、WebGL 与可用字体等诊断信息）
- `browser.getHTML`：`am.browser.getHTML({ node?, maxLength?: number })` -> `{ url, title, readyState, html, htmlLength, truncated }`
- `browser.screenshot`：`am.browser.screenshot({ node? })` -> `{ format: string; data: string }`（`data` 为 Base64 图片字节）

### 页面上下文请求、Cookie 与会话存储（11 项）
- `browser.pageFetch`：`am.browser.pageFetch({ node?, request: { url: string; method?: string; headers?: Record<string, string>; body?: string; credentials?: string; redirect?: string; maxTextLength?: number; cookieHeaders?: Record<string, string>; languageHeader?: string; timeoutMs?: number } })` -> `{ url, status, statusText, type, ok, redirected, headers, text, textLength, truncated, json }`
- `browser.fetchJSON`：`am.browser.fetchJSON({ node?, request: { url: string; method?: string; headers?: Record<string, string>; storageHeaders?: Record<string, { storageKey: string; jsonField?: string }>; body?: string; authStorageOrigin?: string; authStorageKey?: string; requireSameOrigin?: boolean; timeoutMs?: number } })` -> `{ url: string; statusCode: number; ok: boolean; body?: Record<string, unknown>; text?: string }`
- `browser.setCookie`：`am.browser.setCookie({ node?, name: string; value: string; maxAge?: number })` -> `{ url, name, value }`
- `browser.clearCookies`：`am.browser.clearCookies({ node?, url: string })` -> `null`（**`url` 必填**且须为明确的 `http(s)` 目标站点 URL，不接受空串或 `*` 通配主机；全量清空档案在底座档案管理中执行）
- `browser.removeLocalStorage`：`am.browser.removeLocalStorage({ node?, origin: string; key: string })` -> `null`
- `browser.exportWebSession`：`am.browser.exportWebSession({ node? })` -> `WebSessionSnapshot`
- `browser.importWebSession`：`am.browser.importWebSession({ node?, snapshot: WebSessionSnapshot })` -> `null`
- `browser.exportBrowserPlaces`：`am.browser.exportBrowserPlaces({ node? })` -> `{ bookmarks?: BrowserBookmark[]; history?: BrowserHistoryEntry[] }`
- `browser.waitControlNodeReady`：`am.browser.waitControlNodeReady({ node? })` -> `null`（等待目标控制节点就绪，受 `ownerScope` 租户隔离约束）
- `browser.ensureLoopbackPage`：`am.browser.ensureLoopbackPage({ node?, url: string })` -> `{ url?, origin?, opened?, address?, status? }`
- `browser.prepareChallengePageContext`：`am.browser.prepareChallengePageContext({ node?, pageMode?: string; url?: string })` -> `{ pageMode, requestedUrl, currentUrl, origin, status }`

### 代理、扩展动作与坐标操作（7 项）
- `browser.setProxy`：`am.browser.setProxy({ node?, proxy: BrowserProxy })` -> `null`
- `browser.clearProxy`：`am.browser.clearProxy({ node? })` -> `null`
- `browser.executeAction`：`am.browser.executeAction({ node?, commandType: string; params?: Record<string, unknown>; waitMs?: number })` -> `{ id, nodeId?, type, params, status, createdAt, startedAt?, completedAt?, result?, error? }`（浏览器 Agent 对未知 `commandType` 会直接拒绝并返回 `当前浏览器 Agent 不支持未知动作: <action>`，不会静默回退为页面 JS 执行）
- `browser.clickPoint`：`am.browser.clickPoint({ node?, request: { x: number; y: number; coordinateSpace?: 'viewport' | 'screen'; method?: 'dom' | 'native' | 'human' | 'vnc' } })` -> `{ url, title, status, followedContext }`
- `browser.hoverPoint`：`am.browser.hoverPoint({ node?, request: { selector?: string; text?: string; pattern?: string; x?: number; y?: number; durationMs?: number } })` -> `{ x: number; y: number }`
- `browser.wheel`：`am.browser.wheel({ node?, request: { x?: number; y?: number; deltaX?: number; deltaY?: number; durationMs?: number } })` -> `{ x: number; y: number; deltaX: number; deltaY: number }`
- `browser.locateElement`：`am.browser.locateElement({ node?, query: { selector?: string; text?: string; pattern?: string; visibleAncestor?: boolean; requireClickable?: boolean; timeoutMs?: number } })` -> `{ url, viewportX, viewportY, viewportLeft, viewportTop, screenX, screenY, screenLeft, screenTop, width, height, visible, enabled, clickable, element?: { url, tagName, id, name, text, value, valueLength } }`

### 验证码求解、嵌套 Frame 与扩展调用（17 项）
- `browser.prepareTurnstile`：`am.browser.prepareTurnstile({ node?, siteKey: string })` -> `null`
- `browser.solveTurnstile`：`am.browser.solveTurnstile({ node?, request: { mode: 'existing_page' | 'prepared_widget'; presentation?: 'embedded' | 'popup'; popupSelector?: string; allowNotPresent?: boolean; appearanceTimeoutMs?: number; challengeObserved?: boolean; clickMethod: 'dom' | 'native' | 'human' | 'vnc'; siteKey?: string; allowedOrigin?: string; timeoutMs?: number; maxClicks?: number } })` -> `{ url, token, tokenLength, phase, mode, classification, acceptance, requestedMethod, actualInteraction, interacted, frameCount, clickAttempts, effectiveClickAttempts, rejectedCount, generations, actionCompleted, verifyingObserved, transitionObserved, firstTransitionMs, tokenReadyMs, phaseEvents }`（`embedded`/`popup` 返回 `phase === 'token_ready'`；`existing_page` 不传 `siteKey`/`allowedOrigin` 且成功后清空 `token`；`existing_page` + `embedded` 会连续两拍确认整页拦截状态后返回 `phase === 'page_ready'`；设置 `allowNotPresent: true` 且页面无挑战时返回 `phase === 'not_present'`；检测到 Cloudflare 封禁页 `#cf-error-details` 时立即抛错，对应 Go 结果 `classification: 'challenge_blocked'`；`mode` 与 `clickMethod` 必填；`prepared_widget` 必填 `siteKey`/`allowedOrigin`；`popup` 必填 `popupSelector`）
- `browser.prepareRecaptchaV2`：`am.browser.prepareRecaptchaV2({ node?, siteKey: string })` -> `{ url?, status?, apiLoadAttempt? }`
- `browser.getRecaptchaToken`：`am.browser.getRecaptchaToken({ node? })` -> `{ url?, token?, tokenLength?, frameCount?, challengeFrameCount?, selector? }`
- `browser.clickRecaptchaCheckbox`：`am.browser.clickRecaptchaCheckbox({ node? })` -> `{ url?, frameUrl?, state?, clicked?, frameCount?, timing? }`
- `browser.captureRecaptchaGrid`：`am.browser.captureRecaptchaGrid({ node? })` -> `BrowserRecaptchaGridChallenge`（包含 `found, status?, challengeId?, gridId?, tileURLs?: string[], url?, frameUrl?, prompt?, errorText?, errorType?, rows?, cols?, selected?, dynamic?, imageBase64?, imageSource?, imageWidth?, imageHeight?, timing?`）
- `browser.clickRecaptchaGridCells`：`am.browser.clickRecaptchaGridCells({ node?, challenge: BrowserRecaptchaGridChallenge | Record<string, unknown>; cells: number[]; clickVerify?: boolean; dynamic?: boolean })` -> `BrowserRecaptchaGridClickResult`
- `browser.reloadRecaptchaGrid`：`am.browser.reloadRecaptchaGrid({ node?, challenge: BrowserRecaptchaGridChallenge | Record<string, unknown> })` -> `BrowserRecaptchaGridClickResult`
- `browser.solveRecaptchaV2`：`am.browser.solveRecaptchaV2({ node?, request: { siteKey?: string; pageMode?: 'current_page' | 'navigate_page' | 'loopback_page'; pageUrl?: string; timeoutMs?: number; initialWaitMs?: number; pollIntervalMs?: number; maxRounds?: number; maxAttempts?: number; stopAfterRounds?: number; allowNotPresent?: boolean }; profile?: { provider?: string; device?: string; nimboTask?: boolean } })` -> `{ provider?, completionReason?, rejectReason?, message?, pageMode?, requestedUrl?, currentUrl?, currentOrigin?, token?, tokenLength?, interacted?, frameCount?, rounds?, attempts?, pageDurationMs?, prepareDurationMs?, inferenceDurationMs?, durationMs?, timing? }`
- `browser.getHcaptchaToken`：`am.browser.getHcaptchaToken({ node? })` -> `{ url, token, checked, present, challengeVisible, status? }`
- `browser.hcaptchaStatus`：`am.browser.hcaptchaStatus({ node? })` -> `{ url, token, checked, present, challengeVisible, status }`（`status` 区分 `not_present` / `pending_click` / `loading` / `passed`）
- `browser.captureHcaptchaChallenge`：`am.browser.captureHcaptchaChallenge({ node? })` -> `HcaptchaChallenge`
- `browser.refreshHcaptchaChallenge`：`am.browser.refreshHcaptchaChallenge({ node?, challengeId: string })` -> `{ refreshed: boolean }`
- `browser.solveHcaptcha`：`am.browser.solveHcaptcha({ node?, request: { pageMode?: 'current_page' | 'navigate_page'; pageUrl?: string; timeoutMs?: number; recognitionTimeoutMs?: number; pollIntervalMs?: number; maxRounds?: number; stopAfterRounds?: number; allowNotPresent?: boolean; refreshUnsupported?: boolean; maxRefreshes?: number; keepWaitingWhenClosed?: boolean } })` -> `{ type: 'hcaptcha', phase: string; rejectReason?: string; token?: string; rounds: number; attempts: number; durationMs: number; message?: string }`
- `browser.inspectHcaptcha`：`am.browser.inspectHcaptcha({ node?, request?: { pageMode?: 'current_page' | 'navigate_page'; pageUrl?: string; timeoutMs?: number; recognitionTimeoutMs?: number; pollIntervalMs?: number; maxRounds?: number; stopAfterRounds?: number; allowNotPresent?: boolean; refreshUnsupported?: boolean; maxRefreshes?: number; keepWaitingWhenClosed?: boolean } })` -> `{ result: CaptchaChallengeResult; challenge: HcaptchaChallenge }`
- `browser.frames.inspect`：`am.browser.frames.inspect({ node?, request: { hostname?: string; includeSubdomains?: boolean; selectors?: string[]; maxTextLength?: number; targetIds?: string[]; excludedTargetIds?: string[] } })` -> `{ url, frameCount, frames: Array<{ url, readable, text, matchedSelectors, viewportWidth, viewportHeight, targetFound, targetSelector, targetX, targetY, targetWidth, targetHeight, targetId?, lifecycleId? }> }`
- `browser.frames.click`：`am.browser.frames.click({ node?, request: { hostname: string; includeSubdomains?: boolean; selectors?: string[]; method: 'dom' | 'native' | 'human' | 'vnc'; fallbackX?: number; fallbackY?: number; allowFallback?: boolean; fallbackMinWidth?: number; fallbackMaxWidth?: number; fallbackMinHeight?: number; fallbackMaxHeight?: number; screenAnchor?: string; screenOffsetX?: number; screenOffsetY?: number; screenCenterY?: boolean; targetIds?: string[]; excludedTargetIds?: string[] } })` -> `{ url, frameUrl, frameCount, clicked, targetFound, targetSelector, x, y, frameWidth, frameHeight }`
- `browser.addons.call`：
  - 列表查询：`am.browser.addons.call({ node?, action: 'list'; types?: string[]; includeBuiltins?: boolean })` -> `BrowserAddonInfo[]`
  - 启停扩展：`am.browser.addons.call({ node?, action: 'setEnabled'; addonId: string; enabled: boolean })` -> `BrowserAddonInfo`

### 通用网络响应捕获、只读 Frame 与受控主世界原语（8 项，Agent Hub v14）
> Agent Hub v14 已彻底移除写死页面导航与点击流程的旧版 `capture_hcaptcha_dataset` / `read_hcaptcha_dataset_chunk` / `release_hcaptcha_dataset_capture`，统一收敛为以下 8 项站点无关通用原语，由工作流在已打开或新建的页面上自行编排：

- `browser.networkCapture.start`：`am.browser.networkCapture.start({ node?, request: { rules: Array<{ hostContains?: string; pathContains?: string; pathSuffixes?: string[]; mimeTypes?: string[] }>; maxResources?: number; maxTotalBytes?: number } })` -> `{ captureId: string }`（按规则订阅 `network.responseCompleted` 并落盘至 Agent 临时目录；不主动触发任何导航或页面交互）
- `browser.networkCapture.list`：`am.browser.networkCapture.list({ node?, request: { captureId: string; stop?: boolean } })` -> `{ captureId: string; active: boolean; error?: string; resources: Array<{ resourceId: string; requestId: string; contextId: string; url: string; method: string; status: number; completed: boolean; mimeType: string; bytes: number }>; failedUrls?: string[] }`（传 `stop: true` 时停止继续订阅并排空在途正文读取，保留已捕获字节）
- `browser.networkCapture.readChunk`：`am.browser.networkCapture.readChunk({ node?, request: { captureId: string; resourceId: string; offset: number; limit?: number } })` -> `{ captureId: string; resourceId: string; offset: number; nextOffset: number; totalBytes: number; done: boolean; data: string }`（单块上限 32 KiB 原始字节，`data` 为 Base64）
- `browser.networkCapture.release`：`am.browser.networkCapture.release({ node?, captureId: string })` -> `{ released: boolean }`（停止订阅并删除对应 Agent 临时目录；节点释放时也会兜底清理）
- `browser.frames.query`：`am.browser.frames.query({ node?, request: { targetId: string; rootSelector?: string; selectors?: string[]; mediaSelectors?: string[]; includeResources?: boolean } })` -> `{ targetId: string; found: boolean; url: string; baseUri: string; rect?: { x: number; y: number; width: number; height: number }; text: string; selectorCounts: Record<string, number>; selectorTexts: Record<string, string>; media: Array<{ role: string; selector?: string; uri: string }>; resourceUrls?: string[] }`（在目标 frame 隔离沙箱内执行只读结构化查询）
- `browser.frames.screenshot`：`am.browser.frames.screenshot({ node?, request: { targetId: string; selector?: string; x?: number; y?: number; width?: number; height?: number } })` -> `{ targetId: string; format: string; data: string; width: number; height: number; bytes: number }`（对目标 frame 元素、显式 clip 或整帧截图，返回 PNG Base64 与像素尺寸）
- `browser.frames.fetch`：`am.browser.frames.fetch({ node?, request: { targetId: string; url: string; credentials?: 'include' | 'same-origin' | 'omit' } })` -> `{ targetId: string; url: string; status: number; ok: boolean; contentType: string }`（校验 `http`/`https` 并在目标 frame 发起真实网络请求，便于由已开启的网络捕获会话按 `requestId` 采集响应字节）
- `browser.evalMainWorld`：`am.browser.evalMainWorld({ node?, request: { targetId?: string; script: string; args?: unknown; preloadCapture?: { captureId: string; resourceId: string } } })` -> `{ targetId: string; value: unknown }`
  - 支持通过 `preloadCapture` 直接在 Agent 本地加载已捕获脚本（如 `hsw.js`）进主世界后再执行 `script`，避免大脚本跨网络分块往返。
  - **权限门禁**：仅放行 **管理员全局插件** 或 **官方仓库来源插件（`sourceKind == "official"`）**；普通用户上传或自定义 URL 安装的插件调用 `browser.evalMainWorld` 或 `browser.executeAction({ commandType: 'eval_main_world' })` 均在宿主机网关层直接返回 `FORBIDDEN`。

- **常见错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`、`FORBIDDEN`、`INVALID_PROXY_REF`

```ts
// 示例：定位 iframe 内的按钮并点击
const tree = am.browser.frames.inspect({
  node,
  request: { hostname: 'challenges.cloudflare.com', includeSubdomains: true },
});
am.browser.frames.click({
  node,
  request: {
    hostname: 'challenges.cloudflare.com',
    includeSubdomains: true,
    selectors: ['input[type="checkbox"]'],
    method: 'native',
  },
});
```

---

## 5. `controlNodes` 命名空间（12 项）

需声明 `"controlNodes"`。用于浏览器/协议混合节点生命周期托管及 reCAPTCHA 网格图像批量识别。

### 节点与会话生命周期（9 项）
- `controlNodes.acquire`：`am.controlNodes.acquire({ request: { ownerScope?: string; requireUpstreamProxy?: boolean; allowPrivateUpstreamProxy?: boolean; nodeId?: string; name?: string; scopeId: string; ownerId?: string; workerIndex?: number; runIndex?: number; image?: string; serverUrl?: string; startUrl?: string; runtimeMode?: string; blockResources?: boolean; places?: Record<string, unknown>; proxy?: Record<string, unknown>; session?: Record<string, unknown> } })` -> `ControlNode`
- `controlNodes.release`：`am.controlNodes.release({ node: ControlNode })` -> `null`
- `controlNodes.releaseScope`：`am.controlNodes.releaseScope({ scopeId: string })` -> `{ released: number }`
- `controlNodes.initBrowser`：`am.controlNodes.initBrowser({ request: { persistenceMode?: 'temporary' | 'task' | 'account' | 'bound_account'; accountRef?: { pool: string; id: string }; proxy?: Record<string, unknown>; blockResources?: boolean } })` -> `{ node: ControlNode; session: BrowserSessionContext }`
- `controlNodes.initBrowserProtocol`：`am.controlNodes.initBrowserProtocol({ request: { persistenceMode?: 'temporary' | 'task' | 'account' | 'bound_account'; accountRef?: { pool: string; id: string }; proxy?: Record<string, unknown>; blockResources?: boolean } })` -> `{ node: ControlNode; session: BrowserSessionContext; webSessionKey: string; persistenceMode: string; snapshot: WebSessionSnapshot }`
- `controlNodes.initProtocol`：`am.controlNodes.initProtocol({ request: { persistenceMode?: 'temporary' | 'task' | 'account' | 'bound_account'; accountRef?: { pool: string; id: string }; proxy?: Record<string, unknown>; blockResources?: boolean } })` -> `{ webSessionKey: string; persistenceMode: string; hadSavedState: boolean; snapshot: WebSessionSnapshot }`
  - **省略或关闭代理时的策略**：`controlNodes.acquire`、`initBrowser`、`initBrowserProtocol`、`initProtocol` 在 `request.proxy.enabled` 为 `false` 或省略时，宿主机自动调用 `resolveImplicitDefaultProxy` 应用默认出网代理（若启用则同步更新 `SetRunProxy`；`emulator.acquire` 与 `emulator.setProxy` 同理，详见 `host_dispatcher_browser.go:880-992`、`host_dispatcher_admin.go:47-55,308-313`）。
- `controlNodes.borrowBrowserForProtocol`：`am.controlNodes.borrowBrowserForProtocol({})` -> `ControlNode`（依赖当前登录所有权为 `LoginStateProtocol`；按需懒获取最多 1 个执行级 `BrowserNode` 并挂载到 `TaskRuntimeResources.Browser`，重复调用复用同一节点。异常退出时由 Runner `releaseExecutionResources` 兜底回收）
- `controlNodes.finalizeProtocol`：`am.controlNodes.finalizeProtocol({})` -> `null`（自动将借用浏览器的 WebSession 回写至**宿主执行级 `TaskRuntimeResources.ProtocolClient`** 用于持久化落盘并释放资源；若同次 `executeNode` 调用内仍需继续复用 `am.protocol.open` 打开的独立 `handle` 发请求，仍须显式调用 `am.browser.exportWebSession` + `am.protocol.replaceWebSession({ handle, snapshot })`）
- `controlNodes.releaseBrowser`：`am.controlNodes.releaseBrowser({ node?: ControlNode })` -> `{ released: boolean }`（释放借用浏览器时同样自动回写 WebSession 至宿主执行级 `TaskRuntimeResources.ProtocolClient`；对独立 `am.protocol.open` 句柄不自动同步）

### reCAPTCHA 图像网格识别（3 项）
- `controlNodes.recaptchaReady`：`am.controlNodes.recaptchaReady(params?: { profile?: { provider?: string; device?: string; nimboTask?: boolean } })` -> `{ ready: boolean }`
- `controlNodes.recognizeRecaptchaGrid`：`am.controlNodes.recognizeRecaptchaGrid({ profile?: { provider?: string; device?: string; nimboTask?: boolean }; request: { type?: string; prompt: string; rows?: number; cols?: number; imageBase64: string; imageSource?: string; imageWidth?: number; imageHeight?: number; candidateCells?: number[]; timeoutSeconds?: number } })` -> `RecaptchaGridResult`（含 `provider?, status?, prompt?, cells?, error?, confidence?, cellConfidences?, detections?, durationMs?, queueWaitMs?, commandRunMs?, device?, gpuProof?, inferenceStats?`）
- `controlNodes.recognizeRecaptchaGridBatch`：
  ```ts
  am.controlNodes.recognizeRecaptchaGridBatch(params: {
    profile?: { provider?: string; device?: string; nimboTask?: boolean };
    requests: Array<{
      type?: string;
      prompt: string;
      rows?: number;
      cols?: number;
      imageBase64: string;
      imageSource?: string;
      imageWidth?: number;
      imageHeight?: number;
      candidateCells?: number[];
      timeoutSeconds?: number;
    }>;
  }): {
    durationMs: number;
    results: Array<{
      index: number;
      result?: RecaptchaGridResult;
      error?: string;
    }>;
  }
  ```
  - **说明**：`requests` 数量限制为 `1..64` 条，并发调度后按输入索引顺序返回结果数组。

- **常见错误码**：`INVALID_ARGUMENT`、`INVALID_PROXY_REF`、`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

---

## 6. `webSession` 命名空间（10 项）

需声明 `"webSession"`。按会话键 `key` 管理账号或任务关联的浏览器 Cookie / Storage / Identity 持久快照与排他租约。

- `webSession.acquire`：
  - 获取租约：`am.webSession.acquire({ key: string })` -> `{ acquired: boolean; leaseId: string }`
  - 释放租约：`am.webSession.acquire({ action: 'release'; leaseId: string })` -> `{ released: boolean }`
- `webSession.tryAcquire`：
  - 尝试获取：`am.webSession.tryAcquire({ key: string })` -> `{ acquired: boolean; leaseId: string }`
  - 释放租约：`am.webSession.tryAcquire({ action: 'release'; leaseId: string })` -> `{ released: boolean }`
- `webSession.prepare`：`am.webSession.prepare({ key: string })` -> `WebSessionSnapshot`
- `webSession.load`：`am.webSession.load({ key: string })` -> `{ snapshot: WebSessionSnapshot; found: boolean }`
- `webSession.save`：`am.webSession.save({ key: string; snapshot: WebSessionSnapshot })` -> `null`
- `webSession.saveWithRemovedSites`：`am.webSession.saveWithRemovedSites({ key: string; snapshot: WebSessionSnapshot | Record<string, unknown>; removedSites: string[] })` -> `null`
- `webSession.create`：`am.webSession.create({ key: string; snapshot: WebSessionSnapshot })` -> `null`
- `webSession.exists`：`am.webSession.exists({ key: string })` -> `{ exists: boolean }`
- `webSession.syncIdentity`：`am.webSession.syncIdentity({ key: string; identity: { seed: string; createdAt: number; deviceId: string; generatorVersion: number; hardware: Record<string, unknown> } })` -> `null`
- `webSession.delete`：`am.webSession.delete({ key: string })` -> `null`

- **常见错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

```ts
// 示例：获取租约并在保存会话时清除指定站点状态
const lease = am.webSession.acquire({ key: sessionKey });
try {
  const snap = am.browser.exportWebSession({ node });
  am.webSession.saveWithRemovedSites({
    key: sessionKey,
    snapshot: snap,
    removedSites: ['accounts.youtube.com'],
  });
} finally {
  am.webSession.acquire({ action: 'release', leaseId: lease.leaseId });
}
```
