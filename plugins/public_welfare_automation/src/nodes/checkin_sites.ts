import { outcomeComplete, type NodeOutcome } from '@am/sdk';
import {
  NODE_RESULT,
  runtimeLog,
  runtimeNow,
  runtimeSleep,
} from '@am/compat';
import {
  AGENTROUTER_LOGIN_DISABLED,
  AGENTROUTER_LOGIN_PASSWORD,
  ANYROUTER_LOGIN_DISABLED,
  ANYROUTER_LOGIN_LINUXDO,
  ANYROUTER_LOGIN_MANUAL,
  ANYROUTER_LOGIN_PASSWORD,
  CHECKIN_SIGNAL_SITE_EXCEPTION,
  CIALLO_LOGIN_DISABLED,
  CIALLO_LOGIN_LINUXDO,
  HOTARU_LOGIN_DISABLED,
  HOTARU_LOGIN_LINUXDO,
  HOTARU_LOGIN_MANUAL,
  HOTARU_LOGIN_PASSWORD,
  LINUXDO_LOGIN_PASSWORD,
  MODULE_SETTING_AGENTROUTER_LOGIN_METHOD,
  MODULE_SETTING_AGENTROUTER_PASSWORD,
  MODULE_SETTING_AGENTROUTER_USERNAME,
  MODULE_SETTING_ANYROUTER_LOGIN_METHOD,
  MODULE_SETTING_ANYROUTER_PASSWORD,
  MODULE_SETTING_ANYROUTER_USERNAME,
  MODULE_SETTING_CHATFLOWS_PASSWORD,
  MODULE_SETTING_CHATFLOWS_USERNAME,
  MODULE_SETTING_CIALLO_LOGIN_METHOD,
  MODULE_SETTING_CIALLO_TURNSTILE_TIMEOUT_SECONDS,
  MODULE_SETTING_HOTARU_LOGIN_METHOD,
  MODULE_SETTING_HOTARU_PASSWORD,
  MODULE_SETTING_HOTARU_USERNAME,
  MODULE_SETTING_NHH_LOGIN_METHOD,
  MODULE_SETTING_NHH_PASSWORD,
  MODULE_SETTING_NHH_USERNAME,
  MODULE_SETTING_RUNANYTIME_LOGIN_METHOD,
  NHH_LOGIN_DISABLED,
  NHH_LOGIN_LINUXDO,
  NHH_LOGIN_MANUAL,
  NHH_LOGIN_PASSWORD,
  RUNANYTIME_LOGIN_DISABLED,
  RUNANYTIME_LOGIN_LINUXDO,
} from '../contract.ts';
import { moduleString } from '../config.ts';
import {
  applyRunProxy,
  cleanupRuntimeResources,
  type ControlNodeRef,
  type ExecuteNodeRequest,
  failedOutcome,
  firstExceptionNodeMessage,
  firstFailedNodeMessage,
  initializeBrowserNode,
  proxyBindingLabel,
  reportRuntimeIssue,
  resolveProxyForTask,
  RuntimeResourceStore,
  taskHasExceptionBeforeNode,
  taskHasFailureBeforeNode,
  taskModuleConfig,
} from '../runtime.ts';
import {
  BROWSER_CLICK_DOM,
  BROWSER_CLICK_NATIVE,
  browserNodeClearCookies,
  browserNodeClick,
  browserNodeFill,
  browserNodeFillFirst,
  browserNodeOpenURL,
  browserNodeOpenURLNoWait,
  browserNodeQueryElements,
  browserNodeRemoveLocalStorage,
  browserNodeState,
  type BrowserFollowContext,
  type BrowserElementSnapshot,
  type BrowserState,
  browserStateReadyForInteraction,
  captureFollowContext,
  checkInPlanMode,
  clickAndFollowBrowserTransition,
  DEFAULT_TURNSTILE_CLICK_METHOD,
  fillCheckedCredentials,
  modulePositiveInt,
  originOfURL,
  pageHost,
  pagePath,
  quotaCurrency,
  restoreFollowContext,
  runBrowserTransition,
  siteEntryFailure,
  siteNavigationFailed,
  solveTurnstileChallenge,
  stateOnPage,
  turnstileResultOutcome,
  waitBrowserStateTransition,
  waitManualLoginOrFailForNode,
} from './browser_helpers.ts';
import { authorizeLinuxDoOAuth, isLinuxDoURL, LinuxDoLoggedOutError, linuxDoLoginMethod, linuxDoPasswordCredentials } from './linuxdo_auth.ts';
import {
  isNewAPIChallenge,
  isNewAPIRefreshSessionRejected,
  isNewAPIUnauthorized,
  NEW_API_DEFAULT_QUOTA_PER_UNIT,
  NewAPIError,
  newAPIAuthenticatedSessionRequest,
  newAPIBalanceForUser,
  newAPIBalanceFromSession,
  newAPIPasswordLogin,
  newAPIRefreshSession,
  newAPISessionCheckIn,
  type NewAPIAuthSession,
  type NewAPICheckInStatus,
  type NewAPISite,
  type NewAPIUserSelf,
  yearMonthString,
} from './newapi_client.ts';

// --- Shared Check-in Validation & Lifecycle ---

function checkInPasswordCredentials(
  values: Record<string, unknown>,
  passwordLogin: boolean,
  site: string,
  usernameKey: string,
  passwordKey: string,
): { username: string; password: string } {
  if (!passwordLogin) {
    return { username: '', password: '' };
  }
  const username = moduleString(values, usernameKey);
  const password = moduleString(values, passwordKey);
  if (!username || !password) {
    throw new Error(`${site}账号密码登录需要填写账号和密码`);
  }
  return { username, password };
}

export function anyRouterLoginMethod(values: Record<string, unknown>): string {
  const m = moduleString(values, MODULE_SETTING_ANYROUTER_LOGIN_METHOD).toLowerCase();
  if (
    m === ANYROUTER_LOGIN_PASSWORD ||
    m === ANYROUTER_LOGIN_LINUXDO ||
    m === ANYROUTER_LOGIN_MANUAL
  ) {
    return m;
  }
  return ANYROUTER_LOGIN_DISABLED;
}

export function hotaruLoginMethod(values: Record<string, unknown>): string {
  const m = moduleString(values, MODULE_SETTING_HOTARU_LOGIN_METHOD).toLowerCase();
  if (m === HOTARU_LOGIN_PASSWORD || m === HOTARU_LOGIN_LINUXDO || m === HOTARU_LOGIN_MANUAL) {
    return m;
  }
  return HOTARU_LOGIN_DISABLED;
}

export function nhhLoginMethod(values: Record<string, unknown>): string {
  const m = moduleString(values, MODULE_SETTING_NHH_LOGIN_METHOD).toLowerCase();
  if (m === NHH_LOGIN_PASSWORD || m === NHH_LOGIN_LINUXDO || m === NHH_LOGIN_MANUAL) {
    return m;
  }
  return NHH_LOGIN_DISABLED;
}

export function cialloLoginMethod(values: Record<string, unknown>): string {
  return moduleString(values, MODULE_SETTING_CIALLO_LOGIN_METHOD).toLowerCase() ===
    CIALLO_LOGIN_LINUXDO
    ? CIALLO_LOGIN_LINUXDO
    : CIALLO_LOGIN_DISABLED;
}

export function runAnyTimeLoginMethod(values: Record<string, unknown>): string {
  return moduleString(values, MODULE_SETTING_RUNANYTIME_LOGIN_METHOD).toLowerCase() ===
    RUNANYTIME_LOGIN_LINUXDO
    ? RUNANYTIME_LOGIN_LINUXDO
    : RUNANYTIME_LOGIN_DISABLED;
}

export function agentRouterLoginMethod(values: Record<string, unknown>): string {
  return moduleString(values, MODULE_SETTING_AGENTROUTER_LOGIN_METHOD).toLowerCase() ===
    AGENTROUTER_LOGIN_PASSWORD
    ? AGENTROUTER_LOGIN_PASSWORD
    : AGENTROUTER_LOGIN_DISABLED;
}

export function cialloTurnstileTimeoutMs(values: Record<string, unknown>): number {
  const seconds = modulePositiveInt(
    values,
    MODULE_SETTING_CIALLO_TURNSTILE_TIMEOUT_SECONDS,
    'Ciallo安全验证超时',
  );
  return seconds * 1000;
}

export function validateCheckInInput(values: Record<string, unknown>): void {
  checkInPasswordCredentials(
    values,
    anyRouterLoginMethod(values) === ANYROUTER_LOGIN_PASSWORD,
    'AnyRouter',
    MODULE_SETTING_ANYROUTER_USERNAME,
    MODULE_SETTING_ANYROUTER_PASSWORD,
  );
  checkInPasswordCredentials(
    values,
    hotaruLoginMethod(values) === HOTARU_LOGIN_PASSWORD,
    'Hotaru',
    MODULE_SETTING_HOTARU_USERNAME,
    MODULE_SETTING_HOTARU_PASSWORD,
  );
  checkInPasswordCredentials(
    values,
    nhhLoginMethod(values) === NHH_LOGIN_PASSWORD,
    'NHH',
    MODULE_SETTING_NHH_USERNAME,
    MODULE_SETTING_NHH_PASSWORD,
  );
  checkInPasswordCredentials(
    values,
    agentRouterLoginMethod(values) === AGENTROUTER_LOGIN_PASSWORD,
    'AgentRouter',
    MODULE_SETTING_AGENTROUTER_USERNAME,
    MODULE_SETTING_AGENTROUTER_PASSWORD,
  );
  if (linuxDoLoginMethod(values) === LINUXDO_LOGIN_PASSWORD) {
    linuxDoPasswordCredentials(values);
  }
  cialloTurnstileTimeoutMs(values);
}

function checkInErrorOutcome(req: ExecuteNodeRequest, err: unknown): NodeOutcome {
  const mod = taskModuleConfig(req);
  const msg = err instanceof Error ? err.message : String(err);
  if (!checkInPlanMode(mod)) {
    return failedOutcome(msg);
  }
  if (msg) {
    runtimeLog('warn', msg);
  }
  return {
    status: 'complete',
    signal: CHECKIN_SIGNAL_SITE_EXCEPTION,
    resultCode: NODE_RESULT.EXCEPTION,
    resultMessage: msg,
  };
}

function initializeBrowserRuntime(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  resources.clear();
  try {
    const proxyBinding = resolveProxyForTask(req);
    if (proxyBinding.enabled) {
      applyRunProxy(resources, proxyBinding);
      for (const msg of proxyBinding.messages ?? []) {
        if (String(msg ?? '').trim() !== '') {
          runtimeLog('info', String(msg).trim());
        }
      }
      runtimeLog('info', `代理已准备:${proxyBindingLabel(proxyBinding)}。`);
    } else {
      runtimeLog('info', '代理未启用，跳过代理准备。');
    }
    initializeBrowserNode(req, resources, proxyBinding);
    resources.flush();
    return outcomeComplete();
  } catch (err) {
    reportRuntimeIssue(err);
    resources.flush();
    return failedOutcome(err);
  }
}

export function publicWelfareInitialize(req: ExecuteNodeRequest): NodeOutcome {
  try {
    validateCheckInInput(taskModuleConfig(req));
  } catch (err) {
    return failedOutcome(err);
  }
  return initializeBrowserRuntime(req);
}

