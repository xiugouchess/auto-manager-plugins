import { browserSolveHcaptcha, runtimeLog, runtimeNow } from '@am/compat';
import {
  LINUXDO_LOGIN_DISABLED,
  LINUXDO_LOGIN_MANUAL,
  LINUXDO_LOGIN_PASSWORD,
  MODULE_SETTING_LINUXDO_LOGIN_METHOD,
  MODULE_SETTING_LINUXDO_PASSWORD,
  MODULE_SETTING_LINUXDO_USERNAME,
} from '../contract.ts';
import { moduleString } from '../config.ts';
import {
  type ControlNodeRef,
  type ExecuteNodeRequest,
} from '../runtime.ts';
import {
  BROWSER_CLICK_DOM,
  browserNodeClick,
  browserNodeLocateElement,
  browserNodeOpenURL,
  browserNodeQueryElements,
  browserNodeState,
  type BrowserState,
  browserStateReadyForInteraction,
  DEFAULT_TURNSTILE_CLICK_METHOD,
  fillCheckedCredentials,
  getHcaptchaTokenState,
  pageHost,
  runBrowserTransition,
  solveTurnstileChallenge,
  stateOnPage,
  turnstileResultOutcome,
  waitManualLoginOrFailForNode,
} from './browser_helpers.ts';

const LINUXDO_AUTHORIZATION_SELECTOR = 'button, a, [role="button"], input[type="submit"]';
const LINUXDO_AUTHORIZATION_PATTERN =
  '(?i)(允许|授权|authorize|allow|continue|继续|点击继续|proceed)';
const LINUXDO_USERNAME_SELECTOR = '#login-account-name';
const LINUXDO_PASSWORD_SELECTOR = '#login-account-password';
const LINUXDO_LOGGED_OUT_SELECTOR =
  '#dialog-holder.dialog-container__logout-refresh[role="dialog"][aria-modal="true"]';

export class LinuxDoLoggedOutError extends Error {
  constructor() {
    super('LinuxDo 登录会话已失效（You were logged out.）');
    this.name = 'LinuxDoLoggedOutError';
  }
}

export interface LinuxDoOAuthFlow {
  nodeId?: string;
  targetName: string;
  openAuthorization: () => void;
  authenticated: (state: BrowserState) => boolean;
  stalled?: (state: BrowserState, elapsedMs: number) => boolean;
  stalledMessage?: string;
}

type LinuxDoOAuthPage =
  | 'unknown'
  | 'authenticated'
  | 'captcha'
  | 'login'
  | 'login_pending'
  | 'authorization';

interface LinuxDoOAuthObservation {
  state: BrowserState;
  page: LinuxDoOAuthPage;
  stalled: boolean;
}

export function isLinuxDoURL(raw: string): boolean {
  const host = pageHost(raw);
  return host === 'linux.do' || host.endsWith('.linux.do');
}

function isLinuxDoLoginURL(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.hostname.toLowerCase() === 'linux.do' && parsed.pathname.replace(/\/+$/, '') === '/login';
  } catch {
    return false;
  }
}

export function linuxDoLoginMethod(values: Record<string, unknown> | undefined): string {
  const v = moduleString(values, MODULE_SETTING_LINUXDO_LOGIN_METHOD).toLowerCase();
  if (v === LINUXDO_LOGIN_PASSWORD || v === LINUXDO_LOGIN_MANUAL || v === LINUXDO_LOGIN_DISABLED) {
    return v;
  }
  return LINUXDO_LOGIN_DISABLED;
}

export function linuxDoPasswordCredentials(values: Record<string, unknown> | undefined): {
  username: string;
  password: string;
} {
  if (linuxDoLoginMethod(values) !== LINUXDO_LOGIN_PASSWORD) {
    return { username: '', password: '' };
  }
  const username = moduleString(values, MODULE_SETTING_LINUXDO_USERNAME);
  const password = moduleString(values, MODULE_SETTING_LINUXDO_PASSWORD);
  if (!username || !password) {
    throw new Error('LinuxDo账号密码登录需要填写账号和密码');
  }
  return { username, password };
}

