# Cloudflare 验证与人工手动接管指南

当插件工作流遇到 Cloudflare Turnstile 挂件、整页安全挑战（Full-Page Interstitial）或复杂人机验证时，AutoManager 明确支持两种标准接入路径，并允许按业务需要组合成兜底策略：

1. **接入宿主机底层能力**：复用 `am.browser.solveTurnstile`（或 `@am/compat` `browserSolveTurnstile`）处理页内嵌入式、弹窗式、协议自注入取 Token 三类常规挂件；针对无响应框的整页挑战，使用 `browser.frames.inspect` + `browser.frames.click` + 正向业务页就绪判定。
2. **人工手动接管**：基于平台唯一交互链路 `WorkflowDefinition.runtimeActions` + 实时浏览器画面（VNC）人工操作 + `am.runtime.waitSignal()` 实现阻塞等待与放行后正向重检。

---

## 方案选型总览

| 方案 | 适用场景 | 所需能力声明 | 支持定时计划 / 高并发 | 核心 API / 配置 |
|------|----------|--------------|------------------------|-----------------|
| **方案一：接入宿主机底层能力** | 页内嵌入式 Turnstile、弹窗式 Turnstile、协议链路自注入取 Token，以及无响应框整页挑战 | `manifest.capabilities`: `"browser"`、`"controlNodes"`、`"runtime"`；节点 `capabilities`: `CAPABILITY.BROWSER`（`"browser"`） | 支持（全自动、可无人值守、适合多并发） | `am.browser.solveTurnstile`（`@am/compat` `browserSolveTurnstile`）；整页挑战使用 `browser.frames.inspect` + `browser.frames.click` |
| **方案二：人工手动接管** | 强风控交互式验证、无法自动稳定通过的挑战、首次手动过盾并复用会话登录态 | `manifest.capabilities`: `"runtime"`、`"browser"`；节点 `capabilities`: `CAPABILITY.BROWSER` | 仅限有人值守交互模式（定时计划/无人模式必须直接报错退出） | `WorkflowDefinition.runtimeActions` + 宿主机统一「输入框 + 提交」控件 + `am.runtime.waitSignal({})`（`@am/compat` `runtimeWaitSignal`） |
| **方案三：组合策略（自动优先 + 人工兜底）** | 大多数情况下希望自动过盾，偶发风控升级时由人工接管保留浏览器现场并继续跑完任务 | 同方案一 + 方案二 | 自动阶段支持高并发；仅在降级到人工阶段时需要有人值守 | 显式 `module.cloudflareMode`（`'auto' \| 'manual' \| 'auto_with_manual_fallback'`）+ `solveTurnstile` + 非取消错误降级 `waitSignal` |

---

## 方案一：接入宿主机底层 Cloudflare Turnstile 处理

### 前置能力声明

- **`manifest.json`（Host 宿主能力命名空间）**：声明 `"browser"`、`"controlNodes"`、`"runtime"`（若涉及日志 `am.log.*` 或运行态存储必须包含 `"runtime"`）。
- **`TaskNodeRegistration.capabilities`（Runner 节点能力）**：声明 `CAPABILITY.BROWSER`（即 `"browser"`），切勿混入 `controlNodes` 或 `runtime`。

### 正交模型（Mode × Presentation）与参数校验规则

`am.browser.solveTurnstile({ node?, request })`（或 `@am/compat` `browserSolveTurnstile(request, node)`）按 `mode` 与 `presentation` 正交组合建模，宿主机在 `validateTurnstileRequest` 中执行严格校验，任何缺省必填项或互斥参数组合均直接报错：

- **`mode`（必填，无默认值）**：
  - `'existing_page'`：复用目标站点自身渲染的 Turnstile 挂件。**严禁传入 `siteKey` 或 `allowedOrigin`**（传入会直接报错 `existing-page Turnstile must not prepare a widget`）。成功后 `phase === 'token_ready'`，但宿主机**会主动清空 `result.token`** 并保留 `result.tokenLength`；因此调用方**必须按 `phase === 'token_ready'` 判定成功**（开启 `allowNotPresent: true` 时同时接受 `phase === 'not_present'`），切勿检查 `result.token` 是否非空。
  - `'prepared_widget'`：由宿主机在当前页面注入官方 `api.js` 并渲染到 `#turnstile-host`（适合纯协议链路临时借用浏览器打开同源首页获取 Token）。**必填 `siteKey` 与 `allowedOrigin`**；`allowedOrigin` 仅校验 `scheme + host` 不看 path。成功后返回非空 `result.token` 与 `result.tokenLength`。