export function publicWelfareComplete(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  const previousFailed = taskHasFailureBeforeNode(req, req.nodeId);
  const previousException = taskHasExceptionBeforeNode(req, req.nodeId);
  const cleanupErrs = cleanupRuntimeResources(req, resources, previousFailed || previousException);
  resources.clear();
  resources.flush();
  if (cleanupErrs.length > 0) {
    return failedOutcome(cleanupErrs.join('; '));
  }
  if (previousFailed) {
    return outcomeComplete(undefined, {
      resultCode: NODE_RESULT.FAILURE,
      resultMessage: firstFailedNodeMessage(req, req.nodeId),
    });
  }
  if (previousException) {
    return outcomeComplete(undefined, {
      resultCode: NODE_RESULT.EXCEPTION,
      resultMessage: firstExceptionNodeMessage(req, req.nodeId),
    });
  }
  return outcomeComplete(undefined, { resultCode: NODE_RESULT.SUCCESS });
}

// --- 1. AnyRouter ---

const ANYROUTER_PROFILE_URL = 'https://anyrouter.top/profile';
const ANYROUTER_DASHBOARD_URL = 'https://anyrouter.top/dashboard/overview';
const ANYROUTER_LOGIN_URL = 'https://anyrouter.top/sign-in';
const ANYROUTER_AUTH_REFRESH_API = 'https://anyrouter.top/api/user/auth/refresh';
const ANYROUTER_SELF_API = 'https://anyrouter.top/api/user/self';

const ANYROUTER_ACTION_SELECTOR =
  'button, a, [role="button"], input[type="button"], input[type="submit"]';
const ANYROUTER_LINUXDO_OAUTH_PATTERN =
  '(?i)^(使用\\s*linuxdo\\s*继续|continue\\s+with\\s+linuxdo|linuxdo\\s+continue\\s+with\\s+linuxdo)$';
const ANYROUTER_PASSWORD_SUBMIT_PATTERN = '(?i)^(sign\\s+in|登录|登陆)$';
const ANYROUTER_PROFILE_READY_SELECTOR = 'main[data-slot="sidebar-inset"] main input#threshold';
const ANYROUTER_DASHBOARD_SELECTOR = 'main[data-slot="sidebar-inset"] main a[href="/wallet"]';
const ANYROUTER_CHECKIN_BUTTON_SELECTOR = 'main[data-slot="sidebar-inset"] main button[data-slot="button"]';
const ANYROUTER_CHECKIN_REGEX = /^(check\s+in\s+now|立即签到)$/i;
const ANYROUTER_CHECKED_IN_REGEX = /^(checked\s+in|checked\s+in\s+today|今日已签到)$/i;
const ANYROUTER_CHECKIN_STATUS_PATTERN =
  '(?i)^(check\\s+in\\s+now|立即签到|checked\\s+in|checked\\s+in\\s+today|今日已签到)$';

const ANYROUTER_USERNAME_SELECTORS = ['input[name="username"]'];
const ANYROUTER_PASSWORD_SELECTORS = ['input[name="password"][type="password"]'];

function isAnyRouterURL(raw: string): boolean {
  const host = pageHost(raw);
  return host === 'anyrouter.top' || host === 'www.anyrouter.top';
}
function isAnyRouterProfilePage(raw: string): boolean {
  return isAnyRouterURL(raw) && pagePath(raw) === pagePath(ANYROUTER_PROFILE_URL);
}
function isAnyRouterDashboardPage(raw: string): boolean {
  return isAnyRouterURL(raw) && pagePath(raw) === pagePath(ANYROUTER_DASHBOARD_URL);
}
function isAnyRouterLoginPage(raw: string): boolean {
  return isAnyRouterURL(raw) && pagePath(raw) === pagePath(ANYROUTER_LOGIN_URL);
}
function isAnyRouterOAuthCallbackPage(raw: string): boolean {
  if (!isAnyRouterURL(raw) || pagePath(raw) !== '/oauth/linuxdo') return false;
  try {
    const parsed = new URL(raw.trim());
    return (
      String(parsed.searchParams.get('code') ?? '').trim() !== '' &&
      String(parsed.searchParams.get('state') ?? '').trim() !== ''
    );
  } catch {
    return false;
  }
}
function isAnyRouterAuthenticatedPage(raw: string): boolean {
  return isAnyRouterURL(raw) && !isAnyRouterLoginPage(raw) && !isAnyRouterOAuthCallbackPage(raw);
}
function isAnyRouterOAuthFollowPage(raw: string): boolean {
  return isAnyRouterAuthenticatedPage(raw) || isAnyRouterOAuthCallbackPage(raw);
}

function waitAnyRouterProfileOrLogin(node: ControlNodeRef): BrowserState {
  const transition = runBrowserTransition<{ state: BrowserState; profileReady: boolean }>(
    {},
    null,
    () => {
      const state = browserNodeState(node);
      const current = { state, profileReady: false };
      if (
        state.pendingUrl.trim() !== '' ||
        !browserStateReadyForInteraction(state) ||
        !stateOnPage(state, isAnyRouterProfilePage)
      ) {
        return current;
      }
      const snap = browserNodeQueryElements(node, {
        selectors: [ANYROUTER_PROFILE_READY_SELECTOR],
        visibleOnly: true,
        max: 1,
      });
      current.profileReady = isAnyRouterProfilePage(snap.url) && snap.elements.length > 0;
      return current;
    },
    (current) => {
      const state = current.state;
      if (state.pendingUrl.trim() !== '') return 'pending';
      if (current.profileReady || (browserStateReadyForInteraction(state) && stateOnPage(state, isAnyRouterLoginPage))) {
        return 'reached';
      }
      if (siteNavigationFailed(state, isAnyRouterURL)) {
        return 'reached';
      }
      return 'pending';
    },
  );
  const state = transition.observation.state;
  if (!transition.matched) {
    if (stateOnPage(state, isAnyRouterProfilePage) && state.pendingUrl.trim() === '') {
      throw new Error('AnyRouter 个人中心内容未加载完成');
    }
    throw siteEntryFailure('AnyRouter ', '个人中心或登录页', isAnyRouterURL, state);
  }
  return state;
}

function ensureAnyRouterLoginControl(node: ControlNodeRef, target: 'password' | 'linuxdo'): void {
  const ready = runBrowserTransition<boolean>(
    {},
    null,
    () => {
      const state = browserNodeState(node);
      if (
        siteNavigationFailed(state, isAnyRouterURL) ||
        state.pendingUrl.trim() !== '' ||
        !browserStateReadyForInteraction(state) ||
        !stateOnPage(state, isAnyRouterLoginPage)
      ) {
        return false;
      }
      if (target === 'password') {
        for (const selectors of [ANYROUTER_USERNAME_SELECTORS, ANYROUTER_PASSWORD_SELECTORS]) {
          const snap = browserNodeQueryElements(node, {
            selectors,
            visibleOnly: true,
            enabledOnly: true,
            max: 1,
          });
          if (snap.elements.length === 0) {
            return false;
          }
        }
        return true;
      }
      const snap = browserNodeQueryElements(node, {
        selectors: [ANYROUTER_ACTION_SELECTOR],
        pattern: ANYROUTER_LINUXDO_OAUTH_PATTERN,
        visibleOnly: true,
        enabledOnly: true,
        max: 1,
      });
      return snap.elements.length > 0;
    },
    (ok) => (ok ? 'reached' : 'pending'),
  );
  if (!ready.matched) {
    throw new Error(
      target === 'password'
        ? 'AnyRouter 登录页账号密码表单不可用'
        : 'AnyRouter 登录页未显示可用的 LinuxDo 授权入口',
    );
  }
}

export function submitAnyRouterPasswordLogin(
  node: ControlNodeRef,
  username: string,
  password: string,
): void {
  ensureAnyRouterLoginControl(node, 'password');
  fillCheckedCredentials(node, {
    siteLabel: 'AnyRouter',
    usernameSelector: ANYROUTER_USERNAME_SELECTORS[0],
    passwordSelector: ANYROUTER_PASSWORD_SELECTORS[0],
    username,
    password,
  });
  browserNodeClick(node, {
    selector: ANYROUTER_ACTION_SELECTOR,
    pattern: ANYROUTER_PASSWORD_SUBMIT_PATTERN,
    method: BROWSER_CLICK_DOM,
  });
}

function loginAnyRouterWithLinuxDo(req: ExecuteNodeRequest, node: ControlNodeRef): void {
  let source: BrowserFollowContext | null = null;
  const flow = {
    nodeId: req.nodeId,
    targetName: 'AnyRouter',
    openAuthorization: () => {
      source = captureFollowContext(node);
      const state = browserNodeState(node);
      if (stateOnPage(state, isLinuxDoURL) || stateOnPage(state, isAnyRouterOAuthFollowPage)) {
        return;
      }
      if (!stateOnPage(state, isAnyRouterLoginPage)) {
        throw siteEntryFailure('AnyRouter LinuxDo 授权时', '登录页', isAnyRouterURL, state);
      }
      ensureAnyRouterLoginControl(node, 'linuxdo');
      clickAndFollowBrowserTransition(
        node,
        ANYROUTER_ACTION_SELECTOR,
        ANYROUTER_LINUXDO_OAUTH_PATTERN,
        'AnyRouter LinuxDo OAuth 按钮',
        isAnyRouterLoginPage,
        (rawURL) => isLinuxDoURL(rawURL) || isAnyRouterOAuthFollowPage(rawURL),
      );
    },
    authenticated: (state: BrowserState) => stateOnPage(state, isAnyRouterAuthenticatedPage),
    stalled: (state: BrowserState, elapsedMs: number) =>
      stateOnPage(state, isAnyRouterLoginPage) && elapsedMs > 5000,
    stalledMessage: 'LinuxDo OAuth 未完成，AnyRouter 仍停留在登录页',
  };
  try {
    authorizeLinuxDoOAuth(req, node, flow);
  } catch (err) {
    if (!(err instanceof LinuxDoLoggedOutError)) {
      throw err;
    }
    runtimeLog('info', 'LinuxDo 提示已退出登录，清理 LinuxDo Cookie 并返回 AnyRouter 重新授权一次。');
    browserNodeClearCookies(node, 'https://connect.linux.do/');
    if (source) {
      restoreFollowContext(node, source);
    }
    authorizeLinuxDoOAuth(req, node, flow);
  }
}

function waitAnyRouterAuthenticatedLanding(node: ControlNodeRef): BrowserState {
  const transition = runBrowserTransition<{ state: BrowserState; ready: boolean }>(
    {},
    null,
    () => {
      const state = browserNodeState(node);
      const current = { state, ready: false };
      if (
        siteNavigationFailed(state, isAnyRouterURL) ||
        state.pendingUrl.trim() !== '' ||
        !browserStateReadyForInteraction(state) ||
        !stateOnPage(state, isAnyRouterAuthenticatedPage)
      ) {
        return current;
      }
      if (stateOnPage(state, isAnyRouterProfilePage)) {
        const snap = browserNodeQueryElements(node, {
          selectors: [ANYROUTER_PROFILE_READY_SELECTOR],
          visibleOnly: true,
          max: 1,
        });
        current.ready = isAnyRouterProfilePage(snap.url) && snap.elements.length > 0;
      } else if (stateOnPage(state, isAnyRouterDashboardPage)) {
        const snap = browserNodeQueryElements(node, {
          selectors: [ANYROUTER_DASHBOARD_SELECTOR],
          visibleOnly: true,
          max: 1,
        });
        current.ready = isAnyRouterDashboardPage(snap.url) && snap.elements.length > 0;
      } else {
        current.ready = true;
      }
      return current;
    },
    (current) => {
      const state = current.state;
      if (siteNavigationFailed(state, isAnyRouterURL)) {
        throw siteEntryFailure('AnyRouter 登录后', '个人中心', isAnyRouterURL, state);
      }
      if (state.pendingUrl.trim() !== '') return 'pending';
      return current.ready ? 'reached' : 'pending';
    },
  );
  const state = transition.observation.state;
  if (!transition.matched) {
    if (stateOnPage(state, isAnyRouterProfilePage) && state.pendingUrl.trim() === '') {
      throw new Error('AnyRouter 个人中心内容未加载完成');
    }
    if (stateOnPage(state, isAnyRouterDashboardPage) && state.pendingUrl.trim() === '') {
      throw new Error('AnyRouter 控制台内容未加载完成');
    }
    throw siteEntryFailure('AnyRouter 登录后', '个人中心', isAnyRouterURL, state);
  }
  return state;
}

