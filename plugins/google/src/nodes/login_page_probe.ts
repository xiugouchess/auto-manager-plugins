import {
  browserQueryElements,
  type BrowserElement,
  type ControlNode,
} from '@am/compat';
import { isAntigravityCallbackURL } from '../antigravity/callback.ts';
import { isColabCallbackURL } from '../colabauth/callback.ts';
import { appendLog, googleModuleBool, type RuntimeTask } from '../runtime.ts';
import {
  BROWSER_TRANSITION_INITIAL_TIMEOUT_MS,
  BROWSER_TRANSITION_REFRESH_RETRY_TIMEOUT_MS,
  isPageLoadingOrBlank,
  runBrowserTransitionWithRefreshRetry,
} from './transition.ts';
import {
  getGoogleBrowserState,
  reloadGoogleStalledPage,
  type NavRetryFlag,
} from './navigation_error.ts';

export const GOOGLE_LOGIN_PAGE = {
  IDENTIFIER: 'identifier',
  CONFIRM_IDENTIFIER: 'confirm_identifier',
  PASSWORD: 'password',
  HUMAN_VERIFY: 'human_verification',
  FACE_VERIFICATION: 'face_verification',
  QR_CODE: 'qrcode_verification',
  RECOVERY_OPTIONS: 'recovery_options',
  HOME_ADDRESS: 'home_address',
  PROFILE_PICTURE: 'profile_picture',
  PASSKEY_ENROLLMENT: 'passkey_enrollment',
  WORKSPACE_TERMS: 'workspace_terms',
  FORCE_PASSWORD_CHANGE: 'force_password_change',
  SELFIE_PRECOLLECTION: 'selfie_precollection',
  BIRTHDAY: 'birthday_interstitial',
  SERVICE_UNAVAILABLE: 'service_unavailable',
  SOMETHING_WENT_WRONG: 'something_went_wrong',
  UNUSUAL_ACTIVITY: 'unusual_activity',
  IDENTITY_REJECTED: 'identity_rejected',
  TWO_FA: 'twofa',
  RECOVERY_EMAIL: 'recovery_email',
  ORIGINAL_EMAIL: 'original_email',
  NEW_PHONE: 'new_phone_verification',
  ORIGINAL_PHONE: 'original_phone',
  BOUND_PHONE: 'bound_phone',
  PHONE_RATE_LIMITED: 'phone_rate_limited',
  DEVICE_PROMPT: 'device_prompt',
  SECURITY_CODE: 'security_code',
  BACKUP_CODE: 'backup_code',
  SECURITY_KEY: 'security_key',
  SELECTION: 'challenge_selection',
  UNSUPPORTED: 'unsupported_challenge',
  CHOOSE_ACCOUNT: 'choose_account',
  OAUTH_WARNING: 'oauth_warning',
  OAUTH_CONSENT: 'oauth_consent',
  OAUTH_CALLBACK: 'oauth_callback',
  INVALID: 'invalid',
  DISABLED: 'disabled',
  PASSWORD_REJECTED: 'password_rejected',
  NAVIGATION_ERROR: 'navigation_error',
  WORKSPACE_CHECKOUT: 'workspace_checkout',
  COMPLETE: 'complete',
  UNKNOWN: 'unknown',
} as const;

export const GOOGLE_PASSWORD_INPUT_SELECTOR =
  'input[name="Passwd"], input[type="password"], input[autocomplete="current-password"]';
export const GOOGLE_PASSWORD_REJECTED_SELECTOR =
  'input[name="Passwd"][aria-invalid="true"]';
export const GOOGLE_IDENTIFIER_INPUT_SELECTOR =
  '#identifierId, input[name="identifier"], input[type="email"], input[autocomplete="username"]';
export const GOOGLE_TOTP_INPUT_SELECTOR =
  'input[name="totpPin"], input[id="totpPin"], input[autocomplete="one-time-code"][aria-label*="authenticator" i]';
export const GOOGLE_TOTP_REJECTED_SELECTOR =
  '#totpPin[aria-invalid="true"], input[name="totpPin"][aria-invalid="true"]';
export const GOOGLE_RECOVERY_EMAIL_INPUT_SELECTOR =
  '#knowledge-preregistered-email-response, input[name="knowledgePreregisteredEmailResponse"]';
export const GOOGLE_RECOVERY_EMAIL_REJECTED_SELECTOR =
  '#knowledge-preregistered-email-response[aria-invalid="true"], input[name="knowledgePreregisteredEmailResponse"][aria-invalid="true"]';
export const GOOGLE_CHALLENGE_ERROR_SELECTOR = '[jsname="B34EJ"]';
export const GOOGLE_ACTIVE_SPINNER_SELECTOR = '[role="progressbar"]:not([aria-label])';
export const GOOGLE_CODE_INPUT_SELECTOR =
  '#idvAnyPhonePin, input[autocomplete="one-time-code"], input[name*="code" i], input[inputmode="numeric"], input[aria-label*="code" i]';
export const GOOGLE_HUMAN_VERIFY_SELECTOR =
  'iframe[src*="recaptcha" i], .g-recaptcha, #captchaimg, input[name="ca"], input[aria-label*="captcha" i]';
export const GOOGLE_PHONE_INPUT_SELECTOR =
  '#phoneNumberId, input[name="__reservedForPhoneNumberInput_tel"], input[name*="phone" i], input[autocomplete="tel"], input[aria-label*="phone number" i]';
export const GOOGLE_MASKED_PHONE_SELECTOR =
  'span[jsname="wKtwcc"], [jscontroller="wjF3l"] span[dir="ltr"]';
export const GOOGLE_PHONE_DISABLED_SELECTOR =
  '#phoneNumberId[disabled], input[type="tel"][disabled], section[jsname="dZbRZb"][aria-disabled="true"]';
export const GOOGLE_CHALLENGE_BANNER_SELECTOR = 'h2 span[jsname="Ud7fr"]';
export const GOOGLE_CHALLENGE_OPTION_SELECTOR =
  'button, [role="button"], [role="link"], [data-challengetype]';
export const GOOGLE_ACCOUNT_EMAIL_SELECTOR =
  'a[aria-label*="@"], [data-email], [data-identifier], input[type="email"][value], input[autocomplete="username"][value]';

const GOOGLE_MASKED_PHONE_PATTERN = /(?:[•*][\s\-()]*){2,}\d{2,}/;

export const GOOGLE_LOGIN_PAGE_POLL_INTERVAL_MS = 250;
export const ERR_GOOGLE_LOGIN_PAGE_LOAD_TIMEOUT =
  'Google 页面加载超时（可能网络或代理异常，刷新重试后仍空白）';

