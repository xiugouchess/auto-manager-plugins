import { runtimeLog, runtimeNow, runtimeSaveDebugArtifact, runtimeSleep, utf8ToBytes } from '@am/compat';
import {
  LINUXDO_LOGIN_DISABLED,
  LINUXDO_LOGIN_MANUAL,
  LINUXDO_LOGIN_PASSWORD,
  MODULE_SETTING_LINUXDO_LOGIN_METHOD,
  MODULE_SETTING_LINUXDO_PASSWORD,
  MODULE_SETTING_LINUXDO_USERNAME,
  RUNTIME_SIGNAL_CONTINUE,
} from '../contract.ts';
import { moduleString } from '../config.ts';
import {
  type ControlNodeRef,
  type ExecuteNodeRequest,
  waitSignalForContinue,
} from '../runtime.ts';
import {
  BROWSER_CLICK_DOM,
  browserNodeClick,
  browserNodeFill,
  browserNodeLocateElement,
  browserNodeOpenURL,
  browserNodeQueryElements,
  browserNodeState,
  type BrowserState,
  browserStateReadyForInteraction,
  captchaVlmAvailableFor,
  checkInPlanMode,
  DEFAULT_TURNSTILE_CLICK_METHOD,
  getHcaptchaTokenState,
  pageHost,
  runBrowserTransition,
  solveFullPageTurnstileChallenge,
  solveHcaptchaChallenge,
  stateOnPage,
  turnstilePhaseMessage,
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
  | 'cloudflare'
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

function isLinuxDoCaptchaText(value: string): boolean {
  const text = value.toLowerCase();
  return (
    text.includes('人机验证') ||
    text.includes('human verification') ||
    text.includes('verify you are human')
  );
}

function isLinuxDoCloudflareTitle(title: string): boolean {
  const lower = title.toLowerCase();
  return lower.includes('just a moment') || lower.includes('请稍候');
}

export function isLinuxDoCloudflarePage(node: ControlNodeRef, state: BrowserState): boolean {
  if (isLinuxDoCloudflareTitle(state.title)) {
    return true;
  }
  const snap = browserNodeQueryElements(node, {
    selector: 'script[src*="/cdn-cgi/challenge-platform/"][src*="/orchestrate/chl_page/"]',
    max: 1,
  });
  return snap.elements.length > 0;
}

function isLinuxDoCaptchaPage(node: ControlNodeRef, state: BrowserState): boolean {
  const tokenState = getHcaptchaTokenState(node);
  if (tokenState) {
    if (tokenState.token !== '' || tokenState.checked) {
      return false;
    }
    if (tokenState.present) {
      return true;
    }
  }
  if (isLinuxDoCaptchaText(state.text)) {
    return true;
  }
  const snap = browserNodeQueryElements(node, {
    selectors: ['iframe[title="hCaptcha challenge"]', 'iframe[src*="frame=challenge"]'],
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
  if (isLinuxDoCloudflareTitle(state.title)) {
    current.page = 'cloudflare';
    return current;
  }
  if (isLinuxDoCaptchaPage(node, state)) {
    current.page = 'captcha';
    return current;
  }
  if (isLinuxDoLoginPage(node)) {
    current.page = 'login';
    return current;
  }
  if (isLinuxDoLoginURL(state.url) && !linuxDoLoginFormPresent(node)) {
    if (isLinuxDoCloudflarePage(node, state)) {
      current.page = 'cloudflare';
      return current;
    }
    current.page = 'login_pending';
    return current;
  }
  if (hasLinuxDoAuthorizationButton(node)) {
    current.page = 'authorization';
    return current;
  }
  if (isLinuxDoCloudflarePage(node, state)) {
    current.page = 'cloudflare';
    return current;
  }
  return current;
}

function stalledError(flow: LinuxDoOAuthFlow, current: LinuxDoOAuthObservation): void {
  if (!current.stalled) return;
  const msg = String(flow.stalledMessage ?? '').trim();
  throw new Error(msg !== '' ? msg : 'LinuxDo OAuth 授权未完成');
}

export function saveHcaptchaArtifact(prefix: string, round: Record<string, unknown>): string {
  const roundNo = Number(round.round ?? 0);
  const meta = runtimeSaveDebugArtifact(
    `${prefix}-${roundNo}`,
    '.json',
    utf8ToBytes(
      JSON.stringify({
        captcha: round.challenge,
        round: round.round,
        recognition: round.recognition,
        error: round.error,
      }),
    ),
  );
  const challenge = round.challenge as { imageBase64?: string } | undefined;
  if (challenge?.imageBase64) {
    runtimeSaveDebugArtifact(`${prefix}-${roundNo}`, '.jpg', challenge.imageBase64);
  }
  return meta.fileName || meta.url || '';
}

function confirmLinuxDoHcaptcha(node: ControlNodeRef): void {
  const deadline = runtimeNow().unixMs + 8000;
  while (true) {
    const snap = browserNodeQueryElements(node, {
      selector: 'button',
      pattern: '(?i)^verify$',
      visibleOnly: true,
      enabledOnly: true,
      max: 1,
    });
    if (snap.elements.length > 0) {
      try {
        browserNodeClick(node, { selector: 'button', pattern: '(?i)^verify$', method: 'human' });
      } catch (err) {
        throw new Error(
          `确认 LinuxDo hCaptcha 失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const readyDeadline = runtimeNow().unixMs + 3000;
      while (runtimeNow().unixMs < readyDeadline) {
        const loc = browserNodeLocateElement(node, {
          selector: LINUXDO_PASSWORD_SELECTOR,
          requireClickable: true,
          timeoutMs: 500,
        });
        if (loc.found && loc.clickable) {
          break;
        }
        runtimeSleep(100);
      }
      return;
    }
    if (runtimeNow().unixMs >= deadline) {
      return;
    }
    runtimeSleep(100);
  }
}

function solveLinuxDoHcaptcha(node: ControlNodeRef): void {
  if (!captchaVlmAvailableFor('hcaptcha')) {
    throw new Error('LinuxDo 出现人机验证，但 hCaptcha 模型解题不可用');
  }
  let result: Record<string, unknown>;
  try {
    result = solveHcaptchaChallenge(node, {
      pageMode: 'current_page',
      pageUrl: '',
      timeoutMs: 360_000,
      recognitionTimeoutMs: 300_000,
      maxRounds: 4,
      maxRefreshes: 3,
      refreshUnsupported: true,
      keepWaitingWhenClosed: true,
    });
  } catch (err) {
    throw new Error(
      `LinuxDo hCaptcha 求解失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const rounds = Array.isArray(result.rounds) ? (result.rounds as Array<Record<string, unknown>>) : [];
  for (const round of rounds) {
    const challenge = round.challenge as { kind?: string; frames?: unknown[] } | undefined;
    const recognition = round.recognition as { action?: string } | undefined;
    if (Array.isArray(challenge?.frames) && challenge.frames.length >= 2) {
      saveHcaptchaArtifact('linuxdo-hcaptcha-dynamic-round', round);
    }
    if (recognition?.action === 'unsupported') {
      const artifact = saveHcaptchaArtifact('linuxdo-hcaptcha-unsupported-round', round);
      const reason =
        challenge?.kind && challenge.kind !== 'grid' && challenge.kind !== 'canvas'
          ? `题型=${challenge.kind}`
          : '识别返回不支持';
      runtimeLog('warn', `LinuxDo hCaptcha 题目不受支持：${reason}（证据：${artifact}）`);
    }
  }
  const phase = String(result.phase ?? '').trim().toLowerCase();
  const passed =
    phase === 'passed' ||
    phase === 'page_changed' ||
    Boolean(result.passed) ||
    String(result.outcome ?? '').toLowerCase() === 'solved';
  if (!passed) {
    const detail = [phase, String(result.rejectReason ?? '').trim(), String(result.message ?? '').trim()]
      .filter(Boolean)
      .join(': ');
    throw new Error(detail ? `LinuxDo hCaptcha 未通过: ${detail}` : 'LinuxDo hCaptcha 未通过');
  }
  confirmLinuxDoHcaptcha(node);
  runtimeLog('info', 'LinuxDo hCaptcha 已通过，继续 OAuth 授权。');
}

function fillLinuxDoField(node: ControlNodeRef, selector: string, value: string): void {
  try {
    browserNodeFill(node, selector, value);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.toLowerCase().includes('did not receive focus')) {
      throw err;
    }
    runtimeSleep(1500);
    browserNodeFill(node, selector, value);
  }
}

function loginLinuxDo(req: ExecuteNodeRequest, node: ControlNodeRef): void {
  const mod = req.task?.config?.module as Record<string, unknown> | undefined;
  const method = linuxDoLoginMethod(mod);
  if (method === LINUXDO_LOGIN_DISABLED) {
    throw new Error('LinuxDo 登录方式为关闭');
  }
  if (method === LINUXDO_LOGIN_MANUAL) {
    if (checkInPlanMode(mod)) {
      throw new Error('LinuxDo 需要手动登录，计划模式不等待人工处理');
    }
    waitManualLoginOrFailForNode(req, 'LinuxDo 需要手动登录');
    checkLinuxDoSessionError(node, browserNodeState(node));
    return;
  }
  if (method === LINUXDO_LOGIN_PASSWORD) {
    const { username, password } = linuxDoPasswordCredentials(mod);
    runtimeLog('info', '识别到 LinuxDo 未登录，开始使用 LinuxDo 账号密码登录。');
    try {
      fillLinuxDoField(node, LINUXDO_USERNAME_SELECTOR, username);
    } catch (err) {
      throw new Error(`填写 LinuxDo 账号失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      browserNodeClick(node, {
        selector: 'button, [role="button"], input[type="submit"]',
        pattern: '^(登录|登陆|Log in|Sign in)$',
        method: BROWSER_CLICK_DOM,
      });
    } catch (err) {
      throw new Error(`提交 LinuxDo 登录失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    const deadline = runtimeNow().unixMs + 15_000;
    while (true) {
      const state = browserNodeState(node);
      if (
        state.pendingUrl === '' &&
        browserStateReadyForInteraction(state) &&
        stateOnPage(state, isLinuxDoURL)
      ) {
        if (isLinuxDoCaptchaPage(node, state)) {
          solveLinuxDoHcaptcha(node);
          break;
        }
      }
      if (runtimeNow().unixMs >= deadline) {
        break;
      }
      runtimeSleep(250);
    }
    try {
      fillLinuxDoField(node, LINUXDO_PASSWORD_SELECTOR, password);
    } catch (err) {
      throw new Error(`填写 LinuxDo 密码失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      browserNodeClick(node, {
        selector: 'button, [role="button"], input[type="submit"]',
        pattern: '^(登录|登陆|Log in|Sign in|Verify)$',
        method: BROWSER_CLICK_DOM,
      });
    } catch (err) {
      throw new Error(`提交 LinuxDo 登录失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    return;
  }
  throw new Error(`不支持的 LinuxDo 登录方式:${method}`);
}

function completeLinuxDoCloudflare(
  node: ControlNodeRef,
  flow: LinuxDoOAuthFlow,
  startedAtMs: number,
): void {
  runtimeLog('info', '识别到 LinuxDo Cloudflare 挑战页，正在完成安全验证。');
  try {
    solveFullPageTurnstileChallenge(node, {
      clickMethod: DEFAULT_TURNSTILE_CLICK_METHOD,
      pageReady: (state) => {
        const current = classifyLinuxDoOAuth(node, flow, startedAtMs, state);
        stalledError(flow, current);
        if (current.page === 'login_pending') {
          return false;
        }
        return current.page !== 'unknown' && current.page !== 'cloudflare';
      },
      observe: (obs) => {
        runtimeLog('info', `LinuxDo Cloudflare 状态：${turnstilePhaseMessage(obs.phase, obs.attempt)}`);
      },
    });
  } catch (err) {
    throw new Error(
      `LinuxDo Cloudflare 验证失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function authorizeLinuxDoOAuth(
  req: ExecuteNodeRequest,
  node: ControlNodeRef,
  flow: LinuxDoOAuthFlow,
): void {
  const targetName = flow.targetName.trim() || '目标站点';
  const mod = req.task?.config?.module as Record<string, unknown> | undefined;
  if (linuxDoLoginMethod(mod) === LINUXDO_LOGIN_DISABLED) {
    throw new Error(`${targetName} 需要 LinuxDo 授权，但 LinuxDo 登录方式为关闭`);
  }
  flow.openAuthorization();

  const startedAtMs = runtimeNow().unixMs;
  let loginPageRefreshed = false;

  while (true) {
    const transition = runBrowserTransition<LinuxDoOAuthObservation>(
      {},
      null,
      () => classifyLinuxDoOAuth(node, flow, startedAtMs, browserNodeState(node)),
      (obs) => {
        stalledError(flow, obs);
        return obs.page !== 'unknown' ? 'reached' : 'pending';
      },
    );
    if (!transition.matched) {
      throw new Error('LinuxDo OAuth 登录后仍未跳转');
    }
    const current = transition.observation;
    switch (current.page) {
      case 'authenticated':
        return;
      case 'cloudflare':
        completeLinuxDoCloudflare(node, flow, startedAtMs);
        break;
      case 'captcha':
        solveLinuxDoHcaptcha(node);
        break;
      case 'login':
        loginLinuxDo(req, node);
        break;
      case 'login_pending':
        if (loginPageRefreshed) {
          throw new Error('LinuxDo 登录页刷新后仍未渲染登录框');
        }
        loginPageRefreshed = true;
        runtimeLog('info', 'LinuxDo 登录页未渲染登录框，刷新一次。');
        browserNodeOpenURL(node, current.state.url);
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
            }
          },
          () => classifyLinuxDoOAuth(node, flow, startedAtMs, browserNodeState(node)),
          (obs) => {
            stalledError(flow, obs);
            if (
              obs.page === 'authenticated' ||
              obs.page === 'cloudflare' ||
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

void RUNTIME_SIGNAL_CONTINUE;
