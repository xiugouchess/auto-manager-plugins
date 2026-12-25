import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserClick,
  browserFill,
  browserFillCode,
  browserGetState,
  browserOpenURLNoWait,
  controlNodesInitBrowser,
  httpRequest,
  resolveAccountPool,
  touchAccount,
} from '@am/compat';
import {
  NODE_FILL_IDENTIFIER,
  NODE_FILL_PASSWORD,
  NODE_HANDLE_TWO_FACTOR,
  NODE_INITIALIZE,
  NODE_LOGIN_SUCCESS,
  NODE_OPEN_LOGIN_PAGE,
  SIGNAL_CONTINUE,
  SIGNAL_FAILED,
  SIGNAL_IDENTIFIER_REQUIRED,
  SIGNAL_LOGGED_IN,
  SIGNAL_PASSWORD_REQUIRED,
  SIGNAL_TWO_FACTOR_REQUIRED,
} from '../contract.ts';
import { acquireLocalTwoFACode, errorMessage } from '../runtime.ts';
import { extractGoogleEmails } from './login_page_probe.ts';
import {
  BROWSER_TRANSITION_PENDING,
  BROWSER_TRANSITION_REACHED,
  runBrowserTransition,
} from './transition.ts';

const GOOGLE_LOGIN_URL = 'https://accounts.google.com/';
const GOOGLE_IDENTIFIER_SELECTOR = 'input[type=email]';
const GOOGLE_PASSWORD_SELECTOR = 'input[type=password]';
const GOOGLE_TWO_FACTOR_SELECTOR = 'input[type=tel]';
const GOOGLE_IDENTIFIER_NEXT_BUTTON = '#identifierNext';
const GOOGLE_PASSWORD_NEXT_BUTTON = '#passwordNext';
const GOOGLE_TWO_FACTOR_NEXT_BUTTON = '#totpNext';

function inputStr(input: Record<string, unknown> | undefined, key: string): string {
  const v = input?.[key];
  return typeof v === 'string' ? v.trim() : '';
}

function externalFailedOutcome(err: unknown): NodeOutcome {
  const message = errorMessage(err);
  return {
    status: 'failed',
    signal: SIGNAL_FAILED,
    resultCode: 'failure',
    resultMessage: message,
    data: { error: message },
  };
}

function isSignedOutMyAccountPrompt(bodyText: string): boolean {
  const textLower = String(bodyText ?? '').toLowerCase();
  return (
    textLower.includes('sign in to continue') ||
    textLower.includes('登录以继续') ||
    textLower.includes('登录 google 账号') ||
    textLower.includes('转到 google 账号') ||
    textLower.includes('sign in to your google account')
  );
}

export function isSignedInPage(
  rawURL: string,
  bodyText: string,
  expectedEmail?: string,
): boolean {
  const trimmed = String(rawURL ?? '').trim();
  const uLower = trimmed.toLowerCase();
  let isMyAccount = false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.trim().toLowerCase();
    const path = parsed.pathname.trim().toLowerCase();
    if ((host === 'accounts.google.com' || host === 'www.google.com') && path.includes('/account/about')) {
      return false;
    }
    isMyAccount = host === 'myaccount.google.com' && !path.startsWith('/intro');
  } catch {
    isMyAccount = uLower.includes('myaccount.google.com') && !uLower.includes('/intro');
  }
  if (!isMyAccount) {
    return false;
  }
  if (isSignedOutMyAccountPrompt(bodyText)) {
    return false;
  }
  const want = String(expectedEmail ?? '').trim().toLowerCase();
  if (want) {
    const emails = extractGoogleEmails(String(bodyText ?? '')).map((e) => e.toLowerCase());
    if (emails.length > 0 && !emails.includes(want)) {
      return false;
    }
  }
  return true;
}

