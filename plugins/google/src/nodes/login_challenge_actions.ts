import {
  browserClick,
  browserFill,
  browserFillCode,
  browserFillFirst,
  browserGetState,
  browserQueryElements,
  type BrowserElement,
  type ControlNode,
} from '@am/compat';
import { RUNTIME_SIGNAL_CONTINUE } from '../contract.ts';
import {
  acquireLocalTwoFACode,
  appendLog,
  errorMessage,
  findGoogleByEmail,
  getAccountBinding,
  googleTwoFASecretsEqual,
  setStateString,
  stateValue,
  STATE_DB_TWO_FACTOR_SECRET,
  STATE_RECOVERY_EMAIL,
  STATE_TWO_FACTOR_SECRET,
  STATE_VERIFIED_TWO_FACTOR_SECRET,
  type GoogleAccountRecord,
} from '../runtime.ts';
import { waitAndClickGooglePrimaryOrFallback } from './account_chooser.ts';
import {
  GOOGLE_ACTIVE_SPINNER_SELECTOR,
  GOOGLE_CHALLENGE_ERROR_SELECTOR,
  GOOGLE_CHALLENGE_OPTION_SELECTOR,
  GOOGLE_LOGIN_PAGE,
  GOOGLE_PASSWORD_REJECTED_SELECTOR,
  GOOGLE_RECOVERY_EMAIL_INPUT_SELECTOR,
  GOOGLE_RECOVERY_EMAIL_REJECTED_SELECTOR,
  GOOGLE_TOTP_INPUT_SELECTOR,
  GOOGLE_TOTP_REJECTED_SELECTOR,
  containsAny,
  googlePasswordRejectedText,
  probeGoogleLoginPage,
  waitGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import { getGoogleBrowserState, type NavRetryFlag } from './navigation_error.ts';
import {
  BROWSER_TRANSITION_PENDING,
  BROWSER_TRANSITION_REACHED,
  runBrowserTransition,
} from './transition.ts';

const GOOGLE_TWO_FA_MAX_ATTEMPTS_PER_SECRET = 2;

export const GOOGLE_TWO_FA_STATUS = {
  SUBMITTED: 'submitted',
  REJECTED: 'rejected',
  UNAVAILABLE: 'unavailable',
  ERROR: 'error',
} as const;

export interface GoogleTwoFAResult {
  status: string;
  reason: string;
}

export const GOOGLE_TOTP_CODE_INPUT_SELECTORS = [
  '#totpPin',
  'input[name="totpPin"]',
  'input[autocomplete="one-time-code"]',
];

export const GOOGLE_CHALLENGE_ALTERNATE_OPTION_PATTERN =
  '(?i)(try another way|more ways to verify|choose another option|use another method|尝试其他方式|试试其他方式|其他验证方式|更多验证方式|选择其他方式|换一种方式|別の方法|他の確認方法)';

const GOOGLE_NEW_PHONE_SELECTION_SELECTORS = [
  '[data-challengetype="9"]:not([data-accountrecovery="true"])',
  '[data-challengetype="39"]:not([data-accountrecovery="true"])',
  '[data-challengetype="17"][data-action="selectchallenge"]:not([data-accountrecovery="true"])',
];

export function firstPresentSelector(elements: BrowserElement[], ...selectors: string[]): string {
  for (const sel of selectors) {
    if (elements.some((el) => el.selector === sel)) return sel;
  }
  return '';
}

export function tryGoogleTwoFA(node: ControlNode, email: string): GoogleTwoFAResult {
  const primarySecret = stateValue(STATE_TWO_FACTOR_SECRET);
  const res = tryGoogleTwoFAWithSecretAttempts(
    node,
    email,
    primarySecret,
    GOOGLE_TWO_FA_MAX_ATTEMPTS_PER_SECRET,
  );
  if (res.status === GOOGLE_TWO_FA_STATUS.SUBMITTED) {
    if (primarySecret) setStateString(STATE_VERIFIED_TWO_FACTOR_SECRET, primarySecret);
    return res;
  }
  if (res.status === GOOGLE_TWO_FA_STATUS.REJECTED) {
    const fallbackSecret = stateValue(STATE_DB_TWO_FACTOR_SECRET);
    if (fallbackSecret && !googleTwoFASecretsEqual(fallbackSecret, primarySecret)) {
      appendLog('warn', '任务配置的 Google 2FA 验证码连续 2 次验证失败，尝试使用账号池已有 2FA 密钥重试。');
      const fb = tryGoogleTwoFAWithSecretAttempts(
        node,
        email,
        fallbackSecret,
        GOOGLE_TWO_FA_MAX_ATTEMPTS_PER_SECRET,
      );
      if (fb.status === GOOGLE_TWO_FA_STATUS.SUBMITTED) {
        setStateString(STATE_TWO_FACTOR_SECRET, fallbackSecret);
        setStateString(STATE_VERIFIED_TWO_FACTOR_SECRET, fallbackSecret);
        appendLog('info', '已使用账号池已有 2FA 密钥通过验证。');
        return fb;
      }
      const fbReason = fb.reason.trim() || res.reason;
      return {
        status: fb.status === GOOGLE_TWO_FA_STATUS.ERROR ? GOOGLE_TWO_FA_STATUS.ERROR : GOOGLE_TWO_FA_STATUS.REJECTED,
        reason: fbReason,
      };
    }
    return res;
  }
  return res;
}

function tryGoogleTwoFAWithSecretAttempts(
  node: ControlNode,
  _email: string,
  secret: string,
  maxAttempts: number,
): GoogleTwoFAResult {
  const attempts = maxAttempts > 0 ? maxAttempts : 1;
  let lastReason = '';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const res = tryGoogleTwoFAWithSecret(node, secret);
    if (res.status === GOOGLE_TWO_FA_STATUS.SUBMITTED) return res;
    lastReason = res.reason;
    if (res.status !== GOOGLE_TWO_FA_STATUS.REJECTED) return res;
    if (attempt < attempts) {
      appendLog('warn', `Google 2FA 验证码第 ${attempt} 次验证被拒绝（${res.reason}），等待下一周期新验证码重试。`);
    }
  }
  return { status: GOOGLE_TWO_FA_STATUS.REJECTED, reason: lastReason };
}