export interface GoogleLoginPageProbe {
  url: string;
  lastNavigationError: string;
  lastNavigationErrorUrl: string;
  title: string;
  readyState: string;
  text: string;
  navigationHistory: string[];
  signedInEmail: string;
  passwordInput: boolean;
  passwordRejected: boolean;
  identifierInput: boolean;
  totpInput: boolean;
  recoveryEmailInput: boolean;
  codeInput: boolean;
  humanVerification: boolean;
  phoneInput: boolean;
  maskedPhoneText: string;
  phoneInputDisabled: boolean;
  challengeBannerText: string;
}

export function emptyGoogleLoginPageProbe(): GoogleLoginPageProbe {
  return {
    url: '',
    lastNavigationError: '',
    lastNavigationErrorUrl: '',
    title: '',
    readyState: '',
    text: '',
    navigationHistory: [],
    signedInEmail: '',
    passwordInput: false,
    passwordRejected: false,
    identifierInput: false,
    totpInput: false,
    recoveryEmailInput: false,
    codeInput: false,
    humanVerification: false,
    phoneInput: false,
    maskedPhoneText: '',
    phoneInputDisabled: false,
    challengeBannerText: '',
  };
}

export function containsAny(value: string, ...candidates: string[]): boolean {
  const lower = String(value ?? '');
  for (const c of candidates) {
    if (lower.includes(c.toLowerCase())) return true;
  }
  return false;
}

export function extractGoogleEmails(value: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const tokens = String(value ?? '').split(/[^A-Za-z0-9._%+\-@]+/);
  for (let candidate of tokens) {
    candidate = candidate.replace(/^[.%+\-]+|[.%+\-]+$/g, '');
    const parts = candidate.split('@');
    if (parts.length !== 2) continue;
    const [local, domain] = parts;
    if (local && domain && domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.')) {
      const email = candidate.toLowerCase();
      if (!seen.has(email)) {
        seen.add(email);
        result.push(email);
      }
    }
  }
  return result;
}

export function extractGoogleEmail(value: string): string {
  const emails = extractGoogleEmails(value);
  return emails.length === 1 ? emails[0] : '';
}

export function googleLoginURLPath(value: string): string {
  const trimmed = String(value ?? '').trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.pathname.trim()) {
      return parsed.pathname.trim().toLowerCase();
    }
  } catch {
    // fallback
  }
  return trimmed.toLowerCase();
}

export function isGoogleStalledBlankLoginProbe(probe: GoogleLoginPageProbe): boolean {
  if (probe.lastNavigationError.trim() !== '') return false;
  const rawUrl = probe.url.trim();
  if (!rawUrl || rawUrl.toLowerCase() === 'about:blank') return true;
  const ready = probe.readyState.trim().toLowerCase();
  return ready === 'loading' && probe.text.trim() === '';
}

export function waitGoogleLoginPage(
  node: ControlNode,
  options?: { checkProxyHealth?: () => void },
): { probe: GoogleLoginPageProbe; page: string } {
  const navRefreshed: NavRetryFlag = { retried: false };
  const res = runBrowserTransitionWithRefreshRetry(
    () => probeGoogleLoginPageWithNavRetry(node, navRefreshed),
    (probe) => classifyGoogleLoginPage(probe) !== GOOGLE_LOGIN_PAGE.UNKNOWN,
    {
      pollIntervalMs: GOOGLE_LOGIN_PAGE_POLL_INTERVAL_MS,
      initialTimeoutMs: BROWSER_TRANSITION_INITIAL_TIMEOUT_MS,
      retryTimeoutMs: BROWSER_TRANSITION_REFRESH_RETRY_TIMEOUT_MS,
      getState: () => getGoogleBrowserState(node, navRefreshed),
      shouldRefresh: (state) => isPageLoadingOrBlank(state),
      reload: (targetURL) => {
        options?.checkProxyHealth?.();
        reloadGoogleStalledPage(node, targetURL, 'Google 页面加载超时（可能网络波动）');
      },
    },
  );
  const page = classifyGoogleLoginPage(res.observation);
  if (!res.matched && page === GOOGLE_LOGIN_PAGE.UNKNOWN && isGoogleStalledBlankLoginProbe(res.observation)) {
    throw new Error(ERR_GOOGLE_LOGIN_PAGE_LOAD_TIMEOUT);
  }
  return { probe: res.observation, page };
}

export function probeGoogleLoginPage(node: ControlNode): GoogleLoginPageProbe {
  return probeGoogleLoginPageWithNavRetry(node, undefined);
}

