import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  type ControlNode,
  getString,
  resolveAccountPool,
  runtimeNow,
  runtimeReportIssue,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  runtimeSleep,
} from '@am/compat';
import {
  ACCOUNT_FIELD_PASSWORD,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_REGISTRATION_TIME,
  ACCOUNT_FIELD_SSO,
  ACCOUNT_REGISTRATION_NO_MAIL,
  ACCOUNT_REGISTRATION_PENDING,
  ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
  SIGNAL_PENDING_AUTHORIZATION,
  TASK_TYPE_GROK,
} from '../contract.ts';
import { GrokEmailCodeTimeoutError, waitForGrokEmailCode } from '../email.ts';
import {
  GROK_SIGNUP_URL,
  type GrokRegistrationRuntimeState,
  appendLog,
  boolField,
  clearRuntimeState,
  getGrokNow,
  getStoredAccount,
  grokRegistrationTime,
  grokVerificationTimeoutSeconds,
  loadGrokRegistrationRuntimeState,
  numField,
  randomPassword,
  randomProfile,
  resolveGrokProxy,
  saveGrokRegistrationRuntimeState,
  setStoredAccount,
  setStoredBrowserNode,
  setStoredBrowserSession,
  setStoredHasProtocol,
  setStoredLastSnapshot,
  setStoredProxy,
  setStoredWebSession,
  strField,
  successOutcome,
  taskOf,
  tryGetStoredBrowserNode,
  validateGrokRegistrationInput,
} from '../runtime.ts';
import { grokAccountPoolRequestForTask } from './account_request.ts';

const GROK_EMAIL_SUBMIT_ATTEMPTS = 4;
const GROK_EMAIL_SUBMIT_RETRY_INTERVAL_MS = 10_000;
const GROK_EMAIL_SUBMIT_PAGE_TIMEOUT_MS = 5_000;
const GROK_DEFAULT_TRANSITION_TIMEOUT_MS = 45_000;

const GROK_EMAIL_INPUT_SELECTORS =
  'input[data-testid="email"], input[name="email"], input[type="email"], input[autocomplete="email"]';
const GROK_GIVEN_NAME_INPUT_SELECTORS =
  'input[data-testid="givenName"], input[name="givenName"], input[autocomplete="given-name"]';
const GROK_FAMILY_NAME_INPUT_SELECTORS =
  'input[data-testid="familyName"], input[name="familyName"], input[autocomplete="family-name"]';
const GROK_PASSWORD_INPUT_SELECTORS =
  'input[data-testid="password"], input[name="password"], input[type="password"]';
const GROK_ACTIONABLE_SELECTORS =
  'button, a, [role="button"], input[type="button"], input[type="submit"]';
const GROK_SUBMIT_SELECTORS = 'button[type="submit"], button, [role="button"], input[type="submit"]';
const GROK_REQUIRED_TERMS_SELECTOR =
  '[role="checkbox"][aria-required="true"][aria-checked="false"], input[type="checkbox"][aria-required="true"]:not(:checked)';
const GROK_EMAIL_CODE_INPUT_SELECTORS =
  'input[name="code"], input[autocomplete="one-time-code"], input[aria-label*="Verification code" i], input[maxlength="1"]';
const GROK_EMAIL_UNAVAILABLE_SELECTOR = 'p';
const GROK_EMAIL_UNAVAILABLE_PATTERN = "(?i)email sign-up isn.t available right now";
const GROK_EMAIL_RATE_LIMIT_PATTERN =
  '(?i)too many (code|validation code|verification code) requests|please wait a few minutes';
const GROK_EMAIL_ENTRY_PATTERN =
  '(?i)(使用邮箱注册|邮箱注册|邮件注册|电子邮件|sign\\s*up\\s*with\\s*email|continue\\s*with\\s*email)';
const GROK_CONTINUE_PATTERN =
  '(?i)^\\s*(继续|下一步|提交|注册|(?:complete\\s+)?sign\\s*up|continue|next|submit)\\s*$';
const GROK_SSO_URL = 'https://grok.com/';

