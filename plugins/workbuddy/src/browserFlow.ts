import { AmError } from '@am/sdk';
import {
  ControlNode,
  browserClick,
  browserFramesClick,
  browserFramesInspect,
  browserGetState,
  browserOpenURLNoWait,
  browserQueryElements,
} from '@am/compat';
import { LOGIN_METHOD_GOOGLE } from './contract.ts';
import {
  AuthPollResult,
  GatewayConfig,
  RegionOption,
  lookupRegionOption,
  normalizeLoginMethod,
  pollAuthOnce,
  startAuth,
  waitForAuthCompletion,
} from './gateway.ts';

export enum PageKind {
  Unknown = 'unknown',
  Login = 'login',
  AuthTransition = 'auth_transition',
  SelectAccount = 'select_account',
  RegisterRegion = 'register_region',
  LoginStarted = 'login_started',
  NoPermission = 'no_permission',
  AccessRestricted = 'access_restricted',
  ProviderAuth = 'provider_auth',
}

export interface WorkBuddyBrowserState {
  url: string;
  pendingUrl: string;
  title: string;
  readyState: string;
  text: string;
  lastNavigationError: string;
}

export interface BrowserAuthRequest {
  gateway: GatewayConfig;
  loginMethod: string;
  accountEmail: string;
  node?: ControlNode;
  pollTimeoutMs?: number;
  pageWaitTimeoutMs?: number;
  openUrl?: (targetUrl: string) => void;
  driveProviderAuth?: () => void;
}

const WORKBUDDY_FRAME_HOSTNAME = 'workbuddy.ai';
const GOOGLE_LOGIN_BUTTON_SELECTOR = '#social-google';
const LOADING_OVERLAY_SELECTOR = '.t-loading';
const SELECT_ACCOUNT_BUTTON_SELECTOR = '.select-account-button, button[type="submit"], button';
const SELECT_ACCOUNT_CONTINUE_REGEX = '(?i)^\\s*(continue|confirm|next|继续|确认|下一步)\\s*$';
const REGION_SELECT_TRIGGER_SELECTOR = '.t-select .t-input, .t-select, input[role="combobox"], [role="combobox"]';
const REGION_DROPDOWN_ITEM_SELECTOR = '.t-select-option, li[role="option"], [role="option"]';
const POLICY_DIALOG_CONFIRM_SELECTORS = [
  '.ui-dialog-footer button[data-type="success"]',
  '.ui-dialog-footer button:first-child',
];

const DEFAULT_PAGE_WAIT_TIMEOUT_MS = 45_000;
const DEFAULT_POLL_TIMEOUT_MS = 90_000;
const DEFAULT_BLANK_RELOAD_TIMEOUT_MS = 12_000;
const DEFAULT_PROVIDER_NAVIGATE_WAIT_MS = 25_000;
const DEFAULT_LOGIN_CLICK_RETRY_DELAY_MS = 4_000;
const DEFAULT_SELECT_ACCOUNT_AUTO_WAIT_MS = 12_000;
const DEFAULT_POLL_STEP_INTERVAL_MS = 350;
const DEFAULT_POLL_INTERVAL_MS = 2_000;

function parseUrlSafe(rawUrl: string): URL | null {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed);
  } catch {
    return null;
  }
}

export function isWorkBuddyHost(rawUrl: string): boolean {
  const parsed = parseUrlSafe(rawUrl);
  if (!parsed) return false;
  const host = parsed.hostname.trim().toLowerCase();
  return (
    host === 'workbuddy.ai' ||
    host.endsWith('.workbuddy.ai') ||
    host === 'codebuddy.ai' ||
    host.endsWith('.codebuddy.ai')
  );
}

export function isGoogleOAuthProviderHost(rawUrl: string): boolean {
  const parsed = parseUrlSafe(rawUrl);
  if (!parsed) return false;
  const host = parsed.hostname.trim().toLowerCase();
  return host === 'accounts.google.com' || host === 'gds.google.com' || host.endsWith('.google.com');
}