export function probeGoogleLoginPageWithNavRetry(
  node: ControlNode,
  navRefreshed?: NavRetryFlag,
): GoogleLoginPageProbe {
  const state = getGoogleBrowserState(node, navRefreshed);
  if (String(state.pendingUrl ?? '').trim() !== '') {
    return emptyGoogleLoginPageProbe();
  }
  const probe = emptyGoogleLoginPageProbe();
  probe.url = String(state.url ?? '').trim();
  probe.lastNavigationError = String(state.lastNavigationError ?? '').trim();
  probe.lastNavigationErrorUrl = String(state.lastNavigationErrorUrl ?? '').trim();
  probe.title = String(state.title ?? '').trim();
  probe.readyState = String(state.readyState ?? '').trim();
  probe.text = String(state.text ?? '').trim();
  probe.navigationHistory = Array.isArray(state.navigationHistory) ? [...state.navigationHistory] : [];

  if (probe.lastNavigationError !== '') return probe;
  if (classifyGoogleLoginPage(probe) === GOOGLE_LOGIN_PAGE.OAUTH_CALLBACK) {
    return probe;
  }

  const elements = browserQueryElements(
    {
      selectors: [
        GOOGLE_IDENTIFIER_INPUT_SELECTOR,
        GOOGLE_PASSWORD_INPUT_SELECTOR,
        GOOGLE_PASSWORD_REJECTED_SELECTOR,
        GOOGLE_TOTP_INPUT_SELECTOR,
        GOOGLE_RECOVERY_EMAIL_INPUT_SELECTOR,
        GOOGLE_CODE_INPUT_SELECTOR,
        GOOGLE_HUMAN_VERIFY_SELECTOR,
        GOOGLE_PHONE_INPUT_SELECTOR,
        GOOGLE_ACCOUNT_EMAIL_SELECTOR,
      ],
      visibleOnly: true,
      enabledOnly: true,
      max: 50,
    },
    node,
  );
  const accountEmails = new Set<string>();
  for (const el of elements) {
    switch (el.selector) {
      case GOOGLE_IDENTIFIER_INPUT_SELECTOR:
        probe.identifierInput = true;
        break;
      case GOOGLE_PASSWORD_INPUT_SELECTOR:
        probe.passwordInput = true;
        break;
      case GOOGLE_PASSWORD_REJECTED_SELECTOR:
        probe.passwordRejected = true;
        break;
      case GOOGLE_TOTP_INPUT_SELECTOR:
        probe.totpInput = true;
        break;
      case GOOGLE_RECOVERY_EMAIL_INPUT_SELECTOR:
        probe.recoveryEmailInput = true;
        break;
      case GOOGLE_CODE_INPUT_SELECTOR:
        probe.codeInput = true;
        break;
      case GOOGLE_HUMAN_VERIFY_SELECTOR:
        probe.humanVerification = true;
        break;
      case GOOGLE_PHONE_INPUT_SELECTOR:
        probe.phoneInput = true;
        break;
    }
    if (googleAccountEmailElement(el)) {
      for (const candidate of [el.value, el.text, el.ariaLabel, el.title]) {
        const email = extractGoogleEmail(String(candidate ?? ''));
        if (email) accountEmails.add(email);
      }
    }
  }
  if (accountEmails.size === 1) {
    probe.signedInEmail = [...accountEmails][0];
  }

  if (probe.phoneInput || isGooglePhoneChallengeURL(probe.url)) {
    try {
      const statusEls = browserQueryElements(
        {
          selectors: [
            GOOGLE_MASKED_PHONE_SELECTOR,
            GOOGLE_PHONE_DISABLED_SELECTOR,
            GOOGLE_CHALLENGE_BANNER_SELECTOR,
          ],
          visibleOnly: true,
          enabledOnly: false,
          max: 10,
        },
        node,
      );
      for (const el of statusEls) {
        if (el.selector === GOOGLE_MASKED_PHONE_SELECTOR) {
          const text = String(el.text ?? '').trim();
          if (text && !probe.maskedPhoneText) probe.maskedPhoneText = text;
        } else if (el.selector === GOOGLE_PHONE_DISABLED_SELECTOR) {
          probe.phoneInputDisabled = true;
        } else if (el.selector === GOOGLE_CHALLENGE_BANNER_SELECTOR) {
          const text = String(el.text ?? '').trim();
          if (text && !probe.challengeBannerText) probe.challengeBannerText = text;
        }
      }
    } catch {
      // optional diagnostic query
    }
  }

  const latest = getGoogleBrowserState(node, navRefreshed);
  if (googleLoginURLPath(String(latest.url ?? '')) !== googleLoginURLPath(probe.url)) {
    const next = emptyGoogleLoginPageProbe();
    next.url = String(latest.url ?? '').trim();
    next.lastNavigationError = String(latest.lastNavigationError ?? '').trim();
    next.lastNavigationErrorUrl = String(latest.lastNavigationErrorUrl ?? '').trim();
    next.title = String(latest.title ?? '').trim();
    next.readyState = String(latest.readyState ?? '').trim();
    next.text = String(latest.text ?? '').trim();
    next.signedInEmail = probe.signedInEmail;
    return next;
  }

  probe.url = String(latest.url ?? '').trim();
  probe.lastNavigationError = String(latest.lastNavigationError ?? '').trim();
  probe.lastNavigationErrorUrl = String(latest.lastNavigationErrorUrl ?? '').trim();
  probe.title = String(latest.title ?? '').trim();
  probe.readyState = String(latest.readyState ?? '').trim();
  probe.text = String(latest.text ?? '').trim();
  return probe;
}

function googleAccountEmailElement(element: BrowserElement): boolean {
  const selector = String(element.selector ?? '').trim().toLowerCase();
  return (
    selector === GOOGLE_ACCOUNT_EMAIL_SELECTOR ||
    selector.includes('aria-label*="@"') ||
    selector.includes('[data-email]') ||
    selector.includes('[data-identifier]') ||
    selector.includes('input[type="email"][value]') ||
    selector.includes('input[autocomplete="username"][value]')
  );
}

export function googlePasswordRejectedText(text: string): boolean {
  return containsAny(
    String(text ?? '').toLowerCase(),
    'wrong password',
    'your password was incorrect',
    'incorrect password',
    'password was incorrect',
    'try again or click forgot password',
    '密码错误',
    '密码不正确',
    '密码有误',
    '重试或点击忘记密码',
    '请重试，或点击忘记密码',
    'パスワードが正しくありません',
  );
}

export function isGoogleInsecureBrowserRejected(probe: GoogleLoginPageProbe): boolean {
  try {
    const parsed = new URL(probe.url.trim());
    if (containsAny(parsed.pathname.trim().toLowerCase(), '/signin/rejected')) {
      if (
        (parsed.searchParams.get('rhlk') ?? '').trim().toLowerCase() === 'le' &&
        (parsed.searchParams.get('rrk') ?? '').trim() === '46'
      ) {
        return true;
      }
    }
  } catch {
    // ignore invalid URL
  }
  const pageText = `${probe.title}\n${probe.text}`.toLowerCase().replace(/\u2019/g, "'");
  return containsAny(
    pageText,
    'this browser or app may not be secure',
    '此浏览器或应用可能不安全',
    '该浏览器或应用可能不安全',
    'このブラウザまたはアプリは安全でない可能性があります',
  );
}

export function isGoogleUnusualActivityRejected(probe: GoogleLoginPageProbe): boolean {
  try {
    const parsed = new URL(probe.url.trim());
    const lowerPath = parsed.pathname.trim().toLowerCase();
    if (containsAny(lowerPath, '/signin/suspiciousactivity')) return true;
    if (containsAny(lowerPath, '/signin/rejected')) {
      if ((parsed.searchParams.get('rhlk') ?? '').trim().toLowerCase() === 'su') return true;
    }
  } catch {
    // ignore
  }
  const pageText = `${probe.title}\n${probe.text}`.toLowerCase().replace(/\u2019/g, "'");
  return containsAny(
    pageText,
    'we noticed unusual activity in your google account',
    'to keep your account safe, you were signed out',
    'unusual activity in your google account',
    '检测到您的 google 账号存在异常活动',
    '检测到您的 google 帐号存在异常活动',
    '为确保账号安全，我们已将您退出登录',
    '为了保证您的账号安全，系统已将您退出登录',
    'google アカウントで不審なアクティビティが検出されました',
    'アカウントを保護するため、ログアウトされました',
    'google 계정에서 비정상적인 활동이 감지되었습니다',
    'обнаружены подозрительные действия в вашем аккаунте google',
    'لاحظنا نشاطًا غير معتاد في حسابك على google',
    'notamos uma atividade incomum na sua conta do google',
    'hemos detectado actividad inusual en tu cuenta de google',
  );
}