export function isLinuxDoCaptchaText(value: string): boolean {
  const text = value.toLowerCase();
  return (
    text.includes('hcaptcha') ||
    text.includes('h-captcha') ||
    text.includes('验证成功。正在等待 connect.linux.do 响应')
  );
}

function isLinuxDoCaptchaPage(node: ControlNodeRef, state: BrowserState): boolean {
  const tokenState = getHcaptchaTokenState(node);
  if (tokenState.token !== '' || tokenState.checked) {
    return false;
  }
  if (tokenState.present) {
    return true;
  }
  if (isLinuxDoCaptchaText(state.text)) {
    return true;
  }
  const snap = browserNodeQueryElements(node, {
    selectors: [
      '#h-captcha-field',
      '.h-captcha',
      '.captcha-container',
      'iframe[src*="hcaptcha"]',
      'iframe[title="hCaptcha challenge"]',
      'iframe[src*="frame=challenge"]',
      'textarea[name="h-captcha-response"]',
    ],
    visibleOnly: true,
    max: 1,
  });
  return snap.elements.length > 0;
}

function checkLinuxDoSessionError(node: ControlNodeRef, state: BrowserState): void {
  if (
    state.pendingUrl !== '' ||
    !browserStateReadyForInteraction(state) ||
    !stateOnPage(state, isLinuxDoURL)
  ) {
    return;
  }
  const snap = browserNodeQueryElements(node, {
    selector: LINUXDO_LOGGED_OUT_SELECTOR,
    visibleOnly: true,
    max: 1,
  });
  if (snap.elements.length > 0) {
    throw new LinuxDoLoggedOutError();
  }
}

function isLinuxDoLoginPage(node: ControlNodeRef): boolean {
  const snap = browserNodeQueryElements(node, {
    selector: `${LINUXDO_USERNAME_SELECTOR}, ${LINUXDO_PASSWORD_SELECTOR}`,
    visibleOnly: true,
    enabledOnly: true,
    max: 2,
  });
  if (snap.elements.length !== 2) {
    return false;
  }
  const userLoc = browserNodeLocateElement(node, {
    selector: LINUXDO_USERNAME_SELECTOR,
    requireClickable: true,
    timeoutMs: 1000,
  });
  if (!userLoc.found || !userLoc.clickable) {
    return false;
  }
  const btnLoc = browserNodeLocateElement(node, {
    selector: 'button, [role="button"], input[type="submit"]',
    pattern: '^(登录|登陆|Log in|Sign in)$',
    requireClickable: true,
    timeoutMs: 1000,
  });
  return btnLoc.found && Boolean(btnLoc.clickable);
}

function linuxDoLoginFormPresent(node: ControlNodeRef): boolean {
  const snap = browserNodeQueryElements(node, {
    selector: `${LINUXDO_USERNAME_SELECTOR}, ${LINUXDO_PASSWORD_SELECTOR}`,
    max: 1,
  });
  return snap.elements.length > 0;
}

function hasLinuxDoAuthorizationButton(node: ControlNodeRef): boolean {
  const snap = browserNodeQueryElements(node, {
    selector: LINUXDO_AUTHORIZATION_SELECTOR,
    pattern: LINUXDO_AUTHORIZATION_PATTERN,
    visibleOnly: true,
    enabledOnly: true,
    max: 1,
  });
  return snap.elements.length > 0;
}

