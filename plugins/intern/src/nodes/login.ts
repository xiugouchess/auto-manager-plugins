import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { type ControlNode, runtimeNow } from '@am/compat';
import * as openxlab from '../openxlab.ts';
import {
  type BrowserStateNormalized,
  PAGE_TIMEOUT_MS,
  appendLog,
  appendProgressLog,
  documentAtOrigin,
  getBrowserState,
  getStoredBrowserNode,
  getStoredBrowserSession,
  getStoredWebSession,
  isDeadlineError,
  loadState,
  numField,
  openPage,
  queryBrowserElements,
  redactSecrets,
  requirePageOrigin,
  saveState,
  stateSecrets,
  strField,
  successOutcome,
  waitFor,
} from '../runtime.ts';

const LOGIN_ENTRY_TEXT = '使用手机号 / 密码登录';
const PASSWORD_TAB_TEXT = '密码登录';
const ACCOUNT_INPUT_SELECTOR = '#normal_login_account';
const PASSWORD_INPUT_SELECTOR = '#normal_login_password';
const UNCHECKED_CHECKBOX_SELECTOR = 'input[type=checkbox]:not(:checked)';
const LOGIN_BUTTON_TEXT = '登录';
const CAPTCHA_CHECKBOX_SELECTOR = '#aliyunCaptcha-checkbox-icon';
const LOGIN_MESSAGE_ERROR_SELECTOR = '.ant-message-error';
const LOGIN_FIELD_ERROR_SELECTOR = '.ant-form-item-explain-error';

const LOGIN_RESULT_TIMEOUT_MS = 30_000;
const LOGIN_ATTEMPTS = 2;
const CAPTCHA_CLICK_SETTLE_MS = 12_000;
const MAX_CAPTCHA_CLICKS = 3;
const LOGIN_IDENTITY_TIMEOUT_MS = 10_000;

const TEXT_ELEMENT_SELECTORS = ['a', 'button', 'span', 'p', 'li', 'label', 'div'];

function selectorVisible(node: ControlNode, selector: string): boolean {
  const found = queryBrowserElements(node, { selector, visibleOnly: true, max: 1 });
  return found.length > 0;
}

function waitVisibleText(node: ControlNode, text: string): void {
  waitFor(PAGE_TIMEOUT_MS, () => {
    const found = queryBrowserElements(node, {
      selectors: TEXT_ELEMENT_SELECTORS,
      text,
      visibleOnly: true,
      max: 1,
    });
    return found.length > 0;
  });
}

function waitVisibleSelector(node: ControlNode, selector: string): void {
  waitFor(PAGE_TIMEOUT_MS, () => selectorVisible(node, selector));
}

function cookieDomainMatches(cookieDomain: string, host: string): boolean {
  const domain = cookieDomain.trim().toLowerCase();
  const h = host.trim().toLowerCase();
  if (!domain || !h) return false;
  if (domain.startsWith('.')) {
    const bare = domain.slice(1);
    return h === bare || h.endsWith(`.${bare}`);
  }
  return h === domain;
}

function cookiePathMatches(cookiePath: string, reqPath: string): boolean {
  const p = cookiePath || '/';
  const r = reqPath || '/';
  return r.startsWith(p);
}

export function loginJWTCandidates(
  snapshot: Record<string, unknown>,
  nowUnixMs: number,
): string[] {
  const rawCookies = Array.isArray(snapshot?.cookies)
    ? (snapshot.cookies as Array<Record<string, unknown>>)
    : [];
  const sites = [
    'https://openxlab.org.cn/',
    `${openxlab.SSO_BASE}/`,
    `${openxlab.DISCOVERY_BASE}/`,
  ];
  const values = new Set<string>();
  const nowSec = nowUnixMs / 1000;

  for (const site of sites) {
    const parsed = new URL(site);
    for (const cookie of rawCookies) {
      const name = strField(cookie, 'name', 'Name');
      if (name !== openxlab.JWT_COOKIE_NAME) {
        continue;
      }
      const domain = strField(cookie, 'domain', 'Domain');
      const path = strField(cookie, 'path', 'Path') || '/';
      const expires = numField(cookie, 'expires', 'Expires');
      if (expires > 0 && expires <= nowSec) {
        continue;
      }
      if (!cookieDomainMatches(domain, parsed.hostname)) {
        continue;
      }
      if (!cookiePathMatches(path, parsed.pathname)) {
        continue;
      }
      const val = strField(cookie, 'value', 'Value').trim();
      if (val) {
        values.add(val);
      }
    }
  }
  return Array.from(values).sort();
}