- **`presentation`（可选，默认 `'embedded'`）**：
  - `'embedded'`：页内嵌入式挂件。**严禁传入 `popupSelector`**（传入会直接报错 `embedded Turnstile must not set a popup selector`）。
  - `'popup'`：弹窗式验证挂件。**必填 `popupSelector`**（否则报错 `popup Turnstile selector is required`）。若调用求解器前已观察到挑战弹窗或 iframe，建议传入 `challengeObserved: true` 消除交接竞态。
- **`clickMethod`（必填，无默认值，非法即报错）**：
  - 仅限 `'dom' | 'native' | 'human' | 'vnc'`。
  - 常规推荐 `'native'` 或 `'human'`：遇到跨源 `1x1` / discarded frame 时，宿主机支持基于锚点视口坐标补发点击。
  - `'dom'`：仅点击真实 DOM 目标，不做锚点坐标补发。
  - `'vnc'`：走浏览器 Agent `vnc_click` 屏幕绝对坐标，要求 Agent 声明 `browser_vnc_click` 且不降级，同时不做 frame 内定位重试，**不作为常规首选**。

### 请求参数表

| 字段 | 类型 | 必填 | 默认值 | 约束说明 |
|------|------|------|--------|----------|
| `mode` | `'existing_page' \| 'prepared_widget'` | 是 | 无 | 缺省或非法直接报错 |
| `presentation` | `'embedded' \| 'popup'` | 否 | `'embedded'` | 非法值直接报错 |
| `popupSelector` | `string` | 条件必填 | — | `presentation === 'popup'` 时**必填**；`embedded` 时**严禁传入** |
| `clickMethod` | `'dom' \| 'native' \| 'human' \| 'vnc'` | 是 | 无 | 缺省或非法直接报错；常规推荐 `'native'` 或 `'human'` |
| `siteKey` | `string` | 条件必填 | — | `mode === 'prepared_widget'` 时**必填**；`existing_page` 时**严禁传入** |
| `allowedOrigin` | `string` | 条件必填 | — | `mode === 'prepared_widget'` 时**必填**（仅校验 `scheme + host`）；`existing_page` 时**严禁传入** |
| `allowNotPresent` | `boolean` | 否 | `false` | 允许页面未出现挑战时以 `phase: 'not_present'` 返回 |
| `appearanceTimeoutMs` | `number` | 否 | `3000` | 仅 `allowNotPresent: true` 时生效，等待可选挑战出现的超时时间（毫秒） |
| `challengeObserved` | `boolean` | 否 | `false` | 调用前已观察到挑战时设为 `true`，消除交接竞态 |
| `timeoutMs` | `number` | 否 | `180000` | 单次求解总超时（毫秒） |
| `maxClicks` | `number` | 否 | `3` | 最大点击尝试次数；负数直接报错 |

### 返回字段表（全部 21 个字段）