function loginAnyRouterFromCurrentPage(
  req: ExecuteNodeRequest,
  node: ControlNodeRef,
): NewAPIAuthSession {
  const mod = taskModuleConfig(req);
  const method = anyRouterLoginMethod(mod);
  switch (method) {
    case ANYROUTER_LOGIN_DISABLED:
      throw new Error('AnyRouter 需要登录，但 AnyRouter 登录方式为关闭');
    case ANYROUTER_LOGIN_PASSWORD: {
      runtimeLog('info', '识别到 AnyRouter 未登录，开始使用 AnyRouter 账号密码登录。');
      const { username, password } = checkInPasswordCredentials(
        mod,
        true,
        'AnyRouter',
        MODULE_SETTING_ANYROUTER_USERNAME,
        MODULE_SETTING_ANYROUTER_PASSWORD,
      );
      submitAnyRouterPasswordLogin(node, username, password);
      break;
    }
    case ANYROUTER_LOGIN_LINUXDO:
      runtimeLog('info', '识别到 AnyRouter 未登录，开始使用 LinuxDo 登录。');
      loginAnyRouterWithLinuxDo(req, node);
      break;
    case ANYROUTER_LOGIN_MANUAL:
      runtimeLog('info', '识别到 AnyRouter 未登录，开始等待手动登录。');
      waitManualLoginOrFailForNode(req, 'AnyRouter 需要手动登录');
      break;
    default:
      throw new Error(`不支持的 AnyRouter 登录方式:${method}`);
  }
  const landed = waitAnyRouterAuthenticatedLanding(node);
  if (!stateOnPage(landed, isAnyRouterProfilePage)) {
    browserNodeOpenURLNoWait(node, ANYROUTER_PROFILE_URL);
    const state = waitAnyRouterProfileOrLogin(node);
    if (!stateOnPage(state, isAnyRouterProfilePage)) {
      throw siteEntryFailure('AnyRouter 登录后', '个人中心', isAnyRouterURL, state);
    }
  }
  try {
    return newAPIRefreshSession(node, ANYROUTER_AUTH_REFRESH_API, '');
  } catch (err) {
    throw new Error(
      `AnyRouter 登录后 API 会话校验失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function currentAnyRouterCheckInStatus(node: ControlNodeRef): 'unknown' | 'ready' | 'done' {
  const snap = browserNodeQueryElements(node, {
    selectors: [ANYROUTER_CHECKIN_BUTTON_SELECTOR],
    pattern: ANYROUTER_CHECKIN_STATUS_PATTERN,
    visibleOnly: true,
    max: 5,
  });
  if (!isAnyRouterProfilePage(snap.url)) return 'unknown';
  for (const el of snap.elements) {
    const text = String(el.text ?? '').trim();
    if (ANYROUTER_CHECKED_IN_REGEX.test(text)) {
      if (el.enabled) {
        throw new Error('AnyRouter 签到按钮显示已签到但仍处于可点击状态');
      }
      return 'done';
    }
    if (ANYROUTER_CHECKIN_REGEX.test(text) && el.enabled) {
      return 'ready';
    }
  }
  return 'unknown';
}

function runAnyRouterProfileCheckIn(node: ControlNodeRef): boolean {
  const statusRes = runBrowserTransition<{
    state: BrowserState;
    status: 'unknown' | 'ready' | 'done';
  }>(
    {},
    null,
    () => {
      const state = browserNodeState(node);
      if (
        siteNavigationFailed(state, isAnyRouterURL) ||
        state.pendingUrl.trim() !== '' ||
        stateOnPage(state, isAnyRouterLoginPage) ||
        !browserStateReadyForInteraction(state) ||
        !stateOnPage(state, isAnyRouterProfilePage)
      ) {
        return { state, status: 'unknown' };
      }
      return { state, status: currentAnyRouterCheckInStatus(node) };
    },
    (obs) => {
      if (siteNavigationFailed(obs.state, isAnyRouterURL)) {
        throw siteEntryFailure('AnyRouter ', '个人中心', isAnyRouterURL, obs.state);
      }
      if (obs.state.pendingUrl.trim() !== '') return 'pending';
      if (stateOnPage(obs.state, isAnyRouterLoginPage)) {
        throw new Error('AnyRouter 签到过程中回退到登录页');
      }
      return obs.status !== 'unknown' ? 'reached' : 'pending';
    },
  );
  if (!statusRes.matched) {
    throw new Error('AnyRouter 个人中心未显示可用的签到按钮');
  }
  if (statusRes.observation.status === 'done') {
    return true;
  }
  runtimeLog('info', 'AnyRouter 今日未签到，点击立即签到。');
  try {
    browserNodeClick(node, {
      selector: ANYROUTER_CHECKIN_BUTTON_SELECTOR,
      pattern: '(?i)^(check\\s+in\\s+now|立即签到)$',
      method: BROWSER_CLICK_DOM,
    });
  } catch (err) {
    const st = browserNodeState(node);
    if (stateOnPage(st, isAnyRouterLoginPage)) {
      throw new Error('AnyRouter 签到过程中回退到登录页');
    }
    throw new Error(`点击 AnyRouter 签到按钮失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const doneRes = runBrowserTransition<{ state: BrowserState; checkedIn: boolean }>(
    {},
    null,
    () => {
      const state = browserNodeState(node);
      if (
        siteNavigationFailed(state, isAnyRouterURL) ||
        state.pendingUrl.trim() !== '' ||
        stateOnPage(state, isAnyRouterLoginPage) ||
        !browserStateReadyForInteraction(state) ||
        !stateOnPage(state, isAnyRouterProfilePage)
      ) {
        return { state, checkedIn: false };
      }
      return { state, checkedIn: currentAnyRouterCheckInStatus(node) === 'done' };
    },
    (obs) => {
      if (siteNavigationFailed(obs.state, isAnyRouterURL)) {
        throw siteEntryFailure('AnyRouter ', '个人中心', isAnyRouterURL, obs.state);
      }
      if (obs.state.pendingUrl.trim() !== '') return 'pending';
      if (stateOnPage(obs.state, isAnyRouterLoginPage)) {
        throw new Error('AnyRouter 签到过程中回退到登录页');
      }
      return obs.checkedIn ? 'reached' : 'pending';
    },
  );
  if (!doneRes.matched) {
    throw new Error('AnyRouter 签到后未显示已签到');
  }
  return false;
}

export function anyRouterCheckIn(req: ExecuteNodeRequest): NodeOutcome {
  if (anyRouterLoginMethod(taskModuleConfig(req)) === ANYROUTER_LOGIN_DISABLED) {
    return outcomeComplete();
  }
  const resources = RuntimeResourceStore.load();
  const node = resources.data.node;
  if (!node) {
    return failedOutcome('browser control node is not initialized');
  }
  try {
    runtimeLog('info', '打开 AnyRouter 个人中心。');
    browserNodeOpenURLNoWait(node, ANYROUTER_PROFILE_URL);
    const state = waitAnyRouterProfileOrLogin(node);
    let session: NewAPIAuthSession;
    if (stateOnPage(state, isAnyRouterLoginPage)) {
      session = loginAnyRouterFromCurrentPage(req, node);
    } else if (stateOnPage(state, isAnyRouterProfilePage)) {
      try {
        session = newAPIRefreshSession(node, ANYROUTER_AUTH_REFRESH_API, '');
      } catch (err) {
        if (!isNewAPIRefreshSessionRejected(err)) {
          throw err;
        }
        runtimeLog('info', 'AnyRouter refresh session 已失效，开始重新登录一次。');
        browserNodeClearCookies(node, ANYROUTER_LOGIN_URL);
        browserNodeRemoveLocalStorage(node, originOfURL(ANYROUTER_PROFILE_URL), 'user');
        browserNodeOpenURL(node, ANYROUTER_LOGIN_URL);
        const loginState = waitAnyRouterProfileOrLogin(node);
        if (!stateOnPage(loginState, isAnyRouterLoginPage)) {
          throw siteEntryFailure('AnyRouter refresh session 被拒绝后', '登录页', isAnyRouterURL, loginState);
        }
        session = loginAnyRouterFromCurrentPage(req, node);
      }
    } else {
      throw siteEntryFailure('AnyRouter ', '个人中心', isAnyRouterURL, state);
    }

    const checkedIn = runAnyRouterProfileCheckIn(node);
    const self = newAPIAuthenticatedSessionRequest<NewAPIUserSelf>(
      node,
      session,
      'GET',
      ANYROUTER_SELF_API,
    );
    const balance = quotaCurrency(self.quota, NEW_API_DEFAULT_QUOTA_PER_UNIT);
    runtimeLog('info', `${checkedIn ? 'AnyRouter 当天已签到' : 'AnyRouter 公益签到成功'}，余额:${balance}`);
    return outcomeComplete();
  } catch (err) {
    return checkInErrorOutcome(req, err);
  }
}

// --- 2 & 3. Hotaru & NHH (shared New API personal site helper) ---

interface NewAPIPersonalSiteConfig {
  label: string;
  nodeId: string;
  host: string;
  personalUrl: string;
  loginUrl: string;
  apiSite: NewAPISite;
  methodFn: (values: Record<string, unknown>) => string;
  usernameKey: string;
  passwordKey: string;
}

const HOTARU_SITE_CFG: NewAPIPersonalSiteConfig = {
  label: 'Hotaru',
  nodeId: 'hotaru-checkin',
  host: 'free.lyclaude.site',
  personalUrl: 'https://free.lyclaude.site/console/personal',
  loginUrl: 'https://free.lyclaude.site/login',
  apiSite: {
    name: 'Hotaru',
    loginEndpoint: 'https://free.lyclaude.site/api/user/login',
    checkInEndpoint: 'https://free.lyclaude.site/api/user/checkin',
    selfEndpoint: 'https://free.lyclaude.site/api/user/self',
  },
  methodFn: hotaruLoginMethod,
  usernameKey: MODULE_SETTING_HOTARU_USERNAME,
  passwordKey: MODULE_SETTING_HOTARU_PASSWORD,
};

const NHH_SITE_CFG: NewAPIPersonalSiteConfig = {
  label: 'NHH',
  nodeId: 'nhh-checkin',
  host: 'api.123nhh.com',
  personalUrl: 'https://api.123nhh.com/console/personal',
  loginUrl: 'https://api.123nhh.com/login',
  apiSite: {
    name: 'NHH',
    loginEndpoint: 'https://api.123nhh.com/api/user/login',
    checkInEndpoint: 'https://api.123nhh.com/api/user/checkin',
    selfEndpoint: 'https://api.123nhh.com/api/user/self',
  },
  methodFn: nhhLoginMethod,
  usernameKey: MODULE_SETTING_NHH_USERNAME,
  passwordKey: MODULE_SETTING_NHH_PASSWORD,
};

const NEWAPI_SITE_ACTION_SELECTOR = 'button, a, [role="button"], input[type="button"], input[type="submit"]';
const NEWAPI_SITE_LINUXDO_OAUTH_PATTERN = '(?i)^(使用\\s*linuxdo\\s*继续|continue\\s+with\\s+linuxdo)$';
const NEWAPI_SITE_OAUTH_SWITCH_PATTERN = '(?i)^(其他登录选项|other\\s+login\\s+options)$';
const NEWAPI_SITE_PASSWORD_SWITCH_PATTERN =
  '(?i)^(使用\\s*邮箱或用户名\\s*登录|sign\\s+in\\s+with\\s+email\\s+or\\s+username)$';

function runNewAPIPersonalSiteCheckIn(
  req: ExecuteNodeRequest,
  cfg: NewAPIPersonalSiteConfig,
): NodeOutcome {
  const mod = taskModuleConfig(req);
  if (cfg.methodFn(mod) === 'disabled') {
    return outcomeComplete();
  }
  const resources = RuntimeResourceStore.load();
  const node = resources.data.node;
  if (!node) {
    return failedOutcome('browser control node is not initialized');
  }
  const isSiteURL = (raw: string) => pageHost(raw) === cfg.host;
  const isPersonalPage = (raw: string) =>
    isSiteURL(raw) && pagePath(raw).startsWith(pagePath(cfg.personalUrl));
  const isLoginPage = (raw: string) =>
    isSiteURL(raw) && pagePath(raw).startsWith(pagePath(cfg.loginUrl));
  const isAuthPage = (raw: string) => isSiteURL(raw) && !isLoginPage(raw);

  const waitPersonalOrLogin = (): BrowserState => {
    const tr = waitBrowserStateTransition(node, (state) => {
      if (
        browserStateReadyForInteraction(state) &&
        (stateOnPage(state, isPersonalPage) || stateOnPage(state, isLoginPage))
      ) {
        return 'reached';
      }
      if (siteNavigationFailed(state, isSiteURL)) {
        return 'reached';
      }
      return 'pending';
    });
    return tr.observation;
  };

  const currentLoginPanel = (): 'unknown' | 'password' | 'oauth' => {
    const uSnap = browserNodeQueryElements(node, {
      selectors: ['input#username[name="username"]'],
      visibleOnly: true,
      enabledOnly: true,
      max: 1,
    });
    if (uSnap.elements.length > 0) {
      const pSnap = browserNodeQueryElements(node, {
        selectors: ['input#password[name="password"][type="password"]'],
        visibleOnly: true,
        enabledOnly: true,
        max: 1,
      });
      if (pSnap.elements.length > 0) return 'password';
    }
    const oSnap = browserNodeQueryElements(node, {
      selectors: [NEWAPI_SITE_ACTION_SELECTOR],
      pattern: NEWAPI_SITE_PASSWORD_SWITCH_PATTERN,
      visibleOnly: true,
      enabledOnly: true,
      max: 1,
    });
    return oSnap.elements.length > 0 ? 'oauth' : 'unknown';
  };

  const ensureLoginPanel = (target: 'password' | 'oauth') => {
    const tr = runBrowserTransition<'unknown' | 'password' | 'oauth'>(
      {},
      () => {
        const panel = currentLoginPanel();
        if (panel === 'unknown' || panel === target) return;
        const pattern =
          target === 'oauth' ? NEWAPI_SITE_OAUTH_SWITCH_PATTERN : NEWAPI_SITE_PASSWORD_SWITCH_PATTERN;
        browserNodeClick(node, {
          selector: NEWAPI_SITE_ACTION_SELECTOR,
          pattern,
          method: BROWSER_CLICK_DOM,
        });
      },
      () => currentLoginPanel(),
      (panel) => {
        if (panel === target) return 'reached';
        if (panel === 'unknown') return 'pending';
        return 'retry_action';
      },
    );
    if (!tr.matched) {
      throw new Error(
        `${cfg.label} 登录页未显示${target === 'oauth' ? 'OAuth 登录面板' : '账号密码登录面板'}`,
      );
    }
  };

  const doLogin = () => {
    const method = cfg.methodFn(mod);
    if (method === 'disabled') {
      throw new Error(`${cfg.label} 需要登录，但 ${cfg.label} 登录方式为关闭`);
    }
    if (method === 'password') {
      runtimeLog('info', `识别到 ${cfg.label} 未登录，开始使用 ${cfg.label} 账号密码登录。`);
      const { username, password } = checkInPasswordCredentials(
        mod,
        true,
        cfg.label,
        cfg.usernameKey,
        cfg.passwordKey,
      );
      try {
        newAPIPasswordLogin(node, cfg.apiSite, username, password);
      } catch (err) {
        throw new Error(
          `${cfg.label} 账号密码登录失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      return;
    }
    if (method === 'linuxdo') {
      runtimeLog('info', `识别到 ${cfg.label} 未登录，开始使用 LinuxDo 登录。`);
      authorizeLinuxDoOAuth(req, node, {
        nodeId: cfg.nodeId,
        targetName: cfg.label,
        openAuthorization: () => {
          const st = browserNodeState(node);
          if (stateOnPage(st, isLinuxDoURL) || stateOnPage(st, isAuthPage)) {
            return;
          }
          if (!stateOnPage(st, isLoginPage)) {
            throw siteEntryFailure(`${cfg.label} LinuxDo 授权时`, '登录页', isSiteURL, st);
          }
          ensureLoginPanel('oauth');
          clickAndFollowBrowserTransition(
            node,
            NEWAPI_SITE_ACTION_SELECTOR,
            NEWAPI_SITE_LINUXDO_OAUTH_PATTERN,
            `${cfg.label} LinuxDo OAuth 按钮`,
            isLoginPage,
            (rawURL) => isLinuxDoURL(rawURL) || isAuthPage(rawURL),
          );
        },
        authenticated: (st) => stateOnPage(st, isAuthPage),
        stalled: (st, elapsedMs) => stateOnPage(st, isLoginPage) && elapsedMs > 5000,
        stalledMessage: `LinuxDo OAuth 未完成，${cfg.label} 仍停留在登录页`,
      });
      return;
    }
    if (method === 'manual') {
      runtimeLog('info', `识别到 ${cfg.label} 未登录，开始等待手动登录。`);
      waitManualLoginOrFailForNode(req, `${cfg.label} 需要手动登录`);
      return;
    }
    throw new Error(`不支持的 ${cfg.label} 登录方式:${method}`);
  };

  const loginFromLoginPage = () => {
    browserNodeOpenURLNoWait(node, cfg.loginUrl);
    let state = waitPersonalOrLogin();
    if (stateOnPage(state, isLoginPage)) {
      doLogin();
    } else if (!stateOnPage(state, isPersonalPage)) {
      throw siteEntryFailure(`${cfg.label} 登录页刷新后`, '登录页', isSiteURL, state);
    }
    browserNodeOpenURLNoWait(node, cfg.personalUrl);
    state = waitPersonalOrLogin();
    if (stateOnPage(state, isLoginPage)) {
      throw new Error(`${cfg.label} 重新登录后仍停留在登录页`);
    }
    if (!stateOnPage(state, isPersonalPage)) {
      throw siteEntryFailure(`${cfg.label} 重新登录后`, '个人中心', isSiteURL, state);
    }
  };

  try {
    runtimeLog('info', `打开 ${cfg.label} 个人中心。`);
    browserNodeOpenURLNoWait(node, cfg.personalUrl);
    const entryState = waitPersonalOrLogin();
    if (!stateOnPage(entryState, isPersonalPage)) {
      if (!stateOnPage(entryState, isLoginPage)) {
        throw siteEntryFailure(`${cfg.label} `, '个人中心', isSiteURL, entryState);
      }
      loginFromLoginPage();
    }
    let res;
    try {
      res = newAPISessionCheckIn(node, cfg.apiSite);
    } catch (err) {
      if (!isNewAPIUnauthorized(err)) {
        throw err;
      }
      runtimeLog('info', `${cfg.label} 会话已失效，开始重新登录一次。`);
      loginFromLoginPage();
      res = newAPISessionCheckIn(node, cfg.apiSite);
    }
    runtimeLog(
      'info',
      res.checkedIn ? `当天已签到,余额:${res.balance}` : `签到成功,当前余额:${res.balance}`,
    );
    return outcomeComplete();
  } catch (err) {
    return checkInErrorOutcome(req, err);
  }
}

export function hotaruCheckIn(req: ExecuteNodeRequest): NodeOutcome {
  return runNewAPIPersonalSiteCheckIn(req, HOTARU_SITE_CFG);
}

export function nhhCheckIn(req: ExecuteNodeRequest): NodeOutcome {
  return runNewAPIPersonalSiteCheckIn(req, NHH_SITE_CFG);
}

// --- 4. Ciallo ---

const CIALLO_PROFILE_URL = 'https://ioll.pp.ua/profile';
const CIALLO_LOGIN_URL = 'https://ioll.pp.ua/sign-in';
const CIALLO_ACTION_SELECTOR = 'button[data-slot="button"]';
const CIALLO_AGREEMENT_SELECTOR = 'label[for="legal-consent"]';
const CIALLO_SECURITY_CHECK_SELECTOR = '[role="dialog"][data-open]';
const CIALLO_LINUXDO_OAUTH_PATTERN = '(?i)^(使用\\s*linuxdo\\s*继续|continue\\s+with\\s+linuxdo)$';
const CIALLO_CHECKIN_PATTERN = '(?i)^(check\\s+in\\s+now|立即签到)$';
const CIALLO_CHECKED_IN_PATTERN = '(?i)^(checked\\s+in|checked\\s+in\\s+today|今日已签到)$';
const CIALLO_SECURITY_CHECK_PATTERN = '(?i)\\bsecurity\\s+check\\b';
const CIALLO_BALANCE_SELECTORS = ['div.font-mono.font-bold.tracking-tight'];
const CIALLO_BALANCE_AMOUNT_REGEXP =
  /(?:[+-]\s*)?[$¥￥]?\s*\d[\d,]*(?:\.\d+)?|[$¥￥]\s*[+-]\s*\d[\d,]*(?:\.\d+)?/;

export function cialloFirstBalanceAmount(text: string): string | null {
  const m = CIALLO_BALANCE_AMOUNT_REGEXP.exec(text.trim());
  if (!m || !m[0]) return null;
  const cleaned = m[0].trim().replace(/ /g, '');
  return cleaned === '' ? null : cleaned;
}

class CialloAuthRequiredError extends Error {
  constructor() {
    super('Ciallo 未登录，当前仍在登录页');
  }
}

function isCialloURL(raw: string): boolean {
  return pageHost(raw) === 'ioll.pp.ua';
}
function isCialloProfilePage(raw: string): boolean {
  return isCialloURL(raw) && pagePath(raw).startsWith(pagePath(CIALLO_PROFILE_URL));
}
function isCialloLoginPage(raw: string): boolean {
  return isCialloURL(raw) && pagePath(raw).startsWith(pagePath(CIALLO_LOGIN_URL));
}
function isCialloOAuthCallbackPage(raw: string): boolean {
  if (!isCialloURL(raw)) return false;
  try {
    const parsed = new URL(raw.trim());
    return (
      String(parsed.searchParams.get('code') ?? '').trim() !== '' &&
      String(parsed.searchParams.get('state') ?? '').trim() !== ''
    );
  } catch {
    return false;
  }
}
function isCialloAuthenticatedPage(raw: string): boolean {
  return isCialloURL(raw) && !isCialloLoginPage(raw) && !isCialloOAuthCallbackPage(raw);
}
function isCialloOAuthFollowPage(raw: string): boolean {
  return isCialloAuthenticatedPage(raw) || isCialloOAuthCallbackPage(raw);
}

export function cialloCheckIn(req: ExecuteNodeRequest): NodeOutcome {
  const mod = taskModuleConfig(req);
  if (cialloLoginMethod(mod) === CIALLO_LOGIN_DISABLED) {
    return outcomeComplete();
  }
  const resources = RuntimeResourceStore.load();
  const node = resources.data.node;
  if (!node) {
    return failedOutcome('browser control node is not initialized');
  }

  let turnstileTimeoutMs: number;
  try {
    turnstileTimeoutMs = cialloTurnstileTimeoutMs(mod);
  } catch (err) {
    return failedOutcome(err);
  }

  const waitProfileOrLogin = () =>
    waitBrowserStateTransition(node, (st) => {
      if (
        browserStateReadyForInteraction(st) &&
        (stateOnPage(st, isCialloProfilePage) || stateOnPage(st, isCialloLoginPage))
      ) {
        return 'reached';
      }
      if (siteNavigationFailed(st, isCialloURL)) {
        return 'reached';
      }
      return 'pending';
    }).observation;

  const loginFromLoginPage = () => {
    browserNodeOpenURLNoWait(node, CIALLO_LOGIN_URL);
    let st = waitProfileOrLogin();
    if (stateOnPage(st, isCialloLoginPage)) {
      runtimeLog('info', '识别到 Ciallo 未登录，开始使用 LinuxDo 登录。');
      authorizeLinuxDoOAuth(req, node, {
        nodeId: req.nodeId,
        targetName: 'Ciallo',
        openAuthorization: () => {
          const cur = browserNodeState(node);
          if (stateOnPage(cur, isLinuxDoURL) || stateOnPage(cur, isCialloOAuthFollowPage)) {
            return;
          }
          if (!stateOnPage(cur, isCialloLoginPage)) {
            throw siteEntryFailure('Ciallo LinuxDo 授权时', '登录页', isCialloURL, cur);
          }
          browserNodeClick(node, { selector: CIALLO_AGREEMENT_SELECTOR, method: BROWSER_CLICK_DOM });
          clickAndFollowBrowserTransition(
            node,
            CIALLO_ACTION_SELECTOR,
            CIALLO_LINUXDO_OAUTH_PATTERN,
            'Ciallo LinuxDo OAuth 按钮',
            isCialloLoginPage,
            (rawURL) => isLinuxDoURL(rawURL) || isCialloOAuthFollowPage(rawURL),
          );
        },
        authenticated: (s) => stateOnPage(s, isCialloAuthenticatedPage),
        stalled: (s, elapsed) => stateOnPage(s, isCialloLoginPage) && elapsed > 5000,
        stalledMessage: 'LinuxDo OAuth 未完成，Ciallo 仍停留在登录页',
      });
    } else if (!stateOnPage(st, isCialloProfilePage)) {
      throw siteEntryFailure('Ciallo 登录页刷新后', '登录页', isCialloURL, st);
    }
    browserNodeOpenURLNoWait(node, CIALLO_PROFILE_URL);
    st = waitProfileOrLogin();
    if (stateOnPage(st, isCialloLoginPage)) {
      throw new Error('Ciallo 重新登录后仍停留在登录页');
    }
    if (!stateOnPage(st, isCialloProfilePage)) {
      throw siteEntryFailure('Ciallo 重新登录后', '个人中心', isCialloURL, st);
    }
  };

  const hasVisibleAction = (pattern: string, enabledOnly: boolean) =>
    browserNodeQueryElements(node, {
      selectors: [CIALLO_ACTION_SELECTOR],
      pattern,
      visibleOnly: true,
      enabledOnly,
      max: 1,
    }).elements.length > 0;

  const waitBalance = (): string => {
    const tr = runBrowserTransition<{ state: BrowserState; balance: string }>(
      {},
      null,
      () => {
        const state = browserNodeState(node);
        if (stateOnPage(state, isCialloLoginPage)) {
          return { state, balance: '' };
        }
        const snap = browserNodeQueryElements(node, {
          selectors: CIALLO_BALANCE_SELECTORS,
          pattern: CIALLO_BALANCE_AMOUNT_REGEXP.source,
          visibleOnly: true,
          max: 20,
        });
        for (const el of snap.elements) {
          const text = String(el.text ?? '').trim() || String(el.value ?? '').trim();
          const amt = cialloFirstBalanceAmount(text);
          if (amt) return { state, balance: amt };
        }
        return { state, balance: '' };
      },
      (obs) => {
        if (stateOnPage(obs.state, isCialloLoginPage)) {
          throw new CialloAuthRequiredError();
        }
        return obs.balance !== '' ? 'reached' : 'pending';
      },
    );
    if (!tr.matched) throw new Error('未读取到 Ciallo 余额');
    return tr.observation.balance;
  };

  const runProfileCheckIn = (): { checkedIn: boolean; balance: string } => {
    const stTr = runBrowserTransition<{ state: BrowserState; status: 'unknown' | 'ready' | 'done' }>(
      {},
      null,
      () => {
        const state = browserNodeState(node);
        if (stateOnPage(state, isCialloLoginPage)) return { state, status: 'unknown' };
        if (hasVisibleAction(CIALLO_CHECKED_IN_PATTERN, false)) return { state, status: 'done' };
        if (hasVisibleAction(CIALLO_CHECKIN_PATTERN, true)) return { state, status: 'ready' };
        return { state, status: 'unknown' };
      },
      (obs) => {
        if (stateOnPage(obs.state, isCialloLoginPage)) throw new CialloAuthRequiredError();
        return obs.status !== 'unknown' ? 'reached' : 'pending';
      },
    );
    if (!stTr.matched) throw new Error('Ciallo 签到按钮未显示');
    if (stTr.observation.status === 'done') {
      return { checkedIn: true, balance: waitBalance() };
    }
    try {
      browserNodeClick(node, {
        selector: CIALLO_ACTION_SELECTOR,
        pattern: CIALLO_CHECKIN_PATTERN,
        method: BROWSER_CLICK_DOM,
      });
    } catch (err) {
      if (stateOnPage(browserNodeState(node), isCialloLoginPage)) {
        throw new CialloAuthRequiredError();
      }
      throw new Error(`点击 Ciallo 签到失败: ${err instanceof Error ? err.message : String(err)}`);
    }

    const waitState = (detectSecurityCheck: boolean) =>
      runBrowserTransition<{ state: BrowserState; checkedIn: boolean; securityCheck: boolean }>(
        {},
        null,
        () => {
          const state = browserNodeState(node);
          if (stateOnPage(state, isCialloLoginPage)) {
            return { state, checkedIn: false, securityCheck: false };
          }
          const checkedIn = hasVisibleAction(CIALLO_CHECKED_IN_PATTERN, false);
          if (checkedIn || !detectSecurityCheck) {
            return { state, checkedIn, securityCheck: false };
          }
          const secSnap = browserNodeQueryElements(node, {
            selectors: [CIALLO_SECURITY_CHECK_SELECTOR],
            pattern: CIALLO_SECURITY_CHECK_PATTERN,
            visibleOnly: true,
            max: 1,
          });
          return { state, checkedIn: false, securityCheck: secSnap.elements.length > 0 };
        },
        (obs) => {
          if (stateOnPage(obs.state, isCialloLoginPage)) throw new CialloAuthRequiredError();
          return obs.checkedIn || obs.securityCheck ? 'reached' : 'pending';
        },
      ).observation;

    const first = waitState(true);
    if (!first.checkedIn) {
      if (!first.securityCheck) {
        throw new Error('Ciallo 签到后未显示已签到');
      }
      runtimeLog('info', '检测到 Ciallo 安全验证，正在完成 Turnstile 验证。');
      try {
        const ts = solveTurnstileChallenge(node, {
          mode: 'existing_page',
          presentation: 'popup',
          popupSelector: CIALLO_SECURITY_CHECK_SELECTOR,
          challengeObserved: true,
          clickMethod: DEFAULT_TURNSTILE_CLICK_METHOD,
          timeoutMs: turnstileTimeoutMs,
        });
        turnstileResultOutcome(ts, false);
      } catch (err) {
        throw new Error(
          `Ciallo 安全验证失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      runtimeLog('info', 'Ciallo Turnstile 验证已通过，等待签到完成。');
      const second = waitState(false);
      if (!second.checkedIn) {
        throw new Error('Ciallo 签到后未显示已签到');
      }
    }

    browserNodeOpenURLNoWait(node, CIALLO_PROFILE_URL);
    const after = waitProfileOrLogin();
    if (siteNavigationFailed(after, isCialloURL)) {
      throw siteEntryFailure('Ciallo ', '个人中心', isCialloURL, after);
    }
    return { checkedIn: false, balance: waitBalance() };
  };

  try {
    runtimeLog('info', '打开 Ciallo 个人中心。');
    browserNodeOpenURLNoWait(node, CIALLO_PROFILE_URL);
    const entry = waitProfileOrLogin();
    if (!stateOnPage(entry, isCialloProfilePage)) {
      if (!stateOnPage(entry, isCialloLoginPage)) {
        throw siteEntryFailure('Ciallo ', '个人中心', isCialloURL, entry);
      }
      loginFromLoginPage();
    }
    let res: { checkedIn: boolean; balance: string };
    try {
      res = runProfileCheckIn();
    } catch (err) {
      if (!(err instanceof CialloAuthRequiredError)) throw err;
      runtimeLog('info', 'Ciallo 签到流程检测到登录页，开始重新登录一次。');
      loginFromLoginPage();
      res = runProfileCheckIn();
    }
    runtimeLog(
      'info',
      res.checkedIn ? `当天已签到,余额:${res.balance}` : `签到成功,当前余额:${res.balance}`,
    );
    return outcomeComplete();
  } catch (err) {
    return checkInErrorOutcome(req, err);
  }
}

// --- 5. RunAnyTime (随时跑路公益) ---

const RUNANYTIME_ORIGIN = 'https://runanytime.hxi.me';
const RUNANYTIME_PERSONAL_URL = `${RUNANYTIME_ORIGIN}/console/personal`;
const RUNANYTIME_LOGIN_URL = `${RUNANYTIME_ORIGIN}/login`;
const RUNANYTIME_ACTION_SELECTOR = 'button, a, [role="button"], input[type="button"], input[type="submit"]';
const RUNANYTIME_LINUXDO_OAUTH_PATTERN =
  '(?i)^(使用\\s*linuxdo\\s*继续|继续使用\\s*linuxdo|continue\\s+with\\s+linuxdo)$';
const RUNANYTIME_AUTH_REFRESH_ENDPOINT = `${RUNANYTIME_ORIGIN}/api/user/auth/refresh`;
const RUNANYTIME_CHECKIN_ENDPOINT = `${RUNANYTIME_ORIGIN}/api/user/checkin`;
const RUNANYTIME_SELF_ENDPOINT = `${RUNANYTIME_ORIGIN}/api/user/self`;
const RUNANYTIME_STATUS_ENDPOINT = `${RUNANYTIME_ORIGIN}/api/status`;
const RUNANYTIME_POW_CHALLENGE_URL = `${RUNANYTIME_ORIGIN}/api/user/pow/challenge?action=checkin`;
const RUNANYTIME_POW_MAX_DIFFICULTY = 64;

export function runAnyTimeLeadingZeroBits(digestBytes: Uint8Array, bits: number): boolean {
  const fullBytes = Math.floor(bits / 8);
  const remainingBits = bits % 8;
  for (let i = 0; i < fullBytes; i++) {
    if (digestBytes[i] !== 0) return false;
  }
  if (remainingBits === 0) return true;
  const mask = (0xff << (8 - remainingBits)) & 0xff;
  return (digestBytes[fullBytes] & mask) === 0;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function solveRunAnyTimePow(prefix: string, difficulty: number): string {
  if (prefix.trim() === '') {
    throw new Error('PoW challenge 缺少 prefix');
  }
  if (difficulty < 0 || difficulty > RUNANYTIME_POW_MAX_DIFFICULTY) {
    throw new Error(`PoW 难度无效: ${difficulty}`);
  }
  for (let nonce = 0; nonce <= 0xffffffff; nonce++) {
    const text = nonce.toString(16).padStart(8, '0');
    const hexDigest = am.crypto.hash({
      algorithm: 'sha256',
      data: prefix + text,
      outputEncoding: 'hex',
    }).digest;
    if (runAnyTimeLeadingZeroBits(hexToBytes(hexDigest), difficulty)) {
      return text;
    }
  }
  throw new Error('PoW 未在可用 nonce 范围内找到解');
}

function isRunAnyTimeURL(raw: string): boolean {
  return pageHost(raw) === 'runanytime.hxi.me';
}
function isRunAnyTimePersonalPage(raw: string): boolean {
  return isRunAnyTimeURL(raw) && pagePath(raw).startsWith(pagePath(RUNANYTIME_PERSONAL_URL));
}
function isRunAnyTimeLoginPage(raw: string): boolean {
  return isRunAnyTimeURL(raw) && pagePath(raw).startsWith(pagePath(RUNANYTIME_LOGIN_URL));
}
function isRunAnyTimeAuthenticatedPage(raw: string): boolean {
  return isRunAnyTimeURL(raw) && pagePath(raw).startsWith('/console');
}
function isRunAnyTimeOAuthCallbackPage(raw: string): boolean {
  if (!isRunAnyTimeURL(raw)) return false;
  try {
    const parsed = new URL(raw.trim());
    if (!parsed.pathname.startsWith('/oauth/linuxdo')) return false;
    return (
      String(parsed.searchParams.get('code') ?? '').trim() !== '' &&
      String(parsed.searchParams.get('state') ?? '').trim() !== ''
    );
  } catch {
    return false;
  }
}
function isRunAnyTimeOAuthFollowPage(raw: string): boolean {
  return isRunAnyTimeAuthenticatedPage(raw) || isRunAnyTimeOAuthCallbackPage(raw);
}

export function runAnyTimeCheckIn(req: ExecuteNodeRequest): NodeOutcome {
  if (runAnyTimeLoginMethod(taskModuleConfig(req)) === RUNANYTIME_LOGIN_DISABLED) {
    return outcomeComplete();
  }
  const resources = RuntimeResourceStore.load();
  const node = resources.data.node;
  if (!node) {
    return failedOutcome('browser control node is not initialized');
  }

  const waitPersonalOrLogin = () =>
    waitBrowserStateTransition(node, (st) => {
      if (
        browserStateReadyForInteraction(st) &&
        (stateOnPage(st, isRunAnyTimePersonalPage) || stateOnPage(st, isRunAnyTimeLoginPage))
      ) {
        return 'reached';
      }
      if (siteNavigationFailed(st, isRunAnyTimeURL)) {
        return 'reached';
      }
      return 'pending';
    }).observation;

  const loginFromLoginPage = () => {
    browserNodeOpenURLNoWait(node, RUNANYTIME_LOGIN_URL);
    let st = waitPersonalOrLogin();
    if (stateOnPage(st, isRunAnyTimeLoginPage)) {
      runtimeLog('info', '识别到随时跑路公益未登录，开始使用 LinuxDo 登录。');
      authorizeLinuxDoOAuth(req, node, {
        nodeId: req.nodeId,
        targetName: '随时跑路公益',
        openAuthorization: () => {
          const cur = browserNodeState(node);
          if (stateOnPage(cur, isLinuxDoURL) || stateOnPage(cur, isRunAnyTimeOAuthFollowPage)) {
            return;
          }
          if (!stateOnPage(cur, isRunAnyTimeLoginPage)) {
            throw siteEntryFailure('随时跑路公益 LinuxDo 授权时', '登录页', isRunAnyTimeURL, cur);
          }
          clickAndFollowBrowserTransition(
            node,
            RUNANYTIME_ACTION_SELECTOR,
            RUNANYTIME_LINUXDO_OAUTH_PATTERN,
            '随时跑路公益 LinuxDo OAuth 按钮',
            isRunAnyTimeLoginPage,
            (rawURL) => isLinuxDoURL(rawURL) || isRunAnyTimeOAuthFollowPage(rawURL),
          );
        },
        authenticated: (s) => stateOnPage(s, isRunAnyTimeAuthenticatedPage),
        stalled: (s, elapsed) => stateOnPage(s, isRunAnyTimeLoginPage) && elapsed > 5000,
        stalledMessage: 'LinuxDo OAuth 未完成，随时跑路公益仍停留在登录页',
      });
    } else if (!stateOnPage(st, isRunAnyTimePersonalPage)) {
      throw siteEntryFailure('随时跑路公益登录页刷新后', '登录页', isRunAnyTimeURL, st);
    }
    browserNodeOpenURLNoWait(node, RUNANYTIME_PERSONAL_URL);
    st = waitPersonalOrLogin();
    if (stateOnPage(st, isRunAnyTimeLoginPage)) {
      throw new Error('随时跑路公益重新登录后仍停留在登录页');
    }
    if (!stateOnPage(st, isRunAnyTimePersonalPage)) {
      throw siteEntryFailure('随时跑路公益重新登录后', '个人中心', isRunAnyTimeURL, st);
    }
  };

  const apiReq = <T>(
    accessToken: string,
    userID: number,
    method: string,
    endpoint: string,
    input?: unknown,
  ): T => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (accessToken.trim() !== '') headers.Authorization = `Bearer ${accessToken.trim()}`;
    if (userID > 0) headers['New-Api-User'] = String(userID);
    const body = input !== undefined && input !== null ? JSON.stringify(input) : '';
    if (body !== '') headers['Content-Type'] = 'application/json';
    const result = am.browser.fetchJSON({
      node,
      request: {
        url: endpoint,
        method,
        headers,
        body,
        authStorageOrigin: RUNANYTIME_ORIGIN,
        requireSameOrigin: true,
        timeoutMs: 30_000,
      },
    }) as { statusCode?: number; status?: number; text?: string; body?: Record<string, unknown> };
    const statusCode = Number(result?.statusCode ?? result?.status ?? 0);
    if (statusCode < 200 || statusCode >= 300) {
      let msg = String(result?.text ?? '').trim();
      if (!msg && result?.body) {
        msg = String(result.body.message ?? '').trim() || JSON.stringify(result.body);
      }
      throw new NewAPIError(statusCode, msg || '上游未返回有效响应');
    }
    const rawText =
      String(result?.text ?? '').trim() ||
      (result?.body ? JSON.stringify(result.body) : '');
    const parsed = JSON.parse(rawText) as { success?: boolean; message?: string; data?: T };
    if (!parsed.success) {
      throw new NewAPIError(statusCode, String(parsed.message ?? '').trim() || '上游返回失败');
    }
    return parsed.data as T;
  };

  const runSessionCheckIn = (): { checkedIn: boolean; balance: string } => {
    const auth = apiReq<{ access_token?: string; user?: { id?: number } }>(
      '',
      0,
      'POST',
      RUNANYTIME_AUTH_REFRESH_ENDPOINT,
    );
    const token = String(auth?.access_token ?? '').trim();
    const uid = Number(auth?.user?.id ?? 0);
    if (!token || uid <= 0) {
      throw new Error('登录态刷新响应缺少 access token 或用户 ID');
    }
    const now = runtimeNow();
    const ym = yearMonthString(now.unixMs, now.offsetMinutes);
    const status = apiReq<NewAPICheckInStatus>(
      token,
      uid,
      'GET',
      `${RUNANYTIME_CHECKIN_ENDPOINT}?month=${encodeURIComponent(ym)}`,
    );
    if (!status.enabled) {
      throw new Error('签到功能未启用');
    }
    const checkedIn = Boolean(status.stats?.checked_in_today);
    if (!checkedIn) {
      const siteStatus = apiReq<{ pow_enabled?: boolean }>(
        '',
        0,
        'GET',
        RUNANYTIME_STATUS_ENDPOINT,
      );
      let endpoint = RUNANYTIME_CHECKIN_ENDPOINT;
      if (siteStatus.pow_enabled) {
        const ch = apiReq<{ challenge_id: string; prefix: string; difficulty: number }>(
          token,
          uid,
          'GET',
          RUNANYTIME_POW_CHALLENGE_URL,
        );
        const nonce = solveRunAnyTimePow(ch.prefix, ch.difficulty);
        const qp = new URLSearchParams({
          pow_challenge: ch.challenge_id,
          pow_nonce: nonce,
        });
        endpoint = `${RUNANYTIME_CHECKIN_ENDPOINT}?${qp.toString()}`;
      }
      apiReq(token, uid, 'POST', endpoint);
    }
    const self = apiReq<NewAPIUserSelf>(token, uid, 'GET', RUNANYTIME_SELF_ENDPOINT);
    return { checkedIn, balance: quotaCurrency(self.quota, NEW_API_DEFAULT_QUOTA_PER_UNIT) };
  };

  try {
    runtimeLog('info', '打开随时跑路公益个人中心。');
    browserNodeOpenURLNoWait(node, RUNANYTIME_PERSONAL_URL);
    const entry = waitPersonalOrLogin();
    if (!stateOnPage(entry, isRunAnyTimePersonalPage)) {
      if (!stateOnPage(entry, isRunAnyTimeLoginPage)) {
        throw siteEntryFailure('随时跑路公益', '个人中心', isRunAnyTimeURL, entry);
      }
      loginFromLoginPage();
    }
    let res;
    try {
      res = runSessionCheckIn();
    } catch (err) {
      if (!isNewAPIUnauthorized(err)) throw err;
      runtimeLog('info', '随时跑路公益登录态已失效，开始重新登录一次。');
      loginFromLoginPage();
      res = runSessionCheckIn();
    }
    runtimeLog(
      'info',
      res.checkedIn ? `当天已签到,余额:${res.balance}` : `签到成功,当前余额:${res.balance}`,
    );
    return outcomeComplete();
  } catch (err) {
    return checkInErrorOutcome(req, err);
  }
}

// --- 6. AgentRouter ---

const AGENTROUTER_CONSOLE_URL = 'https://agentrouter.org/console';
const AGENTROUTER_LOGIN_URL = 'https://agentrouter.org/login';
const AGENTROUTER_API_SITE: NewAPISite = {
  name: 'AgentRouter',
  loginEndpoint: 'https://agentrouter.org/api/user/login?turnstile=',
  statusEndpoint: 'https://agentrouter.org/api/status',
  selfEndpoint: 'https://agentrouter.org/api/user/self',
};
const AGENTROUTER_ACTION_SELECTOR = 'button, a, [role="button"], input[type="button"], input[type="submit"]';
const AGENTROUTER_PASSWORD_SWITCH_PATTERN =
  '(?i)^(使用\\s*邮箱或用户名\\s*登录|sign\\s+in\\s+with\\s+email\\s+or\\s+username)$';
const AGENTROUTER_SUBMIT_SELECTOR = 'form button[type="submit"], form input[type="submit"]';
const AGENTROUTER_USERNAME_SELECTORS = ['input#username[name="username"]'];
const AGENTROUTER_PASSWORD_SELECTORS = ['input#password[name="password"][type="password"]'];

function isAgentRouterURL(raw: string): boolean {
  const host = pageHost(raw);
  return host === 'agentrouter.org' || host === 'www.agentrouter.org';
}
function isAgentRouterConsolePage(raw: string): boolean {
  return isAgentRouterURL(raw) && pagePath(raw).startsWith(pagePath(AGENTROUTER_CONSOLE_URL));
}
function isAgentRouterLoginPage(raw: string): boolean {
  return isAgentRouterURL(raw) && pagePath(raw).startsWith(pagePath(AGENTROUTER_LOGIN_URL));
}

export function agentRouterCheckIn(req: ExecuteNodeRequest): NodeOutcome {
  const mod = taskModuleConfig(req);
  if (agentRouterLoginMethod(mod) === AGENTROUTER_LOGIN_DISABLED) {
    return outcomeComplete();
  }
  const resources = RuntimeResourceStore.load();
  const node = resources.data.node;
  if (!node) {
    return failedOutcome('browser control node is not initialized');
  }
  try {
    const { username, password } = checkInPasswordCredentials(
      mod,
      true,
      'AgentRouter',
      MODULE_SETTING_AGENTROUTER_USERNAME,
      MODULE_SETTING_AGENTROUTER_PASSWORD,
    );

    if (agentRouterLoginMethod(mod) === AGENTROUTER_LOGIN_PASSWORD) {
      runtimeLog('info', '通过 API 登录 AgentRouter。');
      let apiLoginOk = false;
      let userID = '';
      try {
        const login = newAPIPasswordLogin(node, AGENTROUTER_API_SITE, username, password);
        if (login.id > 0) userID = String(login.id);
        apiLoginOk = true;
      } catch (err) {
        if (!isNewAPIChallenge(err) && !isNewAPIUnauthorized(err)) {
          throw new Error(
            `AgentRouter API 登录失败: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        runtimeLog('info', 'AgentRouter API 登录需要浏览器认证，切换到浏览器流程。');
      }
      if (apiLoginOk) {
        runtimeLog('info', 'AgentRouter API 登录成功，正在通过 API 获取余额。');
        try {
          const balance = newAPIBalanceForUser(
            node,
            AGENTROUTER_API_SITE.statusEndpoint!,
            AGENTROUTER_API_SITE.selfEndpoint,
            userID,
          );
          runtimeLog('info', `AgentRouter 公益签到成功，余额:${balance}`);
          return outcomeComplete();
        } catch (err) {
          if (!isNewAPIChallenge(err) && !isNewAPIUnauthorized(err)) {
            throw new Error(
              `AgentRouter API 读取余额失败: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
          runtimeLog('info', 'AgentRouter API 读取余额需要浏览器认证，切换到浏览器流程。');
        }
      }
    }

    runtimeLog('info', '清理 AgentRouter 登录 Cookie。');
    browserNodeClearCookies(node, AGENTROUTER_LOGIN_URL);
    runtimeLog('info', '打开 AgentRouter 登录页。');
    browserNodeOpenURLNoWait(node, AGENTROUTER_LOGIN_URL);

    const entryState = waitBrowserStateTransition(node, (st) => {
      if (
        browserStateReadyForInteraction(st) &&
        (stateOnPage(st, isAgentRouterConsolePage) || stateOnPage(st, isAgentRouterLoginPage))
      ) {
        return 'reached';
      }
      if (siteNavigationFailed(st, isAgentRouterURL)) return 'reached';
      return 'pending';
    }).observation;

    if (!stateOnPage(entryState, isAgentRouterLoginPage)) {
      throw siteEntryFailure('AgentRouter ', '登录页', isAgentRouterURL, entryState);
    }

    runtimeLog('info', '开始使用 AgentRouter 账号密码登录。');
    const currentPanel = (): 'unknown' | 'password' | 'oauth' => {
      const u = browserNodeQueryElements(node, {
        selectors: AGENTROUTER_USERNAME_SELECTORS,
        visibleOnly: true,
        enabledOnly: true,
        max: 1,
      });
      if (u.elements.length > 0) {
        const p = browserNodeQueryElements(node, {
          selectors: AGENTROUTER_PASSWORD_SELECTORS,
          visibleOnly: true,
          enabledOnly: true,
          max: 1,
        });
        if (p.elements.length > 0) return 'password';
      }
      const sw = browserNodeQueryElements(node, {
        selectors: [AGENTROUTER_ACTION_SELECTOR],
        pattern: AGENTROUTER_PASSWORD_SWITCH_PATTERN,
        visibleOnly: true,
        enabledOnly: true,
        max: 1,
      });
      return sw.elements.length > 0 ? 'oauth' : 'unknown';
    };
    const panelTr = runBrowserTransition<'unknown' | 'password' | 'oauth'>(
      {},
      () => {
        const p = currentPanel();
        if (p === 'unknown' || p === 'password') return;
        browserNodeClick(node, {
          selector: AGENTROUTER_ACTION_SELECTOR,
          pattern: AGENTROUTER_PASSWORD_SWITCH_PATTERN,
          method: BROWSER_CLICK_DOM,
        });
      },
      () => currentPanel(),
      (p) => (p === 'password' ? 'reached' : p === 'oauth' ? 'retry_action' : 'pending'),
    );
    if (!panelTr.matched) {
      throw new Error('AgentRouter 登录页未显示账号密码登录表单');
    }

    browserNodeFillFirst(node, AGENTROUTER_USERNAME_SELECTORS, username);
    browserNodeFillFirst(node, AGENTROUTER_PASSWORD_SELECTORS, password);
    browserNodeClick(node, { selector: AGENTROUTER_SUBMIT_SELECTOR, method: BROWSER_CLICK_DOM });

    const finTr = waitBrowserStateTransition(node, (st) =>
      stateOnPage(st, isAgentRouterURL) && !stateOnPage(st, isAgentRouterLoginPage)
        ? 'reached'
        : 'pending',
    );
    if (!finTr.matched) {
      throw new Error('AgentRouter账号密码登录后仍未跳转');
    }

    runtimeLog('info', 'AgentRouter 登录成功，正在通过 API 获取余额。');
    const balance = newAPIBalanceFromSession(
      node,
      AGENTROUTER_API_SITE.statusEndpoint!,
      AGENTROUTER_API_SITE.selfEndpoint,
    );
    runtimeLog('info', `AgentRouter 公益签到成功，余额:${balance}`);
    return outcomeComplete();
  } catch (err) {
    return checkInErrorOutcome(req, err);
  }
}

// --- 7. ChatFlows ---

const CHATFLOWS_BASE_URL = 'https://ai.chatflowsai.com';
const CHATFLOWS_CHECKIN_URL = `${CHATFLOWS_BASE_URL}/checkin/`;
const CHATFLOWS_LOGIN_URL = `${CHATFLOWS_BASE_URL}/login`;
const CHATFLOWS_STATE_TIMEOUT_MS = 60_000;
const CHATFLOWS_POLL_INTERVAL_MS = 500;
const CHATFLOWS_DASHBOARD_READY_EL = 'main .card';
const CHATFLOWS_AUTH_STORAGE_KEYS = [
  'auth_token',
  'refresh_token',
  'auth_user',
  'token_expires_at',
] as const;

export class ChatFlowsInvalidStateError extends Error {}

export interface ChatFlowsCheckInState {
  balance: string;
  badge: string;
  message: string;
  checkedIn: boolean;
}

export type ChatFlowsLoginLanding = 'pending' | 'login_form' | 'session_refreshed';

function isChatflowsURL(raw: string): boolean {
  return pageHost(raw) === 'ai.chatflowsai.com';
}
function isChatflowsLoginPage(raw: string): boolean {
  return isChatflowsURL(raw) && pagePath(raw).replace(/\/+$/, '') === '/login';
}
function isChatflowsRegisterPage(raw: string): boolean {
  return isChatflowsURL(raw) && pagePath(raw).replace(/\/+$/, '') === '/register';
}
function isChatflowsDashboardPage(raw: string): boolean {
  if (!isChatflowsURL(raw)) return false;
  const p = pagePath(raw).replace(/\/+$/, '');
  return p === '/dashboard' || p === '/admin/dashboard';
}
function isChatflowsCheckInPage(raw: string): boolean {
  if (!isChatflowsURL(raw)) return false;
  const p = pagePath(raw).replace(/\/+$/, '');
  return p === '/checkin' || p === '/checkin/index.html';
}
function isChatflowsPostLoginPage(raw: string): boolean {
  return isChatflowsURL(raw) && !isChatflowsLoginPage(raw) && !isChatflowsRegisterPage(raw);
}

export function isChatflowsAuthExpiredMessage(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) return false;
  return /未登录|登录已过期|登录已失效|登录失效|请先登录|会话已过期|unauthorized/i.test(trimmed);
}

export function chatflowsBadgeState(badge: string): {
  checkedIn: boolean;
  canCheckIn: boolean;
  known: boolean;
} {
  const trimmed = badge.trim();
  if (trimmed === '本轮已签到' || trimmed === '已签到') {
    return { checkedIn: true, canCheckIn: false, known: true };
  }
  if (trimmed === '可签到') {
    return { checkedIn: false, canCheckIn: true, known: true };
  }
  return { checkedIn: false, canCheckIn: false, known: false };
}

export function parseChatflowsCheckInSnapshot(snapshot: BrowserElementSnapshot): {
  state: ChatFlowsCheckInState;
  ready: boolean;
} {
  if (!isChatflowsCheckInPage(snapshot.url)) {
    throw new Error(`当前页面:${snapshot.url}`);
  }
  const elements: Record<string, (typeof snapshot.elements)[number]> = {};
  for (const el of snapshot.elements) {
    if (el.id) elements[el.id] = el;
  }
  const badgeEl = elements.statusBadge;
  const btnEl = elements.btn;
  if (!badgeEl || !btnEl) {
    throw new Error('ChatFlows 签到页元素未就绪');
  }
  const state: ChatFlowsCheckInState = {
    balance: String(elements.balance?.text ?? '').trim(),
    badge: String(badgeEl.text ?? '').trim(),
    message: String(elements.msg?.text ?? '').trim(),
    checkedIn: false,
  };
  if (state.badge === '' || state.badge === '加载中') {
    return { state, ready: false };
  }
  const bs = chatflowsBadgeState(state.badge);
  if (!bs.known) {
    throw new ChatFlowsInvalidStateError(`ChatFlows 签到状态异常: 未知状态 ${JSON.stringify(state.badge)}`);
  }
  if (bs.canCheckIn && !btnEl.enabled) {
    return { state, ready: false };
  }
  if (bs.checkedIn && btnEl.enabled) {
    throw new ChatFlowsInvalidStateError('ChatFlows 签到状态异常: 状态为已签到但签到按钮仍可用');
  }
  state.checkedIn = bs.checkedIn;
  return { state, ready: true };
}

export function hasChatflowsLoginForm(snapshot: BrowserElementSnapshot): boolean {
  if (!isChatflowsLoginPage(snapshot.url)) return false;
  let hasEmail = false;
  let hasPassword = false;
  let hasSubmit = false;
  for (const el of snapshot.elements) {
    if (el.id === 'email' && el.enabled) hasEmail = true;
    else if (el.id === 'password' && el.enabled) hasPassword = true;
    else if (
      String(el.tagName ?? el.tag ?? '').toLowerCase() === 'button' &&
      String(el.type ?? '').toLowerCase() === 'submit'
    ) {
      hasSubmit = true;
    }
  }
  return hasEmail && hasPassword && hasSubmit;
}

export function hasChatflowsDashboardContent(snapshot: BrowserElementSnapshot): boolean {
  return isChatflowsDashboardPage(snapshot.url) && snapshot.elements.length > 0;
}

export function classifyChatflowsLoginLanding(
  state: BrowserState,
  loginFormReady: () => boolean,
  dashboardReady: () => boolean,
  allowSessionRefresh: boolean,
): ChatFlowsLoginLanding {
  if (siteNavigationFailed(state, isChatflowsURL)) {
    throw siteEntryFailure('ChatFlows ', '登录页', isChatflowsURL, state);
  }
  if (state.pendingUrl.trim() !== '' || !browserStateReadyForInteraction(state)) {
    return 'pending';
  }
  if (stateOnPage(state, isChatflowsLoginPage) && loginFormReady()) {
    return 'login_form';
  }
  if (allowSessionRefresh && stateOnPage(state, isChatflowsDashboardPage) && dashboardReady()) {
    return 'session_refreshed';
  }
  return 'pending';
}

function chatflowsCredentials(values: Record<string, unknown>): {
  username: string;
  password: string;
} {
  const username = moduleString(values, MODULE_SETTING_CHATFLOWS_USERNAME);
  const password = moduleString(values, MODULE_SETTING_CHATFLOWS_PASSWORD);
  if (!username || !password) {
    throw new Error('ChatFlows 签到需要填写账号和密码');
  }
  return { username, password };
}

export function chatflowsInitialize(req: ExecuteNodeRequest): NodeOutcome {
  try {
    chatflowsCredentials(taskModuleConfig(req));
  } catch (err) {
    return failedOutcome(err);
  }
  return initializeBrowserRuntime(req);
}

export function chatflowsCheckIn(req: ExecuteNodeRequest): NodeOutcome {
  let creds;
  try {
    creds = chatflowsCredentials(taskModuleConfig(req));
  } catch (err) {
    return failedOutcome(err);
  }
  const resources = RuntimeResourceStore.load();
  const node = resources.data.node;
  if (!node) {
    return failedOutcome('browser control node is not initialized');
  }

  const readState = () =>
    parseChatflowsCheckInSnapshot(
      browserNodeQueryElements(node, {
        selectors: ['#balance', '#statusBadge', '#btn', '#msg'],
        visibleOnly: true,
        max: 10,
      }),
    );

  const loginFormReady = () =>
    hasChatflowsLoginForm(
      browserNodeQueryElements(node, {
        selectors: ['input#email', 'input#password', 'button[type=submit]'],
        visibleOnly: true,
        max: 10,
      }),
    );

  const dashboardReady = () =>
    hasChatflowsDashboardContent(
      browserNodeQueryElements(node, {
        selectors: [CHATFLOWS_DASHBOARD_READY_EL],
        visibleOnly: true,
        max: 5,
      }),
    );

  const waitCheckInState = (
    allowSessionRefresh: boolean,
    waitForPostClick = false,
  ):
    | { kind: 'ready'; state: ChatFlowsCheckInState }
    | { kind: 'login_required' }
    | { kind: 'session_refreshed' } => {
    const deadline = runtimeNow().unixMs + CHATFLOWS_STATE_TIMEOUT_MS;
    let lastErr: Error | null = null;
    while (true) {
      try {
        const state = browserNodeState(node);
        if (siteNavigationFailed(state, isChatflowsURL)) {
          throw siteEntryFailure('ChatFlows ', '签到页', isChatflowsURL, state);
        }
        if (state.pendingUrl.trim() === '' && browserStateReadyForInteraction(state)) {
          if (stateOnPage(state, isChatflowsLoginPage)) {
            if (!allowSessionRefresh || loginFormReady()) {
              return { kind: 'login_required' };
            }
            lastErr = new Error('ChatFlows 登录页未就绪');
          } else if (allowSessionRefresh && stateOnPage(state, isChatflowsDashboardPage)) {
            if (dashboardReady()) {
              return { kind: 'session_refreshed' };
            }
            lastErr = new Error(`ChatFlows 会话刷新中，当前页面:${state.url}`);
          } else if (stateOnPage(state, isChatflowsCheckInPage)) {
            try {
              const res = readState();
              if (isChatflowsAuthExpiredMessage(res.state.message)) {
                return { kind: 'login_required' };
              }
              if (res.ready) {
                if (waitForPostClick && !res.state.checkedIn && res.state.message === '') {
                  lastErr = new Error('等待 ChatFlows 签到结果响应');
                } else {
                  return { kind: 'ready', state: res.state };
                }
              }
            } catch (err) {
              if (err instanceof ChatFlowsInvalidStateError) throw err;
              lastErr = err instanceof Error ? err : new Error(String(err));
            }
          } else {
            lastErr = new Error(`当前页面:${state.url}`);
          }
        }
      } catch (err) {
        if (err instanceof ChatFlowsInvalidStateError || (err instanceof Error && err.message.includes('ChatFlows '))) {
          throw err;
        }
        lastErr = err instanceof Error ? err : new Error(String(err));
      }
      if (runtimeNow().unixMs >= deadline) {
        throw new Error(
          lastErr ? `等待 ChatFlows 签到状态超时: ${lastErr.message}` : '等待 ChatFlows 签到状态超时',
        );
      }
      runtimeSleep(CHATFLOWS_POLL_INTERVAL_MS);
    }
  };

  const clearChatflowsAuthStorage = (): void => {
    for (const key of CHATFLOWS_AUTH_STORAGE_KEYS) {
      browserNodeRemoveLocalStorage(node, CHATFLOWS_BASE_URL, key);
    }
  };

  const performLoginAndOpenCheckIn = (
    allowSessionRefresh: boolean,
  ): {
    refreshed: boolean;
    outcome:
      | { kind: 'ready'; state: ChatFlowsCheckInState }
      | { kind: 'login_required' }
      | { kind: 'session_refreshed' };
  } => {
    const observeLanding = () => {
      const st = browserNodeState(node);
      return {
        state: st,
        landing: classifyChatflowsLoginLanding(st, loginFormReady, dashboardReady, allowSessionRefresh),
      };
    };

    let landing: ChatFlowsLoginLanding = 'pending';
    if (!allowSessionRefresh) {
      clearChatflowsAuthStorage();
    } else {
      landing = observeLanding().landing;
    }

    if (landing === 'pending') {
      browserNodeOpenURLNoWait(node, CHATFLOWS_LOGIN_URL);
      const loginTr = runBrowserTransition<{ state: BrowserState; landing: ChatFlowsLoginLanding }>(
        {},
        null,
        observeLanding,
        (obs) => (obs.landing !== 'pending' ? 'reached' : 'pending'),
      );
      if (!loginTr.matched) {
        throw siteEntryFailure('ChatFlows ', '登录页', isChatflowsURL, loginTr.observation.state);
      }
      landing = loginTr.observation.landing;
    }

    if (landing === 'session_refreshed') {
      runtimeLog('info', '识别到 ChatFlows 会话已刷新，重新打开每日签到页。');
      browserNodeOpenURLNoWait(node, CHATFLOWS_CHECKIN_URL);
      return { refreshed: true, outcome: waitCheckInState(false) };
    }

    runtimeLog('info', '开始使用 ChatFlows 账号密码登录。');
    browserNodeFill(node, 'input#email', creds.username);
    browserNodeFill(node, 'input#password', creds.password);
    browserNodeClick(node, { selector: 'button[type=submit]', method: BROWSER_CLICK_NATIVE });
    const postTr = waitBrowserStateTransition(node, (st) => {
      if (siteNavigationFailed(st, isChatflowsURL)) {
        throw siteEntryFailure('ChatFlows 登录后', '站内页面', isChatflowsURL, st);
      }
      if (st.pendingUrl.trim() !== '' || !browserStateReadyForInteraction(st)) return 'pending';
      return stateOnPage(st, isChatflowsPostLoginPage) ? 'reached' : 'pending';
    });
    if (!postTr.matched) {
      throw new Error(`ChatFlows 登录未完成，当前页面:${postTr.observation.url}`);
    }
    runtimeLog('info', 'ChatFlows 登录完成，打开每日签到页。');
    browserNodeOpenURLNoWait(node, CHATFLOWS_CHECKIN_URL);
    return { refreshed: false, outcome: waitCheckInState(false) };
  };

  try {
    runtimeLog('info', '打开 ChatFlows 每日签到页。');
    browserNodeOpenURLNoWait(node, CHATFLOWS_CHECKIN_URL);

    let sessionRefreshed = false;
    let loggedInThisRun = false;

    const recoverAuth = (
      reason: string,
      reloginErrorMessage: string,
    ):
      | { kind: 'ready'; state: ChatFlowsCheckInState }
      | { kind: 'login_required' }
      | { kind: 'session_refreshed' } => {
      runtimeLog('info', reason);
      if (!sessionRefreshed) {
        const first = performLoginAndOpenCheckIn(true);
        if (first.refreshed) {
          sessionRefreshed = true;
          if (first.outcome.kind !== 'login_required') {
            return first.outcome;
          }
          runtimeLog('info', 'ChatFlows 会话刷新后仍未登录，清理失效凭证并重新登录。');
        } else {
          loggedInThisRun = true;
          if (first.outcome.kind === 'login_required') {
            throw new Error(reloginErrorMessage);
          }
          return first.outcome;
        }
      }
      loggedInThisRun = true;
      const second = performLoginAndOpenCheckIn(false);
      if (second.outcome.kind === 'login_required') {
        throw new Error(reloginErrorMessage);
      }
      return second.outcome;
    };

    let outcome = waitCheckInState(true);
    if (outcome.kind === 'session_refreshed') {
      sessionRefreshed = true;
      runtimeLog('info', '识别到 ChatFlows 会话已刷新，重新打开每日签到页。');
      browserNodeOpenURLNoWait(node, CHATFLOWS_CHECKIN_URL);
      outcome = waitCheckInState(false);
    }
    if (outcome.kind === 'login_required') {
      outcome = recoverAuth('识别到 ChatFlows 未登录，检查会话并登录。', 'ChatFlows 登录后仍停留在登录页');
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      if (outcome.kind !== 'ready') {
        throw new Error('ChatFlows 签到状态未就绪');
      }
      if (outcome.state.checkedIn) {
        runtimeLog('info', `ChatFlows 今日已签到，余额:${outcome.state.balance}。`);
        return outcomeComplete();
      }

      runtimeLog('info', 'ChatFlows 今日未签到，点击签到。');
      try {
        browserNodeClick(node, { selector: '#btn', method: BROWSER_CLICK_NATIVE });
      } catch (err) {
        try {
          const cur = readState();
          if (cur.ready && cur.state.checkedIn) {
            runtimeLog('info', `ChatFlows 今日已签到，余额:${cur.state.balance}。`);
            return outcomeComplete();
          }
        } catch {
          // ignore and throw original click failure
        }
        throw new Error(`点击 ChatFlows 签到失败: ${err instanceof Error ? err.message : String(err)}`);
      }

      const after = waitCheckInState(false, true);
      if (after.kind === 'login_required') {
        if (!loggedInThisRun) {
          outcome = recoverAuth(
            '识别到 ChatFlows 登录态已过期，刷新会话或重新登录后继续签到。',
            'ChatFlows 重新登录后仍停留在登录页',
          );
          continue;
        }
        throw new Error('ChatFlows 签到过程中登录态失效，回到了登录页');
      }
      if (after.kind !== 'ready') {
        throw new Error('ChatFlows 签到后状态异常');
      }
      if (!after.state.checkedIn) {
        const msgPart = after.state.message ? `，页面提示:${after.state.message}` : '';
        throw new Error(`ChatFlows 点击签到后状态仍为: ${after.state.badge}${msgPart}`);
      }
      runtimeLog('info', `ChatFlows 签到成功，余额:${after.state.balance}。`);
      return outcomeComplete();
    }
    throw new Error('ChatFlows 签到未完成');
  } catch (err) {
    return failedOutcome(err);
  }
}

export function chatflowsComplete(req: ExecuteNodeRequest): NodeOutcome {
  return publicWelfareComplete(req);
}