export function classifyLinuxDoOAuth(
  node: ControlNodeRef,
  flow: LinuxDoOAuthFlow,
  startedAtMs: number,
  state: BrowserState,
): LinuxDoOAuthObservation {
  const current: LinuxDoOAuthObservation = { state, page: 'unknown', stalled: false };
  if (state.pendingUrl !== '' || !browserStateReadyForInteraction(state)) {
    return current;
  }
  if (flow.authenticated(state)) {
    current.page = 'authenticated';
    return current;
  }
  if (flow.stalled && flow.stalled(state, runtimeNow().unixMs - startedAtMs)) {
    current.stalled = true;
    return current;
  }
  if (!stateOnPage(state, isLinuxDoURL)) {
    return current;
  }
  checkLinuxDoSessionError(node, state);
  if (isLinuxDoCaptchaPage(node, state)) {
    current.page = 'captcha';
    return current;
  }
  if (isLinuxDoLoginPage(node)) {
    current.page = 'login';
    return current;
  }
  if (isLinuxDoLoginURL(state.url) && !linuxDoLoginFormPresent(node)) {
    current.page = 'login_pending';
    return current;
  }
  if (hasLinuxDoAuthorizationButton(node)) {
    current.page = 'authorization';
    return current;
  }
  return current;
}

function stalledError(flow: LinuxDoOAuthFlow, current: LinuxDoOAuthObservation): void {
  if (!current.stalled) return;
  const msg = String(flow.stalledMessage ?? '').trim();
  throw new Error(msg !== '' ? msg : 'LinuxDo OAuth 授权未完成');
}

function waitLinuxDoManualAction(
  req: ExecuteNodeRequest,
  node: ControlNodeRef,
  message: string,
): void {
  waitManualLoginOrFailForNode(req, message);
  checkLinuxDoSessionError(node, browserNodeState(node));
}