export function isOAuthCallbackUrl(rawUrl: string): boolean {
  if (!isWorkBuddyHost(rawUrl)) return false;
  const parsed = parseUrlSafe(rawUrl);
  if (!parsed) return false;
  const path = parsed.pathname.trim().replace(/\/+$/, '').toLowerCase();
  if (
    path.startsWith('/login/started') ||
    path.startsWith('/login/select') ||
    path.startsWith('/login/register/user/complete')
  ) {
    return true;
  }
  if (path.startsWith('/auth/realms/') && (path.includes('/broker/') || path.includes('/login-actions/'))) {
    return true;
  }
  return false;
}

export function isWorkBuddyAccessRestrictedText(lowerText: string): boolean {
  if (!lowerText) return false;
  return (
    lowerText.includes('account access restricted') ||
    lowerText.includes('temporarily unavailable due to security policy restrictions') ||
    lowerText.includes('账号访问受限') ||
    lowerText.includes('账户访问受限') ||
    lowerText.includes('安全策略限制')
  );
}

export function classifyPage(rawUrl: string, pageText = ''): PageKind {
  const trimmedUrl = String(rawUrl ?? '').trim();
  if (!trimmedUrl || trimmedUrl.toLowerCase() === 'about:blank') {
    return PageKind.Unknown;
  }
  const parsed = parseUrlSafe(trimmedUrl);
  if (!parsed) {
    return PageKind.Unknown;
  }
  const path = parsed.pathname.trim().replace(/\/+$/, '').toLowerCase();
  if (isWorkBuddyHost(trimmedUrl)) {
    const lower = String(pageText ?? '').toLowerCase();
    if (isWorkBuddyAccessRestrictedText(lower)) {
      return PageKind.AccessRestricted;
    }
    if (path.startsWith('/login/started')) return PageKind.LoginStarted;
    if (path.startsWith('/login/register/user/complete')) return PageKind.RegisterRegion;
    if (path === '/login/select' || path.startsWith('/login/select-account')) return PageKind.SelectAccount;
    if (path.startsWith('/no-permission')) return PageKind.NoPermission;
    if (path.startsWith('/auth/realms/') && path.includes('/protocol/openid-connect/auth')) return PageKind.Login;
    if (path.startsWith('/auth/realms/') && (path.includes('/broker/') || path.includes('/login-actions/'))) {
      return PageKind.AuthTransition;
    }
    if (path === '/login') return PageKind.Login;
    if (lower.includes('complete your profile') || lower.includes('country/region')) {
      return PageKind.RegisterRegion;
    }
    return PageKind.Unknown;
  }
  if (isGoogleOAuthProviderHost(trimmedUrl)) {
    return PageKind.ProviderAuth;
  }
  return PageKind.Unknown;
}

function readBrowserState(node?: ControlNode): WorkBuddyBrowserState {
  const raw = browserGetState(node) as Record<string, unknown>;
  return {
    url: String(raw?.url ?? ''),
    pendingUrl: String(raw?.pendingUrl ?? ''),
    title: String(raw?.title ?? ''),
    readyState: String(raw?.readyState ?? ''),
    text: String(raw?.text ?? ''),
    lastNavigationError: String(raw?.lastNavigationError ?? ''),
  };
}

function isWorkBuddyPageActionable(state: WorkBuddyBrowserState, kind: PageKind): boolean {
  if (kind === PageKind.Unknown || kind === PageKind.AuthTransition) {
    return false;
  }
  if (kind === PageKind.LoginStarted) {
    return true;
  }
  if (state.pendingUrl.trim() !== '') {
    return false;
  }
  const ready = state.readyState.trim().toLowerCase();
  if (ready !== '' && ready !== 'complete' && ready !== 'interactive') {
    return false;
  }
  if (kind === PageKind.Login || kind === PageKind.SelectAccount) {
    return true;
  }
  return state.text.trim() !== '';
}

function openWorkBuddyUrl(targetUrl: string, customOpen?: (url: string) => void, node?: ControlNode): void {
  if (customOpen) {
    customOpen(targetUrl);
    return;
  }
  browserOpenURLNoWait(targetUrl, node);
}