export function classifyGoogleAuthPage(
  rawURL: string,
  bodyText: string,
  expectedEmail?: string,
): string {
  const urlLower = String(rawURL ?? '').trim().toLowerCase();
  const textLower = String(bodyText ?? '').toLowerCase();
  if (
    urlLower.includes('disabled') ||
    textLower.includes('your account has been disabled') ||
    textLower.includes('账号已被停用')
  ) {
    return SIGNAL_FAILED;
  }
  if (
    urlLower.includes('challenge/totp') ||
    urlLower.includes('challenge/ipp') ||
    urlLower.includes('challenge/iap')
  ) {
    return SIGNAL_TWO_FACTOR_REQUIRED;
  }
  if (urlLower.includes('challenge/pwd')) {
    return SIGNAL_PASSWORD_REQUIRED;
  }
  if (urlLower.includes('challenge/kpe') || urlLower.includes('challenge/selection')) {
    return SIGNAL_TWO_FACTOR_REQUIRED;
  }
  if (
    urlLower.includes('signin/v2/identifier') ||
    urlLower.includes('/v3/signin/identifier') ||
    urlLower.includes('servicelogin')
  ) {
    return SIGNAL_IDENTIFIER_REQUIRED;
  }
  if (isSignedInPage(rawURL, bodyText, expectedEmail)) {
    return SIGNAL_LOGGED_IN;
  }
  return SIGNAL_CONTINUE;
}

function probeProtocolLogin(input: Record<string, unknown>): NodeOutcome | null {
  let entryURL = inputStr(input, 'entryURL');
  if (!entryURL) entryURL = 'https://myaccount.google.com/';
  const cookieHeader = inputStr(input, 'cookieHeader');
  if (!cookieHeader) return null;
  const expectedEmail = inputStr(input, 'email');
  try {
    const res = httpRequest({
      method: 'GET',
      url: entryURL,
      headers: { Cookie: cookieHeader },
      followRedirects: true,
      timeoutMs: 15_000,
    });
    const finalURL = String(res.finalUrl ?? '').trim() || entryURL;
    if (res.status >= 200 && res.status < 300 && isSignedInPage(finalURL, res.text(), expectedEmail)) {
      return {
        status: 'success',
        signal: SIGNAL_LOGGED_IN,
        resultCode: 'success',
        data: {
          email: expectedEmail,
          url: finalURL,
        },
      };
    }
  } catch {
    return null;
  }
  return null;
}

function waitGoogleAuthPageReady(previousURL?: string): void {
  const prev = String(previousURL ?? '').trim();
  runBrowserTransition(
    { timeoutMs: 10_000, pollIntervalMs: 250 },
    null,
    () => browserGetState(),
    (state) => {
      const pending = String(state.pendingUrl ?? '').trim();
      const ready = String(state.readyState ?? '').trim().toLowerCase();
      const curURL = String(state.url ?? '').trim();
      if (pending !== '' || ready === 'loading') {
        return BROWSER_TRANSITION_PENDING;
      }
      if (prev && curURL === prev && ready === '') {
        return BROWSER_TRANSITION_PENDING;
      }
      return BROWSER_TRANSITION_REACHED;
    },
  );
}

function currentPageOutcome(input: Record<string, unknown>): NodeOutcome {
  const state = browserGetState();
  const url = String(state.url ?? '');
  const text = String(state.text ?? '');
  const expectedEmail = inputStr(input, 'email');
  const signal = classifyGoogleAuthPage(url, text, expectedEmail);
  if (signal === SIGNAL_FAILED) {
    return externalFailedOutcome(new Error(`Google account is disabled or unavailable at ${url}`));
  }
  const data: Record<string, unknown> = { url };
  if (signal === SIGNAL_LOGGED_IN) {
    data.email = expectedEmail;
  }
  return {
    status: 'success',
    signal,
    resultCode: 'success',
    data,
  };
}

function fillAndContinue(selector: string, button: string, value: string): void {
  const previousURL = String(browserGetState().url ?? '');
  browserFill(selector, value);
  browserClick({ selector: button, method: 'native' });
  waitGoogleAuthPageReady(previousURL);
}

export function isExternalGoogleAuthRequest(req: NodeRequest): boolean {
  const task = (req.task && typeof req.task === 'object' ? req.task : {}) as { moduleId?: string };
  const moduleId = String(task.moduleId ?? '').trim();
  // When called inside a cross-plugin flow or standalone google:<nodeId> invocation, moduleId is not 'google'.
  // Direct unit tests of google workflow always supply moduleId='google' or task.config.runtime.workflow.
  if (moduleId === 'google') return false;
  if (moduleId !== '') return true;
  const cfg = (req.task && typeof req.task === 'object' ? (req.task as { config?: { runtime?: { workflow?: string } } }).config : undefined);
  return !String(cfg?.runtime?.workflow ?? '').trim();
}

