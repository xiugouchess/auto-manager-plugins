import {
  browserClearCookies,
  browserCaptureFollowContext,
  browserClickAndFollow,
  browserClick,
  browserExecuteAction,
  browserFetchJSON,
  browserGetHcaptchaToken,
  browserGetHTML,
  browserGetState,
  browserOpenURL,
  browserOpenURLNoWait,
  browserRemoveLocalStorage,
  browserRestoreFollowContext,
  browserSolveTurnstile,
  runtimeLog,
  runtimeNow,
  runtimeSleep,
} from '@am/compat';
import {
  MODULE_SETTING_CHECKIN_PLAN_MODE,
  RUNTIME_SIGNAL_CONTINUE,
} from '../contract.ts';
import {
  type ControlNodeRef,
  type ExecuteNodeRequest,
  waitSignalForContinue,
} from '../runtime.ts';

export interface BrowserState {
  url: string;
  title: string;
  text: string;
  ready: boolean;
  readyState: string;
  loading: boolean;
  pendingUrl: string;
  lastNavigationError: string;
  lastNavigationErrorUrl: string;
}

export interface BrowserElementInfo {
  selector?: string;
  tag?: string;
  tagName?: string;
  id?: string;
  name?: string;
  type?: string;
  value?: string;
  text?: string;
  label?: string;
  ariaLabel?: string;
  placeholder?: string;
  role?: string;
  href?: string;
  disabled?: boolean;
  enabled?: boolean;
  checked?: boolean;
  visible?: boolean;
  selected?: boolean;
  attrs?: Record<string, string>;
}

export interface BrowserElementSnapshot {
  elements: BrowserElementInfo[];
  truncated?: boolean;
  url: string;
}

export interface BrowserElementLocation {
  found: boolean;
  clickable?: boolean;
  x: number;
  y: number;
  viewportX?: number;
  viewportY?: number;
  viewportLeft?: number;
  viewportTop?: number;
  width: number;
  height: number;
}

export interface BrowserFollowContext {
  sourceTabId: string;
  beforeUrl: string;
}

export interface BrowserActionResult {
  ok?: boolean;
  message?: string;
  value?: string;
  url?: string;
  matched?: boolean;
  clicked?: boolean;
  filled?: boolean;
  selected?: boolean;
  followedContext?: boolean;
  error?: string;
  errorCode?: string;
}

export interface BrowserFetchJSONResult {
  status: number;
  statusCode: number;
  ok: boolean;
  url?: string;
  headers?: Record<string, string>;
  text?: string;
  body?: Record<string, unknown>;
  data?: unknown;
  statusText?: string;
}

export const BROWSER_CLICK_DOM = 'dom';
export const BROWSER_CLICK_NATIVE = 'native';
export const BROWSER_CLICK_HUMAN = 'human';

export const DEFAULT_TURNSTILE_CLICK_METHOD = BROWSER_CLICK_NATIVE;
export const BROWSER_TRANSITION_POLL_INTERVAL_MS = 700;
export const BROWSER_TRANSITION_RETRY_INTERVAL_MS = 5000;
export const BROWSER_TRANSITION_TIMEOUT_MS = 45_000;
export const BROWSER_FOLLOW_TIMEOUT_MS = 90_000;
export const BROWSER_FOLLOW_BLANK_GRACE_MS = 10_000;

export type BrowserTransitionDecision = 'pending' | 'reached' | 'retry_action';

export interface BrowserTransitionOptions {
  pollIntervalMs?: number;
  retryIntervalMs?: number;
  timeoutMs?: number;
}

export interface BrowserTransitionResult<T> {
  observation: T;
  matched: boolean;
}