function isLoadingOverlayVisible(node?: ControlNode): boolean {
  try {
    const snap = browserQueryElements(
      { selector: LOADING_OVERLAY_SELECTOR, visibleOnly: true, enabledOnly: false, max: 1 },
      node,
    );
    return Array.isArray(snap) ? snap.length > 0 : Array.isArray((snap as { elements?: unknown[] })?.elements) && ((snap as { elements: unknown[] }).elements.length > 0);
  } catch {
    return false;
  }
}

function extractElementsList(snap: unknown): Array<{ id?: string; text?: string; value?: string; [key: string]: unknown }> {
  if (Array.isArray(snap)) {
    return snap;
  }
  if (snap && typeof snap === 'object' && Array.isArray((snap as { elements?: unknown[] }).elements)) {
    return (snap as { elements: Array<{ id?: string; text?: string; value?: string }> }).elements;
  }
  return [];
}

function queryWorkBuddyLoginSelectors(
  selectors: string[],
  node?: ControlNode,
): { visible: boolean; inFrame: boolean } {
  try {
    const res = browserFramesInspect(
      {
        hostname: WORKBUDDY_FRAME_HOSTNAME,
        includeSubdomains: true,
        selectors,
        maxTextLength: 64,
      },
      node,
    ) as { frames?: Array<{ readable?: boolean; targetFound?: boolean }> };
    for (const frame of res?.frames ?? []) {
      if (frame.readable && frame.targetFound) {
        return { visible: true, inFrame: true };
      }
    }
  } catch {
    // Fallback to top-level document query
  }
  for (const selector of selectors) {
    try {
      const snap = browserQueryElements(
        { selector, visibleOnly: true, enabledOnly: false, max: 1 },
        node,
      );
      if (extractElementsList(snap).length > 0) {
        return { visible: true, inFrame: false };
      }
    } catch {
      // Ignore query errors while polling
    }
  }
  return { visible: false, inFrame: false };
}