export function isGoogleIdentityVerificationRequired(probe: GoogleLoginPageProbe): boolean {
  if (isGoogleUnusualActivityRejected(probe)) return false;
  if (containsAny(googleLoginURLPath(probe.url), '/signin/rejected')) return true;
  const pageText = `${probe.title}\n${probe.text}`.toLowerCase().replace(/\u2019/g, "'");
  return containsAny(
    pageText,
    "couldn't verify it's you",
    "could not verify it's you",
    "couldn't verify that it's you",
    "we couldn't verify it's you",
    '无法验证您的身份',
    '我们无法验证您的身份',
    '无法证明是您本人',
    '本人確認ができませんでした',
    'تعذّر التحقق من هويتك',
    'لم نتمكن من التحقق من هويتك',
    '본인임을 확인할 수 없습니다',
    '본인 확인을 할 수 없습니다',
    'не удалось подтвердить, что это вы',
    'не удалось подтвердить вашу личность',
    'não foi possível verificar se é você',
    'no hemos podido verificar tu identidad',
    'no se pudo verificar tu identidad',
  );
}

export function isGoogleQRCodeChallengePage(probe: GoogleLoginPageProbe): boolean {
  const path = googleLoginURLPath(probe.url);
  if (containsAny(path, '/challenge/iap/qrcode')) return true;
  if (containsAny(path, '/challenge/iap', '/challenge/ipp')) return false;
  const pageText = `${probe.title}\n${probe.text}`.toLowerCase().replace(/\u2019/g, "'");
  if (containsAny(pageText, 'g.co/verify/')) return true;
  return (
    containsAny(
      pageText,
      'scan the qr code with your phone',
      '用手机扫描二维码',
      '使用手机扫描二维码',
      'スマートフォンで qr コードをスキャン',
    ) &&
    containsAny(
      pageText,
      'verify your info to continue',
      'verify some info about your device or phone number',
      '验证您的信息以继续',
      '继续操作前，google 需要验证',
    )
  );
}

export function googleQRCodeHasAlternateOption(probe: GoogleLoginPageProbe): boolean {
  const pageText = `${probe.title}\n${probe.text}`.toLowerCase().replace(/\u2019/g, "'");
  return containsAny(
    pageText,
    'try another way',
    'choose another option',
    'use another method',
    '尝试其他方式',
    '试试其他方式',
    '选择其他方式',
    '换一种方式',
    '別の方法',
    'ลองวิธีอื่น',
  );
}

export function googleMaskedPhonePresent(probe: GoogleLoginPageProbe): boolean {
  if (probe.maskedPhoneText.trim() && GOOGLE_MASKED_PHONE_PATTERN.test(probe.maskedPhoneText.trim())) {
    return true;
  }
  return GOOGLE_MASKED_PHONE_PATTERN.test(probe.text);
}

export function googlePhoneProbeText(probe: GoogleLoginPageProbe): string {
  return [probe.title, probe.challengeBannerText, probe.text].filter(Boolean).join('\n').trim();
}

export function googlePhoneTooManyAttempts(text: string): boolean {
  return containsAny(
    String(text ?? '').trim().toLowerCase(),
    'too many failed attempts',
    'unavailable because of too many failed attempts',
    'try again in a few hours',
    '失败次数过多',
    '尝试次数过多',
    '请过几个小时后再试',
    '試行回数が多すぎます',
    'слишком много неудачных попыток',
    'تعذّر إتمام محاولات كثيرة',
    'إخفاق العديد من المحاولات',
  );
}

export function isGooglePhoneChallengeURL(rawURL: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    if (parsed.hostname.trim().toLowerCase() !== 'accounts.google.com') return false;
    const path = parsed.pathname.trim().toLowerCase();
    return containsAny(
      path,
      '/challenge/ipp',
      '/challenge/iap',
      '/challenge/sms',
      '/challenge/knowledge/phone',
      '/challenge/knowledge/preregisteredphone',
    );
  } catch {
    return false;
  }
}

export function isGooglePhoneRateLimited(probe: GoogleLoginPageProbe): boolean {
  if (googlePhoneTooManyAttempts(googlePhoneProbeText(probe))) return true;
  return (
    isGooglePhoneChallengeURL(probe.url) &&
    probe.phoneInputDisabled &&
    probe.challengeBannerText.trim() !== ''
  );
}

export function googlePhoneTerminalError(probe: GoogleLoginPageProbe): string {
  if (!isGooglePhoneRateLimited(probe)) return '';
  if (probe.challengeBannerText.trim()) return probe.challengeBannerText.trim();
  return 'Too many failed attempts';
}

export function isGoogleMyAccountHost(rawURL: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    return parsed.hostname.trim().toLowerCase() === 'myaccount.google.com';
  } catch {
    return false;
  }
}

export function isGoogleAccountAboutURL(rawURL: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    const host = parsed.hostname.trim().toLowerCase();
    if (host !== 'www.google.com' && host !== 'google.com') return false;
    const path = parsed.pathname.trim().toLowerCase().replace(/\/+$/, '');
    if (path === '/account/about') return true;
    return path.startsWith('/intl/') && path.endsWith('/account/about');
  } catch {
    return false;
  }
}

function hostPathMatches(rawURL: string, hostExpected: string, pathPrefix: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    return (
      parsed.hostname.trim().toLowerCase() === hostExpected &&
      parsed.pathname.trim().toLowerCase().startsWith(pathPrefix)
    );
  } catch {
    return false;
  }
}

export function isGoogleRecoveryOptionsURL(rawURL: string): boolean {
  return hostPathMatches(rawURL, 'gds.google.com', '/web/recoveryoptions');
}

export function isGoogleHomeAddressURL(rawURL: string): boolean {
  return hostPathMatches(rawURL, 'gds.google.com', '/web/homeaddress');
}

export function isGoogleProfilePictureURL(rawURL: string): boolean {
  return hostPathMatches(rawURL, 'gds.google.com', '/web/pgc');
}

export function isGoogleBirthdayInterstitialURL(rawURL: string): boolean {
  return hostPathMatches(rawURL, 'myaccount.google.com', '/interstitials/birthday');
}

export function isGoogleSelfiePrecollectionURL(rawURL: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    const host = parsed.hostname.trim().toLowerCase();
    const path = parsed.pathname.trim().toLowerCase();
    return (
      (host === 'myaccount.google.com' || host === 'accounts.google.com') &&
      path.startsWith('/verification/selfie/precollection')
    );
  } catch {
    return false;
  }
}

export function isGoogleWorkspaceCheckoutURL(rawURL: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    const host = parsed.hostname.trim().toLowerCase();
    const path = parsed.pathname.trim().toLowerCase();
    return host === 'workspace.google.com' && (path === '/checkout' || path.startsWith('/checkout/'));
  } catch {
    return false;
  }
}