export interface GrokBrowserState {
  url: string;
  pendingUrl: string;
  readyState: string;
  lastNavigationError: string;
  lastNavigationErrorUrl: string;
}

function getBrowserState(node: ControlNode): GrokBrowserState {
  const raw = am.browser.getState({ node });
  return {
    url: strField(raw, 'url', 'URL'),
    pendingUrl: strField(raw, 'pendingUrl', 'PendingURL'),
    readyState: strField(raw, 'readyState', 'ReadyState'),
    lastNavigationError: strField(raw, 'lastNavigationError', 'LastNavigationError'),
    lastNavigationErrorUrl: strField(raw, 'lastNavigationErrorUrl', 'LastNavigationErrorURL'),
  };
}

function queryElements(node: ControlNode, query: Record<string, unknown>): Array<Record<string, unknown>> {
  const raw = am.browser.queryElements({ node, query });
  if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    if (Array.isArray(rec.elements)) return rec.elements as Array<Record<string, unknown>>;
    if (Array.isArray(rec.Elements)) return rec.Elements as Array<Record<string, unknown>>;
  }
  return [];
}

function cookieMatchesHost(cookieDomain: string, host: string): boolean {
  const dom = cookieDomain.trim().toLowerCase();
  const h = host.trim().toLowerCase();
  if (!dom || !h) return false;
  if (dom.startsWith('.')) {
    const bare = dom.slice(1);
    return h === bare || h.endsWith(`.${bare}`);
  }
  return h === dom;
}

export function grokSnapshotSSO(snapshot: Record<string, unknown>, nowUnixSec?: number): string {
  const targetHost = new URL(GROK_SSO_URL).hostname;
  const nowSec = nowUnixSec ?? runtimeNow().unixMs / 1000;
  const cookiesByOrigin = snapshot?.cookies ?? snapshot?.Cookies;
  const candidates: Array<Record<string, unknown>> = [];
  if (Array.isArray(cookiesByOrigin)) {
    candidates.push(...(cookiesByOrigin as Array<Record<string, unknown>>));
  } else if (cookiesByOrigin && typeof cookiesByOrigin === 'object') {
    for (const [origin, list] of Object.entries(
      cookiesByOrigin as Record<string, Array<Record<string, unknown>>>,
    )) {
      if (!Array.isArray(list)) continue;
      for (const c of list) {
        if (!strField(c, 'domain', 'Domain') && origin) {
          try {
            candidates.push({ ...c, domain: new URL(origin).hostname });
            continue;
          } catch {
            // Keep as-is
          }
        }
        candidates.push(c);
      }
    }
  }
  for (const cookie of candidates) {
    if (strField(cookie, 'name', 'Name') !== 'sso') continue;
    const domain = strField(cookie, 'domain', 'Domain');
    if (domain && !cookieMatchesHost(domain, targetHost)) continue;
    const expires = numField(cookie, 'expires', 'Expires');
    if (expires > 0 && expires <= nowSec) continue;
    const val = strField(cookie, 'value', 'Value').trim();
    if (val) return val;
  }
  return '';
}

export function grokSignupPageURL(rawURL: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(String(rawURL ?? '').trim());
  } catch {
    return false;
  }
  return (
    parsed.protocol.toLowerCase() === 'https:' &&
    parsed.hostname.toLowerCase() === 'accounts.x.ai' &&
    parsed.pathname === '/sign-up'
  );
}

export function grokSignupPageReady(state: GrokBrowserState): boolean {
  if (state.lastNavigationError !== '' || !grokSignupPageURL(state.url)) {
    return false;
  }
  const rs = state.readyState.trim().toLowerCase();
  return rs === 'interactive' || rs === 'complete';
}

export function grokSignupNavigationFailure(state: GrokBrowserState): string {
  if (grokSignupPageURL(state.pendingUrl)) {
    return '';
  }
  const navErr = state.lastNavigationError.trim();
  if (navErr && grokSignupPageURL(state.lastNavigationErrorUrl)) {
    return `xAI 注册页导航失败: ${navErr}`;
  }
  return '';
}