export function runBrowserTransition<T>(
  options: BrowserTransitionOptions,
  action: (() => void) | null,
  observe: () => T,
  decide: (obs: T) => BrowserTransitionDecision,
): BrowserTransitionResult<T> {
  const pollIntervalMs = options.pollIntervalMs ?? BROWSER_TRANSITION_POLL_INTERVAL_MS;
  const retryIntervalMs = options.retryIntervalMs ?? BROWSER_TRANSITION_RETRY_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? BROWSER_TRANSITION_TIMEOUT_MS;
  const startedAt = runtimeNow().unixMs;
  const deadline = startedAt + timeoutMs;
  let nextRetry = startedAt + retryIntervalMs;

  if (action) {
    action();
  }

  while (true) {
    const observation = observe();
    const result: BrowserTransitionResult<T> = { observation, matched: false };
    const decision = decide(observation);
    if (decision === 'reached') {
      result.matched = true;
      return result;
    }
    const nowMs = runtimeNow().unixMs;
    if (nowMs >= deadline) {
      return result;
    }
    if (decision === 'retry_action') {
      if (!action) {
        throw new Error('browser transition requested an action retry without an action');
      }
      if (nowMs >= nextRetry) {
        action();
        nextRetry = runtimeNow().unixMs + retryIntervalMs;
        continue;
      }
    }
    let waitMs = Math.min(pollIntervalMs, deadline - nowMs);
    if (decision === 'retry_action') {
      waitMs = Math.min(waitMs, Math.max(0, nextRetry - nowMs));
    }
    if (waitMs > 0) {
      runtimeSleep(waitMs);
    }
  }
}

export function browserNodeState(node: ControlNodeRef): BrowserState {
  const raw = browserGetState(node) as Record<string, unknown> | null;
  return {
    url: String(raw?.url ?? ''),
    title: String(raw?.title ?? ''),
    text: String(raw?.text ?? ''),
    ready: Boolean(raw?.ready),
    readyState: String(raw?.readyState ?? ''),
    loading: Boolean(raw?.loading),
    pendingUrl: String(raw?.pendingUrl ?? ''),
    lastNavigationError: String(raw?.lastNavigationError ?? ''),
    lastNavigationErrorUrl: String(raw?.lastNavigationErrorUrl ?? ''),
  };
}

export function browserNodeQueryElements(
  node: ControlNodeRef,
  query: Record<string, unknown>,
): BrowserElementSnapshot {
  const raw = am.browser.queryElements({ node, query }) as {
    elements?: BrowserElementInfo[];
    truncated?: boolean;
    url?: string;
  } | null;
  return {
    elements: Array.isArray(raw?.elements) ? raw.elements : [],
    truncated: Boolean(raw?.truncated),
    url: String(raw?.url ?? ''),
  };
}

export function browserNodeLocateElement(
  node: ControlNodeRef,
  query: Record<string, unknown>,
): BrowserElementLocation {
  let raw: (Partial<BrowserElementLocation> & { visible?: boolean; url?: string }) | null;
  try {
    raw = am.browser.locateElement({ node, query }) as
      | (Partial<BrowserElementLocation> & { visible?: boolean; url?: string })
      | null;
  } catch {
    return {
      found: false,
      clickable: false,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    };
  }
  const width = Number(raw?.width ?? 0);
  const height = Number(raw?.height ?? 0);
  const found =
    raw?.found !== undefined
      ? Boolean(raw.found)
      : Boolean(raw && (width > 0 || height > 0 || raw.visible || raw.clickable || raw.url));
  return {
    found,
    clickable: Boolean(raw?.clickable),
    x: Number(raw?.x ?? raw?.viewportX ?? 0),
    y: Number(raw?.y ?? raw?.viewportY ?? 0),
    viewportX: raw?.viewportX !== undefined ? Number(raw.viewportX) : undefined,
    viewportY: raw?.viewportY !== undefined ? Number(raw.viewportY) : undefined,
    viewportLeft: raw?.viewportLeft !== undefined ? Number(raw.viewportLeft) : undefined,
    viewportTop: raw?.viewportTop !== undefined ? Number(raw.viewportTop) : undefined,
    width,
    height,
  };
}

export function browserNodeClick(
  node: ControlNodeRef,
  request: { selector?: string; text?: string; pattern?: string; method?: string; index?: number },
): BrowserActionResult {
  return browserClick(request, node) as BrowserActionResult;
}