export function googleAccountPageShowsSignedInIdentity(probe: GoogleLoginPageProbe): boolean {
  if (probe.signedInEmail.trim() !== '') return true;
  if (extractGoogleEmail(probe.text) !== '') return true;
  const text = `${probe.title}\n${probe.text}`.toLowerCase();
  return containsAny(text, 'welcome', '欢迎', '管理您的 google 账号', 'manage your google account');
}

export function googleMyAccountLoginEntry(probe: GoogleLoginPageProbe): boolean {
  try {
    const parsed = new URL(probe.url.trim());
    if (probe.signedInEmail.trim() !== '' || extractGoogleEmail(probe.text) !== '') return false;
    if (isGoogleAccountAboutURL(probe.url)) return true;
    if (parsed.hostname.trim().toLowerCase() !== 'myaccount.google.com') return false;
    const path = parsed.pathname.trim().toLowerCase();
    if (path === '/intro' || path.startsWith('/intro/')) return true;
    const text = `${probe.title}\n${probe.text}`.toLowerCase();
    return (
      containsAny(
        text,
        'sign in to continue',
        'sign in',
        '登录以继续',
        '登录 google 账号',
        '转到 google 账号',
        '登入',
        'ลงชื่อเข้าใช้',
        'đăng nhập',
        '로그인',
        'ログイン',
      ) ||
      (containsAny(text, '登录') && !containsAny(text, '安全性与登录'))
    );
  } catch {
    return false;
  }
}

export function isGoogleSomethingWentWrongPage(probe: GoogleLoginPageProbe): boolean {
  if (isGoogleMyAccountHost(probe.url)) return false;
  if (
    probe.identifierInput ||
    probe.passwordInput ||
    probe.totpInput ||
    probe.phoneInput ||
    probe.codeInput ||
    probe.recoveryEmailInput
  ) {
    return false;
  }
  const pageText = `${probe.title}\n${probe.text}`.toLowerCase().replace(/\u2019/g, "'");
  return (
    containsAny(
      pageText,
      'sorry, something went wrong there',
      'something went wrong',
      '出了点问题',
      '发生错误',
      '問題が発生しました',
      '문제가 발생했습니다',
    ) &&
    containsAny(pageText, 'try again', 'restart', '重试', '重新开始', '再試行', 'やり直す', '다시 시도')
  );
}

export function googleLoginPageIsComplete(rawURL: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    const host = parsed.hostname.trim().toLowerCase();
    const path = parsed.pathname.trim().toLowerCase();
    if (host === 'myaccount.google.com' || host === 'mail.google.com' || host === 'drive.google.com') {
      return true;
    }
    return (
      (host === 'www.google.com' || host === 'google.com') &&
      (path === '' || path === '/' || containsAny(path, '/chrome/sync/finish.html'))
    );
  } catch {
    return false;
  }
}

export function googleOAuthCallbackURL(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    if (!parsed.protocol || !parsed.host) return false;
    const host = parsed.hostname.trim().toLowerCase();
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1') return false;
    return (
      (parsed.searchParams.get('code') ?? '').trim() !== '' ||
      (parsed.searchParams.get('error') ?? '').trim() !== ''
    );
  } catch {
    return false;
  }
}