function waitGrokSignupPageReady(node: ControlNode): void {
  const deadlineMs = runtimeNow().unixMs + GROK_DEFAULT_TRANSITION_TIMEOUT_MS;
  let lastObs: GrokBrowserState | null = null;
  for (;;) {
    let obs: GrokBrowserState;
    try {
      obs = getBrowserState(node);
    } catch (err) {
      throw new Error(`读取 xAI 注册页状态失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    lastObs = obs;
    const navErr = grokSignupNavigationFailure(obs);
    if (navErr) {
      throw new Error(`读取 xAI 注册页状态失败: ${navErr}`);
    }
    if (grokSignupPageReady(obs)) {
      return;
    }
    const remaining = deadlineMs - runtimeNow().unixMs;
    if (remaining <= 0) {
      throw new Error(
        `xAI 注册页未就绪: 当前地址=${JSON.stringify(lastObs.url.trim())}，待打开地址=${JSON.stringify(lastObs.pendingUrl.trim())}，页面状态=${JSON.stringify(lastObs.readyState.trim())}`,
      );
    }
    runtimeSleep(Math.min(500, remaining));
  }
}

export function openGrokSignupPage(node: ControlNode): void {
  am.browser.openURLNoWait({ node, url: GROK_SIGNUP_URL });
  waitGrokSignupPageReady(node);
}

function grokEmailVerificationPageReady(node: ControlNode): boolean {
  const found = queryElements(node, {
    selector: GROK_EMAIL_CODE_INPUT_SELECTORS,
    visibleOnly: true,
    max: 6,
  });
  return found.length > 0;
}

function waitGrokEmailVerificationPage(node: ControlNode): boolean {
  const deadlineMs = runtimeNow().unixMs + GROK_EMAIL_SUBMIT_PAGE_TIMEOUT_MS;
  for (;;) {
    if (grokEmailVerificationPageReady(node)) {
      return true;
    }
    const remaining = deadlineMs - runtimeNow().unixMs;
    if (remaining <= 0) {
      return false;
    }
    runtimeSleep(Math.min(500, remaining));
  }
}

function grokEmailFormMessageMatches(node: ControlNode, pattern: string): boolean {
  const found = queryElements(node, {
    selector: GROK_EMAIL_UNAVAILABLE_SELECTOR,
    pattern,
    visibleOnly: true,
    max: 4,
  });
  return found.length > 0;
}

function grokEmailSignupRetryable(node: ControlNode): boolean {
  if (grokEmailFormMessageMatches(node, GROK_EMAIL_UNAVAILABLE_PATTERN)) {
    return true;
  }
  if (grokEmailFormMessageMatches(node, GROK_EMAIL_RATE_LIMIT_PATTERN)) {
    throw new Error('xAI 邮箱验证码请求已限流');
  }
  return false;
}

export function browserInitialize(req: NodeRequest): NodeOutcome {
  clearRuntimeState();
  const task = taskOf(req);
  validateGrokRegistrationInput(task);

  const poolReq = grokAccountPoolRequestForTask(task);
  let binding;
  try {
    binding = resolveAccountPool(poolReq);
  } catch (err) {
    runtimeReportIssue({ message: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  setStoredAccount(binding);
  const pool = String(binding.account.pool ?? '').trim().toLowerCase();
  const id = String(binding.account.id ?? '').trim();
  runtimeSetRunAccount({ pool, id }, binding.account.email);

  let proxyBinding: Record<string, unknown> = {};
  try {
    proxyBinding = resolveGrokProxy(task);
  } catch (err) {
    runtimeReportIssue({ message: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  if (proxyBinding && proxyBinding.enabled) {
    setStoredProxy(proxyBinding);
    runtimeSetRunProxy(proxyBinding);
  }

  const persistenceMode =
    getString((task.config?.webSession ?? {}) as Record<string, unknown>, 'persistenceMode', 'account').toLowerCase() ||
    'account';
  const initResp = am.controlNodes.initBrowser({
    request: {
      persistenceMode,
      accountRef: { pool, id },
      proxy: proxyBinding,
    },
  }) as {
    node?: ControlNode;
    session?: Record<string, unknown>;
    webSessionKey?: string;
    persistenceMode?: string;
  };
  if (!initResp?.node?.id) {
    throw new Error('初始化 Grok 浏览器控制节点失败');
  }
  setStoredBrowserNode(initResp.node);
  setStoredBrowserSession(initResp.session ?? {});
  const resolvedMode = initResp.persistenceMode || persistenceMode;
  const resolvedKey =
    initResp.webSessionKey ||
    strField(initResp.session, 'webSessionKey') ||
    (resolvedMode === 'account' && pool && id
      ? `account/${pool}/${id}/profile`
      : resolvedMode === 'task' && task.id
        ? `grok/task/${task.id}/profile`
        : '');
  setStoredWebSession({ key: resolvedKey, mode: resolvedMode });
  setStoredHasProtocol(false);

  const pluginData = (binding.account.pluginData?.[TASK_TYPE_GROK] ?? {}) as Record<string, string>;
  const existingStatus = String(pluginData[ACCOUNT_FIELD_REGISTRATION_STATUS] ?? '').trim();
  const existingSso = String(pluginData[ACCOUNT_FIELD_SSO] ?? '').trim();
  if (existingStatus === ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION && existingSso) {
    const existingPassword = String(pluginData[ACCOUNT_FIELD_PASSWORD] ?? '').trim();
    const existingRegTime =
      String(pluginData[ACCOUNT_FIELD_REGISTRATION_TIME] ?? '').trim() ||
      grokRegistrationTime(getGrokNow());
    saveGrokRegistrationRuntimeState({
      sso: existingSso,
      password: existingPassword,
      registrationTime: existingRegTime,
      registrationStatus: ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
    });
    appendLog('info', '账号处于待授权状态且已有 SSO，跳过注册直接进入平台授权。');
    return { status: 'complete', signal: SIGNAL_PENDING_AUTHORIZATION };
  }

  const { givenName, familyName } = randomProfile();
  const password = randomPassword();
  saveGrokRegistrationRuntimeState({
    givenName,
    familyName,
    password,
    registrationStatus: ACCOUNT_REGISTRATION_PENDING,
  });
  return successOutcome();
}

export function browserOpenSignup(_req: NodeRequest): NodeOutcome {
  const node = tryGetStoredBrowserNode();
  if (!node) throw new Error('Grok 浏览器控制节点未初始化');

  try {
    openGrokSignupPage(node);
  } catch (err) {
    throw new Error(`浏览器打开 xAI 注册页失败: ${err instanceof Error ? err.message : String(err)}`);
  }

  const terms = queryElements(node, {
    selector: GROK_REQUIRED_TERMS_SELECTOR,
    visibleOnly: true,
    enabledOnly: true,
    max: 2,
  });
  if (terms.length > 1) {
    throw new Error('xAI 注册页的必选条款控件不唯一');
  }
  if (terms.length === 1) {
    am.browser.click({
      node,
      request: { selector: GROK_REQUIRED_TERMS_SELECTOR, method: 'native' },
    });
  }
  try {
    am.browser.click({
      node,
      request: { selector: GROK_ACTIONABLE_SELECTORS, pattern: GROK_EMAIL_ENTRY_PATTERN, method: 'native' },
    });
  } catch (err) {
    throw new Error(`浏览器未找到 xAI 邮箱注册入口: ${err instanceof Error ? err.message : String(err)}`);
  }
  appendLog('info', '打开注册页。');
  return successOutcome();
}

export function browserSubmitEmail(_req: NodeRequest): NodeOutcome {
  const node = tryGetStoredBrowserNode();
  if (!node) throw new Error('Grok 浏览器控制节点未初始化');
  const binding = getStoredAccount();
  const runState = loadGrokRegistrationRuntimeState();
  const requestedAtMs = runtimeNow().unixMs;

  try {
    am.browser.fillFirst({ node, selectors: [GROK_EMAIL_INPUT_SELECTORS], value: binding.account.email });
  } catch (err) {
    throw new Error(`浏览器填写 xAI 注册邮箱失败: ${err instanceof Error ? err.message : String(err)}`);
  }

  let verificationReady = false;
  for (let attempt = 1; attempt <= GROK_EMAIL_SUBMIT_ATTEMPTS; attempt++) {
    if (attempt > 1) {
      appendLog('info', `xAI 邮箱提交后未进入验证码页，第 ${attempt - 1} 次重试。`);
      runtimeSleep(GROK_EMAIL_SUBMIT_RETRY_INTERVAL_MS);
      let ready = false;
      try {
        ready = grokEmailVerificationPageReady(node);
      } catch (err) {
        throw new Error(`浏览器确认 xAI 邮箱验证码页失败: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (ready) {
        verificationReady = true;
        break;
      }
    }

    let clickErr: unknown = null;
    try {
      am.browser.click({
        node,
        request: { selector: GROK_SUBMIT_SELECTORS, pattern: GROK_CONTINUE_PATTERN, method: 'native' },
      });
    } catch (err) {
      clickErr = err;
    }

    if (clickErr) {
      let ready = false;
      try {
        ready = grokEmailVerificationPageReady(node);
      } catch (readyErr) {
        throw new Error(
          `浏览器确认 xAI 邮箱验证码页失败: ${readyErr instanceof Error ? readyErr.message : String(readyErr)}`,
        );
      }
      if (ready) {
        verificationReady = true;
        break;
      }
      const unavailable = grokEmailSignupRetryable(node);
      if (!unavailable) {
        throw new Error(
          `浏览器提交 xAI 注册邮箱失败: ${clickErr instanceof Error ? clickErr.message : String(clickErr)}`,
        );
      }
      continue;
    }

    let ready = false;
    try {
      ready = waitGrokEmailVerificationPage(node);
    } catch (err) {
      throw new Error(`浏览器确认 xAI 邮箱验证码页失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (ready) {
      verificationReady = true;
      break;
    }
    grokEmailSignupRetryable(node);
  }

  if (!verificationReady) {
    throw new Error('浏览器提交 xAI 注册邮箱后未进入验证码页');
  }
  runState.emailCodeRequestedAtUnixMilli = requestedAtMs;
  saveGrokRegistrationRuntimeState(runState);
  appendLog('info', `提交注册邮箱:${binding.account.email}。`);
  return successOutcome();
}

export function browserVerifyEmailCode(req: NodeRequest): NodeOutcome {
  const node = tryGetStoredBrowserNode();
  if (!node) throw new Error('Grok 浏览器控制节点未初始化');
  const binding = getStoredAccount();
  const runState = loadGrokRegistrationRuntimeState();
  if (!runState.emailCodeRequestedAtUnixMilli || runState.emailCodeRequestedAtUnixMilli <= 0) {
    throw new Error('Grok 邮箱验证码请求时间不存在');
  }

  const task = taskOf(req);
  let code: string;
  try {
    code = waitForGrokEmailCode(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      runState.emailCodeRequestedAtUnixMilli,
      task.config?.account?.emailCodeTimeoutSeconds ?? 120,
    );
  } catch (err) {
    if (err instanceof GrokEmailCodeTimeoutError) {
      runState.registrationStatus = ACCOUNT_REGISTRATION_NO_MAIL;
      saveGrokRegistrationRuntimeState(runState);
    }
    throw err;
  }

  try {
    am.browser.fillCode({ node, code });
  } catch (err) {
    throw new Error(`浏览器填写 xAI 邮箱验证码失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  runState.emailCode = code;
  saveGrokRegistrationRuntimeState(runState);
  appendLog('info', '输入验证码。');
  return successOutcome();
}

function validateGrokBrowserProfileState(runState: GrokRegistrationRuntimeState): void {
  if (!String(runState.emailCode ?? '').trim()) throw new Error('Grok 邮箱验证码为空');
  if (!String(runState.givenName ?? '').trim() || !String(runState.familyName ?? '').trim()) {
    throw new Error('Grok 注册姓名为空');
  }
  if (!String(runState.password ?? '').trim()) throw new Error('Grok 注册密码为空');
}

function waitGrokBrowserSSO(node: ControlNode, previousSSO: string, timeoutSeconds: number): string {
  const deadlineMs = runtimeNow().unixMs + timeoutSeconds * 1000;
  for (;;) {
    let snapshot: Record<string, unknown>;
    try {
      snapshot = am.browser.exportWebSession({ node }) as Record<string, unknown>;
    } catch (err) {
      throw new Error(
        `导出浏览器注册 WebSession 失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const sso = grokSnapshotSSO(snapshot);
    if (sso && sso !== previousSSO) {
      setStoredLastSnapshot(snapshot);
      return sso;
    }
    const remaining = deadlineMs - runtimeNow().unixMs;
    if (remaining <= 0) {
      throw new Error('浏览器完成 xAI 注册资料提交后未取得新的 .grok.com sso');
    }
    runtimeSleep(Math.min(500, remaining));
  }
}

export function browserSubmitProfile(req: NodeRequest): NodeOutcome {
  const node = tryGetStoredBrowserNode();
  if (!node) throw new Error('Grok 浏览器控制节点未初始化');
  const runState = loadGrokRegistrationRuntimeState();
  validateGrokBrowserProfileState(runState);
  const timeoutSeconds = grokVerificationTimeoutSeconds(taskOf(req));

  let previous: Record<string, unknown>;
  try {
    previous = am.browser.exportWebSession({ node }) as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `读取注册前浏览器会话失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  try {
    am.browser.fill({ node, selector: GROK_GIVEN_NAME_INPUT_SELECTORS, value: runState.givenName! });
  } catch (err) {
    throw new Error(`浏览器填写 xAI 注册名失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    am.browser.fill({ node, selector: GROK_FAMILY_NAME_INPUT_SELECTORS, value: runState.familyName! });
  } catch (err) {
    throw new Error(`浏览器填写 xAI 注册姓失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    am.browser.fill({ node, selector: GROK_PASSWORD_INPUT_SELECTORS, value: runState.password! });
  } catch (err) {
    throw new Error(`浏览器填写 xAI 注册密码失败: ${err instanceof Error ? err.message : String(err)}`);
  }

  let turnstileRaw: unknown;
  try {
    turnstileRaw = am.browser.solveTurnstile({
      node,
      request: {
        mode: 'existing_page',
        clickMethod: 'human',
        timeoutMs: timeoutSeconds * 1000,
      },
    });
  } catch (err) {
    throw new Error(`浏览器注册 Turnstile 失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const errText = strField(turnstileRaw, 'error', 'Error').trim();
  if (errText) {
    throw new Error(`浏览器注册 ${errText}`);
  }
  const phase = strField(turnstileRaw, 'phase', 'Phase').trim().toLowerCase();
  const ok = boolField(turnstileRaw, 'ok', 'OK');
  const solved = boolField(turnstileRaw, 'solved', 'Solved');
  const token = strField(turnstileRaw, 'token', 'Token').trim();
  if (phase !== 'token_ready' && phase !== 'page_ready' && !ok && !solved && !token) {
    const msg = strField(turnstileRaw, 'message', 'Message').trim() || (phase ? `Turnstile phase=${phase}` : 'Turnstile 未完成');
    throw new Error(`浏览器注册 ${msg}`);
  }

  try {
    am.browser.click({
      node,
      request: { selector: GROK_SUBMIT_SELECTORS, pattern: GROK_CONTINUE_PATTERN, method: 'native' },
    });
  } catch (err) {
    throw new Error(
      `浏览器提交 xAI 注册资料失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const sso = waitGrokBrowserSSO(node, grokSnapshotSSO(previous), timeoutSeconds);
  runState.sso = sso;
  runState.registrationStatus = ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION;
  runState.registrationTime = grokRegistrationTime(getGrokNow());
  saveGrokRegistrationRuntimeState(runState);
  appendLog('info', '注册资料已提交，等待平台授权。');
  return successOutcome();
}