| 字段 | 类型 | 说明 |
|------|------|------|
| `url` | `string` | 完成或失败时的页面 URL |
| `token` | `string` | 产出的 Token；**`mode === 'existing_page'` 成功后宿主机主动清空为空串** |
| `tokenLength` | `number` | 产出 Token 的原始长度（`existing_page` 下仍保留真实长度） |
| `phase` | `string` | 终态或中断相位：`not_present` / `loading` / `ready` / `awaiting_transition` / `verifying` / `token_ready` / `page_ready` / `rejected` / `expired` / `reset` / `unreadable` |
| `mode` | `string` | 请求的 `mode`（`existing_page` / `prepared_widget`） |
| `classification` | `string` | 判定分类（如 `auto_pass`、`native_pass`、`input_ineffective`、`challenge_rejected`、`challenge_expired`、`environment_error` 等） |
| `acceptance` | `string` | 验收分级（如 `auto_pass`、`accepted`、`unstable_third_click` 等） |
| `requestedMethod` | `string` | 请求的 `clickMethod` |
| `actualInteraction` | `string` | 实际发生交互的点击方式 |
| `interacted` | `boolean` | 是否实际执行过点击交互 |
| `frameCount` | `number` | 检测到的 Turnstile challenge iframe 数量 |
| `clickAttempts` | `number` | 总点击尝试次数 |
| `effectiveClickAttempts` | `number` | 有效点击尝试次数 |
| `rejectedCount` | `number` | 挑战被拒绝的次数 |
| `generations` | `number` | 观察到的挑战代次（rebuild/refresh 次数） |
| `actionCompleted` | `boolean` | 动作是否完成 |
| `verifyingObserved` | `boolean` | 过程是否观察到 `verifying` 相位 |
| `transitionObserved` | `boolean` | 点击后是否观察到相位迁移 |
| `firstTransitionMs` | `number` | 首次点击到首次相位迁移的耗时（毫秒） |
| `tokenReadyMs` | `number` | 从开始到 `token_ready` 的耗时（毫秒） |
| `phaseEvents` | `Array<{ phase, evidence?, attempt, generation, elapsedMs }>` | 求解过程相位事件时间线 |

### 可复用 TypeScript 代码模板

#### (a) 页内嵌入式挂件（`existing_page` + `embedded`）

```ts
import { browserSolveTurnstile, type ControlNode } from '@am/compat';

export function solveEmbeddedTurnstile(node: ControlNode, allowNotPresent = false): boolean {
  const res = browserSolveTurnstile(
    {
      mode: 'existing_page',
      presentation: 'embedded',
      clickMethod: 'native',
      allowNotPresent,
      appearanceTimeoutMs: 3000,
      timeoutMs: 180_000,
      maxClicks: 3,
    },
    node,
  );
  const phase = String(res.phase ?? '');
  if (phase === 'token_ready') {
    return true;
  }
  if (allowNotPresent && phase === 'not_present') {
    return true;
  }
  throw new Error(`Turnstile 未完成: phase=${phase}, classification=${String(res.classification ?? '')}`);
}
```

#### (b) 弹窗式验证（`existing_page` + `popup` + `popupSelector`）

```ts
import { browserSolveTurnstile, type ControlNode } from '@am/compat';

export function solvePopupTurnstile(
  node: ControlNode,
  popupSelector: string,
  challengeObserved = true,
): void {
  const res = browserSolveTurnstile(
    {
      mode: 'existing_page',
      presentation: 'popup',
      popupSelector,
      challengeObserved,
      clickMethod: 'native',
      timeoutMs: 180_000,
      maxClicks: 3,
    },
    node,
  );
  const phase = String(res.phase ?? '');
  if (phase !== 'token_ready') {
    throw new Error(`弹窗 Turnstile 未完成: phase=${phase}, classification=${String(res.classification ?? '')}`);
  }
}
```

#### (c) 协议链路自注入取 Token（`prepared_widget` + `siteKey` + `allowedOrigin`）

```ts
import { browserOpenURL, browserSolveTurnstile, type ControlNode } from '@am/compat';

export function obtainTurnstileToken(
  node: ControlNode,
  homeUrl: string,
  siteKey: string,
  allowedOrigin: string,
): string {
  browserOpenURL(homeUrl, node);
  const res = browserSolveTurnstile(
    {
      mode: 'prepared_widget',
      presentation: 'embedded',
      siteKey,
      allowedOrigin, // 仅校验 scheme + host，不看 path
      clickMethod: 'native',
      timeoutMs: 180_000,
      maxClicks: 3,
    },
    node,
  );
  const phase = String(res.phase ?? '');
  const token = String(res.token ?? '');
  if (phase !== 'token_ready' || !token) {
    throw new Error(`自注入 Turnstile 获取 Token 失败: phase=${phase}, tokenLength=${Number(res.tokenLength ?? 0)}`);
  }
  return token;
}
```

### 底层已内置的避坑机制与反面红线