export function classifyGoogleLoginPage(probe: GoogleLoginPageProbe): string {
  if (probe.lastNavigationError.trim() !== '') {
    return GOOGLE_LOGIN_PAGE.NAVIGATION_ERROR;
  }
  const path = googleLoginURLPath(probe.url);
  const pageText = `${probe.title}\n${probe.text}`.toLowerCase();
  const chooseAccountText =
    containsAny(
      pageText,
      'choose an account',
      '选择账号',
      '选择帐号',
      'เลือกบัญชี',
      'pilih akun',
      'chọn tài khoản',
      'アカウントを選択',
      'アカウントの選択',
      '계정 선택',
    ) &&
    containsAny(
      pageText,
      'use another account',
      'add account',
      '使用其他账号',
      '使用其他帐号',
      '添加账号',
      '添加帐号',
      'ใช้บัญชีอื่น',
      'เพิ่มบัญชี',
      'gunakan akun lain',
      'sử dụng một tài khoản khác',
      '別のアカウントを使用',
      '別のアカウントを使う',
      'アカウントを追加',
      '他のアカウントを使用',
      '다른 계정 사용',
    );
  const oauthWarningText = containsAny(
    pageText,
    "this app isn't verified",
    'this app has not been verified',
    '此应用未经 google 验证',
    '此应用尚未经过 google 验证',
  );
  const oauthConsentText = containsAny(
    pageText,
    'wants access to your google account',
    'wants to access your google account',
    'allow this app to',
    'make sure that you downloaded this app from google',
    "you'll share this info about you",
    'you\u2019ll share this info about you',
    '请求访问您 google 账号',
    '想要访问您的 google 账号',
    '确保您是从 google 下载',
  );
  const humanText = containsAny(
    pageText,
    "verify you're not a robot",
    "confirm you're not a robot",
    'type the text you hear or see',
    'unusual traffic from your computer network',
    '验证您不是机器人',
    '确认您不是机器人',
    '证明您不是自动程序',
    '输入您听到或看到的文字',
    '检测到异常流量',
    'ロボットではないことを確認',
  );
  const faceText = containsAny(
    pageText,
    'protect your account access with a selfie',
    'take a short video of your face',
    'recording this selfie video',
    '通过自拍视频保护您的账号',
    '拍摄一段面部短视频',
    '自拍视频',
  );
  const serviceUnavailableText =
    containsAny(
      pageText,
      'service unavailable; try again later',
      'service unavailable, try again later',
      '服务暂时不可用',
    ) ||
    (!isGoogleMyAccountHost(probe.url) &&
      containsAny(pageText, '无法登录') &&
      !containsAny(pageText, '不用再担心无法登录'));
  const totpText = containsAny(
    pageText,
    'enter the code from your authenticator app',
    'get a verification code from the google authenticator app',
    'google authenticator',
    '输入身份验证器应用中的验证码',
    '从 google 身份验证器应用获取验证码',
    '認証システム アプリ',
  );
  const recoveryEmailText =
    containsAny(
      pageText,
      'confirm your recovery email',
      'enter the recovery email address',
      'enter your recovery email',
      '确认您的辅助邮箱',
      '输入您的辅助邮箱',
      '再設定用のメールアドレスを確認',
    ) && !containsAny(pageText, 'verification code', 'get a code', 'sent a code', '验证码', '確認コード');
  const originalPhoneText = containsAny(
    pageText,
    'confirm your recovery phone number',
    'confirm the phone number you added to your account',
    'enter the phone number you provided',
    'enter your recovery phone number',
    '确认您的辅助电话号码',
    '确认您添加到账号中的电话号码',
    '输入您提供的电话号码',
    '输入您的辅助电话号码',
    '再設定用の電話番号を確認',
    'введите номер телефона, указанный в настройках безопасности',
    'تأكيد رقم الهاتف الذي أضفته',
  );
  const boundPhoneText = containsAny(
    pageText,
    'code was sent to your phone',
    'code sent to your phone',
    'verification code was just sent to',
    'will send a verification code to',
    'sent a verification code to',
    'text message to',
    'send a text message',
    'get a verification code at',
    'get a verification code sent to',
    'check your phone',
    'tap yes on your phone',
    'phone number ending in',
    '验证码已发送到您的手机',
    '已向以下号码发送验证码',
    '短信发送至',
    '向您的手机发送短信',
    '获取验证码，发送至',
    '在手机上点按',
    '检查您的手机',
    '末尾为',
  );
  const newPhoneText = containsAny(
    pageText,
    'enter a phone number to get a verification code',
    'enter a phone number to get a text message with a verification code',
    'enter a phone number to get a code',
    'add a phone number',
    'verify your phone number',
    '输入电话号码以接收验证码',
    '请输入电话号码，以便通过短信接收验证码',
    '请提供电话号码，以便通过短信接收验证码',
    '添加电话号码',
    '验证您的电话号码',
    '電話番号を追加',
    '電話番号を確認',
  );
  const passwordText = containsAny(pageText, 'enter your password', '输入您的密码', 'パスワードを入力');
  const selectionText = containsAny(
    pageText,
    'choose how you want to sign in',
    'choose a way to verify',
    'choose another verification method',
    '选择登录方式',
    '选择验证方式',
    '確認方法を選択',
  );
  const securityCodeText = containsAny(
    pageText,
    'g.co/sc',
    'get a security code',
    'security code from your phone',
    '获取安全码',
    '从手机获取安全码',
    'セキュリティ コード',
  );
  const backupCodeText = containsAny(
    pageText,
    'enter one of your 8-digit backup codes',
    'enter a backup code',
    '输入一个 8 位数备用验证码',
    '输入备用验证码',
    'バックアップ コード',
  );
  const securityKeyText = containsAny(
    pageText,
    'use your security key',
    'use a passkey',
    'insert your security key',
    '使用安全密钥',
    '使用通行密钥',
    'セキュリティ キー',
    'パスキー',
  );

  if (isGoogleAccountAboutURL(probe.url)) {
    return googleMyAccountLoginEntry(probe) ? GOOGLE_LOGIN_PAGE.IDENTIFIER : GOOGLE_LOGIN_PAGE.UNKNOWN;
  }
  if (isGoogleRecoveryOptionsURL(probe.url)) return GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS;
  if (isGoogleHomeAddressURL(probe.url)) return GOOGLE_LOGIN_PAGE.HOME_ADDRESS;
  if (isGoogleProfilePictureURL(probe.url)) return GOOGLE_LOGIN_PAGE.PROFILE_PICTURE;
  if (containsAny(path, '/signin/speedbump/passkeyenrollment')) return GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT;
  if (containsAny(path, '/speedbump/workspacetermsofservice')) return GOOGLE_LOGIN_PAGE.WORKSPACE_TERMS;
  if (containsAny(path, '/speedbump/changepassword')) return GOOGLE_LOGIN_PAGE.FORCE_PASSWORD_CHANGE;
  if (isGoogleSelfiePrecollectionURL(probe.url)) return GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION;
  if (isGoogleBirthdayInterstitialURL(probe.url)) return GOOGLE_LOGIN_PAGE.BIRTHDAY;
  if (isGoogleWorkspaceCheckoutURL(probe.url)) return GOOGLE_LOGIN_PAGE.WORKSPACE_CHECKOUT;
  if (
    containsAny(path, '/signin/speedbump/disabled/') ||
    containsAny(
      pageText,
      'your account has been disabled',
      'account has been disabled',
      'account is disabled',
      'your appeal was submitted',
      '账号已被停用',
      '帐号已被停用',
      '账号已停用',
      '您的申诉已提交',
      'アカウントが無効',
    )
  ) {
    return GOOGLE_LOGIN_PAGE.DISABLED;
  }
  if (
    containsAny(
      pageText,
      "couldn't find your google account",
      'could not find your google account',
      'enter a valid email or phone number',
      '找不到您的 google 账号',
      '找不到您的 google 帐号',
      '请输入有效的电子邮件地址或电话号码',
      'google アカウントが見つかりません',
    )
  ) {
    return GOOGLE_LOGIN_PAGE.INVALID;
  }
  if (probe.passwordRejected || googlePasswordRejectedText(pageText)) {
    return GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED;
  }
  if (
    googleOAuthCallbackURL(probe.url) ||
    isAntigravityCallbackURL(probe.url) ||
    isColabCallbackURL(probe.url)
  ) {
    return GOOGLE_LOGIN_PAGE.OAUTH_CALLBACK;
  }
  if (containsAny(path, '/signin/oauth/warning') || oauthWarningText) {
    return GOOGLE_LOGIN_PAGE.OAUTH_WARNING;
  }
  const isOAuthIDConsent =
    (path === '/signin/oauth/id' || path.endsWith('/signin/oauth/id')) && !chooseAccountText;
  if (
    containsAny(
      path,
      '/signin/oauth/v2/consentsummary',
      '/signin/oauth/consent',
      '/signin/oauth/v3/consent',
      '/signin/oauth/v3/firstparty/nativeapp',
    ) ||
    isOAuthIDConsent ||
    oauthConsentText
  ) {
    return GOOGLE_LOGIN_PAGE.OAUTH_CONSENT;
  }
  if (containsAny(path, '/signin/oauth/identifier') && chooseAccountText) {
    return GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT;
  }
  if (isGoogleUnusualActivityRejected(probe)) return GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY;
  if (isGoogleIdentityVerificationRequired(probe)) return GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED;
  if (isGoogleSomethingWentWrongPage(probe)) return GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG;
  if (containsAny(path, '/accountchooser') || chooseAccountText) {
    return GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT;
  }
  if (containsAny(path, '/challenge/pwd')) {
    if (probe.totpInput || probe.phoneInput) return GOOGLE_LOGIN_PAGE.UNKNOWN;
    return GOOGLE_LOGIN_PAGE.PASSWORD;
  }
  if (containsAny(path, '/challenge/recaptcha', '/sorry/') || probe.humanVerification || humanText) {
    return GOOGLE_LOGIN_PAGE.HUMAN_VERIFY;
  }
  if (faceText || containsAny(path, '/video-verification/')) {
    return GOOGLE_LOGIN_PAGE.FACE_VERIFICATION;
  }
  if (serviceUnavailableText) return GOOGLE_LOGIN_PAGE.SERVICE_UNAVAILABLE;
  if (googleMyAccountLoginEntry(probe)) return GOOGLE_LOGIN_PAGE.IDENTIFIER;
  if (
    googleLoginPageIsComplete(probe.url) &&
    (!isGoogleMyAccountHost(probe.url) || googleAccountPageShowsSignedInIdentity(probe))
  ) {
    return GOOGLE_LOGIN_PAGE.COMPLETE;
  }
  if (isGoogleMyAccountHost(probe.url)) return GOOGLE_LOGIN_PAGE.UNKNOWN;
  if (isGooglePhoneRateLimited(probe)) return GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED;

  if (containsAny(path, '/confirmidentifier')) {
    return probe.passwordInput ? GOOGLE_LOGIN_PAGE.PASSWORD : GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER;
  }
  if (containsAny(path, '/signin/identifier')) {
    if (probe.passwordInput) return GOOGLE_LOGIN_PAGE.PASSWORD;
    return probe.identifierInput ? GOOGLE_LOGIN_PAGE.IDENTIFIER : GOOGLE_LOGIN_PAGE.UNKNOWN;
  }
  if (containsAny(path, '/challenge/knowledge/preregisteredphone', '/challenge/knowledge/phone')) {
    return GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE;
  }
  if (containsAny(path, '/challenge/kpe', '/challenge/knowledge/preregisteredemail')) {
    if (probe.passwordInput || probe.totpInput || probe.phoneInput || probe.codeInput) {
      return GOOGLE_LOGIN_PAGE.UNKNOWN;
    }
    return GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL;
  }
  if (containsAny(path, '/challenge/ipe')) return GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL;
  if (containsAny(path, '/challenge/totp')) {
    if (probe.passwordInput || probe.phoneInput) return GOOGLE_LOGIN_PAGE.UNKNOWN;
    return GOOGLE_LOGIN_PAGE.TWO_FA;
  }
  if (containsAny(path, '/challenge/sms')) return GOOGLE_LOGIN_PAGE.BOUND_PHONE;
  if (containsAny(path, '/challenge/authzen', '/challenge/dp')) return GOOGLE_LOGIN_PAGE.DEVICE_PROMPT;
  if (containsAny(path, '/challenge/ootp')) return GOOGLE_LOGIN_PAGE.SECURITY_CODE;
  if (containsAny(path, '/challenge/bc', '/challenge/backupcode')) return GOOGLE_LOGIN_PAGE.BACKUP_CODE;
  if (containsAny(path, '/challenge/sk', '/challenge/pk', '/challenge/webauthn')) {
    return GOOGLE_LOGIN_PAGE.SECURITY_KEY;
  }
  if (containsAny(path, '/challenge/selection')) return GOOGLE_LOGIN_PAGE.SELECTION;
  if (containsAny(path, '/challenge/ipp/consent')) return GOOGLE_LOGIN_PAGE.BOUND_PHONE;
  if (containsAny(path, '/challenge/ipp/qrcode')) return GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE;
  if (containsAny(path, '/challenge/ipp/verify', '/challenge/iap/verify')) {
    return probe.codeInput ? GOOGLE_LOGIN_PAGE.BOUND_PHONE : GOOGLE_LOGIN_PAGE.UNKNOWN;
  }
  if (isGoogleQRCodeChallengePage(probe)) return GOOGLE_LOGIN_PAGE.QR_CODE;
  if (containsAny(path, '/challenge/ipp', '/challenge/iap')) {
    if (probe.passwordInput || probe.totpInput) return GOOGLE_LOGIN_PAGE.UNKNOWN;
    if (probe.codeInput) return GOOGLE_LOGIN_PAGE.BOUND_PHONE;
    if (
      containsAny(path, '/challenge/ipp/collect') ||
      (probe.phoneInput && (googleMaskedPhonePresent(probe) || originalPhoneText))
    ) {
      return GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE;
    }
    if (probe.phoneInput) return GOOGLE_LOGIN_PAGE.NEW_PHONE;
    if (containsAny(path, '/challenge/ipp') && boundPhoneText && !newPhoneText) {
      return GOOGLE_LOGIN_PAGE.BOUND_PHONE;
    }
    if (newPhoneText) return GOOGLE_LOGIN_PAGE.NEW_PHONE;
    return GOOGLE_LOGIN_PAGE.UNKNOWN;
  }
  if (containsAny(path, '/challenge/')) return GOOGLE_LOGIN_PAGE.UNSUPPORTED;

  const originalEmailCodeText =
    !probe.recoveryEmailInput &&
    containsAny(
      pageText,
      'an email with a verification code was just sent to',
      '已向以下邮箱发送了一封包含验证码的电子邮件',
      '向以下地址发送了包含验证码的电子邮件',
      '確認コードが記載されたメールを送信しました',
      'письмо с кодом подтверждения отправлено на адрес',
      'تم إرسال رسالة إلكترونية تتضمّن رمز تحقق إلى',
    );

  if (probe.recoveryEmailInput || (recoveryEmailText && !probe.codeInput)) {
    return GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL;
  }
  if (originalEmailCodeText) return GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL;
  if (probe.identifierInput) return GOOGLE_LOGIN_PAGE.IDENTIFIER;
  if (totpText) return GOOGLE_LOGIN_PAGE.TWO_FA;
  if (originalPhoneText || (probe.phoneInput && googleMaskedPhonePresent(probe))) {
    return GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE;
  }
  if (newPhoneText && probe.phoneInput) return GOOGLE_LOGIN_PAGE.NEW_PHONE;
  if (selectionText) return GOOGLE_LOGIN_PAGE.SELECTION;
  if (boundPhoneText && !newPhoneText) return GOOGLE_LOGIN_PAGE.BOUND_PHONE;
  if (newPhoneText) return GOOGLE_LOGIN_PAGE.NEW_PHONE;
  if (chooseAccountText) return GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT;
  if (backupCodeText) return GOOGLE_LOGIN_PAGE.BACKUP_CODE;
  if (securityKeyText) return GOOGLE_LOGIN_PAGE.SECURITY_KEY;
  if (securityCodeText) return GOOGLE_LOGIN_PAGE.SECURITY_CODE;
  if (passwordText) return GOOGLE_LOGIN_PAGE.PASSWORD;
  return GOOGLE_LOGIN_PAGE.UNKNOWN;
}