function tryGoogleTwoFAWithSecret(node: ControlNode, secret: string): GoogleTwoFAResult {
  try {
    waitGoogleSelectorMounted(node, GOOGLE_TOTP_INPUT_SELECTOR, (state) =>
      containsAny(String(state.text ?? '').toLowerCase(), 'enter code', '输入验证码', 'authenticator', '身份验证器'),
    );
  } catch {
    // non-fatal pre-wait
  }
  let code = '';
  try {
    if (!String(secret ?? '').trim()) {
      return { status: GOOGLE_TWO_FA_STATUS.UNAVAILABLE, reason: 'Google 账号未配置本地 2FA 密钥' };
    }
    const otp = acquireLocalTwoFACode(secret);
    code = otp.code.trim();
  } catch (err) {
    return { status: GOOGLE_TWO_FA_STATUS.ERROR, reason: `获取 Google 2FA 验证码失败: ${errorMessage(err)}` };
  }
  if (!code) {
    return { status: GOOGLE_TWO_FA_STATUS.UNAVAILABLE, reason: '2FA 返回空验证码' };
  }
  try {
    fillGoogleTOTPCodeInput(node, code);
  } catch (err) {
    return { status: GOOGLE_TWO_FA_STATUS.ERROR, reason: `填写 Google 2FA 验证码失败: ${errorMessage(err)}` };
  }
  try {
    const submitRes = clickGoogleChallengeNext(
      node,
      GOOGLE_TOTP_REJECTED_SELECTOR,
      googleTOTPChallengeErrorText,
    );
    if (submitRes.pageError) {
      return {
        status: GOOGLE_TWO_FA_STATUS.ERROR,
        reason: formatGoogleTOTPSubmitError(submitRes.errorMsg, submitRes.pageText).message,
      };
    }
    if (submitRes.rejected) {
      return {
        status: GOOGLE_TWO_FA_STATUS.REJECTED,
        reason: formatGoogleTOTPSubmitError(submitRes.errorMsg, submitRes.pageText).message,
      };
    }
    return { status: GOOGLE_TWO_FA_STATUS.SUBMITTED, reason: 'secret' };
  } catch (err) {
    return { status: GOOGLE_TWO_FA_STATUS.ERROR, reason: `提交 Google 2FA 验证码失败: ${errorMessage(err)}` };
  }
}

export function fillGoogleTOTPCodeInput(node: ControlNode, code: string): void {
  try {
    const elements = browserQueryElements(
      { selectors: [...GOOGLE_TOTP_CODE_INPUT_SELECTORS], visibleOnly: true, enabledOnly: true, max: 5 },
      node,
    );
    const sel = firstPresentSelector(elements, ...GOOGLE_TOTP_CODE_INPUT_SELECTORS);
    if (sel) {
      browserFill(sel, code, node);
      return;
    }
  } catch {
    // fallback to fillCode
  }
  browserFillCode(code, node);
}

export interface GoogleChallengeSubmitResult {
  url: string;
  rejected: boolean;
  pageError: boolean;
  errorMsg: string;
  pageText: string;
}

export function clickGoogleChallengeNext(
  node: ControlNode,
  invalidSelector: string,
  matchErrorText?: (msg: string) => boolean,
): GoogleChallengeSubmitResult {
  const state = browserGetState(node);
  const previousURL = String(state.url ?? '').trim();
  const wasInvalid = hasVisibleGoogleElementSafe(node, invalidSelector);
  const wasPageError = googleTOTPUnknownErrorText(String(state.text ?? ''));
  clickGoogleNextButtonOnly(node);
  const submittedAt = Date.now();

  interface SubmitObs {
    url: string;
    invalid: boolean;
    spinner: boolean;
    errorMsg: string;
    pageText: string;
  }
  const isRejected = (obs: SubmitObs) => {
    if (obs.spinner) return false;
    if (!obs.invalid && (!matchErrorText || !matchErrorText(obs.errorMsg))) return false;
    if (wasInvalid && Date.now() - submittedAt < 6_000) return false;
    return true;
  };
  const isPageError = (obs: SubmitObs) => {
    if (obs.spinner || !googleTOTPUnknownErrorText(obs.pageText)) return false;
    if (wasPageError && Date.now() - submittedAt < 6_000) return false;
    return true;
  };

  const navRefreshed: NavRetryFlag = { retried: false };
  const transition = runBrowserTransition<SubmitObs>(
    { timeoutMs: 15_000, pollIntervalMs: 500 },
    null,
    () => {
      const cur = getGoogleBrowserState(node, navRefreshed);
      const curURL = String(cur.url ?? '').trim();
      if (curURL && curURL !== previousURL) {
        return { url: curURL, invalid: false, spinner: false, errorMsg: '', pageText: '' };
      }
      return {
        url: curURL,
        invalid: hasVisibleGoogleElementSafe(node, invalidSelector),
        spinner: hasVisibleGoogleElementSafe(node, GOOGLE_ACTIVE_SPINNER_SELECTOR),
        errorMsg: queryGoogleChallengeErrorMessage(node),
        pageText: String(cur.text ?? ''),
      };
    },
    (obs) => {
      if (obs.url && obs.url !== previousURL) return BROWSER_TRANSITION_REACHED;
      if (isRejected(obs) || isPageError(obs)) return BROWSER_TRANSITION_REACHED;
      return BROWSER_TRANSITION_PENDING;
    },
  );
  const obs = transition.observation;
  if (obs.url && obs.url !== previousURL) {
    return { url: obs.url, rejected: false, pageError: false, errorMsg: '', pageText: '' };
  }
  if (transition.matched && isRejected(obs)) {
    return { url: obs.url, rejected: true, pageError: false, errorMsg: obs.errorMsg, pageText: obs.pageText };
  }
  if (transition.matched && isPageError(obs)) {
    return { url: obs.url, rejected: false, pageError: true, errorMsg: obs.errorMsg, pageText: obs.pageText };
  }
  throw new Error(`等待 Google 登录页面从 ${previousURL} 跳转超时`);
}

