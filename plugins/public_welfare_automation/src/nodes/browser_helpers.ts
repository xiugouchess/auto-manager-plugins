import { getErrorCode, isErrorCode } from '@am/sdk';
import {
  browserClearCookies,
  browserClick,
  browserExecuteAction,
  browserFetchJSON,
  browserFramesClick,
  browserFramesInspect,
  browserGetHTML,
  browserGetState,
  browserOpenURL,
  browserOpenURLNoWait,
  browserRemoveLocalStorage,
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
  sourceContextIds?: unknown[];
  beforeUrl: string;
  beforeIds?: unknown[];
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

export function captureFollowContext(node: ControlNodeRef): BrowserFollowContext | null {
  try {
    const topNode: ControlNodeRef = { ...node };
    delete (topNode as Record<string, unknown>).frameOrigin;
    delete (topNode as Record<string, unknown>).frameSelector;
    const res = executeActionResult(topNode, 'capture_follow_context', {});
    const sourceTabId = String(res.sourceTabId ?? '').trim();
    const beforeUrl = String(res.beforeUrl ?? '').trim();
    if (!sourceTabId || !beforeUrl) {
      return null;
    }
    return {
      sourceTabId,
      sourceContextIds: Array.isArray(res.sourceContextIds) ? res.sourceContextIds : undefined,
      beforeUrl,
      beforeIds: Array.isArray(res.beforeIds) ? res.beforeIds : undefined,
    };
  } catch {
    return null;
  }
}

export function restoreFollowContext(
  node: ControlNodeRef,
  source: BrowserFollowContext,
): BrowserActionResult {
  const topNode: ControlNodeRef = { ...node };
  delete (topNode as Record<string, unknown>).frameOrigin;
  delete (topNode as Record<string, unknown>).frameSelector;
  return executeActionResult(topNode, 'restore_follow_context', {
    sourceTabId: source.sourceTabId,
    beforeUrl: source.beforeUrl,
    timeoutMs: 30_000,
  }) as unknown as BrowserActionResult;
}

export function clickAndFollowWithin(
  node: ControlNodeRef,
  req: { selector?: string; pattern?: string; method?: string },
  timeoutMs: number,
): BrowserActionResult {
  const topNode: ControlNodeRef = { ...node };
  delete (topNode as Record<string, unknown>).frameOrigin;
  delete (topNode as Record<string, unknown>).frameSelector;
  const ctxRes = executeActionResult(topNode, 'capture_follow_context', {});
  const followParams: Record<string, unknown> = {
    ...ctxRes,
    timeoutMs: timeoutMs > 0 ? timeoutMs : 30_000,
  };
  browserNodeClick(node, req);
  const res = executeActionResult(topNode, 'wait_follow', followParams, (timeoutMs > 0 ? timeoutMs : 30_000) + 1000);
  return {
    ok: Boolean(res.ok),
    url: String(res.url ?? ''),
    followedContext: Boolean(res.followedContext),
    message: typeof res.message === 'string' ? res.message : undefined,
  };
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

const TURNSTILE_FRAME_HOST = 'challenges.cloudflare.com';
const TURNSTILE_TARGET_SELECTORS = ['input[type="checkbox"]', '[role="checkbox"]'];
const TURNSTILE_RESPONSE_SELECTOR =
  'input[name="cf-turnstile-response"], textarea[name="cf-turnstile-response"], input[id^="cf-chl-widget-"][id$="_response"]';
const TURNSTILE_INTERACTIVE_MIN_SIZE = 50;
const TURNSTILE_CHECKBOX_OFFSET_X = 22;
const TURNSTILE_POLL_MS = 500;
const TURNSTILE_VERIFYING_POLL_MS = 1000;
const TURNSTILE_INVISIBLE_POLL_MS = 250;
const TURNSTILE_TRANSITION_MS = 5000;
const TURNSTILE_GEOMETRY_VERIFY_GRACE_MS = 12_000;
const TURNSTILE_DEFAULT_MAX_CLICKS = 3;
const TURNSTILE_DEFAULT_TIMEOUT_MS = 180_000;

export type TurnstilePhase =
  | 'not_present'
  | 'loading'
  | 'ready'
  | 'awaiting_transition'
  | 'verifying'
  | 'token_ready'
  | 'page_ready'
  | 'rejected'
  | 'expired'
  | 'reset'
  | 'unreadable';

export interface TurnstileFrameInfo {
  url: string;
  readable: boolean;
  text: string;
  matchedSelectors: string[];
  viewportWidth: number;
  viewportHeight: number;
  targetFound: boolean;
  targetSelector: string;
}

export interface TurnstileFrameInspection {
  url: string;
  frameCount: number;
  frames: TurnstileFrameInfo[];
}

export interface TurnstileFrameSnapshot {
  url: string;
  phase: TurnstilePhase;
  evidence: string;
  frameCount: number;
  signature: string;
  generation: number;
  geometryDerived: boolean;
  invisible: boolean;
  widestFrameWidth: number;
  widestFrameHeight: number;
}

export interface TurnstileObservation {
  phase: TurnstilePhase;
  evidence: string;
  attempt: number;
  generation: number;
}

export interface FullPageTurnstileOptions {
  clickMethod?: string;
  timeoutMs?: number;
  maxClicks?: number;
  pollIntervalMs?: number;
  verifyingPollIntervalMs?: number;
  invisiblePollIntervalMs?: number;
  transitionMs?: number;
  geometryVerifyGraceMs?: number;
  pageReady: (state: BrowserState) => boolean;
  observe?: (observation: TurnstileObservation) => void;
}

export interface FullPageTurnstileResult {
  url: string;
  phase: TurnstilePhase;
  clickAttempts: number;
  effectiveClickAttempts: number;
  generations: number;
  rejectedCount: number;
}

function containsTurnstileMarker(text: string, markers: readonly string[]): boolean {
  for (const marker of markers) {
    if (text.includes(marker)) return true;
  }
  return false;
}

export function classifyTurnstileFrameText(
  text: string,
  targetFound: boolean,
): { phase: TurnstilePhase | ''; evidence: string; rank: number } {
  if (
    containsTurnstileMarker(text, [
      'verification failed',
      'challenge failed',
      'troubleshoot',
      '验证失败',
      '验证遭到拒绝',
    ])
  ) {
    return { phase: 'rejected', evidence: 'frame_rejected', rank: 5 };
  }
  if (containsTurnstileMarker(text, ['expired', 'timeout', '已过期', '超时'])) {
    return { phase: 'expired', evidence: 'frame_expired', rank: 4 };
  }
  if (containsTurnstileMarker(text, ['verifying', 'checking', '正在验证', '验证中'])) {
    return { phase: 'verifying', evidence: 'frame_verifying', rank: 3 };
  }
  if (containsTurnstileMarker(text, ['success', 'verified', '验证成功', '已验证'])) {
    return { phase: 'verifying', evidence: 'frame_verified_waiting_token', rank: 2 };
  }
  if (
    targetFound ||
    containsTurnstileMarker(text, [
      'verify you are human',
      'confirm you are human',
      '验证您是真人',
      '人机验证',
      'try again',
    ])
  ) {
    return { phase: 'ready', evidence: 'frame_interactive', rank: 1 };
  }
  return { phase: '', evidence: '', rank: 0 };
}

export function turnstileFrameSnapshot(inspection: TurnstileFrameInspection): TurnstileFrameSnapshot {
  const snapshot: TurnstileFrameSnapshot = {
    url: String(inspection.url ?? '').trim(),
    phase: 'not_present',
    evidence: 'frame_missing',
    frameCount: Number(inspection.frameCount ?? 0),
    signature: '',
    generation: 0,
    geometryDerived: false,
    invisible: false,
    widestFrameWidth: 0,
    widestFrameHeight: 0,
  };
  if (snapshot.frameCount <= 0) {
    return snapshot;
  }

  const urls: string[] = [];
  let bestRank = 0;
  let readable = false;
  let geometryReady = false;
  let interactiveSized = false;
  let widestFrameWidth = 0;
  let widestFrameHeight = 0;

  for (const frame of inspection.frames) {
    const rawURL = String(frame.url ?? '').trim();
    const width = Number(frame.viewportWidth ?? 0);
    const height = Number(frame.viewportHeight ?? 0);
    if (rawURL !== '') {
      urls.push(`${rawURL}@${width}x${height}`);
    }
    const frameInteractive =
      Boolean(frame.targetFound) ||
      (width >= TURNSTILE_INTERACTIVE_MIN_SIZE && height >= TURNSTILE_INTERACTIVE_MIN_SIZE);
    if (width > widestFrameWidth) {
      widestFrameWidth = width;
      widestFrameHeight = height;
    }
    if (frameInteractive) {
      interactiveSized = true;
    }
    if (
      frameInteractive &&
      (Boolean(frame.targetFound) ||
        (width >= 250 && width <= 400 && height >= 50 && height <= 140))
    ) {
      geometryReady = true;
    }
    if (!frame.readable) {
      continue;
    }
    readable = true;
    const normalizedText = String(frame.text ?? '')
      .trim()
      .split(/\s+/)
      .join(' ')
      .toLowerCase();
    const matched =
      (Array.isArray(frame.matchedSelectors) && frame.matchedSelectors.length > 0) ||
      Boolean(frame.targetFound);
    const classified = classifyTurnstileFrameText(normalizedText, matched);
    if (classified.rank > bestRank && classified.phase) {
      snapshot.phase = classified.phase;
      snapshot.evidence = classified.evidence;
      bestRank = classified.rank;
    }
  }

  urls.sort();
  snapshot.signature = urls.join('|');
  snapshot.invisible = !interactiveSized;
  snapshot.widestFrameWidth = widestFrameWidth;
  snapshot.widestFrameHeight = widestFrameHeight;

  if (bestRank > 0) {
    return snapshot;
  }
  if (geometryReady) {
    snapshot.phase = 'ready';
    snapshot.evidence = 'frame_geometry';
    snapshot.geometryDerived = true;
  } else if (readable) {
    snapshot.phase = 'loading';
    snapshot.evidence = 'frame_loading';
  } else {
    snapshot.phase = 'unreadable';
    snapshot.evidence = 'frame_unreadable';
  }
  return snapshot;
}

export function isTurnstileInspectionRetryable(err: unknown): boolean {
  if (!err) return false;
  const text = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (text.includes('actor') && text.includes('destroyed before query')) {
    return true;
  }
  for (const fragment of [
    'no such context',
    'no such frame',
    'no such document',
    'execution context was destroyed',
    'aborted due to page.navigate',
    'message handler threw uncatchable exception',
  ]) {
    if (text.includes(fragment)) return true;
  }
  return false;
}

export function turnstilePhaseMessage(phase: TurnstilePhase | string, attempt = 0): string {
  switch (phase) {
    case 'not_present':
      return '验证框未出现。';
    case 'loading':
    case 'unreadable':
      return '验证框正在加载。';
    case 'ready':
    case 'reset':
      return '验证框等待点击。';
    case 'awaiting_transition':
      return `第${attempt}次点击已完成。`;
    case 'verifying':
      return '正在验证。';
    case 'token_ready':
      return '验证已通过。';
    case 'page_ready':
      return '验证后的页面已就绪。';
    case 'rejected':
      return '验证被拒绝。';
    case 'expired':
      return '验证已过期。';
    default:
      return '验证状态已更新。';
  }
}

function inspectTurnstileFrames(node: ControlNodeRef): TurnstileFrameInspection {
  const raw = browserFramesInspect(
    {
      hostname: TURNSTILE_FRAME_HOST,
      includeSubdomains: true,
      selectors: TURNSTILE_TARGET_SELECTORS,
      maxTextLength: 4000,
    },
    node,
  ) as {
    url?: string;
    frameCount?: number;
    frames?: Array<Record<string, unknown>>;
  } | null;
  const rawFrames = Array.isArray(raw?.frames) ? raw.frames : [];
  const frames: TurnstileFrameInfo[] = rawFrames.map((frame) => ({
    url: String(frame?.url ?? ''),
    readable: Boolean(frame?.readable),
    text: String(frame?.text ?? ''),
    matchedSelectors: Array.isArray(frame?.matchedSelectors)
      ? frame.matchedSelectors.map((s) => String(s ?? '')).filter(Boolean)
      : [],
    viewportWidth: Number(frame?.viewportWidth ?? 0),
    viewportHeight: Number(frame?.viewportHeight ?? 0),
    targetFound: Boolean(frame?.targetFound),
    targetSelector: String(frame?.targetSelector ?? ''),
  }));
  return {
    url: String(raw?.url ?? ''),
    frameCount: Number(raw?.frameCount ?? frames.length),
    frames,
  };
}

/**
 * Completes a full-page Cloudflare Turnstile interstitial where passing reloads
 * the page into the destination document (so no `cf-turnstile-response` token
 * exists afterward). Mirrors host `CompleteTurnstile` with `PageReady`.
 */
export function solveFullPageTurnstileChallenge(
  node: ControlNodeRef,
  options: FullPageTurnstileOptions,
): FullPageTurnstileResult {
  const clickMethod = options.clickMethod || DEFAULT_TURNSTILE_CLICK_METHOD;
  const timeoutMs =
    options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : TURNSTILE_DEFAULT_TIMEOUT_MS;
  const maxClicks =
    options.maxClicks && options.maxClicks > 0 ? options.maxClicks : TURNSTILE_DEFAULT_MAX_CLICKS;
  const pollMs =
    options.pollIntervalMs && options.pollIntervalMs > 0
      ? options.pollIntervalMs
      : TURNSTILE_POLL_MS;
  const verifyingPollMs =
    options.verifyingPollIntervalMs && options.verifyingPollIntervalMs > 0
      ? options.verifyingPollIntervalMs
      : TURNSTILE_VERIFYING_POLL_MS;
  const invisiblePollMs =
    options.invisiblePollIntervalMs && options.invisiblePollIntervalMs > 0
      ? options.invisiblePollIntervalMs
      : TURNSTILE_INVISIBLE_POLL_MS;
  const transitionMs =
    options.transitionMs && options.transitionMs > 0
      ? options.transitionMs
      : TURNSTILE_TRANSITION_MS;
  const geometryVerifyGraceMs =
    options.geometryVerifyGraceMs !== undefined && options.geometryVerifyGraceMs >= 0
      ? options.geometryVerifyGraceMs
      : TURNSTILE_GEOMETRY_VERIFY_GRACE_MS;

  const startedAt = runtimeNow().unixMs;
  const deadline = startedAt + timeoutMs;

  let lastObs: TurnstileObservation | null = null;
  let lastSignature = '';
  let lastPhase: TurnstilePhase = 'not_present';
  let lastURL = '';
  let generation = 0;
  let clickAttempts = 0;
  let effectiveClicks = 0;
  let rejectedCount = 0;
  let lastRejectedGen = 0;
  let lastClickAt = 0;
  let transientInspections = 0;

  const emit = (obs: TurnstileObservation) => {
    if (
      lastObs &&
      lastObs.phase === obs.phase &&
      lastObs.evidence === obs.evidence &&
      lastObs.attempt === obs.attempt &&
      lastObs.generation === obs.generation
    ) {
      return;
    }
    lastObs = obs;
    options.observe?.(obs);
  };

  const sleepCapped = (durationMs: number, limitMs: number): void => {
    const remaining = limitMs - runtimeNow().unixMs;
    if (remaining <= 0) return;
    const waitMs = Math.min(durationMs, remaining);
    if (waitMs > 0) {
      runtimeSleep(waitMs);
    }
  };

  const takeSnapshot = (): TurnstileFrameSnapshot => {
    const state = browserNodeState(node);
    if (state.url.trim() !== '') {
      lastURL = state.url.trim();
    }
    if (
      state.lastNavigationError !== '' ||
      state.pendingUrl !== '' ||
      !browserStateReadyForInteraction(state)
    ) {
      lastPhase = 'loading';
      emit({
        phase: 'loading',
        evidence: 'page_loading',
        attempt: clickAttempts,
        generation,
      });
      return {
        url: state.url,
        phase: 'loading',
        evidence: 'page_loading',
        frameCount: 0,
        signature: '',
        generation,
        geometryDerived: false,
        invisible: false,
        widestFrameWidth: 0,
        widestFrameHeight: 0,
      };
    }
    if (options.pageReady(state)) {
      lastPhase = 'page_ready';
      emit({
        phase: 'page_ready',
        evidence: 'destination_page',
        attempt: clickAttempts,
        generation,
      });
      return {
        url: state.url,
        phase: 'page_ready',
        evidence: 'destination_page',
        frameCount: 0,
        signature: '',
        generation,
        geometryDerived: false,
        invisible: false,
        widestFrameWidth: 0,
        widestFrameHeight: 0,
      };
    }

    const previousPhase = lastPhase;
    const inspection = inspectTurnstileFrames(node);
    const snap = turnstileFrameSnapshot(inspection);
    if (
      snap.phase === 'not_present' &&
      (previousPhase === 'rejected' || previousPhase === 'expired')
    ) {
      snap.phase = previousPhase;
      snap.evidence = 'frame_missing_after_failure';
    }
    if (snap.url !== '') {
      lastURL = snap.url;
    } else {
      snap.url = lastURL;
    }
    if (snap.signature !== '') {
      if (lastSignature === '') {
        generation = 1;
      } else if (snap.signature !== lastSignature) {
        generation++;
      } else if (
        snap.phase === 'ready' &&
        (lastPhase === 'verifying' || lastPhase === 'rejected' || lastPhase === 'expired')
      ) {
        generation++;
        snap.phase = 'reset';
        snap.evidence = 'lifecycle_reset';
      }
      lastSignature = snap.signature;
    }
    snap.generation = generation;
    if (snap.phase === 'rejected' && (lastPhase !== 'rejected' || lastRejectedGen !== snap.generation)) {
      rejectedCount++;
      lastRejectedGen = snap.generation;
    }
    lastPhase = snap.phase;
    emit({
      phase: snap.phase,
      evidence: snap.evidence,
      attempt: clickAttempts,
      generation: snap.generation,
    });
    return snap;
  };

  while (runtimeNow().unixMs < deadline) {
    let snap: TurnstileFrameSnapshot;
    try {
      snap = takeSnapshot();
    } catch (err) {
      if (isTurnstileInspectionRetryable(err) && transientInspections < 3) {
        transientInspections++;
        emit({
          phase: 'loading',
          evidence: `inspection_retry_${transientInspections}`,
          attempt: clickAttempts,
          generation,
        });
        sleepCapped(pollMs, deadline);
        continue;
      }
      throw err;
    }
    transientInspections = 0;

    if (snap.phase === 'page_ready') {
      return {
        url: snap.url || lastURL,
        phase: 'page_ready',
        clickAttempts,
        effectiveClickAttempts: effectiveClicks,
        generations: generation,
        rejectedCount,
      };
    }

    if (snap.phase === 'ready' || snap.phase === 'reset') {
      if (snap.invisible) {
        emit({
          phase: snap.phase,
          evidence: 'invisible_challenge_waiting',
          attempt: clickAttempts,
          generation: snap.generation,
        });
        sleepCapped(invisiblePollMs, deadline);
        continue;
      }
      if (
        snap.geometryDerived &&
        clickAttempts > 0 &&
        lastClickAt > 0 &&
        runtimeNow().unixMs - lastClickAt < geometryVerifyGraceMs
      ) {
        sleepCapped(verifyingPollMs, deadline);
        continue;
      }
      if (clickAttempts >= maxClicks) {
        const prefix =
          rejectedCount > 0
            ? 'Turnstile challenge was rejected repeatedly'
            : 'Turnstile input did not change challenge state';
        throw new Error(
          `${prefix}: method=${clickMethod} generations=${generation} clicks=${clickAttempts} effective=${effectiveClicks} rejected=${rejectedCount}`,
        );
      }

      let clickRes: Record<string, unknown>;
      try {
        clickRes = browserFramesClick(
          {
            hostname: TURNSTILE_FRAME_HOST,
            includeSubdomains: true,
            selectors: TURNSTILE_TARGET_SELECTORS,
            method: clickMethod,
            fallbackX: 30,
            fallbackY: 32,
            allowFallback: true,
            fallbackMinWidth: 250,
            fallbackMaxWidth: 400,
            fallbackMinHeight: 50,
            fallbackMaxHeight: 140,
            screenAnchor: TURNSTILE_RESPONSE_SELECTOR,
            screenOffsetX: TURNSTILE_CHECKBOX_OFFSET_X,
            screenCenterY: true,
          },
          node,
        );
      } catch (err) {
        if (isTurnstileInspectionRetryable(err)) {
          // Clicking right as the challenge reloads/submits can destroy the frame mid-flight;
          // re-check on the next tick so a passing reload is observed cleanly.
          sleepCapped(pollMs, deadline);
          continue;
        }
        throw new Error(
          `Turnstile ${clickMethod} click failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (!clickRes?.clicked) {
        emit({
          phase: snap.phase,
          evidence: `input_target_missing:frame_count=${Number(clickRes?.frameCount ?? 0)}`,
          attempt: clickAttempts,
          generation: snap.generation,
        });
        sleepCapped(pollMs, deadline);
        continue;
      }

      lastClickAt = runtimeNow().unixMs;
      clickAttempts++;
      emit({
        phase: 'awaiting_transition',
        evidence: 'input_completed',
        attempt: clickAttempts,
        generation,
      });

      const transitionDeadline = Math.min(deadline, runtimeNow().unixMs + transitionMs);
      while (runtimeNow().unixMs < transitionDeadline) {
        sleepCapped(pollMs, transitionDeadline);
        let next: TurnstileFrameSnapshot;
        try {
          next = takeSnapshot();
        } catch (err) {
          if (isTurnstileInspectionRetryable(err)) {
            if (runtimeNow().unixMs >= transitionDeadline) break;
            continue;
          }
          throw err;
        }
        if (next.phase === 'page_ready') {
          effectiveClicks++;
          return {
            url: next.url || lastURL,
            phase: 'page_ready',
            clickAttempts,
            effectiveClickAttempts: effectiveClicks,
            generations: generation,
            rejectedCount,
          };
        }
        if (
          next.phase === 'verifying' ||
          next.phase === 'rejected' ||
          next.phase === 'expired' ||
          next.phase === 'reset' ||
          next.generation > snap.generation
        ) {
          effectiveClicks++;
          break;
        }
        if (runtimeNow().unixMs >= transitionDeadline) {
          break;
        }
      }
      continue;
    }

    if (snap.phase === 'rejected' || snap.phase === 'expired') {
      throw new Error(`Turnstile challenge failed: phase=${snap.phase} clicks=${clickAttempts}`);
    }

    sleepCapped(snap.phase === 'verifying' ? verifyingPollMs : pollMs, deadline);
  }

  throw new Error(
    `Turnstile timeout: method=${clickMethod} phase=${lastPhase} generations=${generation} clicks=${clickAttempts} effective=${effectiveClicks} rejected=${rejectedCount}`,
  );
}

export function turnstileResultOutcome(
  result: Record<string, unknown>,
  allowTimeout = false,
): { passed: boolean; token: string } {
  const phase = String(result?.phase ?? '').trim().toLowerCase();
  const outcome = String(result?.outcome ?? '').trim().toLowerCase();
  const token = String(result?.token ?? '').trim();
  const solved =
    phase === 'token_ready' ||
    phase === 'page_ready' ||
    phase === 'not_present' ||
    Boolean(result?.solved) ||
    Boolean(result?.passed) ||
    outcome === 'solved' ||
    outcome === 'passed' ||
    token.length > 0;
  if (solved) {
    return { passed: true, token };
  }
  if (allowTimeout && (outcome === 'timeout' || phase === 'expired')) {
    return { passed: false, token };
  }
  const msg =
    String(result?.message ?? '').trim() ||
    (phase ? `turnstile phase=${phase}` : 'turnstile verification failed');
  throw new Error(msg);
}

export function getHcaptchaTokenState(
  node: ControlNodeRef,
): { present: boolean; checked: boolean; token: string } | null {
  try {
    const res = executeActionResult(node, 'get_hcaptcha_token', {});
    return {
      present: Boolean(res.present),
      checked: Boolean(res.checked),
      token: String(res.token ?? ''),
    };
  } catch {
    return null;
  }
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

export function isCanceledOrDeadline(err: unknown): boolean {
  return isErrorCode(err, 'CANCELED') || isErrorCode(err, 'DEADLINE_EXCEEDED') || getErrorCode(err) === 'CANCELED';
}