export function googleLoginPageLabel(page: string): string {
  switch (page) {
    case GOOGLE_LOGIN_PAGE.IDENTIFIER:
      return '账号输入';
    case GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER:
      return '账号确认';
    case GOOGLE_LOGIN_PAGE.PASSWORD:
      return '密码输入';
    case GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED:
      return '密码错误';
    case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
      return '人机验证';
    case GOOGLE_LOGIN_PAGE.FACE_VERIFICATION:
      return '人脸验证';
    case GOOGLE_LOGIN_PAGE.QR_CODE:
      return '扫码验证风控';
    case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
      return '恢复信息确认';
    case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
      return '家庭住址引导';
    case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
      return '头像引导';
    case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
      return '通行密钥引导';
    case GOOGLE_LOGIN_PAGE.WORKSPACE_TERMS:
      return 'Workspace 服务条款';
    case GOOGLE_LOGIN_PAGE.FORCE_PASSWORD_CHANGE:
      return '强制修改密码';
    case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
      return '自拍登录引导';
    case GOOGLE_LOGIN_PAGE.BIRTHDAY:
      return '生日信息补全';
    case GOOGLE_LOGIN_PAGE.SERVICE_UNAVAILABLE:
      return '服务暂时不可用';
    case GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG:
      return '临时异常页';
    case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
      return '异常活动风控';
    case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
      return '无法验证身份';
    case GOOGLE_LOGIN_PAGE.TWO_FA:
      return '2FA';
    case GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL:
      return '辅助邮箱确认';
    case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
      return '邮箱验证';
    case GOOGLE_LOGIN_PAGE.NEW_PHONE:
      return '新手机号验证';
    case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
      return '原始手机验证';
    case GOOGLE_LOGIN_PAGE.BOUND_PHONE:
      return '已绑定手机验证';
    case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
      return '手机验证限流';
    case GOOGLE_LOGIN_PAGE.DEVICE_PROMPT:
      return '已绑定设备确认';
    case GOOGLE_LOGIN_PAGE.SECURITY_CODE:
      return '设备安全码';
    case GOOGLE_LOGIN_PAGE.BACKUP_CODE:
      return '备用验证码';
    case GOOGLE_LOGIN_PAGE.SECURITY_KEY:
      return '安全密钥或通行密钥';
    case GOOGLE_LOGIN_PAGE.SELECTION:
      return '验证方式选择';
    case GOOGLE_LOGIN_PAGE.UNSUPPORTED:
      return '不支持的验证挑战';
    case GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT:
      return '选择账号';
    case GOOGLE_LOGIN_PAGE.OAUTH_WARNING:
      return 'OAuth 未验证应用提示';
    case GOOGLE_LOGIN_PAGE.OAUTH_CONSENT:
      return 'OAuth 授权确认';
    case GOOGLE_LOGIN_PAGE.OAUTH_CALLBACK:
      return 'OAuth 回调';
    case GOOGLE_LOGIN_PAGE.INVALID:
    case GOOGLE_LOGIN_PAGE.DISABLED:
      return '账号失效';
    case GOOGLE_LOGIN_PAGE.WORKSPACE_CHECKOUT:
      return 'Workspace 结账页（已登录）';
    case GOOGLE_LOGIN_PAGE.COMPLETE:
      return '登录完成';
    default:
      return '未知页面';
  }
}