function clickWorkBuddyLoginSelector(inFrame: boolean, selectors: string[], node?: ControlNode): void {
  if (inFrame) {
    const res = browserFramesClick(
      {
        hostname: WORKBUDDY_FRAME_HOSTNAME,
        includeSubdomains: true,
        selectors,
        method: 'native',
      },
      node,
    ) as { clicked?: boolean };
    if (!res?.clicked) {
      throw new AmError(
        'FRAME_CLICK_FAILED',
        `未在 WorkBuddy 登录 iframe 中命中目标元素（${selectors.join(', ')}）`,
      );
    }
    return;
  }
  let lastErr: unknown;
  for (const selector of selectors) {
    try {
      browserClick({ selector, method: 'native' }, node);
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) {
    throw lastErr;
  }
  throw new AmError('CLICK_FAILED', '未提供可点击的选择器');
}

function waitWorkBuddyPageSettled(
  req: BrowserAuthRequest,
  stateToken: string,
  reloadUrl: string,
  timeoutMs: number,
): { state: WorkBuddyBrowserState; kind: PageKind } {
  const start = am.runtime.now().unixMs;
  const deadline = start + timeoutMs;
  let lastState: WorkBuddyBrowserState = {
    url: '',
    pendingUrl: '',
    title: '',
    readyState: '',
    text: '',
    lastNavigationError: '',
  };
  let lastPollAt = 0;
  let reloadedBlank = false;

  while (true) {
    let state: WorkBuddyBrowserState;
    try {
      state = readBrowserState(req.node);
    } catch (err) {
      if (am.runtime.now().unixMs >= deadline) {
        throw err;
      }
      am.runtime.sleep({ ms: DEFAULT_POLL_STEP_INTERVAL_MS });
      continue;
    }
    lastState = state;
    if (state.lastNavigationError.trim() !== '' && state.pendingUrl.trim() === '') {
      throw new AmError('NAVIGATION_FAILED', `WorkBuddy 页面导航失败: ${state.lastNavigationError.trim()}`);
    }
    const kind = classifyPage(state.url, state.text);
    if (isWorkBuddyPageActionable(state, kind)) {
      return { state, kind };
    }
    const nowMs = am.runtime.now().unixMs;
    if (
      !reloadedBlank &&
      reloadUrl.trim() !== '' &&
      state.pendingUrl.trim() === '' &&
      (state.url.trim() === '' || state.url.trim().toLowerCase() === 'about:blank') &&
      nowMs - start >= DEFAULT_BLANK_RELOAD_TIMEOUT_MS
    ) {
      reloadedBlank = true;
      am.log.info('WorkBuddy 授权页首次打开停留在空白页，正在重新打开一次。');
      try {
        openWorkBuddyUrl(reloadUrl, req.openUrl, req.node);
      } catch {
        // Ignore reload error
      }
    }
    if (nowMs - lastPollAt >= 4_000) {
      lastPollAt = nowMs;
      try {
        const pollRes = pollAuthOnce(req.gateway, stateToken);
        if (pollRes.status === 'success') {
          return { state, kind: PageKind.LoginStarted };
        }
      } catch {
        // Ignore transient poll errors while waiting for page
      }
    }
    if (am.runtime.now().unixMs >= deadline) {
      return { state: lastState, kind: classifyPage(lastState.url, lastState.text) };
    }
    am.runtime.sleep({ ms: DEFAULT_POLL_STEP_INTERVAL_MS });
  }
}

function waitWorkBuddyGoogleLoginButton(
  req: BrowserAuthRequest,
  authUrl: string,
  timeoutMs: number,
): { inFrame: boolean; leftLogin: boolean } {
  const startedAt = am.runtime.now().unixMs;
  const deadline = startedAt + timeoutMs;
  let reloadedShell = false;

  while (true) {
    try {
      const state = readBrowserState(req.node);
      const kind = classifyPage(state.url, state.text);
      if (kind !== PageKind.Login && kind !== PageKind.Unknown) {
        return { inFrame: false, leftLogin: true };
      }
    } catch {
      // Continue polling
    }

    const { visible, inFrame } = queryWorkBuddyLoginSelectors([GOOGLE_LOGIN_BUTTON_SELECTOR], req.node);
    if (visible && (!inFrame || !isLoadingOverlayVisible(req.node))) {
      return { inFrame, leftLogin: false };
    }

    const nowMs = am.runtime.now().unixMs;
    if (!reloadedShell && authUrl.trim() !== '' && nowMs - startedAt >= 20_000) {
      reloadedShell = true;
      am.log.info('WorkBuddy 登录页脚本加载超时，正在刷新授权页重试一次。');
      try {
        openWorkBuddyUrl(authUrl, req.openUrl, req.node);
      } catch {
        // Ignore reload error
      }
    }
    if (nowMs >= deadline) {
      throw new AmError(
        'LOGIN_BUTTON_TIMEOUT',
        `WorkBuddy 登录页未出现 Google 登录入口（${GOOGLE_LOGIN_BUTTON_SELECTOR} 超时）`,
      );
    }
    am.runtime.sleep({ ms: DEFAULT_POLL_STEP_INTERVAL_MS });
  }
}

function triggerWorkBuddyGoogleLogin(req: BrowserAuthRequest, authUrl: string, timeoutMs: number): void {
  const { inFrame, leftLogin } = waitWorkBuddyGoogleLoginButton(req, authUrl, timeoutMs);
  if (leftLogin) {
    return;
  }
  try {
    clickWorkBuddyLoginSelector(inFrame, [GOOGLE_LOGIN_BUTTON_SELECTOR], req.node);
  } catch (err) {
    throw new AmError(
      'LOGIN_CLICK_FAILED',
      `点击 WorkBuddy Google 登录按钮失败: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }

  const clickedAt = am.runtime.now().unixMs;
  const deadline = clickedAt + DEFAULT_PROVIDER_NAVIGATE_WAIT_MS;
  let confirmedPolicy = false;
  let retriedLoginClick = false;

  while (am.runtime.now().unixMs < deadline) {
    try {
      const state = readBrowserState(req.node);
      const kind = classifyPage(state.url, state.text);
      if (kind !== PageKind.Login && kind !== PageKind.Unknown) {
        return;
      }
    } catch {
      // Continue waiting
    }

    if (!confirmedPolicy) {
      const { visible, inFrame: foundInFrame } = queryWorkBuddyLoginSelectors(
        POLICY_DIALOG_CONFIRM_SELECTORS,
        req.node,
      );
      if (visible) {
        try {
          clickWorkBuddyLoginSelector(foundInFrame, POLICY_DIALOG_CONFIRM_SELECTORS, req.node);
        } catch (err) {
          throw new AmError(
            'POLICY_CONFIRM_FAILED',
            `确认 WorkBuddy 服务协议弹窗失败: ${err instanceof Error ? err.message : String(err)}`,
            err,
          );
        }
        confirmedPolicy = true;
        am.log.info('已确认 WorkBuddy 服务协议弹窗，等待跳转 Google OAuth。');
      } else if (
        !retriedLoginClick &&
        am.runtime.now().unixMs - clickedAt >= DEFAULT_LOGIN_CLICK_RETRY_DELAY_MS
      ) {
        retriedLoginClick = true;
        if (!isLoadingOverlayVisible(req.node)) {
          try {
            clickWorkBuddyLoginSelector(inFrame, [GOOGLE_LOGIN_BUTTON_SELECTOR], req.node);
          } catch {
            // Best-effort retry
          }
        }
      }
    }
    am.runtime.sleep({ ms: DEFAULT_POLL_STEP_INTERVAL_MS });
  }

  throw new AmError('PROVIDER_REDIRECT_TIMEOUT', '点击 WorkBuddy Google 登录入口后等待跳转 Google OAuth 超时');
}

function waitWorkBuddyLeaveSelectAccount(
  req: BrowserAuthRequest,
  stateToken: string,
  timeoutMs: number,
): { result?: AuthPollResult; done: boolean } {
  const deadline = am.runtime.now().unixMs + timeoutMs;
  let lastPollAt = 0;

  while (am.runtime.now().unixMs < deadline) {
    try {
      const state = readBrowserState(req.node);
      const kind = classifyPage(state.url, state.text);
      if (kind !== PageKind.SelectAccount && kind !== PageKind.Unknown && kind !== PageKind.AuthTransition) {
        return { done: true };
      }
    } catch {
      // Ignore transient state errors
    }

    const nowMs = am.runtime.now().unixMs;
    if (nowMs - lastPollAt >= 3_000) {
      lastPollAt = nowMs;
      try {
        const pollRes = pollAuthOnce(req.gateway, stateToken);
        if (pollRes.status === 'success') {
          return { result: pollRes, done: true };
        }
      } catch {
        // Ignore transient poll errors
      }
    }
    am.runtime.sleep({ ms: DEFAULT_POLL_STEP_INTERVAL_MS });
  }
  return { done: false };
}

function confirmWorkBuddySelectAccount(node?: ControlNode): void {
  const accountListItem = '[class*="select-account"] [role="button"], [class*="account-item"], li';
  try {
    const snap = browserQueryElements(
      {
        selector: accountListItem,
        pattern: '(?i)(personal|个人)',
        visibleOnly: true,
        enabledOnly: true,
        max: 1,
      },
      node,
    );
    if (extractElementsList(snap).length > 0) {
      browserClick({ selector: accountListItem, pattern: '(?i)(personal|个人)', method: 'native' }, node);
    }
  } catch {
    // Optional personal option click
  }
  try {
    browserClick(
      { selector: SELECT_ACCOUNT_BUTTON_SELECTOR, pattern: SELECT_ACCOUNT_CONTINUE_REGEX, method: 'native' },
      node,
    );
  } catch (err) {
    throw new AmError(
      'SELECT_ACCOUNT_FAILED',
      `WorkBuddy 账号选择页点击继续失败: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }
}

function waitWorkBuddyLeavePath(pathPrefix: string, timeoutMs: number, node?: ControlNode): boolean {
  const deadline = am.runtime.now().unixMs + timeoutMs;
  while (am.runtime.now().unixMs < deadline) {
    try {
      const state = readBrowserState(node);
      const parsed = parseUrlSafe(state.url);
      if (parsed) {
        const currentPath = parsed.pathname.trim().replace(/\/+$/, '').toLowerCase();
        if (!currentPath.startsWith(pathPrefix) && state.pendingUrl.trim() === '') {
          return true;
        }
      }
    } catch {
      // Continue waiting
    }
    am.runtime.sleep({ ms: DEFAULT_POLL_STEP_INTERVAL_MS });
  }
  return false;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildRegionOptionPattern(opt: RegionOption): string {
  const parts: string[] = [];
  for (const label of [opt.englishName, opt.chineseName, opt.code]) {
    const trimmed = String(label ?? '').trim();
    if (trimmed) {
      parts.push(escapeRegExp(trimmed));
    }
  }
  return `(?i)^\\s*(${parts.join('|')})\\s*$`;
}

function submitWorkBuddyRegisterRegion(regionCode: string, node?: ControlNode): void {
  const regionOpt = lookupRegionOption(regionCode);
  if (!regionOpt) {
    throw new AmError('UNSUPPORTED_REGION', `WorkBuddy 地区完善页不支持的地区代码: ${regionCode}`);
  }
  try {
    browserClick({ selector: REGION_SELECT_TRIGGER_SELECTOR, method: 'native' }, node);
  } catch (err) {
    throw new AmError(
      'REGION_DROPDOWN_FAILED',
      `WorkBuddy 地区完善页打开地区下拉框失败: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }

  const optionPattern = buildRegionOptionPattern(regionOpt);
  const deadline = am.runtime.now().unixMs + 10_000;
  let selected = false;

  while (am.runtime.now().unixMs < deadline) {
    try {
      const snap = browserQueryElements(
        {
          selector: REGION_DROPDOWN_ITEM_SELECTOR,
          pattern: optionPattern,
          visibleOnly: true,
          enabledOnly: false,
          max: 1,
        },
        node,
      );
      if (extractElementsList(snap).length > 0) {
        try {
          browserClick(
            { selector: REGION_DROPDOWN_ITEM_SELECTOR, pattern: optionPattern, method: 'native' },
            node,
          );
        } catch (err) {
          throw new AmError(
            'REGION_SELECT_FAILED',
            `WorkBuddy 地区完善页选择地区 ${regionOpt.code} 失败: ${err instanceof Error ? err.message : String(err)}`,
            err,
          );
        }
        selected = true;
        break;
      }
    } catch (err) {
      if (err instanceof AmError) throw err;
    }
    am.runtime.sleep({ ms: 250 });
  }

  if (!selected) {
    throw new AmError(
      'REGION_OPTION_NOT_FOUND',
      `WorkBuddy 地区完善页未找到地区选项 ${regionOpt.code}（${regionOpt.chineseName} / ${regionOpt.englishName}）`,
    );
  }

  am.runtime.sleep({ ms: 300 });
  try {
    browserClick(
      { selector: SELECT_ACCOUNT_BUTTON_SELECTOR, pattern: SELECT_ACCOUNT_CONTINUE_REGEX, method: 'native' },
      node,
    );
  } catch (err) {
    throw new AmError(
      'REGION_SUBMIT_FAILED',
      `WorkBuddy 地区完善页提交地区 ${regionOpt.code} 失败: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }
}

export function driveStandaloneGoogleOAuth(email: string, node?: ControlNode): void {
  const targetEmail = String(email ?? '').trim().toLowerCase();
  const deadline = am.runtime.now().unixMs + 60_000;

  while (am.runtime.now().unixMs < deadline) {
    const state = readBrowserState(node);
    if (isWorkBuddyHost(state.url)) {
      return;
    }
    const ready = state.readyState.trim().toLowerCase();
    if (state.pendingUrl.trim() !== '' || (ready === 'loading' && state.text.trim() === '')) {
      am.runtime.sleep({ ms: 350 });
      continue;
    }
    const parsed = parseUrlSafe(state.url);
    if (!parsed) {
      am.runtime.sleep({ ms: 350 });
      continue;
    }
    const host = parsed.hostname.trim().toLowerCase();
    const path = parsed.pathname.trim().toLowerCase();
    if (host !== 'accounts.google.com') {
      am.runtime.sleep({ ms: 350 });
      continue;
    }

    if (path.includes('/accountchooser')) {
      if (!targetEmail) {
        throw new AmError('MISSING_EMAIL', 'Google OAuth 选号缺少目标邮箱');
      }
      try {
        browserClick(
          { selector: `[data-identifier="${targetEmail}"], [data-email="${targetEmail}"]`, method: 'native' },
          node,
        );
      } catch {
        try {
          browserClick({ selector: '[role="link"], li, button', text: targetEmail, method: 'native' }, node);
        } catch {
          throw new AmError(
            'GOOGLE_ACCOUNT_NOT_SIGNED_IN',
            `WorkBuddy Google OAuth 账号选择页未找到已登录账号 ${targetEmail}，请先在谷歌账号管理中完成登录并开启 WB 授权`,
          );
        }
      }
    } else if (path.includes('/confirmidentifier')) {
      try {
        browserClick(
          {
            selector: '#identifierNext button, div[jsname="Njthtb"] button, button[type="submit"]',
            method: 'native',
          },
          node,
        );
      } catch (err) {
        throw new AmError(
          'GOOGLE_CONFIRM_FAILED',
          `WorkBuddy Google OAuth 确认账号失败: ${err instanceof Error ? err.message : String(err)}`,
          err,
        );
      }
    } else if (path.includes('/oauth/') || path.includes('/signin/oauth')) {
      try {
        browserClick(
          {
            selector: 'button, [role="button"]',
            pattern: '(?i)^\\s*(continue|allow|confirm|继续|允许|确认|続行|許可)\\s*$',
            method: 'native',
          },
          node,
        );
      } catch {
        am.runtime.sleep({ ms: 500 });
        continue;
      }
    } else if (path.includes('/identifier') || path.includes('/challenge/')) {
      throw new AmError(
        'GOOGLE_CHALLENGE_REQUIRED',
        `Google 账号 ${targetEmail} 当前会话未登录或触发二次验证（${state.url}），请使用「谷歌账号管理」工作流开启 WB 授权`,
      );
    }

    am.runtime.sleep({ ms: 600 });
  }

  throw new AmError('GOOGLE_OAUTH_TIMEOUT', '等待 WorkBuddy Google OAuth 授权完成超时');
}

export function authorizeInBrowser(req: BrowserAuthRequest): AuthPollResult {
  const method = normalizeLoginMethod(req.loginMethod);
  const driveProviderAuth =
    req.driveProviderAuth ?? (() => driveStandaloneGoogleOAuth(req.accountEmail, req.node));
  const pageTimeoutMs = req.pageWaitTimeoutMs && req.pageWaitTimeoutMs > 0 ? req.pageWaitTimeoutMs : DEFAULT_PAGE_WAIT_TIMEOUT_MS;
  const pollTimeoutMs = req.pollTimeoutMs && req.pollTimeoutMs > 0 ? req.pollTimeoutMs : DEFAULT_POLL_TIMEOUT_MS;

  const session = startAuth(req.gateway);
  am.log.info(`已从 WorkBuddy 网关获取授权地址（版本:${session.realm}，地区:${req.gateway.region}），正在打开授权页。`);

  try {
    openWorkBuddyUrl(session.authUrl, req.openUrl, req.node);
  } catch (err) {
    throw new AmError(
      'OPEN_AUTH_URL_FAILED',
      `打开 WorkBuddy 授权页失败: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }

  let loginClickAttempts = 0;
  let selectAccountTried = false;
  let regionSubmitted = false;

  for (let step = 0; step < 20; step++) {
    let state = readBrowserState(req.node);
    let kind = classifyPage(state.url, state.text);

    if (!isWorkBuddyPageActionable(state, kind)) {
      const settled = waitWorkBuddyPageSettled(req, session.state, session.authUrl, pageTimeoutMs);
      if (
        settled.kind === PageKind.LoginStarted ||
        (settled.kind !== PageKind.Unknown && settled.kind !== PageKind.AuthTransition)
      ) {
        kind = settled.kind;
        state = settled.state;
      } else {
        try {
          const pollRes = pollAuthOnce(req.gateway, session.state);
          if (pollRes.status === 'success') {
            return pollRes;
          }
        } catch {
          // Ignore and surface unrecognized page
        }
        throw new AmError('UNRECOGNIZED_PAGE', `WorkBuddy 授权页停留在未识别页面: ${settled.state.url}`);
      }
    }

    switch (kind) {
      case PageKind.Login:
        if (loginClickAttempts >= 2) {
          throw new AmError(
            'LOGIN_LOOP',
            `WorkBuddy 登录页多次触发 ${method} 登录仍未进入授权流程: ${state.url}`,
          );
        }
        loginClickAttempts++;
        am.log.info(`WorkBuddy 登录页已就绪，正在触发 ${method} 授权登录。`);
        triggerWorkBuddyGoogleLogin(req, session.authUrl, pageTimeoutMs);
        break;

      case PageKind.ProviderAuth:
        driveProviderAuth();
        break;

      case PageKind.AuthTransition: {
        const settled = waitWorkBuddyPageSettled(req, session.state, '', pageTimeoutMs);
        if (settled.kind === PageKind.AuthTransition || settled.kind === PageKind.Unknown) {
          try {
            const pollRes = pollAuthOnce(req.gateway, session.state);
            if (pollRes.status === 'success') {
              return pollRes;
            }
          } catch {
            // Surface transition timeout
          }
          throw new AmError('AUTH_TRANSITION_TIMEOUT', `WorkBuddy 授权回跳过渡超时: ${settled.state.url}`);
        }
        break;
      }

      case PageKind.SelectAccount: {
        if (!selectAccountTried) {
          selectAccountTried = true;
          am.log.info('WorkBuddy 进入账号选择/回跳页，等待自动完成或确认账号。');
          const auto = waitWorkBuddyLeaveSelectAccount(req, session.state, DEFAULT_SELECT_ACCOUNT_AUTO_WAIT_MS);
          if (auto.done) {
            if (auto.result) return auto.result;
            continue;
          }
        }
        try {
          confirmWorkBuddySelectAccount(req.node);
        } catch (err) {
          try {
            const pollRes = pollAuthOnce(req.gateway, session.state);
            if (pollRes.status === 'success') {
              return pollRes;
            }
          } catch {
            // Surface click error
          }
          throw err;
        }
        const afterClick = waitWorkBuddyLeaveSelectAccount(req, session.state, 10_000);
        if (afterClick.done && afterClick.result) {
          return afterClick.result;
        }
        break;
      }

      case PageKind.RegisterRegion:
        if (regionSubmitted) {
          if (waitWorkBuddyLeavePath('/login/register/user/complete', 12_000, req.node)) {
            continue;
          }
          throw new AmError(
            'REGION_STUCK',
            `WorkBuddy 提交注册地区（${req.gateway.region}）后仍停留在地区完善页`,
          );
        }
        regionSubmitted = true;
        am.log.info(`WorkBuddy 进入新账号地区完善页，正在显式选择地区 ${req.gateway.region} 并提交。`);
        submitWorkBuddyRegisterRegion(req.gateway.region, req.node);
        waitWorkBuddyLeavePath('/login/register/user/complete', 15_000, req.node);
        break;

      case PageKind.LoginStarted:
        am.log.info(`WorkBuddy 浏览器已到达授权完成页，正在轮询网关确认入库与地区注册（${req.gateway.region}）。`);
        return waitForAuthCompletion(req.gateway, session.state, DEFAULT_POLL_INTERVAL_MS, pollTimeoutMs);

      case PageKind.NoPermission:
        throw new AmError('NO_PERMISSION', `WorkBuddy 授权被拒绝（无权限页面: ${state.url}）`);

      case PageKind.AccessRestricted:
        throw new AmError('ACCESS_RESTRICTED', `WorkBuddy 账号访问受限（安全策略限制，页面: ${state.url}）`);

      default:
        throw new AmError('UNKNOWN_PAGE', `WorkBuddy 授权流进入未知页面: ${state.url}`);
    }
  }

  throw new AmError('MAX_STEPS_EXCEEDED', 'WorkBuddy 授权步骤超出上限');
}