export function browserNodeClickPoint(
  node: ControlNodeRef,
  request: { x: number; y: number; method?: string; coordinateSpace?: string },
): BrowserActionResult {
  return am.browser.clickPoint({ node, request }) as BrowserActionResult;
}

export function browserNodeHoverPoint(
  node: ControlNodeRef,
  request: { x: number; y: number; durationMs?: number },
): { ok?: boolean; message?: string } {
  return am.browser.hoverPoint({ node, request }) as { ok?: boolean; message?: string };
}

export interface BrowserElementResult {
  url: string;
  tagName: string;
  id: string;
  name: string;
  text: string;
  value: string;
  valueLength: number;
}

export function browserNodeFill(
  node: ControlNodeRef,
  selector: string,
  value: string,
): BrowserElementResult {
  const raw = am.browser.fill({ node, selector, value }) as Partial<BrowserElementResult> | null;
  return {
    url: String(raw?.url ?? ''),
    tagName: String(raw?.tagName ?? ''),
    id: String(raw?.id ?? ''),
    name: String(raw?.name ?? ''),
    text: String(raw?.text ?? ''),
    value: String(raw?.value ?? ''),
    valueLength: Number(raw?.valueLength ?? 0),
  };
}

export function browserNodeGetElement(
  node: ControlNodeRef,
  selector: string,
): BrowserElementResult {
  const raw = am.browser.getElement({ node, selector }) as Partial<BrowserElementResult> | null;
  return {
    url: String(raw?.url ?? ''),
    tagName: String(raw?.tagName ?? ''),
    id: String(raw?.id ?? ''),
    name: String(raw?.name ?? ''),
    text: String(raw?.text ?? ''),
    value: String(raw?.value ?? ''),
    valueLength: Number(raw?.valueLength ?? 0),
  };
}

export function browserNodeFillFirst(node: ControlNodeRef, selectors: string[], value: string): void {
  am.browser.fillFirst({ node, selectors, value });
}

export function browserNodePressKey(node: ControlNodeRef, key: string): void {
  executeActionResult(node, 'press_key', { key });
}

const CHECKED_CREDENTIAL_FILL_MAX_ATTEMPTS = 3;

function fillCheckedField(node: ControlNodeRef, selector: string, value: string): void {
  let lastLength = -1;
  for (let attempt = 1; attempt <= CHECKED_CREDENTIAL_FILL_MAX_ATTEMPTS; attempt++) {
    try {
      const res = browserNodeFill(node, selector, value);
      if (res.valueLength === value.length) {
        return;
      }
      lastLength = res.valueLength;
      if (attempt < CHECKED_CREDENTIAL_FILL_MAX_ATTEMPTS) {
        browserNodePressKey(node, 'Escape');
        runtimeSleep(300);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        !msg.toLowerCase().includes('did not receive focus') ||
        attempt >= CHECKED_CREDENTIAL_FILL_MAX_ATTEMPTS
      ) {
        throw err;
      }
      browserNodePressKey(node, 'Escape');
      runtimeSleep(1500);
    }
  }
  throw new Error(`输入长度不符（当前=${lastLength}，应为=${value.length}）`);
}