- **绝不以“弹窗消失”判通过**：成功唯一判据是响应框产出 Token（`phase === 'token_ready'`）。弹窗消失但未读到 Token 会被宿主机立即判为失败，避免误报通过。
- **隐形挂件（`< 50x50` 如 `1x1`）跳过点击**：宿主机识别到 iframe 尺寸小于 `50x50` 时不会进入点击分支，而是以 Go 侧 `50ms` 密集轮询等待其自动完成或升级为可交互尺寸（如 `300x65`）。
- **精准区分两个几何宽限期**（跨源 `closed shadow root` 文本不可读时生效）：
  - **`geometryAutoCompleteGrace`（`15s`）**：**仅对 `presentation: 'popup'` 且首次点击前（`clickAttempts === 0`）生效**（`embedded` 不生效）。先等待最多 `15s` 让自动完成型弹窗挑战自行产出 Token，避免误点打断验证；超时仍未产出才放行兜底点击。
  - **`geometryVerifyGrace`（`12s`）**：**作用于点击之后（`clickAttempts > 0`）**。防止把“验证中”的几何尺寸误判为“等待点击”而重复点击打断验证。文本可读时按语义相位处理，不受这两个宽限期约束。
- **禁止重复造轮子**：对于存在 `cf-turnstile-response` / `cf-chl-widget-*_response` 响应框的常规挂件，严禁插件自行手写 `browser.frames.inspect` + 盲点循环。

### 特殊场景：Cloudflare 整页挑战（Full-Page Interstitial）

无响应框（无 `cf-turnstile-response`）、通过后同 URL 自动刷新的整页盾（Just a moment...）属于特殊场景：

- 宿主机 Go 侧 `BrowserTurnstileRequest.PageReady` 是 `json:"-"` 的 Go 回调，**无法通过 JS JSON RPC 传入 `am.browser.solveTurnstile`**。
- 插件遇到此类整页盾时，须组合 `browser.frames.inspect` + `browser.frames.click` 并由插件自己**正向识别目标业务页**（严禁仅凭“challenge frame 消失”判通过）：
  - `browser.frames.click` **必须**传入必填字段 `hostname: 'challenges.cloudflare.com'` 与 `method: 'native' | 'human'`；
  - 配合 `includeSubdomains: true`、`selectors: ['input[type="checkbox"]', '[role="checkbox"]']`、显式 `allowFallback: true` 及几何回退参数（`fallbackX: 30`、`fallbackY: 32`、`fallbackMinWidth: 250`、`fallbackMaxWidth: 400`、`fallbackMinHeight: 50`、`fallbackMaxHeight: 140`）。
- **轮询频率红线**：在 JS 侧轮询隐形挂件时，**推荐 `250ms` 间隔**（对齐官方插件 `public_welfare_automation` 的 `TURNSTILE_INVISIBLE_POLL_MS = 250`），不要照搬宿主 Go 侧的 `50ms`，以免快速耗尽单次执行 `10,000` 次的 `HOST_CALL_LIMIT`。同时仍须遵守隐形 `< 50x50` 不点击与点击后 `12s` 几何宽限期。