export function clickGoogleTOTPNext(node: ControlNode): void {
  const result = clickGoogleChallengeNext(
    node,
    GOOGLE_TOTP_REJECTED_SELECTOR,
    googleTOTPChallengeErrorText,
  );
  if (result.rejected || result.pageError) {
    throw formatGoogleTOTPSubmitError(result.errorMsg, result.pageText);
  }
}

export function clickGooglePasswordNext(node: ControlNode): void {
  const result = clickGoogleChallengeNext(
    node,
    GOOGLE_PASSWORD_REJECTED_SELECTOR,
    googlePasswordRejectedText,
  );
  if (result.pageError) {
    if (result.errorMsg.trim()) {
      throw new Error(`Google 密码提交出现页面异常: ${result.errorMsg.trim()}`);
    }
    throw new Error('Google 密码提交出现页面异常（可能是风控或临时异常）');
  }
}

export function queryGoogleChallengeErrorMessage(node: ControlNode): string {
  try {
    const els = browserQueryElements(
      { selector: GOOGLE_CHALLENGE_ERROR_SELECTOR, visibleOnly: true, enabledOnly: false, max: 1 },
      node,
    );
    return els.length > 0 ? String(els[0].text ?? '').trim() : '';
  } catch {
    return '';
  }
}

export function googleTOTPChallengeErrorText(msg: string): boolean {
  const lower = String(msg ?? '').trim().toLowerCase();
  if (!lower) return false;
  return (
    googleTOTPUnknownErrorText(lower) ||
    containsAny(
      lower,
      'wrong code',
      'incorrect code',
      'invalid code',
      'try again',
      '验证码错误',
      '验证码不正确',
      '验证码无效',
      '代码有误',
      '代码不正确',
      'コードが正しくありません',
      '無効なコード',
    )
  );
}

export function googleTOTPUnknownErrorText(msg: string): boolean {
  const lower = String(msg ?? '').trim().toLowerCase();
  return containsAny(
    lower,
    'unknown error',
    'something went wrong',
    '未知错误',
    '发生未知错误',
    '出错了',
    '发生错误',
    '不明なエラー',
    'エラーが発生しました',
    'خطأ غير معروف',
    'حدث خطأ ما',
    '알 수 없는 오류',
    '문제가 발생했습니다',
    'неизвестная ошибка',
    'произошла ошибка',
    'erro desconhecido',
    'algo deu errado',
    'error desconocido',
    'se ha producido un error',
  );
}

function formatGoogleTOTPSubmitError(errMsg: string, pageText: string): Error {
  const trimmedErr = errMsg.trim();
  const detail = trimmedErr || pageText.trim();
  if (googleTOTPUnknownErrorText(detail)) {
    return new Error(
      trimmedErr
        ? `Google 2FA 校验出现未知错误（可能是新验证器冷却或临时异常）: ${trimmedErr}`
        : 'Google 2FA 校验出现未知错误（可能是新验证器冷却或临时异常）',
    );
  }
  return new Error(trimmedErr ? `Google 2FA 验证码被拒绝: ${trimmedErr}` : 'Google 2FA 验证码被拒绝');
}

export function googleChallengeAlternateOptionVisible(text: string): boolean {
  return containsAny(
    String(text ?? '').toLowerCase(),
    'try another way',
    'more ways to verify',
    'choose another option',
    'use another method',
    '尝试其他方式',
    '试试其他方式',
    '其他验证方式',
    '更多验证方式',
    '选择其他方式',
    '换一种方式',
    '別の方法',
    '他の確認方法',
  );
}

export function googleChallengeResendButtonText(text: string): boolean {
  const lower = String(text ?? '').trim().toLowerCase();
  if (!lower) return false;
  return containsAny(
    lower,
    'resend',
    '重新发送',
    '重发',
    '再送信',
    '다시 보내기',
    'إعادة الإرسال',
    'reenviar',
    'отправить повторно',
  );
}

export function hasGoogleChallengeAlternateOption(node: ControlNode, pageText: string): boolean {
  if (googleChallengeAlternateOptionVisible(pageText)) return true;
  try {
    const els = browserQueryElements(
      { selector: 'div[jsname="QkNstf"] button', visibleOnly: true, enabledOnly: true, max: 10 },
      node,
    );
    return els.some((el) => !googleChallengeResendButtonText(String(el.text ?? '')));
  } catch {
    return false;
  }
}