export function fillCheckedCredentials(
  node: ControlNodeRef,
  options: {
    siteLabel: string;
    usernameSelector: string;
    passwordSelector: string;
    username: string;
    password: string;
  },
): void {
  const { siteLabel, usernameSelector, passwordSelector, username, password } = options;
  for (let round = 1; round <= CHECKED_CREDENTIAL_FILL_MAX_ATTEMPTS; round++) {
    try {
      fillCheckedField(node, usernameSelector, username);
      // Dismiss Firefox's native autocomplete dropdown so it cannot cover the password field.
      browserNodePressKey(node, 'Escape');
    } catch (err) {
      throw new Error(`填写 ${siteLabel} 账号失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      fillCheckedField(node, passwordSelector, password);
    } catch (err) {
      throw new Error(`填写 ${siteLabel} 密码失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    const userElem = browserNodeGetElement(node, usernameSelector);
    const passElem = browserNodeGetElement(node, passwordSelector);
    if (
      userElem.value === username &&
      userElem.valueLength === username.length &&
      passElem.valueLength === password.length
    ) {
      return;
    }
    if (round < CHECKED_CREDENTIAL_FILL_MAX_ATTEMPTS) {
      runtimeLog(
        'warn',
        `${siteLabel} 账号密码输入校验未通过（账号长度=${userElem.valueLength}/${username.length}，密码长度=${passElem.valueLength}/${password.length}），重新填写。`,
      );
      browserNodePressKey(node, 'Escape');
      runtimeSleep(300);
      continue;
    }
    throw new Error(
      `${siteLabel} 账号密码输入校验失败（账号长度=${userElem.valueLength}/${username.length}，密码长度=${passElem.valueLength}/${password.length}）`,
    );
  }
}

export function browserNodeOpenURL(node: ControlNodeRef, url: string): BrowserActionResult {
  return browserOpenURL(url, node) as BrowserActionResult;
}

export function browserNodeOpenURLNoWait(node: ControlNodeRef, url: string): BrowserActionResult {
  return browserOpenURLNoWait(url, node) as BrowserActionResult;
}

export function browserNodeClearCookies(node: ControlNodeRef, url: string): void {
  browserClearCookies(url, node);
}

export function browserNodeRemoveLocalStorage(
  node: ControlNodeRef,
  origin: string,
  key: string,
): void {
  browserRemoveLocalStorage(origin, key, node);
}

export function browserNodeGetHTML(node: ControlNodeRef, maxLength: number): string {
  return browserGetHTML(maxLength, node);
}

export function browserNodeFetchJSON(
  node: ControlNodeRef,
  request: Record<string, unknown>,
): BrowserFetchJSONResult {
  const raw = browserFetchJSON(request, node) as Partial<BrowserFetchJSONResult> | null;
  return {
    status: Number(raw?.status ?? 0),
    statusCode: Number(raw?.statusCode ?? raw?.status ?? 0),
    ok: Boolean(raw?.ok),
    url: raw?.url,
    headers: raw?.headers,
    text: raw?.text,
    body: raw?.body,
    data: raw?.data,
    statusText: raw?.statusText,
  };
}

function executeActionResult(
  node: ControlNodeRef,
  commandType: string,
  params: Record<string, unknown> = {},
  waitMs?: number,
): Record<string, unknown> {
  const res = browserExecuteAction(commandType, params, waitMs, node) as {
    result?: Record<string, unknown>;
  } | null;
  return (res?.result && typeof res.result === 'object' ? res.result : (res as Record<string, unknown>)) ?? {};
}

export function captureFollowContext(node: ControlNodeRef): BrowserFollowContext {
  const topNode: ControlNodeRef = { ...node };
  delete (topNode as Record<string, unknown>).frameOrigin;
  delete (topNode as Record<string, unknown>).frameSelector;
  return browserCaptureFollowContext(topNode);
}

export function restoreFollowContext(
  node: ControlNodeRef,
  source: BrowserFollowContext,
): BrowserActionResult {
  const topNode: ControlNodeRef = { ...node };
  delete (topNode as Record<string, unknown>).frameOrigin;
  delete (topNode as Record<string, unknown>).frameSelector;
  return browserRestoreFollowContext(source, topNode) as BrowserActionResult;
}

export function clickAndFollowWithin(
  node: ControlNodeRef,
  req: { selector?: string; pattern?: string; method?: string },
  timeoutMs: number,
): BrowserActionResult {
  return browserClickAndFollow(req, timeoutMs > 0 ? timeoutMs : 30_000, node) as BrowserActionResult;
}

export function clickAndFollowBrowserTransition(
  node: ControlNodeRef,
  selector: string,
  pattern: string,
  label: string,
  sourcePage: (url: string) => boolean,
  targetPage: (url: string) => boolean,
): void {
  const source = captureFollowContext(node);
  let actionResult: BrowserActionResult = {};
  let blankSinceMs = 0;
  let retryBlank = false;

  const transition = runBrowserTransition<BrowserState>(
    {
      timeoutMs: source ? BROWSER_FOLLOW_TIMEOUT_MS : BROWSER_TRANSITION_TIMEOUT_MS,
    },
    () => {
      if (retryBlank && source) {
        try {
          restoreFollowContext(node, source);
        } catch (err) {
          throw new Error(
            `关闭未导航的${label.trim()}标签页失败: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        retryBlank = false;
      }
      try {
        actionResult = clickAndFollowWithin(
          node,
          { selector, pattern, method: BROWSER_CLICK_HUMAN },
          BROWSER_TRANSITION_RETRY_INTERVAL_MS,
        );
      } catch (err) {
        throw new Error(`点击${label.trim()}失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    () => {
      if (actionResult.url && targetPage(actionResult.url)) {
        return {
          url: actionResult.url,
          title: '',
          text: '',
          ready: true,
          readyState: 'complete',
          loading: false,
          pendingUrl: '',
          lastNavigationError: '',
          lastNavigationErrorUrl: '',
        };
      }
      return browserNodeState(node);
    },
    (state) => {
      if (actionResult.followedContext && isBlankBrowserURL(state.url)) {
        const now = runtimeNow().unixMs;
        if (blankSinceMs === 0) {
          blankSinceMs = now;
        }
        if (source && now - blankSinceMs >= BROWSER_FOLLOW_BLANK_GRACE_MS) {
          retryBlank = true;
          blankSinceMs = 0;
          return 'retry_action';
        }
        return 'pending';
      }
      blankSinceMs = 0;
      if (targetPage(state.url)) {
        return 'reached';
      }
      if (actionResult.followedContext) {
        return 'pending';
      }
      if (sourcePage(state.url)) {
        return 'retry_action';
      }
      return 'pending';
    },
  );

  if (!transition.matched) {
    throw new Error(
      `点击${label.trim()}后仍未打开授权页面，当前页面:${String(transition.observation.url ?? '').trim()}`,
    );
  }
}

export function isBlankBrowserURL(rawURL: string): boolean {
  const lower = String(rawURL ?? '').trim().toLowerCase();
  return lower === '' || lower === 'about:blank' || lower === 'about:newtab';
}

export function waitBrowserStateTransition(
  node: ControlNodeRef,
  decide: (state: BrowserState) => BrowserTransitionDecision,
): BrowserTransitionResult<BrowserState> {
  return runBrowserTransition<BrowserState>(
    {},
    null,
    () => browserNodeState(node),
    decide,
  );
}

export function browserStateReadyForInteraction(state: BrowserState): boolean {
  if (state.lastNavigationError !== '') {
    return false;
  }
  const rs = state.readyState.trim().toLowerCase();
  return rs === 'interactive' || rs === 'complete';
}

export function stateOnPage(state: BrowserState, matches: (url: string) => boolean): boolean {
  return state.lastNavigationError === '' && matches(state.url);
}

export function siteNavigationFailed(
  state: BrowserState,
  isSiteURL: (url: string) => boolean,
): boolean {
  const pendingURL = state.pendingUrl.trim();
  if (pendingURL !== '' && isSiteURL(pendingURL)) {
    return false;
  }
  return state.lastNavigationError.trim() !== '' && isSiteURL(state.lastNavigationErrorUrl.trim());
}

export function siteEntryFailure(
  prefix: string,
  expectedPage: string,
  isSiteURL: (url: string) => boolean,
  state: BrowserState,
): Error {
  const currentURL = state.url.trim();
  const pendingURL = state.pendingUrl.trim();
  let errorPage = state.lastNavigationError.trim();
  if (!isSiteURL(state.lastNavigationErrorUrl.trim())) {
    errorPage = '';
  }
  if (pendingURL !== '' && isSiteURL(pendingURL)) {
    if (errorPage !== '') {
      return new Error(
        `${prefix}页面打开未完成，仍在等待导航到:${pendingURL}，当前是网站错误页:${errorPage}，地址:${currentURL}`,
      );
    }
    return new Error(
      `${prefix}页面打开未完成，仍在等待导航到:${pendingURL}，当前页面:${currentURL}`,
    );
  }
  if (errorPage !== '') {
    return new Error(`${prefix}页面无法访问，浏览器显示网站错误页:${errorPage}，地址:${currentURL}`);
  }
  if (!isSiteURL(currentURL)) {
    return new Error(`${prefix}页面未打开，浏览器当前在:${currentURL}`);
  }
  return new Error(`${prefix}未进入${expectedPage}，当前页面:${currentURL}`);
}

export function waitManualLoginOrFailForNode(req: ExecuteNodeRequest, message: string): void {
  const mod = req.task?.config?.module as Record<string, unknown> | undefined;
  if (checkInPlanMode(mod)) {
    throw new Error(`${message}，计划模式不等待人工处理`);
  }
  runtimeLog('warn', `${message}；处理完成后点击提交。`);
  const sig = waitSignalForContinue();
  if (sig && sig !== RUNTIME_SIGNAL_CONTINUE && sig !== 'default') {
    throw new Error(`收到意外信号: ${sig}`);
  }
}

export function checkInPlanMode(values: Record<string, unknown> | undefined): boolean {
  if (!values) return false;
  return values[MODULE_SETTING_CHECKIN_PLAN_MODE] === true;
}

export function modulePositiveInt(
  values: Record<string, unknown> | undefined,
  key: string,
  label: string,
): number {
  const raw = values?.[key];
  if (typeof raw === 'number' && Number.isFinite(raw) && Math.trunc(raw) === raw && raw > 0) {
    return raw;
  }
  throw new Error(`${label}必须是正整数`);
}

export function pageHost(raw: string): string {
  try {
    const parsed = new URL(String(raw ?? '').trim());
    return parsed.hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function pagePath(raw: string): string {
  try {
    const parsed = new URL(String(raw ?? '').trim());
    const p = parsed.pathname.trim();
    return p === '' ? '/' : p.toLowerCase();
  } catch {
    return '';
  }
}

export function originOfURL(raw: string): string {
  try {
    const parsed = new URL(String(raw ?? '').trim());
    if (!parsed.protocol || !parsed.host) return '';
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }
}

export function solveTurnstileChallenge(
  node: ControlNodeRef,
  request: Record<string, unknown>,
): Record<string, unknown> {
  return browserSolveTurnstile(request, node);
}

export function turnstileResultOutcome(
  result: Record<string, unknown>,
  allowNotPresent = false,
): { passed: boolean; absent: boolean; token: string } {
  const phase = String(result?.phase ?? '');
  const token = String(result?.token ?? '');
  if (phase === 'token_ready' || phase === 'page_ready') {
    return { passed: true, absent: false, token };
  }
  if (phase === 'not_present' && allowNotPresent) {
    return { passed: false, absent: true, token: '' };
  }
  const msg =
    String(result?.message ?? '').trim() ||
    (phase ? `turnstile phase=${phase}` : 'turnstile verification failed');
  throw new Error(msg);
}

export function getHcaptchaTokenState(
  node: ControlNodeRef,
): { present: boolean; checked: boolean; token: string } {
  const res = browserGetHcaptchaToken(node);
  return {
    present: Boolean(res.present),
    checked: Boolean(res.checked),
    token: String(res.token ?? ''),
  };
}

export function quotaCurrency(quotaInput: unknown, quotaPerUnitInput: unknown): string {
  const quotaStr = String(quotaInput ?? '').trim();
  const unitStr = String(quotaPerUnitInput ?? '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(quotaStr)) {
    throw new Error(`额度不是有效数字:"${quotaStr}"`);
  }
  if (!/^-?\d+(\.\d+)?$/.test(unitStr) || Number(unitStr) <= 0) {
    throw new Error(`额度单位不是正数:"${unitStr}"`);
  }
  // Exact decimal/rational formatting for quota / unit rounded half-to-even or standard to 2 decimal places
  const quotaNum = Number(quotaStr);
  const unitNum = Number(unitStr);
  if (!Number.isFinite(quotaNum) || !Number.isFinite(unitNum) || unitNum <= 0) {
    throw new Error(`额度不是有效数字:"${quotaStr}"`);
  }
  const val = quotaNum / unitNum;
  return `$${val.toFixed(2)}`;
}
