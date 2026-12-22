import { browserClick, browserQueryElements, type ControlNode } from '@am/compat';
import { appendLog } from '../runtime.ts';
import {
  GOOGLE_LOGIN_PAGE,
  classifyGoogleLoginPage,
  extractGoogleEmail,
  googleLoginPageLabel,
  probeGoogleLoginPage,
  probeGoogleLoginPageWithNavRetry,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import { getGoogleBrowserState, reloadGoogleStalledPage, type NavRetryFlag } from './navigation_error.ts';
import {
  BROWSER_TRANSITION_INITIAL_TIMEOUT_MS,
  BROWSER_TRANSITION_PENDING,
  BROWSER_TRANSITION_REACHED,
  BROWSER_TRANSITION_REFRESH_RETRY_TIMEOUT_MS,
  BROWSER_TRANSITION_SAME_URL_SETTLE_DELAY_MS,
  runBrowserTransition,
  runBrowserTransitionWithRefreshRetry,
} from './transition.ts';

const GOOGLE_ACCOUNT_CHOOSER_ACTION_SELECTOR =
  'button, [role="button"], [role="link"], a, div[data-identifier], [data-email], li';
const GOOGLE_PRIMARY_CLICK_WAIT_TIMEOUT_MS = 12_000;
const GOOGLE_PRIMARY_CLICK_POLL_INTERVAL_MS = 250;

export class GoogleConfirmIdentifierMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleConfirmIdentifierMismatchError';
  }
}

export function googleUseAnotherAccountPattern(): string {
  return '(?i)^\\s*(use another account|add account|使用其他账号|使用其他帐号|添加账号|添加帐号|ใช้บัญชีอื่น|เพิ่มบัญชี|gunakan akun lain|tambahkan akun|sử dụng một tài khoản khác|thêm tài khoản|別のアカウントを使用|別のアカウントを使う|アカウントを追加|他のアカウントを使用|다른 계정 사용|계정 추가)\\s*$';
}