export function clickGoogleChallengeAlternateOption(node: ControlNode): boolean {
  waitGoogleSelectorMounted(node, 'div[jsname="QkNstf"] button', (s) =>
    googleChallengeAlternateOptionVisible(String(s.text ?? '')),
  );
  try {
    const matched = browserQueryElements(
      {
        selector: 'div[jsname="QkNstf"] button',
        pattern: GOOGLE_CHALLENGE_ALTERNATE_OPTION_PATTERN,
        visibleOnly: true,
        enabledOnly: true,
        max: 1,
      },
      node,
    );
    if (matched.length > 0) {
      browserClick(
        {
          selector: 'div[jsname="QkNstf"] button',
          pattern: GOOGLE_CHALLENGE_ALTERNATE_OPTION_PATTERN,
          method: 'dom',
        },
        node,
      );
      return true;
    }
  } catch {
    // fallback below
  }

  if (clickGoogleChallengeOption(node, GOOGLE_CHALLENGE_ALTERNATE_OPTION_PATTERN)) {
    return true;
  }
  const els = browserQueryElements(
    { selector: 'div[jsname="QkNstf"] button', visibleOnly: true, enabledOnly: true, max: 10 },
    node,
  );
  if (els.length === 0) return false;
  let candidate: BrowserElement | null = null;
  for (const el of els) {
    if (!googleChallengeResendButtonText(String(el.text ?? ''))) {
      candidate = el;
    }
  }
  if (!candidate) return false;
  const text = String(candidate.text ?? '').trim();
  browserClick(
    {
      selector: 'div[jsname="QkNstf"] button',
      text: text && els.length > 1 ? text : undefined,
      method: 'dom',
    },
    node,
  );
  return true;
}

export function trySelectGoogleAuthenticator(node: ControlNode, page: string): boolean {
  if (page !== GOOGLE_LOGIN_PAGE.SELECTION) {
    const state = browserGetState(node);
    if (!clickGoogleChallengeAlternateOption(node)) return false;
    try {
      waitGoogleLoginURLChange(node, String(state.url ?? ''));
    } catch {
      return false;
    }
    const { page: nextPage } = waitGoogleLoginPage(node);
    if (nextPage === GOOGLE_LOGIN_PAGE.TWO_FA) return true;
    if (nextPage !== GOOGLE_LOGIN_PAGE.SELECTION) return false;
  }

  waitGoogleSelectorMounted(node, '[data-challengetype]', (s) =>
    containsAny(
      String(s.text ?? '').toLowerCase(),
      'choose how you want to sign in',
      'choose a way to verify',
      '选择登录方式',
      '选择验证方式',
      '確認方法を選択',
    ),
  );
  const state = browserGetState(node);
  let clicked = clickGoogleSelectorIfPresent(node, '[data-challengetype="6"]');
  if (!clicked) {
    clicked = clickGoogleChallengeOption(
      node,
      '(?i)(google authenticator|authenticator app|verification code from.*authenticator|身份验证器应用|google 身份验证器|認証システム アプリ)',
    );
  }
  if (!clicked) return false;
  try {
    waitGoogleLoginURLChange(node, String(state.url ?? ''));
  } catch {
    return false;
  }
  const { page: selectedPage } = waitGoogleLoginPage(node);
  return selectedPage === GOOGLE_LOGIN_PAGE.TWO_FA;
}

export function googleRuntimeRecoveryEmailValue(): string {
  const fromState = stateValue(STATE_RECOVERY_EMAIL);
  if (fromState) return fromState;
  const binding = getAccountBinding();
  if (!binding?.account.id || !binding.account.email) return '';
  try {
    const res = findGoogleByEmail(binding.account.email);
    if (!res.found || !res.account) return '';
    const rec = String((res.account as GoogleAccountRecord).recoveryEmail ?? '').trim();
    if (rec) setStateString(STATE_RECOVERY_EMAIL, rec);
    return rec;
  } catch (err) {
    throw new Error(`读取 Google 账号辅助邮箱失败: ${errorMessage(err)}`);
  }
}

export function trySelectGoogleRecoveryEmail(node: ControlNode, page: string): boolean {
  if (page === GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL) return true;
  if (page !== GOOGLE_LOGIN_PAGE.SELECTION) {
    const state = browserGetState(node);
    if (!clickGoogleChallengeAlternateOption(node)) return false;
    try {
      waitGoogleLoginURLChange(node, String(state.url ?? ''));
    } catch {
      return false;
    }
    const { page: nextPage } = waitGoogleLoginPage(node);
    if (nextPage === GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL) return true;
    if (nextPage !== GOOGLE_LOGIN_PAGE.SELECTION) return false;
  }

  waitGoogleSelectorMounted(node, '[data-challengetype]', (s) =>
    containsAny(
      String(s.text ?? '').toLowerCase(),
      'choose how you want to sign in',
      'choose a way to verify',
      "verify it's you",
      '选择登录方式',
      '选择验证方式',
      '確認方法を選択',
    ),
  );
  const state = browserGetState(node);
  let clicked = clickGoogleSelectorIfPresent(node, '[data-challengetype="12"]');
  if (!clicked) clicked = clickGoogleConfirmRecoveryEmailOption(node);
  if (!clicked) return false;
  try {
    waitGoogleLoginURLChange(node, String(state.url ?? ''));
  } catch {
    return false;
  }
  const { page: selectedPage } = waitGoogleLoginPage(node);
  return selectedPage === GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL;
}