// Keep unused-import-free convenience helper exported for external callers
export { appendLog, googleModuleBool, type RuntimeTask };

export function isGoogleAccountsHost(rawURL: string): boolean {
  try {
    return new URL(rawURL.trim()).hostname.trim().toLowerCase() === 'accounts.google.com';
  } catch {
    return false;
  }
}

export function isGoogleCloudConsoleHost(rawURL: string): boolean {
  try {
    const host = new URL(rawURL.trim()).hostname.trim().toLowerCase();
    return host === 'console.cloud.google.com' || host === 'shell.cloud.google.com';
  } catch {
    return false;
  }
}

export function isGoogleManageAccountURL(rawURL: string): boolean {
  try {
    const u = new URL(rawURL.trim());
    return (
      u.hostname.trim().toLowerCase() === 'accounts.google.com' &&
      u.pathname.trim().toLowerCase().startsWith('/manageaccount')
    );
  } catch {
    return false;
  }
}

export function isGoogleGCPVerificationComplete(probe: GoogleLoginPageProbe): boolean {
  return isGoogleGCPVerificationCompleteWithState(probe, true);
}

export function isGoogleGCPVerificationCompleteWithState(
  probe: GoogleLoginPageProbe,
  enteredVerifyFlow: boolean,
): boolean {
  if (
    isGoogleBirthdayInterstitialURL(probe.url) ||
    isGoogleRecoveryOptionsURL(probe.url) ||
    isGoogleHomeAddressURL(probe.url) ||
    isGoogleProfilePictureURL(probe.url) ||
    isGoogleSelfiePrecollectionURL(probe.url)
  ) {
    return false;
  }
  if (isGoogleMyAccountHost(probe.url) && !googleMyAccountLoginEntry(probe)) {
    return true;
  }
  if (isGoogleManageAccountURL(probe.url)) {
    return true;
  }
  return enteredVerifyFlow && isGoogleCloudConsoleHost(probe.url);
}

export function isGoogleUplevelingSelectionPage(probe: GoogleLoginPageProbe): boolean {
  const path = googleLoginURLPath(probe.url);
  if (containsAny(path, '/uplevelingstep/selection')) return true;
  const text = `${probe.title}\n${probe.text}`.toLowerCase();
  return containsAny(text, 'choose a way to verify') && containsAny(text, 'verify your phone number');
}

export function isGoogleYouTubeContentHost(rawURL: string): boolean {
  try {
    const host = new URL(rawURL.trim()).hostname.trim().toLowerCase();
    return host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com';
  } catch {
    return false;
  }
}

export function isGoogleYouTubeConsentHost(rawURL: string): boolean {
  try {
    const host = new URL(rawURL.trim()).hostname.trim().toLowerCase();
    return host === 'consent.youtube.com' || host === 'consent.google.com';
  } catch {
    return false;
  }
}

export function isGoogleYouTubeHost(rawURL: string): boolean {
  return isGoogleYouTubeContentHost(rawURL) || isGoogleYouTubeConsentHost(rawURL);
}

export function isGoogleYouTubeFeedHistoryURL(rawURL: string): boolean {
  if (!isGoogleYouTubeContentHost(rawURL)) return false;
  try {
    const path = new URL(rawURL.trim()).pathname.trim().toLowerCase().replace(/\/+$/, '');
    return path === '/feed/history';
  } catch {
    return false;
  }
}

export function isGoogleYouTubeBareShortsURL(rawURL: string): boolean {
  if (!isGoogleYouTubeContentHost(rawURL)) return false;
  try {
    const path = new URL(rawURL.trim()).pathname.trim().toLowerCase().replace(/\/+$/, '');
    return path === '/shorts';
  } catch {
    return false;
  }
}