```ts
import { browserFramesClick, browserFramesInspect, browserGetState, type ControlNode } from '@am/compat';

const INVISIBLE_POLL_MS = 250;
const INTERACTIVE_MIN_SIZE = 50;
const GEOMETRY_VERIFY_GRACE_MS = 12_000;

export function passFullPageChallenge(
  node: ControlNode,
  isTargetPageReady: (url: string, title: string, text: string) => boolean,
  timeoutMs = 120_000,
): void {
  const deadline = am.runtime.now({}).unixMs + timeoutMs;
  let lastClickAt = 0;
  let clickAttempts = 0;

  while (am.runtime.now({}).unixMs < deadline) {
    const state = browserGetState(node);
    const readyState = String(state.readyState ?? '');
    const pageStable =
      !state.lastNavigationError &&
      !state.pendingUrl &&
      (readyState === 'interactive' || readyState === 'complete');
    if (pageStable) {
      const url = String(state.url ?? '');
      const title = String(state.title ?? '');
      const text = String(state.text ?? '');
      if (isTargetPageReady(url, title, text)) {
        return;
      }
    }

    const inspect = browserFramesInspect(
      {
        hostname: 'challenges.cloudflare.com',
        includeSubdomains: true,
        selectors: ['input[type="checkbox"]', '[role="checkbox"]'],
      },
      node,
    );
    const frames = (Array.isArray(inspect.frames) ? inspect.frames : []) as Array<Record<string, unknown>>;
    if (frames.length === 0) {
      am.runtime.sleep({ ms: 500 });
      continue;
    }

    const interactive = frames.some(
      (f) =>
        Number(f.viewportWidth ?? 0) >= INTERACTIVE_MIN_SIZE &&
        Number(f.viewportHeight ?? 0) >= INTERACTIVE_MIN_SIZE,
    );
    if (!interactive) {
      // 隐形挂件不点击，采用 250ms 间隔轮询，避免耗尽 HOST_CALL_LIMIT
      am.runtime.sleep({ ms: INVISIBLE_POLL_MS });
      continue;
    }

    if (lastClickAt > 0 && am.runtime.now({}).unixMs - lastClickAt < GEOMETRY_VERIFY_GRACE_MS) {
      am.runtime.sleep({ ms: 1000 });
      continue;
    }

    const clickRes = browserFramesClick(
      {
        hostname: 'challenges.cloudflare.com',
        includeSubdomains: true,
        selectors: ['input[type="checkbox"]', '[role="checkbox"]'],
        method: 'native',
        allowFallback: true,
        fallbackX: 30,
        fallbackY: 32,
        fallbackMinWidth: 250,
        fallbackMaxWidth: 400,
        fallbackMinHeight: 50,
        fallbackMaxHeight: 140,
      },
      node,
    ) as { clicked?: boolean };
    if (Boolean(clickRes?.clicked)) {
      clickAttempts += 1;
      lastClickAt = am.runtime.now({}).unixMs;
    }
    am.runtime.sleep({ ms: 1000 });
  }

  throw new Error('等待 Cloudflare 整页挑战通过并进入目标业务页超时');
}
```

---

## 方案二：人工手动接管

### 平台唯一交互链路红线

任务运行期间所有人工接管、人工过盾、手动登录或补充验证信息，**必须且只能**通过以下平台唯一链路实现：

1. 在 `WorkflowDefinition.runtimeActions` 声明运行时动作；
2. 由宿主机统一渲染「文本输入框 + 提交按钮」控件；
3. 操作员在实时浏览器画面（VNC）完成验证后，经 `POST /api/task-runs/signal`（`Runner.SubmitSignal`）投递信号；
4. 节点内阻塞调用 `am.runtime.waitSignal({})` 接收信号并做放行后正向重检。

**严禁**另建专用接管按钮、自定义弹窗样式、独立提交接口或旁路信号通道。

- `TaskRuntimeAction` 仅允许声明 `{ id, signal, nodeId? }`（不含展示文案字段）。
- **关键约束（非空 `signal`）**：用于唤醒 `am.runtime.waitSignal()` 的动作**必须填写非空 `signal`**（例如 `signal: 'continue'`）。宿主机 `Runner.SubmitSignal` 在 `action.Signal` 为空时会**直接静默返回且不入队**，导致 `waitSignal()` 永久挂起。
- **并发与通道容量**：多并发线程下提交信号必须携带 `workerIndex`（单线程串行运行可传 `0` 或 `1`）；信号通道容量为 `16`（非阻塞发送），且仅命中当前正在执行的 `currentNodeId` 或未限定 `nodeId` 的动作。

### 四步标准接入模板

1. 在工作流定义 `WorkflowDefinition` 声明 `runtimeActions`（必填非空 `signal`），并在 `manifest.capabilities` 声明 `"runtime"` 与 `"browser"`；
2. **计划模式 / 无人值守守卫**：进入人工等待前检查无人/计划开关，无人值守场景直接抛出清晰错误，禁止永久挂起阻塞工作线程；
3. **保持浏览器现场 + 输出提示日志 + 阻塞 `am.runtime.waitSignal({})`**：操作员在任务详情页打开对应控制节点的实时浏览器画面（VNC）手动点击 Cloudflare 验证，完成后在运行时动作区点击「提交」（纯放行留空即可，需传文本时从 `value` 读取）；
4. **放行后正向重检与取消传播**：收到 `TaskRuntimeSignal`（`{ actionId, signal, value?, nodeId?, submittedAt }`，其中 `value`、`nodeId` 为空时可能省略）后，校验 `signal` 并**重新检测页面状态**（严禁盲目信任“提交即通过”）；若用户点击「停止任务」，取消异常必须原样透传退出，交由调度器进入 `finalize` 节点释放浏览器与租约。