export function cssStringValue(value: string): string {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface GoogleClickTarget {
  selector: string;
  text?: string;
  pattern?: string;
}

export function waitAndClickGooglePrimaryOrFallback(
  node: ControlNode,
  primarySelectors: string[],
  fallbackSelector: string,
  fallbackPattern: string,
): boolean {
  const selectors = primarySelectors.map((s) => s.trim()).filter(Boolean);
  const res = runBrowserTransition<GoogleClickTarget>(
    { timeoutMs: GOOGLE_PRIMARY_CLICK_WAIT_TIMEOUT_MS, pollIntervalMs: GOOGLE_PRIMARY_CLICK_POLL_INTERVAL_MS },
    null,
    () => {
      if (selectors.length > 0) {
        const query =
          selectors.length === 1
            ? { selector: selectors[0], visibleOnly: true, enabledOnly: true, max: 20 }
            : { selectors, visibleOnly: true, enabledOnly: true, max: 20 };
        const elements = browserQueryElements(query, node);
        if (elements.length > 0) {
          for (const sel of selectors) {
            const matched = elements.filter((el) => el.selector === sel);
            if (matched.length > 0) {
              const target: GoogleClickTarget = { selector: sel };
              if (matched.length > 1) {
                const lastText = String(matched[matched.length - 1].text ?? '').trim();
                if (lastText) target.text = lastText;
              }
              return target;
            }
          }
        }
      }
      if (fallbackSelector && fallbackPattern) {
        const elements = browserQueryElements(
          {
            selector: fallbackSelector,
            pattern: fallbackPattern,
            visibleOnly: true,
            enabledOnly: true,
            max: 1,
          },
          node,
        );
        if (elements.length > 0) {
          return { selector: fallbackSelector, pattern: fallbackPattern };
        }
      }
      return { selector: '' };
    },
    (target) => (target.selector ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  if (!res.matched || !res.observation.selector) {
    return false;
  }
  browserClick(
    {
      selector: res.observation.selector,
      text: res.observation.text,
      pattern: res.observation.pattern,
      method: 'dom',
    },
    node,
  );
  return true;
}

function googleConfirmIdentifierEmail(node: ControlNode, probe: GoogleLoginPageProbe): string {
  if (probe.signedInEmail.trim()) return probe.signedInEmail.trim();
  const fromText = extractGoogleEmail(probe.text);
  if (fromText) return fromText;
  const elements = browserQueryElements(
    {
      selector: '[data-email], [data-profile-identifier], [data-identifier]',
      visibleOnly: true,
      enabledOnly: false,
      max: 10,
    },
    node,
  );
  const candidates = new Set<string>();
  for (const el of elements) {
    for (const c of [el.value, el.text, el.ariaLabel, el.title]) {
      const email = extractGoogleEmail(String(c ?? ''));
      if (email) candidates.add(email);
    }
  }
  return candidates.size === 1 ? [...candidates][0] : '';
}

export function confirmGoogleIdentifier(node: ControlNode, before: GoogleLoginPageProbe, email: string): void {
  confirmGoogleIdentifierAndWait(node, before, email);
}

export function confirmGoogleIdentifierAndWait(
  node: ControlNode,
  before: GoogleLoginPageProbe,
  email: string,
): { probe: GoogleLoginPageProbe; page: string } {
  const targetEmail = String(email ?? '').trim().toLowerCase();
  let curBefore = before;
  if (!curBefore.url.trim()) {
    curBefore = probeGoogleLoginPage(node);
  }
  if (targetEmail) {
    const displayed = googleConfirmIdentifierEmail(node, curBefore);
    if (displayed && displayed.toLowerCase() !== targetEmail) {
      throw new GoogleConfirmIdentifierMismatchError(
        `Google 账号确认页邮箱与目标账号不一致: 当前确认邮箱 ${displayed}，目标账号 ${targetEmail}`,
      );
    }
  }
  const nextPattern =
    '(?i)^\\s*(next|continue|下一步|继续|次へ|続行|ถัดไป|ดำเนินการต่อ|berikutnya|lanjutkan|tiếp theo|tiếp tục|다음)\\s*$';
  const clickNext = () => {
    const clicked = waitAndClickGooglePrimaryOrFallback(
      node,
      ['#identifierNext button', 'div[jsname="Njthtb"] button', 'button[type="submit"]'],
      'button, [role="button"]',
      nextPattern,
    );
    if (!clicked) {
      browserClick({ selector: 'button, [role="button"]', pattern: nextPattern, method: 'dom' }, node);
    }
  };
  clickNext();
  return waitGoogleKnownPageChangeWithRetry(node, curBefore, GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER, clickNext);
}

export function selectGoogleAccount(node: ControlNode, email: string): void {
  selectGoogleAccountAndWait(node, undefined, email);
}

export function selectGoogleAccountAndWait(
  node: ControlNode,
  before: GoogleLoginPageProbe | undefined,
  email: string,
): { probe: GoogleLoginPageProbe; page: string } {
  const cleanEmail = String(email ?? '').trim().toLowerCase();
  if (!cleanEmail) {
    throw new Error('Google 账号邮箱为空，无法选择账号');
  }
  const curBefore = before && before.url.trim() ? before : probeGoogleLoginPage(node);
  const clickAccount = () => {
    if (clickGoogleAccountByEmail(node, cleanEmail)) return;
    browserClick(
      {
        selector: GOOGLE_ACCOUNT_CHOOSER_ACTION_SELECTOR,
        pattern: googleUseAnotherAccountPattern(),
        method: 'dom',
      },
      node,
    );
  };
  clickAccount();
  return waitGoogleKnownPageChangeWithRetry(node, curBefore, GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT, clickAccount);
}

function clickGoogleAccountByEmail(node: ControlNode, email: string): boolean {
  const primarySelectors = [
    `[data-identifier="${cssStringValue(email)}"]`,
    `[data-email="${cssStringValue(email)}"]`,
  ];
  const emailPattern = `(?i)${escapeRegExp(email)}`;
  const res = runBrowserTransition<GoogleClickTarget>(
    { timeoutMs: GOOGLE_PRIMARY_CLICK_WAIT_TIMEOUT_MS, pollIntervalMs: GOOGLE_PRIMARY_CLICK_POLL_INTERVAL_MS },
    null,
    () => {
      const elements = browserQueryElements(
        { selectors: primarySelectors, visibleOnly: true, enabledOnly: true, max: 10 },
        node,
      );
      if (elements.length > 0) {
        for (const sel of primarySelectors) {
          if (elements.some((el) => el.selector === sel)) {
            return { selector: sel };
          }
        }
      }
      const textMatched = browserQueryElements(
        {
          selector: GOOGLE_ACCOUNT_CHOOSER_ACTION_SELECTOR,
          pattern: emailPattern,
          visibleOnly: true,
          enabledOnly: true,
          max: 1,
        },
        node,
      );
      if (textMatched.length > 0) {
        return { selector: GOOGLE_ACCOUNT_CHOOSER_ACTION_SELECTOR, pattern: emailPattern };
      }
      try {
        const other = browserQueryElements(
          { selector: '[data-identifier], [data-email]', visibleOnly: true, enabledOnly: true, max: 1 },
          node,
        );
        if (other.length > 0) return { selector: '__fallback__' };
      } catch {
        // ignore
      }
      try {
        const useAnother = browserQueryElements(
          {
            selector: GOOGLE_ACCOUNT_CHOOSER_ACTION_SELECTOR,
            pattern: googleUseAnotherAccountPattern(),
            visibleOnly: true,
            enabledOnly: true,
            max: 1,
          },
          node,
        );
        if (useAnother.length > 0) return { selector: '__fallback__' };
      } catch {
        // ignore
      }
      return { selector: '' };
    },
    (target) => (target.selector ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  if (!res.matched || !res.observation.selector || res.observation.selector === '__fallback__') {
    return false;
  }
  browserClick(
    {
      selector: res.observation.selector,
      pattern: res.observation.pattern,
      method: 'dom',
    },
    node,
  );
  return true;
}

export function waitGoogleKnownPageChange(
  node: ControlNode,
  before: GoogleLoginPageProbe,
  beforePage: string,
): { probe: GoogleLoginPageProbe; page: string } {
  return waitGoogleKnownPageChangeWithRetry(node, before, beforePage, undefined);
}

export function waitGoogleKnownPageChangeWithRetry(
  node: ControlNode,
  before: GoogleLoginPageProbe,
  beforePage: string,
  retryAction?: () => void,
): { probe: GoogleLoginPageProbe; page: string } {
  const navRefreshed: NavRetryFlag = { retried: false };
  const beforeURL = before.url.trim();
  const res = runBrowserTransitionWithRefreshRetry(
    () => probeGoogleLoginPageWithNavRetry(node, navRefreshed),
    (probe) => {
      const page = classifyGoogleLoginPage(probe);
      return page !== GOOGLE_LOGIN_PAGE.UNKNOWN && (page !== beforePage || probe.url.trim() !== beforeURL);
    },
    {
      pollIntervalMs: 250,
      initialTimeoutMs: BROWSER_TRANSITION_INITIAL_TIMEOUT_MS,
      retryTimeoutMs: BROWSER_TRANSITION_REFRESH_RETRY_TIMEOUT_MS,
      sameURLSettleDelayMs: BROWSER_TRANSITION_SAME_URL_SETTLE_DELAY_MS,
      fallbackURL: beforeURL,
      getState: () => getGoogleBrowserState(node, navRefreshed),
      reload: (targetURL) =>
        reloadGoogleStalledPage(
          node,
          targetURL,
          `等待 Google 页面从${googleLoginPageLabel(beforePage)}跳转超时（可能网络波动）`,
        ),
      isSamePage: retryAction ? (probe) => classifyGoogleLoginPage(probe) === beforePage : undefined,
      onReplayAction: retryAction
        ? () => appendLog('info', `页面刷新后仍停留在${googleLoginPageLabel(beforePage)}，正在重新执行一次提交。`)
        : undefined,
      replayAction: retryAction ? () => retryAction() : undefined,
    },
  );
  const probe = res.observation;
  const page = classifyGoogleLoginPage(probe);
  if (res.matched) return { probe, page };
  if (res.refreshed) {
    throw new Error(`等待 Google 页面从${googleLoginPageLabel(beforePage)}跳转超时（已刷新重试一次）: ${probe.url.trim()}`);
  }
  throw new Error(`等待 Google 页面从${googleLoginPageLabel(beforePage)}跳转超时: ${probe.url.trim()}`);
}