export function executeExternalGoogleAuthNode(req: NodeRequest): NodeOutcome {
  const nodeId = String(req.definitionNodeId || req.nodeId || '').trim();
  const input = (req.input ?? {}) as Record<string, unknown>;
  try {
    switch (nodeId) {
      case NODE_INITIALIZE: {
        const pool = inputStr(input, 'pool') || 'google';
        const accountId = inputStr(input, 'accountId');
        const email = inputStr(input, 'email');
        const taskObj = (req.task && typeof req.task === 'object' ? req.task : {}) as {
          id?: string;
          workerId?: string;
          executionId?: string;
          moduleId?: string;
        };
        const leaseId = String(taskObj.workerId || taskObj.executionId || taskObj.id || 'googleauth').trim();
        const leaseScope = String(taskObj.id || leaseId).trim();
        const taskType = String(taskObj.moduleId || 'google').trim() || 'google';
        resolveAccountPool({
          taskType,
          taskId: leaseId,
          leaseScope,
          pool: 'manual',
          accountSelectionMode: 'auto',
          manualAccountPools: [pool],
          includeUnavailableAccounts: true,
          ...(accountId ? { manualAccountRef: { pool, id: accountId } } : {}),
          ...(email ? { manualAccountEmail: email } : {}),
        });
        controlNodesInitBrowser({
          persistenceMode: accountId ? 'account' : 'temporary',
          ...(accountId ? { accountRef: { pool, id: accountId } } : {}),
        });
        return { status: 'success', signal: SIGNAL_CONTINUE, resultCode: 'success' };
      }
      case NODE_OPEN_LOGIN_PAGE: {
        if (inputStr(input, 'mode').toLowerCase() === 'protocol') {
          const probed = probeProtocolLogin(input);
          if (probed) return probed;
        }
        const entryURL = inputStr(input, 'entryURL') || GOOGLE_LOGIN_URL;
        browserOpenURLNoWait(entryURL);
        waitGoogleAuthPageReady();
        return currentPageOutcome(input);
      }
      case NODE_FILL_IDENTIFIER:
        fillAndContinue(GOOGLE_IDENTIFIER_SELECTOR, GOOGLE_IDENTIFIER_NEXT_BUTTON, inputStr(input, 'email'));
        return currentPageOutcome(input);
      case NODE_FILL_PASSWORD:
        fillAndContinue(GOOGLE_PASSWORD_SELECTOR, GOOGLE_PASSWORD_NEXT_BUTTON, inputStr(input, 'password'));
        return currentPageOutcome(input);
      case NODE_HANDLE_TWO_FACTOR: {
        const secret = inputStr(input, 'twoFactorSecret');
        if (!secret) {
          throw new Error('2FA secret is required (twoFactorSecret)');
        }
        const { code } = acquireLocalTwoFACode(secret);
        if (!code.trim()) {
          throw new Error('2FA code is empty');
        }
        const previousURL = String(browserGetState().url ?? '');
        browserFillCode(code.trim());
        browserClick({ selector: GOOGLE_TWO_FACTOR_NEXT_BUTTON, method: 'native' });
        waitGoogleAuthPageReady(previousURL);
        return currentPageOutcome(input);
      }
      case NODE_LOGIN_SUCCESS: {
        const state = browserGetState();
        const url = String(state.url ?? '');
        const text = String(state.text ?? '');
        const expectedEmail = inputStr(input, 'email');
        if (!isSignedInPage(url, text, expectedEmail)) {
          return {
            status: 'success',
            signal: SIGNAL_CONTINUE,
            resultCode: 'success',
            data: { url },
          };
        }
        const pool = inputStr(input, 'pool');
        const accountId = inputStr(input, 'accountId');
        touchAccount({ pool, id: accountId });
        return {
          status: 'success',
          signal: SIGNAL_LOGGED_IN,
          resultCode: 'success',
          data: {
            email: expectedEmail,
            url,
          },
        };
      }
      default:
        throw new Error(`unknown Google Auth node "${nodeId}"`);
    }
  } catch (err) {
    return externalFailedOutcome(err);
  }
}