```ts
import {
  browserGetState,
  runtimeWaitSignal,
  type ControlNode,
} from '@am/compat';

// 1. 在 WorkflowDefinition 中声明 runtimeActions（必填非空 signal）
export const manualTakeoverRuntimeActions = [
  { id: 'submit_information', signal: 'continue' },
];

export interface ManualTakeoverOptions {
  node: ControlNode;
  unattended?: boolean;
  isChallengeStillActive: (url: string, title: string, text: string) => boolean;
  maxAttempts?: number;
}

export function waitForManualCloudflareTakeover(opts: ManualTakeoverOptions): void {
  // 2. 计划模式 / 无人值守守卫：严禁无人值守时无限阻塞工作线程
  if (opts.unattended) {
    throw new Error('当前为无人值守/定时计划模式，无法等待人工接管 Cloudflare 验证');
  }

  const maxAttempts = opts.maxAttempts ?? 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // 3. 保持浏览器现场，输出清晰操作指引，阻塞等待信号
    am.log.warn('等待人工接管 Cloudflare 验证：请打开控制节点实时画面（VNC）完成验证后点击「提交」', {
      attempt,
      maxAttempts,
    });

    const sig = runtimeWaitSignal();
    const signalName = String(sig.signal ?? '').trim();
    // 可按需读取 sig.value（纯放行提交时为空或省略）
    if (signalName !== 'continue' && signalName !== 'default') {
      am.log.warn('收到未预期的运行时信号，继续等待人工放行', { signal: signalName });
      continue;
    }

    // 4. 放行后正向重检：严禁盲目假设“提交即通过”
    const state = browserGetState(opts.node);
    const url = String(state.url ?? '');
    const title = String(state.title ?? '');
    const text = String(state.text ?? '');
    if (!opts.isChallengeStillActive(url, title, text)) {
      am.log.info('人工接管验证已通过并确认脱离 Cloudflare 挑战页', { url });
      return;
    }
    am.log.warn('提交后页面仍处于 Cloudflare 挑战状态，请确认验证已完成后再次提交', { url, attempt });
  }

  throw new Error('人工接管 Cloudflare 验证多次提交后仍未脱离挑战页');
}
```

### 与其他人工手段的边界区分

| 手段 | 用途 | 机制 | 是否用于生产人工过盾 |
|------|------|------|----------------------|
| **生产人工接管** | 运行期遇到验证需要人工操作实时画面并放行继续 | `runtimeActions`（非空 `signal`）+ `am.runtime.waitSignal({})` | 是（平台唯一规范路径） |
| **开发期单步断点** | 插件开发调试时逐步暂停检查状态 | `runtime.executionMode: 'debug'` | 否 |
| **终态人工停留复核** | 流程结束后保持窗口便于检查结果（如 `oracle` 的 `wait-for-inspection`） | 终态等待节点 | 否 |

---

## 方案三：组合策略（底层自动优先与人工接管兜底）

对于希望“默认全自动过盾、偶发风控升级时转人工接管”的插件，推荐在模块配置中显式声明 `module.cloudflareMode`（`'auto' | 'manual' | 'auto_with_manual_fallback'`），并同步维护到 `defaultConfig`、`normalizeConfig` 与 `settingsSchema`。

### 取消错误精准判定

停止任务时，宿主机 `ctx` 取消会**优先通过 `vm.Interrupt` 直接中断 JS VM**；若恰在能力调用竞态窗口返回错误对象，宿主机返回的错误码为 `PLUGIN_ERROR` 且消息包含 `context canceled` 或 `context deadline exceeded`（附注：单元测试 Mock 场景可额外兼容 `CANCELED` / `DEADLINE_EXCEEDED` 错误码）。此类取消错误**必须立即原样 `throw` 退出，绝不允许降级进入人工等待**。