export function hasGoogleAuthenticatorCredential(): boolean {
  return Boolean(stateValue(STATE_TWO_FACTOR_SECRET) || stateValue(STATE_DB_TWO_FACTOR_SECRET));
}

export function hasGoogleNewPhoneAlternateCredential(recoveryEmailSubmitted: boolean): boolean {
  if (hasGoogleAuthenticatorCredential()) return true;
  if (!recoveryEmailSubmitted) {
    return Boolean(googleRuntimeRecoveryEmailValue());
  }
  return false;
}

export function trySelectGoogleNewPhoneFromSelection(node: ControlNode): boolean {
  const state = browserGetState(node);
  let clicked = false;
  for (const sel of GOOGLE_NEW_PHONE_SELECTION_SELECTORS) {
    if (clickGoogleSelectorIfPresent(node, sel)) {
      clicked = true;
      break;
    }
  }
  if (!clicked) {
    clicked = clickGoogleChallengeOption(
      node,
      '(?i)(get a verification code.*(phone|text|sms)|enter a phone number|phone number|text message|短信.*验证码|电话号码|手机号)',
    );
  }
  if (!clicked) return false;
  try {
    waitGoogleLoginURLChange(node, String(state.url ?? ''));
  } catch {
    return false;
  }
  const { page: selectedPage } = waitGoogleLoginPage(node);
  return selectedPage === GOOGLE_LOGIN_PAGE.NEW_PHONE;
}

function clickGoogleConfirmRecoveryEmailOption(node: ControlNode): boolean {
  const els = browserQueryElements(
    { selector: GOOGLE_CHALLENGE_OPTION_SELECTOR, visibleOnly: true, enabledOnly: true, max: 30 },
    node,
  );
  for (const el of els) {
    const label = String(el.text ?? '').trim();
    const combined = `${label} ${String(el.ariaLabel ?? '')}`.toLowerCase();
    if (
      !containsAny(
        combined,
        'confirm your recovery email',
        'enter your recovery email',
        '确认您的辅助邮箱',
        '确认辅助邮箱',
        '输入您的辅助邮箱',
        '再設定用のメールアドレスを確認',
      )
    ) {
      continue;
    }
    if (containsAny(combined, 'verification code', 'get a code', 'send a code', '验证码', '发送', '確認コード')) {
      continue;
    }
    if (!label) continue;
    browserClick({ selector: GOOGLE_CHALLENGE_OPTION_SELECTOR, text: label, method: 'dom' }, node);
    return true;
  }
  return false;
}

export function submitGoogleRecoveryEmail(node: ControlNode, recoveryEmail: string): void {
  const email = recoveryEmail.trim();
  if (!email) throw new Error('Google 辅助邮箱为空');
  try {
    waitGoogleSelectorMounted(node, GOOGLE_RECOVERY_EMAIL_INPUT_SELECTOR, (state) =>
      containsAny(String(state.text ?? '').toLowerCase(), 'confirm your recovery email', 'recovery email', '辅助邮箱'),
    );
  } catch {
    // non-fatal pre-wait
  }
  try {
    browserFillFirst(
      [
        '#knowledge-preregistered-email-response',
        'input[name="knowledgePreregisteredEmailResponse"]',
        'input[type="email"]',
      ],
      email,
      node,
    );
  } catch (err) {
    throw new Error(`填写 Google 辅助邮箱失败: ${errorMessage(err)}`);
  }
  const res = clickGoogleChallengeNext(
    node,
    GOOGLE_RECOVERY_EMAIL_REJECTED_SELECTOR,
    googleRecoveryEmailErrorText,
  );
  if (res.pageError) {
    throw new Error(
      res.errorMsg.trim()
        ? `Google 辅助邮箱确认出现页面异常: ${res.errorMsg.trim()}`
        : 'Google 辅助邮箱确认出现页面异常（可能是风控或临时异常）',
    );
  }
  if (res.rejected) {
    throw new Error(
      res.errorMsg.trim() ? `Google 辅助邮箱确认被拒绝: ${res.errorMsg.trim()}` : 'Google 辅助邮箱确认被拒绝',
    );
  }
}

export function googleRecoveryEmailErrorText(msg: string): boolean {
  const lower = String(msg ?? '').trim().toLowerCase();
  if (!lower) return false;
  return containsAny(
    lower,
    'wrong',
    'incorrect',
    "doesn't match",
    'does not match',
    'not match',
    'invalid',
    'try again',
    'enter a valid email',
    '不正确',
    '不匹配',
    '错误',
    '无效',
    '重试',
    '一致しません',
    '正しくありません',
  );
}