export function loginLinuxDo(req: ExecuteNodeRequest, node: ControlNodeRef): void {
  const mod = req.task?.config?.module as Record<string, unknown> | undefined;
  const method = linuxDoLoginMethod(mod);
  if (method === LINUXDO_LOGIN_DISABLED) {
    throw new Error('LinuxDo 登录方式为关闭');
  }
  if (method === LINUXDO_LOGIN_MANUAL) {
    waitLinuxDoManualAction(req, node, 'LinuxDo 需要手动登录');
    return;
  }
  if (method === LINUXDO_LOGIN_PASSWORD) {
    const { username, password } = linuxDoPasswordCredentials(mod);
    runtimeLog('info', '识别到 LinuxDo 未登录，开始使用 LinuxDo 账号密码登录。');
    fillCheckedCredentials(node, {
      siteLabel: 'LinuxDo',
      usernameSelector: LINUXDO_USERNAME_SELECTOR,
      passwordSelector: LINUXDO_PASSWORD_SELECTOR,
      username,
      password,
    });
    try {
      browserNodeClick(node, {
        selector: 'button, [role="button"], input[type="submit"]',
        pattern: '^(登录|登陆|Log in|Sign in)$',
        method: BROWSER_CLICK_DOM,
      });
    } catch (err) {
      throw new Error(`提交 LinuxDo 登录失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    return;
  }
  throw new Error(`不支持的 LinuxDo 登录方式:${method}`);
}

function solveLinuxDoTurnstileIfPresent(node: ControlNodeRef): boolean {
  const result = solveTurnstileChallenge(node, {
    mode: 'existing_page',
    allowNotPresent: true,
    clickMethod: DEFAULT_TURNSTILE_CLICK_METHOD,
  });
  const outcome = turnstileResultOutcome(result, true);
  if (outcome.passed) {
    runtimeLog('info', 'LinuxDo Turnstile 验证已通过。');
    return true;
  }
  return false;
}

export function authorizeLinuxDoOAuth(
  req: ExecuteNodeRequest,
  node: ControlNodeRef,
  flow: LinuxDoOAuthFlow,
): void {
  const targetName = flow.targetName.trim() || '目标站点';
  const mod = req.task?.config?.module as Record<string, unknown> | undefined;
  const loginMethod = linuxDoLoginMethod(mod);
  if (loginMethod === LINUXDO_LOGIN_DISABLED) {
    throw new Error(`${targetName} 需要 LinuxDo 授权，但 LinuxDo 登录方式为关闭`);
  }
  flow.openAuthorization();
  solveLinuxDoTurnstileIfPresent(node);

  const startedAtMs = runtimeNow().unixMs;
  let loginPageRefreshed = false;

  while (true) {
    const transition = runBrowserTransition<LinuxDoOAuthObservation>(
      {},
      null,
      () => classifyLinuxDoOAuth(node, flow, startedAtMs, browserNodeState(node)),
      (obs) => {
        stalledError(flow, obs);
        return obs.page !== 'unknown' && obs.page !== 'login_pending' ? 'reached' : 'pending';
      },
    );
    if (!transition.matched) {
      if (transition.observation.page === 'login_pending') {
        if (loginPageRefreshed) {
          throw new Error('LinuxDo 登录页刷新后仍未渲染登录框');
        }
        loginPageRefreshed = true;
        runtimeLog('info', 'LinuxDo 登录页未渲染登录框，刷新一次。');
        browserNodeOpenURL(node, transition.observation.state.url);
        solveLinuxDoTurnstileIfPresent(node);
        continue;
      }
      throw new Error('LinuxDo OAuth 登录后仍未跳转');
    }
    const current = transition.observation;
    switch (current.page) {
      case 'authenticated':
        return;
      case 'captcha': {
        try {
          const result = browserSolveHcaptcha(
            { pageMode: 'current_page', allowNotPresent: true },
            node,
          );
          const phase = String(result.phase ?? '');
          if (phase === 'passed' || phase === 'not_present' || phase === 'page_changed') {
            runtimeLog('info', `LinuxDo hCaptcha 状态：${phase}。`);
            break;
          }
          runtimeLog('warn', `LinuxDo hCaptcha 需要人工处理，当前状态：${phase || 'unknown'}。`);
        } catch (err) {
          runtimeLog(
            'warn',
            `LinuxDo hCaptcha 自动处理失败，转为人工处理：${err instanceof Error ? err.message : String(err)}`,
          );
        }
        waitLinuxDoManualAction(req, node, 'LinuxDo 出现人机验证，需要人工处理');
        break;
      }
      case 'login':
        loginLinuxDo(req, node);
        if (loginMethod === LINUXDO_LOGIN_PASSWORD) {
          solveLinuxDoTurnstileIfPresent(node);
          const postLoginTransition = runBrowserTransition<LinuxDoOAuthObservation>(
            {},
            null,
            () => classifyLinuxDoOAuth(node, flow, startedAtMs, browserNodeState(node)),
            (obs) => {
              stalledError(flow, obs);
              return obs.page !== 'unknown' && obs.page !== 'login' && obs.page !== 'login_pending'
                ? 'reached'
                : 'pending';
            },
          );
          if (!postLoginTransition.matched) {
            throw new Error(
              postLoginTransition.observation.page === 'login'
                ? 'LinuxDo 账号密码登录提交后仍停留在登录页'
                : 'LinuxDo OAuth 登录后仍未跳转',
            );
          }
        }
        break;
      case 'authorization': {
        const authTransition = runBrowserTransition<LinuxDoOAuthObservation>(
          {},
          () => {
            if (hasLinuxDoAuthorizationButton(node)) {
              browserNodeClick(node, {
                selector: LINUXDO_AUTHORIZATION_SELECTOR,
                pattern: LINUXDO_AUTHORIZATION_PATTERN,
                method: BROWSER_CLICK_DOM,
              });
              solveLinuxDoTurnstileIfPresent(node);
            }
          },
          () => classifyLinuxDoOAuth(node, flow, startedAtMs, browserNodeState(node)),
          (obs) => {
            stalledError(flow, obs);
            if (
              obs.page === 'authenticated' ||
              obs.page === 'captcha' ||
              obs.page === 'login' ||
              obs.page === 'login_pending'
            ) {
              return 'reached';
            }
            if (obs.page === 'authorization') {
              return 'retry_action';
            }
            return 'pending';
          },
        );
        if (!authTransition.matched) {
          throw new Error('LinuxDo OAuth 授权页面仍未跳转');
        }
        break;
      }
      default:
        break;
    }
  }
}