```ts
import { browserSolveTurnstile, type ControlNode } from '@am/compat';

export type CloudflareMode = 'auto' | 'manual' | 'auto_with_manual_fallback';

function isCancellationError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = String(e.code ?? '').trim();
  const message = String(e.message ?? '').toLowerCase();
  if (message.includes('context canceled') || message.includes('context deadline exceeded')) {
    return true;
  }
  // 附注：兼容单元测试 Mock 可能抛出的取消错误码
  return code === 'CANCELED' || code === 'DEADLINE_EXCEEDED';
}

export function handleCloudflareWithStrategy(params: {
  node: ControlNode;
  mode: CloudflareMode;
  unattended?: boolean;
  isChallengeStillActive: (url: string, title: string, text: string) => boolean;
}): void {
  if (params.mode === 'manual') {
    waitForManualCloudflareTakeover({
      node: params.node,
      unattended: params.unattended,
      isChallengeStillActive: params.isChallengeStillActive,
    });
    return;
  }

  try {
    const res = browserSolveTurnstile(
      {
        mode: 'existing_page',
        presentation: 'embedded',
        clickMethod: 'native',
        allowNotPresent: true,
        appearanceTimeoutMs: 3000,
        timeoutMs: 180_000,
        maxClicks: 3,
      },
      params.node,
    );
    const phase = String(res.phase ?? '');
    if (phase === 'token_ready' || phase === 'not_present') {
      return;
    }
    throw new Error(`Turnstile 自动处理未通过: phase=${phase}`);
  } catch (err) {
    // 取消/超时中断必须立即透传，严禁降级到人工等待
    if (isCancellationError(err)) {
      throw err;
    }
    if (params.mode === 'auto' || params.unattended) {
      throw err;
    }
    am.log.warn('底层自动处理未通过，保留浏览器现场并转入人工接管', {
      error: err instanceof Error ? err.message : String(err),
    });
    waitForManualCloudflareTakeover({
      node: params.node,
      unattended: false,
      isChallengeStillActive: params.isChallengeStillActive,
    });
  }
}
```

---

## 自检清单与官方参考插件

### 接入前自检清单

- [ ] `manifest.capabilities` 已按需声明 `"browser"`、`"controlNodes"`、`"runtime"`；节点 `capabilities` 仅使用蛇形 `CAPABILITY.BROWSER`（`"browser"`）。
- [ ] 调用 `browser.solveTurnstile` 已显式传入必填的 `mode` 与 `clickMethod`。
- [ ] `existing_page` 模式未传 `siteKey` / `allowedOrigin`，且按 `phase === 'token_ready'`（而非 `result.token` 非空）判成功。
- [ ] `prepared_widget` 模式已传入 `siteKey` 与 `allowedOrigin`；`popup` 模式已传入 `popupSelector`（`embedded` 未传 `popupSelector`）。
- [ ] 常规挂件未重复手写 `browser.frames.inspect` + 盲点逻辑；整页无响应框挑战的 `browser.frames.click` 已传 `hostname`、`method` 与显式 `allowFallback: true`，JS 侧隐形轮询间隔采用 `250ms`。
- [ ] 人工接管仅使用 `WorkflowDefinition.runtimeActions`（**必填非空 `signal`**）+ `am.runtime.waitSignal({})`，无自定义接管按钮或旁路提交接口。
- [ ] 人工接管前已加入无人值守/定时计划守卫，放行后已执行正向页面状态重检，且取消错误原样透传退出。

### 官方参考插件

- [`grok`](../../plugins/grok/README.md) — `browser_flow.ts` 与 `turnstile_diagnostic.ts` 中的 Turnstile 求解与诊断模式。
- [`mirasim`](../../plugins/mirasim/README.md) — `browser_auth.ts` 中的浏览器授权与 `solveTurnstile` 调用示例。
- [`public_welfare_automation`](../../plugins/public_welfare_automation/README.md) — `browser_helpers.ts`、`checkin_sites.ts` 与 `linuxdo_auth.ts` 中的 `existing_page` / `popup` / 整页挑战（`250ms` 隐形轮询）实践。
- [`general_automation`](../../plugins/general_automation/README.md) — 通用浏览器诊断探测与自动化能力矩阵参考。