export function waitGoogleSelectorMounted(
  node: ControlNode,
  selector: string,
  readyText?: (state: Record<string, unknown>) => boolean,
): void {
  runBrowserTransition(
    { timeoutMs: 15_000, pollIntervalMs: 500 },
    null,
    () => {
      try {
        const els = browserQueryElements(
          { selector, visibleOnly: true, enabledOnly: false, max: 1 },
          node,
        );
        if (els.length > 0) return true;
      } catch {
        // continue
      }
      if (readyText) {
        try {
          if (readyText(browserGetState(node))) return true;
        } catch {
          // ignore
        }
      }
      return false;
    },
    (mounted) => (mounted ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
}

export function hasVisibleGoogleElementSafe(node: ControlNode, selector: string): boolean {
  try {
    const els = browserQueryElements(
      { selector, visibleOnly: true, enabledOnly: false, max: 1 },
      node,
    );
    return els.length > 0;
  } catch {
    return false;
  }
}

export function clickGoogleSelectorIfPresent(node: ControlNode, selector: string): boolean {
  const els = browserQueryElements(
    { selector, visibleOnly: true, enabledOnly: true, max: 1 },
    node,
  );
  if (els.length === 0) return false;
  browserClick({ selector, method: 'dom' }, node);
  return true;
}

export function clickLastVisibleGoogleElement(node: ControlNode, selector: string): boolean {
  const els = browserQueryElements(
    { selector, visibleOnly: true, enabledOnly: true, max: 10 },
    node,
  );
  if (els.length === 0) return false;
  const label = String(els[els.length - 1].text ?? '').trim();
  if (!label) return false;
  browserClick({ selector, text: label, method: 'dom' }, node);
  return true;
}

export function clickGoogleChallengeOption(node: ControlNode, pattern: string): boolean {
  const els = browserQueryElements(
    { selector: GOOGLE_CHALLENGE_OPTION_SELECTOR, pattern, visibleOnly: true, enabledOnly: true, max: 1 },
    node,
  );
  if (els.length === 0) return false;
  browserClick({ selector: GOOGLE_CHALLENGE_OPTION_SELECTOR, pattern, method: 'dom' }, node);
  return true;
}

export function clickGoogleNextButtonOnly(node: ControlNode): void {
  const selectors = [
    '#identifierNext button',
    '#passwordNext button',
    '#totpNext button',
    '#idvPreregisteredPhoneNext button',
    'button[type="submit"]',
  ];
  const nextPattern =
    '(?i)^\\s*(next|continue|verify|下一步|继续|验证|次へ|ถัดไป|ดำเนินการต่อ|ยืนยัน|berikutnya|lanjutkan|tiếp theo|tiếp tục|다음)\\s*$';
  const clicked = waitAndClickGooglePrimaryOrFallback(node, selectors, 'button, [role="button"]', nextPattern);
  if (clicked) return;
  browserClick({ selector: 'button, [role="button"]', pattern: nextPattern, method: 'dom' }, node);
}

export function clickGoogleNext(node: ControlNode): void {
  const state = browserGetState(node);
  const previousURL = String(state.url ?? '').trim();
  clickGoogleNextButtonOnly(node);
  waitGoogleLoginURLChange(node, previousURL);
}

const RECOVERY_OPTIONS_CANCEL_SELECTOR = 'button[jsname="ZUkOIc"]';
const HOME_ADDRESS_SKIP_SELECTOR = 'button[jsname="ZUkOIc"]';
const PROFILE_PICTURE_SKIP_SELECTOR = 'button[jsname="ZUkOIc"]';
const PASSKEY_ENROLLMENT_SKIP_SELECTOR = '[jsname="eBSUOb"] button';
const SELFIE_PRECOLLECTION_SKIP_SELECTOR = '[jsname="eBSUOb"] a[jsname="hSRGPd"]';
const BIRTHDAY_MONTH_COMBOBOX_SELECTOR = '[role="combobox"][aria-haspopup="listbox"]';
const BIRTHDAY_NUMERIC_INPUT_SELECTOR = 'input[inputmode="numeric"]';
const BIRTHDAY_SAVE_BUTTON_SELECTOR = 'button[jsname="x8hlje"]';
const BIRTHDAY_CONFIRM_OK_SELECTOR = '[role="dialog"] button[data-mdc-dialog-action="ok"]';
const BIRTHDAY_DONE_BUTTON_SELECTOR = 'button[jsname="AHldd"]';

function randomInt(min: number, max: number): number {
  const bytesB64 = am.crypto.randomBytes({ size: 2, encoding: 'base64' }).data;
  const bin = atob(bytesB64);
  const val = (bin.charCodeAt(0) << 8) | bin.charCodeAt(1);
  return min + (val % (max - min + 1));
}

export function completeGoogleBirthdayInterstitial(node: ControlNode, probe: GoogleLoginPageProbe): void {
  let previousURL = probe.url.trim();
  if (!previousURL) previousURL = String(browserGetState(node).url ?? '').trim();

  if (clickGoogleSelectorIfPresent(node, BIRTHDAY_DONE_BUTTON_SELECTOR)) {
    waitGoogleLoginURLChange(node, previousURL);
    return;
  }

  let confirmVisible = hasVisibleGoogleElementSafe(node, BIRTHDAY_CONFIRM_OK_SELECTOR);
  if (!confirmVisible) {
    const month = randomInt(1, 12);
    const day = randomInt(1, 25);
    const year = randomInt(2000, 2006);
    browserClick({ selector: BIRTHDAY_MONTH_COMBOBOX_SELECTOR, method: 'dom' }, node);
    const monthOpt = `li[role="option"][data-value="${month}"]`;
    try {
      waitGoogleSelectorMounted(node, monthOpt);
    } catch {
      // ignore
    }
    browserClick({ selector: monthOpt, method: 'dom' }, node);
    const { daySel, yearSel } = resolveGoogleBirthdayDayYearSelectors(node);
    browserFill(daySel, String(day), node);
    browserFill(yearSel, String(year), node);
    appendLog(
      'info',
      `已填写 Google 生日 ${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')} 并点击保存。`,
    );
    const savePattern = '(?i)^\\s*(save|保存|บันทึก|simpan|lưu|저장)\\s*$';
    const clickedSave = waitAndClickGooglePrimaryOrFallback(
      node,
      [BIRTHDAY_SAVE_BUTTON_SELECTOR],
      'button, [role="button"]',
      savePattern,
    );
    if (!clickedSave) {
      browserClick({ selector: 'button, [role="button"]', pattern: savePattern, method: 'dom' }, node);
    }
    const stage = waitGoogleBirthdayPostSaveStage(node, previousURL);
    if (stage === 'navigated') return;
    confirmVisible = stage === 'confirm';
  }

  if (confirmVisible) {
    browserClick({ selector: BIRTHDAY_CONFIRM_OK_SELECTOR, method: 'dom' }, node);
    appendLog('info', '已确认 Google 生日年龄弹窗。');
    const stage = waitGoogleBirthdayPostConfirmStage(node, previousURL);
    if (stage === 'navigated') return;
  }

  const donePattern = '(?i)^\\s*(done|完成|完了|เสร็จสิ้น|selesai|xong|완료)\\s*$';
  const clickedDone = waitAndClickGooglePrimaryOrFallback(
    node,
    [BIRTHDAY_DONE_BUTTON_SELECTOR],
    'button, [role="button"]',
    donePattern,
  );
  if (!clickedDone) {
    browserClick({ selector: 'button, [role="button"]', pattern: donePattern, method: 'dom' }, node);
  }
  waitGoogleLoginURLChange(node, previousURL);
}

function resolveGoogleBirthdayDayYearSelectors(node: ControlNode): { daySel: string; yearSel: string } {
  const els = browserQueryElements(
    { selector: BIRTHDAY_NUMERIC_INPUT_SELECTOR, visibleOnly: true, enabledOnly: true, max: 4 },
    node,
  );
  if (els.length < 2) {
    throw new Error(`Google 生日页面未找到日/年数字输入框(count=${els.length})`);
  }
  const selectorFor = (el: BrowserElement) => {
    const id = String(el.id ?? '').trim();
    if (id) return `#${id}`;
    const ph = String(el.placeholder ?? '').trim();
    if (ph) return `input[inputmode="numeric"][placeholder="${ph}"]`;
    return '';
  };
  let daySel = '';
  let yearSel = '';
  for (const el of els) {
    const sel = selectorFor(el);
    if (!sel) continue;
    const meta = `${el.placeholder ?? ''} ${el.ariaLabel ?? ''} ${el.name ?? ''}`.toLowerCase();
    if (!yearSel && containsAny(meta, 'yyyy', 'year', '年')) yearSel = sel;
    else if (!daySel && containsAny(meta, 'dd', 'day', '日')) daySel = sel;
  }
  if (!daySel || !yearSel) {
    const first = selectorFor(els[0]);
    const second = selectorFor(els[1]);
    if (!daySel && !yearSel) {
      daySel = first;
      yearSel = second;
    } else if (!daySel) {
      daySel = first !== yearSel ? first : second;
    } else if (!yearSel) {
      yearSel = second !== daySel ? second : first;
    }
  }
  if (!daySel || !yearSel) {
    throw new Error('无法定位 Google 生日日/年输入框选择器');
  }
  return { daySel, yearSel };
}

function waitGoogleBirthdayPostSaveStage(node: ControlNode, previousURL: string): string {
  const res = runBrowserTransition(
    { timeoutMs: 15_000, pollIntervalMs: 500 },
    null,
    () => {
      const state = browserGetState(node);
      const cur = String(state.url ?? '').trim();
      if (cur && cur !== previousURL && !cur.toLowerCase().includes('/interstitials/birthday')) {
        return 'navigated';
      }
      if (hasVisibleGoogleElementSafe(node, BIRTHDAY_CONFIRM_OK_SELECTOR)) return 'confirm';
      if (hasVisibleGoogleElementSafe(node, BIRTHDAY_DONE_BUTTON_SELECTOR)) return 'done';
      return '';
    },
    (stage) => (stage ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  if (!res.matched || !res.observation) {
    throw new Error('保存 Google 生日后未出现确认弹窗或完成按钮');
  }
  return res.observation;
}

function waitGoogleBirthdayPostConfirmStage(node: ControlNode, previousURL: string): string {
  const res = runBrowserTransition(
    { timeoutMs: 15_000, pollIntervalMs: 500 },
    null,
    () => {
      const state = browserGetState(node);
      const cur = String(state.url ?? '').trim();
      if (cur && cur !== previousURL && !cur.toLowerCase().includes('/interstitials/birthday')) {
        return 'navigated';
      }
      if (hasVisibleGoogleElementSafe(node, BIRTHDAY_DONE_BUTTON_SELECTOR)) return 'done';
      return '';
    },
    (stage) => (stage ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  if (!res.matched || !res.observation) {
    throw new Error('确认 Google 生日弹窗后未出现完成按钮');
  }
  return res.observation;
}

function dismissGooglePostLoginInterstitial(
  node: ControlNode,
  probe: GoogleLoginPageProbe,
  primarySelectors: string[],
  fallbackPattern: string,
  label: string,
): void {
  const previousURL = probe.url.trim() || String(browserGetState(node).url ?? '').trim();
  const clicked = waitAndClickGooglePrimaryOrFallback(
    node,
    primarySelectors,
    'a, button, [role="button"]',
    fallbackPattern,
  );
  if (!clicked) {
    try {
      browserClick({ selector: 'a, button, [role="button"]', pattern: fallbackPattern, method: 'dom' }, node);
    } catch (err) {
      throw new Error(`未找到 ${label}: ${errorMessage(err)}`);
    }
  }
  waitGoogleLoginURLChange(node, previousURL);
}

export function dismissGoogleRecoveryOptions(node: ControlNode, probe: GoogleLoginPageProbe): void {
  dismissGooglePostLoginInterstitial(
    node,
    probe,
    [RECOVERY_OPTIONS_CANCEL_SELECTOR],
    '(?i)^\\s*(cancel|not now|skip|取消|以后再说|暂不|跳过|キャンセル|後で|ไม่ใช่ตอนนี้)\\s*$',
    'Google 恢复信息确认页的取消按钮',
  );
}

export function dismissGoogleHomeAddress(node: ControlNode, probe: GoogleLoginPageProbe): void {
  dismissGooglePostLoginInterstitial(
    node,
    probe,
    [HOME_ADDRESS_SKIP_SELECTOR],
    '(?i)^\\s*(skip|not now|cancel|跳过|以后再说|暂不|取消|スキップ|後で|キャンセル|ข้าม|ไม่ใช่ตอนนี้|lewati|bỏ qua|건너뛰기)\\s*$',
    'Google 家庭住址引导页的跳过按钮',
  );
}

export function dismissGoogleProfilePicture(node: ControlNode, probe: GoogleLoginPageProbe): void {
  dismissGooglePostLoginInterstitial(
    node,
    probe,
    [PROFILE_PICTURE_SKIP_SELECTOR],
    '(?i)^\\s*(skip|not now|cancel|跳过|以后再说|暂不|取消|スキップ|後で|キャンセル|ข้าม|ไม่ใช่ตอนนี้|lewati|bỏ qua|건너뛰기)\\s*$',
    'Google 头像引导页的跳过按钮',
  );
}

export function dismissGooglePasskeyEnrollment(node: ControlNode, probe: GoogleLoginPageProbe): void {
  dismissGooglePostLoginInterstitial(
    node,
    probe,
    [PASSKEY_ENROLLMENT_SKIP_SELECTOR],
    '(?i)^\\s*(not now|skip|cancel|以后再说|暂不|跳过|取消|後で|スキップ|ไม่ใช่ตอนนี้)\\s*$',
    'Google 通行密钥引导页的跳过按钮',
  );
}

export function dismissGoogleWorkspaceTerms(node: ControlNode, probe: GoogleLoginPageProbe): void {
  dismissGooglePostLoginInterstitial(
    node,
    probe,
    ['#confirm', 'input[name="confirm"]', 'button[type="submit"]', 'input[type="submit"]'],
    '(?i)^\\s*(i understand|accept|i accept|continue|我了解|我知道了|我同意|同意|接受|继续|理解しました|同意する|続行|이해했습니다|동의|entiendo|acepto|entendi|aceitar|понятно|принять|saya mengerti|setuju|tôi hiểu|chấp nhận|ฉันเข้าใจ|ยอมรับ)\\s*$',
    'Google Workspace 服务条款确认按钮',
  );
}

export function dismissGoogleSelfiePrecollection(node: ControlNode, probe: GoogleLoginPageProbe): void {
  dismissGooglePostLoginInterstitial(
    node,
    probe,
    [
      SELFIE_PRECOLLECTION_SKIP_SELECTOR,
      '[jsname="eBSUOb"] a',
      '[jsname="eBSUOb"] button',
      '[jsname="QkNstf"] a[jsname="hSRGPd"]',
    ],
    '(?i)^\\s*(not now|skip|cancel|以后再说|暂不|跳过|取消|後で|スキップ|ไม่ใช่ตอนนี้)\\s*$',
    'Google 自拍登录引导页的跳过按钮',
  );
}

export function waitGoogleLoginURLChange(node: ControlNode, previousURL: string): string {
  const prev = previousURL.trim();
  const res = runBrowserTransition(
    { timeoutMs: 15_000, pollIntervalMs: 500 },
    null,
    () => String(browserGetState(node).url ?? '').trim(),
    (cur) => (cur && cur !== prev ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  const cur = res.observation.trim() || prev;
  if (!res.matched) {
    throw new Error(`等待 Google 登录页面从 ${prev} 跳转超时`);
  }
  return cur;
}

export function waitGoogleManualContinue(): { value?: string; [key: string]: unknown } {
  const res = am.runtime.waitSignal({});
  if (!res || typeof res !== 'object' || Array.isArray(res)) {
    throw new Error('runtime.waitSignal returned invalid payload');
  }
  const payload = res as Record<string, unknown>;
  const signal = typeof payload.signal === 'string' ? payload.signal.trim() : '';
  if (!signal) throw new Error('runtime.waitSignal returned invalid signal');
  if (signal !== RUNTIME_SIGNAL_CONTINUE) {
    throw new Error(`runtime.waitSignal returned unexpected signal: ${signal}`);
  }
  const actionId = typeof payload.actionId === 'string' ? payload.actionId : '';
  const nodeId = typeof payload.nodeId === 'string' ? payload.nodeId : undefined;
  if (typeof payload.submittedAt !== 'number' || !Number.isFinite(payload.submittedAt)) {
    throw new Error('runtime.waitSignal returned invalid submittedAt');
  }
  return {
    actionId,
    signal,
    ...(payload.value !== undefined ? { value: String(payload.value) } : {}),
    ...(nodeId ? { nodeId } : {}),
    submittedAt: payload.submittedAt,
  };
}

export { GOOGLE_ACTIVE_SPINNER_SELECTOR, probeGoogleLoginPage };