export function saveWebSessionSnapshot(snapshot: Record<string, unknown>): void {
  const { key, mode } = getStoredWebSession();
  if (!key || mode === 'temporary') {
    return;
  }
  const session = getStoredBrowserSession();
  const enriched = session ? { ...snapshot, session } : snapshot;
  am.webSession.save({ key, snapshot: enriched });
}

function fetchLoginIdentity(
  node: ControlNode,
  pageURL: string,
  jwt: string,
): { info: openxlab.UserInfo; authenticated: boolean } {
  const request: Record<string, unknown> = {
    method: 'POST',
    headers: openxlab.bearerHeaders(jwt),
    body: '{}',
    requireSameOrigin: true,
    timeoutMs: LOGIN_IDENTITY_TIMEOUT_MS,
  };
  let decode: (status: number, text: string) => { info: openxlab.UserInfo; authenticated: boolean };
  if (openxlab.ssoOrigin(pageURL)) {
    request.url = openxlab.PATH_SSO_USER_INFO;
    request.authStorageOrigin = openxlab.SSO_BASE;
    (request.headers as Record<string, string>).lang = 'zh-CN';
    decode = openxlab.decodeSSOUserInfo;
  } else if (openxlab.discoveryOrigin(pageURL)) {
    request.url = openxlab.PATH_USER_INFO;
    request.authStorageOrigin = openxlab.DISCOVERY_BASE;
    request.body = openxlab.userInfoBody(jwt);
    decode = openxlab.decodeDiscoveryUserInfo;
  } else {
    throw new Error('当前页面不在 OpenXLab SSO 或 discovery，不能核验登录态');
  }

  let rawResult: unknown;
  try {
    rawResult = am.browser.fetchJSON({ node, request });
  } catch (err) {
    throw new Error(`浏览器身份核验请求失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const statusCode = numField(rawResult, 'statusCode', 'StatusCode', 'status', 'Status');
  const text = strField(rawResult, 'text', 'Text');
  return decode(statusCode, text);
}

class LoginSessionVerifier {
  private rejected = new Set<string>();

  verify(node: ControlNode): boolean {
    let snapshot: Record<string, unknown>;
    try {
      snapshot = am.browser.exportWebSession({ node }) as Record<string, unknown>;
    } catch (err) {
      throw new Error(`读取登录会话失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    const tokens = loginJWTCandidates(snapshot, runtimeNow().unixMs);
    if (tokens.length === 0) {
      return false;
    }
    const state = loadState();
    const expectedEmail = String(state.accountEmail ?? '').trim();
    if (!expectedEmail) {
      throw new Error('Intern 运行状态缺少当前账号邮箱');
    }
    const currentUrl =
      strField(snapshot, 'currentUrl', 'CurrentURL') || getBrowserState(node).url;
    for (const jwt of tokens) {
      if (this.rejected.has(jwt)) {
        continue;
      }
      if (jwt === state.jwt) {
        return true;
      }
      let identityResp: { info: openxlab.UserInfo; authenticated: boolean };
      try {
        identityResp = fetchLoginIdentity(node, currentUrl, jwt);
      } catch (err) {
        const msg = redactSecrets(err instanceof Error ? err.message : String(err), [jwt]);
        throw new Error(`登录态核验失败（不能据此判定验证码失败）: ${msg}`);
      }
      if (!identityResp.authenticated) {
        this.rejected.add(jwt);
        continue;
      }
      if (identityResp.info.email.trim().toLowerCase() !== expectedEmail.toLowerCase()) {
        throw new Error('登录凭据对应的账号与当前账号不一致，拒绝继续');
      }
      try {
        saveWebSessionSnapshot(snapshot);
      } catch (err) {
        throw new Error(`保存已验证登录会话失败: ${err instanceof Error ? err.message : String(err)}`);
      }
      state.jwt = jwt;
      saveState(state);
      appendLog('info', '已通过服务端确认当前账号登录态，并保存按账号恢复的会话。');
      return true;
    }
    return false;
  }
}

function pageLoggedIn(node: ControlNode): boolean {
  return new LoginSessionVerifier().verify(node);
}

function gotoPasswordForm(node: ControlNode): boolean {
  const page = getBrowserState(node);
  if (openxlab.ssoOrigin(page.url) || openxlab.discoveryOrigin(page.url)) {
    if (pageLoggedIn(node)) {
      return true;
    }
  }
  try {
    openPage(node, openxlab.loginURL(), documentAtOrigin(openxlab.ssoOrigin));
  } catch (err) {
    throw new Error(`等待 OpenXLab 登录页就绪失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (pageLoggedIn(node)) {
    return true;
  }
  try {
    waitVisibleText(node, LOGIN_ENTRY_TEXT);
  } catch (err) {
    throw new Error(
      `等待 OpenXLab 登录页「${LOGIN_ENTRY_TEXT}」入口失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  am.browser.click({ node, request: { text: LOGIN_ENTRY_TEXT, method: 'native' } });
  try {
    waitVisibleText(node, PASSWORD_TAB_TEXT);
  } catch (err) {
    throw new Error(
      `等待「${PASSWORD_TAB_TEXT}」标签失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!selectorVisible(node, ACCOUNT_INPUT_SELECTOR)) {
    try {
      am.browser.click({ node, request: { selector: 'div', text: PASSWORD_TAB_TEXT, method: 'native' } });
    } catch (err) {
      throw new Error(
        `切换到「${PASSWORD_TAB_TEXT}」失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  try {
    waitVisibleSelector(node, ACCOUNT_INPUT_SELECTOR);
  } catch (err) {
    throw new Error(`等待密码登录表单失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return false;
}

function fillCredentials(node: ControlNode, accountEmail: string, password: string): void {
  requirePageOrigin(openxlab.ssoOrigin, 'OpenXLab SSO');
  try {
    am.browser.fill({ node, selector: ACCOUNT_INPUT_SELECTOR, value: accountEmail });
  } catch (err) {
    throw new Error(`填写登录邮箱失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    am.browser.fill({ node, selector: PASSWORD_INPUT_SELECTOR, value: password });
  } catch (err) {
    throw new Error(`填写登录密码失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const unchecked = queryBrowserElements(node, { selector: UNCHECKED_CHECKBOX_SELECTOR, max: 10 });
    if (unchecked.length === 0) {
      return;
    }
    try {
      am.browser.click({
        node,
        request: { selector: UNCHECKED_CHECKBOX_SELECTOR, method: 'native' },
      });
    } catch (err) {
      throw new Error(`勾选登录页复选框失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error('登录页复选框多次点击后仍未全部勾选');
}

interface LoginObservation {
  captchaVisible: boolean;
  pending: boolean;
  siteError: string;
  fieldError: string;
}

function clipText(text: string, maxLen = 240): string {
  const runes = Array.from(text.trim());
  return runes.length > maxLen ? runes.slice(0, maxLen).join('') : runes.join('');
}

function readLoginObservation(node: ControlNode, page: BrowserStateNormalized): LoginObservation {
  const obs: LoginObservation = {
    captchaVisible: false,
    pending: page.text.includes('登录中'),
    siteError: '',
    fieldError: '',
  };
  if (page.lastNavigationError) {
    throw new Error(`登录页面不可用或导航失败: ${page.lastNavigationError}`);
  }
  if (openxlab.discoveryOrigin(page.url)) {
    return obs;
  }
  if (!openxlab.ssoOrigin(page.url)) {
    throw new Error('登录期间页面离开 SSO/discovery，未确认登录成功');
  }
  let elements;
  try {
    elements = queryBrowserElements(node, {
      selectors: [CAPTCHA_CHECKBOX_SELECTOR, LOGIN_MESSAGE_ERROR_SELECTOR, LOGIN_FIELD_ERROR_SELECTOR],
      visibleOnly: true,
      max: 20,
    });
  } catch (err) {
    throw new Error(`读取登录页面提示失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  for (const el of elements) {
    if (el.selector === CAPTCHA_CHECKBOX_SELECTOR) {
      obs.captchaVisible = true;
    } else if (el.selector === LOGIN_MESSAGE_ERROR_SELECTOR) {
      const t = clipText(el.text);
      if (t) obs.siteError = t;
    } else if (el.selector === LOGIN_FIELD_ERROR_SELECTOR) {
      const t = clipText(el.text);
      if (t) obs.fieldError = t;
    }
  }
  return obs;
}

function observationReason(obs: LoginObservation, timeoutMs: number): string {
  const secs = Math.floor(timeoutMs / 1000);
  if (obs.fieldError) {
    return `登录表单字段校验错误：${obs.fieldError}`;
  }
  if (obs.siteError) {
    return `站点登录处理错误：${obs.siteError}（该提示不等同于验证码失败）`;
  }
  if (obs.pending) {
    return `等待登录结果 ${secs} 秒超时，页面仍显示登录中，未确认有效登录态`;
  }
  if (obs.captchaVisible) {
    return `等待登录结果 ${secs} 秒超时，验证码界面仍可见，未确认有效登录态`;
  }
  return `等待登录结果 ${secs} 秒超时，未取得服务端确认的登录凭据`;
}

function attemptLogin(
  node: ControlNode,
  attempt: number,
  timeoutMs: number,
): { done: boolean; reason: string } {
  const verifier = new LoginSessionVerifier();
  if (verifier.verify(node)) {
    return { done: true, reason: '' };
  }
  const page = getBrowserState(node);
  if (!openxlab.ssoOrigin(page.url)) {
    throw new Error(`当前页面不是 OpenXLab 登录页，且没有确认有效登录态: ${page.url}`);
  }
  if (!selectorVisible(node, CAPTCHA_CHECKBOX_SELECTOR)) {
    try {
      am.browser.click({ node, request: { text: LOGIN_BUTTON_TEXT, method: 'native' } });
    } catch (err) {
      throw new Error(`点击登录按钮失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  let clicks = 0;
  let lastClickMs = 0;
  let lastProbeMs = 0;
  let obs: LoginObservation = { captchaVisible: false, pending: false, siteError: '', fieldError: '' };

  try {
    waitFor(timeoutMs, (deadlineMs) => {
      let currentPage: BrowserStateNormalized;
      try {
        currentPage = getBrowserState(node);
      } catch (err) {
        throw new Error(`读取登录页面失败: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (currentPage.lastNavigationError) {
        throw new Error(`登录页面导航失败: ${currentPage.lastNavigationError}`);
      }
      const nowMs = runtimeNow().unixMs;
      if (nowMs - lastProbeMs >= 2000 && deadlineMs - nowMs > LOGIN_IDENTITY_TIMEOUT_MS + 1000) {
        lastProbeMs = nowMs;
        if (verifier.verify(node)) {
          return true;
        }
      }
      obs = readLoginObservation(node, currentPage);
      if (
        !obs.captchaVisible ||
        clicks >= MAX_CAPTCHA_CLICKS ||
        (lastClickMs > 0 && nowMs - lastClickMs < CAPTCHA_CLICK_SETTLE_MS)
      ) {
        return false;
      }
      clicks++;
      lastClickMs = nowMs;
      appendProgressLog('intern_captcha_click', 'info', `阿里云验证码要求点击，第 ${clicks} 次拟人点击复选框。`);
      am.browser.click({
        node,
        request: { selector: CAPTCHA_CHECKBOX_SELECTOR, method: 'human' },
      });
      return false;
    });
    appendLog('info', `OpenXLab 登录已确认（第 ${attempt} 次尝试，拟人点击验证码 ${clicks} 次）。`);
    return { done: true, reason: '' };
  } catch (err) {
    let verifyErr: unknown = null;
    try {
      if (verifier.verify(node)) {
        appendLog('info', `第 ${attempt} 次等待结束后确认当前账号已登录，不再刷新或重复提交。`);
        return { done: true, reason: '' };
      }
    } catch (vErr) {
      verifyErr = vErr;
    }
    if (!isDeadlineError(err)) {
      if (verifyErr) {
        throw new Error(
          `${err instanceof Error ? err.message : String(err)}; ${verifyErr instanceof Error ? verifyErr.message : String(verifyErr)}`,
        );
      }
      throw err;
    }
    if (verifyErr) {
      throw verifyErr;
    }
    let timeoutPage: BrowserStateNormalized;
    try {
      timeoutPage = getBrowserState(node);
    } catch (pErr) {
      throw new Error(`读取登录超时现场失败: ${pErr instanceof Error ? pErr.message : String(pErr)}`);
    }
    obs = readLoginObservation(node, timeoutPage);
    return { done: false, reason: observationReason(obs, timeoutMs) };
  }
}

export function openLogin(_req: NodeRequest): NodeOutcome {
  const node = getStoredBrowserNode();
  const loggedIn = gotoPasswordForm(node);
  if (loggedIn) {
    appendLog('info', '恢复的浏览器会话仍处于登录状态，跳过登录表单。');
  }
  return successOutcome();
}

export function fillLogin(_req: NodeRequest): NodeOutcome {
  const node = getStoredBrowserNode();
  const state = loadState();
  if (!state.password) {
    throw new Error('Intern 运行状态缺少密码，无法登录');
  }
  if (pageLoggedIn(node)) {
    return successOutcome();
  }
  fillCredentials(node, state.accountEmail ?? '', state.password);
  return successOutcome();
}

export function submitLoginWithTimeout(timeoutMs: number): NodeOutcome {
  const node = getStoredBrowserNode();
  const state = loadState();
  const failures: string[] = [];
  for (let attempt = 1; attempt <= LOGIN_ATTEMPTS; attempt++) {
    if (attempt > 1) {
      if (pageLoggedIn(node)) {
        return successOutcome();
      }
      appendProgressLog(
        'intern_login_retry',
        'info',
        `${failures[failures.length - 1]}；刷新页面重新登录（第 ${attempt}/${LOGIN_ATTEMPTS} 次）。`,
      );
      const loggedIn = gotoPasswordForm(node);
      if (!loggedIn) {
        fillCredentials(node, state.accountEmail ?? '', state.password ?? '');
      }
    }
    const res = attemptLogin(node, attempt, timeoutMs);
    if (res.done) {
      return successOutcome();
    }
    const redacted = redactSecrets(res.reason, stateSecrets(state));
    failures.push(`第 ${attempt} 次：${redacted}`);
  }
  throw new Error(`登录连续 ${LOGIN_ATTEMPTS} 次未确认成功：${failures.join('；')}`);
}

export function submitLogin(_req: NodeRequest): NodeOutcome {
  return submitLoginWithTimeout(LOGIN_RESULT_TIMEOUT_MS);
}

export function extractJWT(_req: NodeRequest): NodeOutcome {
  const node = getStoredBrowserNode();
  const state = loadState();
  if (!state.jwt) {
    throw new Error('尚未确认当前账号的登录凭据，请先执行提交登录节点');
  }
  try {
    openPage(node, openxlab.TOKEN_PLAN_URL, documentAtOrigin(openxlab.discoveryOrigin));
  } catch (err) {
    throw new Error(`打开 discovery 页面失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    am.browser.setCookie({
      node,
      name: openxlab.JWT_COOKIE_NAME,
      value: state.jwt,
      maxAge: openxlab.JWT_COOKIE_MAX_AGE_SECONDS,
    });
  } catch (err) {
    throw new Error(
      `写入 discovery 的 ${openxlab.JWT_COOKIE_NAME} Cookie 失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const identityResp = fetchLoginIdentity(node, openxlab.TOKEN_PLAN_URL, state.jwt);
  if (!identityResp.authenticated) {
    throw new Error('discovery 拒绝当前登录凭据');
  }
  if (
    identityResp.info.email.trim().toLowerCase() !==
    String(state.accountEmail ?? '').trim().toLowerCase()
  ) {
    throw new Error('discovery 登录凭据对应的账号与当前账号不一致');
  }
  try {
    const snapshot = am.browser.exportWebSession({ node }) as Record<string, unknown>;
    saveWebSessionSnapshot(snapshot);
  } catch (err) {
    throw new Error(`保存 discovery 登录会话失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  appendLog('info', '已获取并确认 discovery 登录 JWT。');
  return successOutcome();
}
