import type { NodeOutcome } from '@am/sdk';
import {
  base64ToBytes,
  decodeQRCodeFromImageBytes,
  findUMGCAccount,
  parseOtpAuthSecret,
  resolveAccountPool,
  saveUMGCAccount,
  totpGenerate,
} from '@am/compat';
import {
  ACCOUNT_FIELD_APPLY_STATUS,
  ACCOUNT_FIELD_ENROLLED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_ENROLLED_CLASS,
  ACCOUNT_FIELD_STATE,
  ACCOUNT_POOL_UMGC,
  CLASS_FORMAT_ONSITE,
  SIGNAL_PORTAL_CART_READY,
  SIGNAL_PORTAL_NEEDS_AUTHENTICATOR,
  SIGNAL_PORTAL_NEEDS_PROFILE,
  SIGNAL_PORTAL_NEEDS_SIGN_IN,
  SIGNAL_PORTAL_READY,
  TASK_TYPE_UMGC,
  UMGC_APPLY_ENROLLED,
} from '../contract.ts';
import { classFormat, courseKeyword } from '../config.ts';
import {
  applyRunProxy,
  bindRunAccount,
  type BrowserElementSnapshot,
  BROWSER_TRANSITION_TIMEOUT_MS,
  type ExecuteNodeRequest,
  initializeBrowserNode,
  loadPortalLoginState,
  loadSelectCourseState,
  PORTAL_REDIRECT_TIMEOUT_MS,
  proxyBindingURL,
  reportRuntimeIssue,
  resolveProxyForTask,
  runBrowserTransition,
  runtimeAccount,
  runtimeLog,
  runtimeNow,
  RuntimeResourceStore,
  saveAccountPluginData,
  savePortalLoginState,
  saveSelectCourseState,
  signalOutcome,
  successOutcome,
  taskModuleConfig,
  UMGCBrowserRuntime,
  umgcAccountPoolRequestForTask,
} from '../runtime.ts';

// --- Selectors & Hosts ---

export const UMGC_STUDENT_PORTAL_URL = 'https://students.umgc.edu/';
export const UMGC_STUDENT_PORTAL_HOST = 'students.umgc.edu';
export const UMGC_NEXT_COURSE_URL = 'https://students.umgc.edu/class/myNextCourse';
export const UMGC_SHOPPING_CART_URL = 'https://students.umgc.edu/shoppingCart';
export const UMGC_OUTLOOK_MAIL_HOST = 'outlook.office.com';
export const UMGC_OUTLOOK_MAIL_ALT_HOST = 'outlook.cloud.microsoft';

const UMGC_SIGN_IN_EMAIL_SELECTOR = 'input[type="email"][name="loginfmt"]';
const UMGC_SIGN_IN_PASSWORD_SELECTOR = 'input[type="password"][name="passwd"]';
const UMGC_SIGN_IN_SUBMIT_SELECTOR = '#idSIButton9';
const UMGC_KEEP_SECURE_NEXT_SELECTOR = '#idSubmit_ProofUp_Redirect';
const UMGC_STAY_SIGNED_IN_YES_SELECTOR = '#idSIButton9';
const UMGC_SIGN_IN_OTC_INPUT_SELECTOR = '#idTxtBx_SAOTCC_OTC';
const UMGC_SIGN_IN_OTC_SUBMIT_SELECTOR = '#idSubmit_SAOTCC_Continue';

const UMGC_AUTH_NEXT_SELECTOR = 'button[data-testid="reskin-step-next-button"]';
const UMGC_AUTH_DIFFERENT_APP_SELECTOR = 'button[type="button"][role="link"]';
const UMGC_AUTH_DIFFERENT_APP_PATTERN = '(?i)set up a different authentication app';
const UMGC_AUTH_CODE_INPUT = 'input[data-testid="verification-entercode-input"]';

const UMGC_TRUST_CONTINUE_SELECTOR = '#idSIButton9';
const UMGC_PROFILE_EDIT_LOCATION_SELECTOR = '[data-testid="profileValidation-button-edit-location"]';
const UMGC_PROFILE_SUBMIT_SELECTOR = '[data-testid="profileValidation-button-submit"]';
const UMGC_PROFILE_VALIDATION_ANY_SELECTOR = '[data-testid^="profileValidation-"]';
const UMGC_PORTAL_BODY_RENDERED_SELECTOR =
  '[id^="cs-"], [id^="link-homepage-"], [data-testid^="cs-"], [data-testid^="link-homepage-"]';

const UMGC_PROFILE_RETRY_LIMIT = 3;
const UMGC_PROFILE_STATE_COMBOBOX_SELECTOR = '#du-profile-article button[role="combobox"]';
const UMGC_PROFILE_SAVE_PATTERN = '(?i)^\\s*save\\s*$';

const UMGC_COURSE_DISMISS_PROMO_SELECTOR = 'button';
const UMGC_COURSE_DISMISS_PROMO_PATTERN = '(?i)^\\s*No Thanks\\s*$';
const UMGC_COURSE_SEARCH_INPUT_SELECTOR = '#cs-search-catalog-input';
const UMGC_COURSE_FORMAT_ONLINE_SELECTOR = '#cs-class-format-online';
const UMGC_COURSE_FORMAT_ONSITE_SELECTOR = '#cs-class-format-onsite';
const UMGC_COURSE_ADD_TO_PLANNER_SELECTOR = 'button[data-testid="btn-add-to-planner"]';
const UMGC_COURSE_ADD_TO_CART_SELECTOR = 'button[data-testid="cs-add-to-cart-button"]';
const UMGC_CART_ICON_SELECTOR = '[data-testid="link-main-header-cart-icon"]';
const UMGC_CART_BADGE_SELECTOR = 'a[aria-label*="Cart item"]';
const UMGC_CART_REGISTER_SELECTOR = 'button[data-testid="btn-shopping-cart-register"]';
const UMGC_CART_CHECKBOX_SELECTOR = 'input[data-testid="checkbox-shopping-cart-list"]';
const UMGC_CART_REMOVE_MODAL_SELECTOR = '[data-testid="modal-shopping-cart-remove-class"]';
const UMGC_CART_REMOVE_CONFIRM_SELECTOR =
  '[data-testid="modal-shopping-cart-remove-class"] button[data-testid="modal-save-button"]';

const UMGC_CART_MAX_ROWS = 20;
export const UMGC_PORTAL_MAX_STEPS = 24;
export const UMGC_PORTAL_QR_CODE_HTML_MAX_LENGTH = 4_000_000;

const UMGC_AUTH_QR_CODE_TAG_PATTERN = /<img\b[^>]*data-testid="reskin-step-image"[^>]*>/i;
const UMGC_AUTH_QR_CODE_SRC_PATTERN =
  /src="data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)"/i;
const UMGC_CLASS_NUMBER_PATTERN = /class\s+number\s+(\d+)/i;
const UMGC_CART_CHECKBOX_ID_PATTERN = /class-checkbox-(\d+)/i;
const UMGC_CART_COUNT_PATTERN = /cart\s+items?\s+(\d+)/i;

export type PortalPage =
  | 'unknown'
  | 'signin_blocked'
  | 'signin_email'
  | 'signin_password'
  | 'pick_account'
  | 'keep_secure'
  | 'stay_signed_in'
  | 'signin_otc'
  | 'trust'
  | 'auth_install'
  | 'auth_start'
  | 'auth_qrcode'
  | 'auth_enter_otp'
  | 'auth_done'
  | 'profile_validation'
  | 'profile_location'
  | 'home'
  | 'class_search'
  | 'shopping_cart'
  | 'outlook_mailbox'
  | 'outlook_error';

export interface PortalProbe {
  url: string;
  title: string;
  text: string;
  lowerText?: string;
}

export function portalURLHasHost(rawURL: string, host: string): boolean {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    return parsed.hostname.toLowerCase() === host.trim().toLowerCase();
  } catch {
    return false;
  }
}

export function portalURLHasPath(rawURL: string, path: string): boolean {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    return parsed.pathname.toLowerCase().includes(path.trim().toLowerCase());
  } catch {
    return false;
  }
}

export function portalURLIsOutlook(rawURL: string): boolean {
  return (
    portalURLHasHost(rawURL, UMGC_OUTLOOK_MAIL_HOST) ||
    portalURLHasHost(rawURL, UMGC_OUTLOOK_MAIL_ALT_HOST)
  );
}

export function portalShellRendered(lower: string): boolean {
  return lower.includes('student id:');
}

export function portalPageForProbe(probe: PortalProbe): PortalPage {
  const lower =
    probe.lowerText ||
    [probe.url ?? '', probe.title ?? '', probe.text ?? ''].join('\n').toLowerCase();

  if (portalURLIsOutlook(probe.url) && lower.includes('something went wrong')) {
    return 'outlook_error';
  }
  if (portalURLIsOutlook(probe.url) && lower.includes('inbox')) {
    return 'outlook_mailbox';
  }
  if (lower.includes('install microsoft authenticator')) {
    return 'auth_install';
  }
  if (lower.includes('set up your account in app')) {
    return 'auth_start';
  }
  if (lower.includes('scan the qr code')) {
    return 'auth_qrcode';
  }
  if (lower.includes('6-digit code')) {
    return 'auth_enter_otp';
  }
  if (lower.includes('authenticator app added')) {
    return 'auth_done';
  }
  if (lower.includes('pick an account')) {
    return 'pick_account';
  }
  if (lower.includes('your sign-in was blocked')) {
    return 'signin_blocked';
  }
  if (lower.includes('do you trust')) {
    return 'trust';
  }
  if (lower.includes('stay signed in')) {
    return 'stay_signed_in';
  }
  if (lower.includes('keep your account secure')) {
    return 'keep_secure';
  }
  if (lower.includes('enter code') && lower.includes('authenticator')) {
    return 'signin_otc';
  }
  if (lower.includes('enter password') || lower.includes('enter the password')) {
    return 'signin_password';
  }
  if (lower.includes('sign in') && lower.includes('umgc email address is your username')) {
    return 'signin_email';
  }
  if (
    lower.includes('sign in') &&
    (lower.includes("can't access your account") || lower.includes('can’t access your account'))
  ) {
    return 'signin_email';
  }
  if (lower.includes('location during term') && lower.includes('back to profile')) {
    return 'profile_location';
  }
  if (lower.includes('all looks good')) {
    return 'profile_validation';
  }
  if (!portalShellRendered(lower)) {
    return 'unknown';
  }
  if (portalURLHasPath(probe.url, '/shoppingcart')) {
    return 'shopping_cart';
  }
  if (portalURLHasPath(probe.url, '/class/mynextcourse')) {
    return 'class_search';
  }
  if (portalURLHasHost(probe.url, UMGC_STUDENT_PORTAL_HOST)) {
    return 'home';
  }
  return 'unknown';
}

// --- Pure Parsers & Local QR + TOTP Helpers ---

export function extractAuthenticatorQRCodeBytes(html: string): Uint8Array {
  const tagMatch = UMGC_AUTH_QR_CODE_TAG_PATTERN.exec(String(html ?? ''));
  if (!tagMatch) {
    throw new Error('UMGC 绑定二维码未出现在页面上');
  }
  const srcMatch = UMGC_AUTH_QR_CODE_SRC_PATTERN.exec(tagMatch[0]);
  if (!srcMatch || !srcMatch[1]) {
    throw new Error('UMGC 绑定二维码不是内联图片');
  }
  const compactBase64 = srcMatch[1].replace(/\s+/g, '');
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(compactBase64);
  } catch (err) {
    throw new Error(
      `UMGC 绑定二维码解码失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (bytes.length === 0) {
    throw new Error('UMGC 绑定二维码为空');
  }
  return bytes;
}

export function extractAndPersistLocalTotpSecret(
  rt: UMGCBrowserRuntime,
  resources: RuntimeResourceStore,
): string {
  const page = rt.getHTML(UMGC_PORTAL_QR_CODE_HTML_MAX_LENGTH);
  if (page.truncated) {
    throw new Error('UMGC 绑定页面被截断，二维码可能不完整');
  }
  const qrBytes = extractAuthenticatorQRCodeBytes(page.html);
  const otpauthURI = decodeQRCodeFromImageBytes(qrBytes);
  const secret = parseOtpAuthSecret(otpauthURI);

  // Persist transiently for the immediate next enter-OTP step and permanently in UMGC core twoFactorSecret.
  savePortalLoginState(resources, { totpSecret: secret });
  const binding = resources.data.account;
  const email = String(binding?.account?.email ?? '').trim();
  const pool = String(binding?.account?.pool ?? '').trim();
  if (email === '' || pool !== ACCOUNT_POOL_UMGC) {
    throw new Error(`UMGC 绑定 2FA 密钥无法持久化：当前绑定账号无效（pool=${pool || '<empty>'}, email=${email || '<empty>'}）`);
  }
  saveUMGCAccount({
    email,
    twoFactorSecret: secret,
  });
  return secret;
}

export function resolveAccountTotpSecret(resources: RuntimeResourceStore): string {
  const binding = resources.data.account;
  const accountId = String(binding?.account?.id ?? '').trim();
  if (accountId !== '' && String(binding?.account?.pool ?? '').trim() === ACCOUNT_POOL_UMGC) {
    const foundRes = findUMGCAccount(accountId);
    const persisted = foundRes?.found
      ? String((foundRes.account as { twoFactorSecret?: string } | undefined)?.twoFactorSecret ?? '').trim()
      : '';
    if (persisted !== '') {
      return persisted;
    }
  }
  const transient = String(loadPortalLoginState(resources).totpSecret ?? '').trim();
  if (transient !== '') {
    return transient;
  }
  const email = String(binding?.account?.email ?? '').trim();
  throw new Error(
    `UMGC 学生账号${email ? ` (${email})` : ''} 未绑定本地 2FA 密钥（twoFactorSecret），请先完成验证器绑定`,
  );
}

export function generatePortalTotpCode(secret: string): string {
  const normalized = String(secret ?? '').trim();
  if (normalized === '') {
    throw new Error('UMGC 本地 TOTP 密钥为空');
  }
  const res = totpGenerate(normalized);
  const password = String(res?.password ?? '').trim();
  if (password === '') {
    throw new Error('UMGC 本地 TOTP 验证码为空');
  }
  return password;
}

export function umgcCartItemCount(ariaLabel: string): number {
  const m = UMGC_CART_COUNT_PATTERN.exec(String(ariaLabel ?? ''));
  if (!m || !m[1]) return 0;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) ? n : 0;
}

export function courseLabelFromPlannerAria(ariaLabel: string): string {
  const prefix = 'Add to Planner ';
  const trimmed = String(ariaLabel ?? '').trim();
  if (!trimmed.startsWith(prefix)) return '';
  return trimmed.slice(prefix.length).trim();
}

export function umgcClassNumberFromAddToCartLabel(ariaLabel: string): string {
  const m = UMGC_CLASS_NUMBER_PATTERN.exec(String(ariaLabel ?? ''));
  return m && m[1] ? m[1] : '';
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// --- Portal Runtime Methods ---

export function probePortal(rt: UMGCBrowserRuntime): PortalProbe {
  const state = rt.getState();
  return {
    url: state.url,
    title: state.title,
    text: state.text,
    lowerText: [state.url, state.title, state.text].join('\n').toLowerCase(),
  };
}

function checkPortalBodySettled(rt: UMGCBrowserRuntime, page: PortalPage): PortalPage {
  if (page !== 'home' && page !== 'class_search') {
    return page;
  }
  if (rt.hasElement(UMGC_PROFILE_VALIDATION_ANY_SELECTOR)) {
    return 'profile_validation';
  }
  if (rt.hasElement(UMGC_PORTAL_BODY_RENDERED_SELECTOR)) {
    return page;
  }
  return 'unknown';
}

export function waitForPortalPageWithin(
  rt: UMGCBrowserRuntime,
  label: string,
  timeoutMs: number,
  wanted: PortalPage[],
): PortalPage {
  const accepted = new Set(wanted);
  const tr = runBrowserTransition<PortalPage>(
    { timeoutMs },
    null,
    () => checkPortalBodySettled(rt, portalPageForProbe(probePortal(rt))),
    (p) => (accepted.has(p) ? 'reached' : 'pending'),
  );
  if (!tr.matched) {
    throw new Error(`UMGC ${label} 未出现，当前页面=${JSON.stringify(tr.observation)}`);
  }
  return tr.observation;
}

export function currentPortalPage(rt: UMGCBrowserRuntime): PortalPage {
  const page = portalPageForProbe(probePortal(rt));
  if (page !== 'home' && page !== 'class_search') {
    return page;
  }
  const tr = runBrowserTransition<PortalPage>(
    {},
    null,
    () => checkPortalBodySettled(rt, page),
    (obs) => (obs === 'unknown' ? 'pending' : 'reached'),
  );
  return tr.matched ? tr.observation : 'unknown';
}

export function waitForPortalPageChangeWithin(
  rt: UMGCBrowserRuntime,
  from: PortalPage,
  timeoutMs = BROWSER_TRANSITION_TIMEOUT_MS,
): PortalPage {
  const tr = runBrowserTransition<PortalPage>(
    { timeoutMs },
    null,
    () => portalPageForProbe(probePortal(rt)),
    (p) => (p !== from && p !== 'unknown' ? 'reached' : 'pending'),
  );
  if (!tr.matched) {
    throw new Error(`UMGC 页面停在 ${from} 没有变化`);
  }
  return tr.observation;
}

function elementPresent(rt: UMGCBrowserRuntime, selector: string): boolean {
  try {
    return rt.queryElements({ selector, visibleOnly: true, max: 1 }).elements.length > 0;
  } catch {
    return false;
  }
}

export function prepareStudentAccountBrowser(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
  label: string,
): ReturnType<typeof resolveAccountPool> {
  const poolReq = umgcAccountPoolRequestForTask(req);
  let binding;
  try {
    binding = resolveAccountPool(poolReq);
  } catch (err) {
    reportRuntimeIssue(err);
    throw err;
  }
  if (String(binding.account.pool ?? '').trim().toLowerCase() !== ACCOUNT_POOL_UMGC) {
    throw new Error(`${label}只能使用 UMGC 学生账号池，当前账号来自 ${binding.account.pool}`);
  }
  resources.data.account = binding;
  bindRunAccount(binding.account);

  let proxyBinding;
  try {
    proxyBinding = resolveProxyForTask(req, resources);
  } catch (err) {
    reportRuntimeIssue(err);
    throw err;
  }
  if (proxyBinding.enabled) {
    proxyBindingURL(proxyBinding);
    applyRunProxy(resources, proxyBinding);
  }

  initializeBrowserNode(req, resources, proxyBinding, {
    pool: binding.account.pool,
    id: binding.account.id,
  });
  return binding;
}

// --- Shared Auth Nodes (`sign-in`, `setup-authenticator`) ---

const ERR_PORTAL_SIGN_IN_BLOCKED =
  'UMGC 学生账号被 Entra ID 风控拦截，登录页显示 Your sign-in was blocked';

export function signIn(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const binding = runtimeAccount(resources);
  const email = String(binding.account.email ?? '').trim();
  const password = String(binding.account.password ?? '').trim();
  if (email === '' || password === '') {
    throw new Error('UMGC 学生账号缺少邮箱或密码');
  }

  for (let step = 1; step <= UMGC_PORTAL_MAX_STEPS; step++) {
    const page = currentPortalPage(rt);
    switch (page) {
      case 'home':
      case 'class_search':
      case 'outlook_mailbox':
      case 'outlook_error':
        runtimeLog('info', `UMGC 学生账号已登录:${email}，页面:${page}。`);
        return signalOutcome(SIGNAL_PORTAL_READY);
      case 'profile_validation':
      case 'profile_location':
        return signalOutcome(SIGNAL_PORTAL_NEEDS_PROFILE);
      case 'auth_install':
      case 'auth_start':
      case 'auth_qrcode':
      case 'auth_enter_otp':
      case 'auth_done':
        return signalOutcome(SIGNAL_PORTAL_NEEDS_AUTHENTICATOR);
      case 'signin_blocked':
        throw new Error(ERR_PORTAL_SIGN_IN_BLOCKED);
      case 'signin_email':
        if (!elementPresent(rt, UMGC_SIGN_IN_EMAIL_SELECTOR)) {
          continue;
        }
        rt.fill(UMGC_SIGN_IN_EMAIL_SELECTOR, email, '登录邮箱');
        rt.click(UMGC_SIGN_IN_SUBMIT_SELECTOR, '登录下一步');
        break;
      case 'pick_account':
        rt.click(`#tilesHolder div[role="button"][data-test-id="${email}"]`, `账号 ${email}`);
        break;
      case 'signin_password':
        if (!elementPresent(rt, UMGC_SIGN_IN_PASSWORD_SELECTOR)) {
          continue;
        }
        rt.fill(UMGC_SIGN_IN_PASSWORD_SELECTOR, password, '登录密码');
        rt.click(UMGC_SIGN_IN_SUBMIT_SELECTOR, '登录提交');
        break;
      case 'signin_otc': {
        const secret = resolveAccountTotpSecret(resources);
        const code = generatePortalTotpCode(secret);
        rt.fill(UMGC_SIGN_IN_OTC_INPUT_SELECTOR, code, '登录验证码');
        rt.click(UMGC_SIGN_IN_OTC_SUBMIT_SELECTOR, '验证码提交');
        break;
      }
      case 'keep_secure':
        rt.click(UMGC_KEEP_SECURE_NEXT_SELECTOR, '保持账户安全下一步');
        break;
      case 'stay_signed_in':
        rt.click(UMGC_STAY_SIGNED_IN_YES_SELECTOR, '保持登录 Yes');
        break;
      case 'trust':
        rt.click(UMGC_TRUST_CONTINUE_SELECTOR, '信任确认继续');
        break;
      default:
        throw new Error('UMGC 登录停在无法识别的页面');
    }
    waitForPortalPageChangeWithin(rt, page, PORTAL_REDIRECT_TIMEOUT_MS);
  }
  throw new Error(`UMGC 登录在 ${UMGC_PORTAL_MAX_STEPS} 步内没有完成`);
}

export function setupAuthenticator(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const binding = runtimeAccount(resources);
  const email = String(binding.account.email ?? '').trim();

  for (let step = 1; step <= UMGC_PORTAL_MAX_STEPS; step++) {
    const page = currentPortalPage(rt);
    switch (page) {
      case 'home':
      case 'class_search':
      case 'outlook_mailbox':
      case 'outlook_error':
        return signalOutcome(SIGNAL_PORTAL_READY);
      case 'profile_validation':
      case 'profile_location':
        return signalOutcome(SIGNAL_PORTAL_NEEDS_PROFILE);
      case 'trust':
        rt.click(UMGC_TRUST_CONTINUE_SELECTOR, '信任确认继续');
        break;
      case 'auth_install':
        rt.clickByText(
          UMGC_AUTH_DIFFERENT_APP_SELECTOR,
          UMGC_AUTH_DIFFERENT_APP_PATTERN,
          '使用其它验证器应用',
        );
        break;
      case 'auth_start':
        rt.click(UMGC_AUTH_NEXT_SELECTOR, '绑定下一步');
        break;
      case 'auth_qrcode': {
        extractAndPersistLocalTotpSecret(rt, resources);
        runtimeLog('info', `UMGC 已从本地二维码提取并保存 TOTP 密钥:${email}。`);
        rt.click(UMGC_AUTH_NEXT_SELECTOR, '绑定下一步');
        break;
      }
      case 'auth_enter_otp': {
        const secret = resolveAccountTotpSecret(resources);
        const code = generatePortalTotpCode(secret);
        rt.fill(UMGC_AUTH_CODE_INPUT, code, '绑定验证码');
        rt.click(UMGC_AUTH_NEXT_SELECTOR, '绑定验证提交');
        break;
      }
      case 'auth_done':
        rt.click(UMGC_AUTH_NEXT_SELECTOR, '绑定完成');
        waitForPortalPageChangeWithin(rt, page, PORTAL_REDIRECT_TIMEOUT_MS);
        continue;
      case 'signin_email':
      case 'signin_password':
      case 'pick_account':
      case 'signin_otc':
      case 'keep_secure':
      case 'stay_signed_in':
        return signalOutcome(SIGNAL_PORTAL_NEEDS_SIGN_IN);
      default:
        throw new Error('UMGC 绑定验证器停在无法识别的页面');
    }
    waitForPortalPageChangeWithin(rt, page, BROWSER_TRANSITION_TIMEOUT_MS);
  }
  throw new Error(`UMGC 绑定验证器在 ${UMGC_PORTAL_MAX_STEPS} 步内没有完成`);
}

// --- Select Course Workflow Nodes ---

export function selectCourseInitialize(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  resources.clear();
  classFormat(taskModuleConfig(req));
  const binding = prepareStudentAccountBrowser(req, resources, 'UMGC 选课');
  const proxyURL = resources.data.proxy?.enabled ? proxyBindingURL(resources.data.proxy) : '';
  saveSelectCourseState(resources, {
    accountEmail: binding.account.email,
    proxyUrl: proxyURL,
  });
  runtimeLog('info', `UMGC 选课账号已准备:${binding.account.email}。`);
  return successOutcome();
}

export function resolvePortalEntry(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  rt.openURL(UMGC_STUDENT_PORTAL_URL, '学生门户');
  const page = waitForPortalPageWithin(rt, '学生门户入口', PORTAL_REDIRECT_TIMEOUT_MS, [
    'signin_email',
    'pick_account',
    'signin_password',
    'signin_otc',
    'keep_secure',
    'stay_signed_in',
    'trust',
    'signin_blocked',
    'auth_install',
    'auth_start',
    'auth_qrcode',
    'auth_enter_otp',
    'auth_done',
    'profile_validation',
    'profile_location',
    'home',
    'class_search',
  ]);
  runtimeLog('info', `UMGC 门户入口页面:${page}。`);
  if (page === 'home' || page === 'class_search') {
    return signalOutcome(SIGNAL_PORTAL_READY);
  }
  if (page === 'profile_validation' || page === 'profile_location') {
    return signalOutcome(SIGNAL_PORTAL_NEEDS_PROFILE);
  }
  if (page === 'signin_blocked') {
    throw new Error(ERR_PORTAL_SIGN_IN_BLOCKED);
  }
  return signalOutcome(SIGNAL_PORTAL_NEEDS_SIGN_IN);
}

export function completeProfile(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const binding = runtimeAccount(resources);
  const state = String(binding.account.pluginData?.[TASK_TYPE_UMGC]?.[ACCOUNT_FIELD_STATE] ?? '').trim();
  if (state === '') {
    throw new Error('UMGC 账号侧载里没有申请时填写的州，无法完善门户资料');
  }

  for (let step = 1; step <= UMGC_PORTAL_MAX_STEPS; step++) {
    const page = currentPortalPage(rt);
    switch (page) {
      case 'home':
      case 'class_search':
        runtimeLog('info', 'UMGC 门户资料已完善。');
        return successOutcome();
      case 'profile_validation':
        if (rt.hasEnabledElement(UMGC_PROFILE_SUBMIT_SELECTOR)) {
          rt.click(UMGC_PROFILE_SUBMIT_SELECTOR, '资料确认');
        } else {
          rt.click(UMGC_PROFILE_EDIT_LOCATION_SELECTOR, '编辑居住州');
        }
        break;
      case 'profile_location':
        rt.clickNative(UMGC_PROFILE_STATE_COMBOBOX_SELECTOR, '居住州下拉');
        rt.waitForVisibleElement('[role="option"]', '居住州选项');
        rt.clickByTextNative(
          '[role="option"]',
          `(?i)^\\s*${escapeRegExp(state)}\\s*$`,
          `居住州 ${state}`,
        );
        rt.waitForEnabledMatch('button', UMGC_PROFILE_SAVE_PATTERN, '保存居住州按钮');
        rt.clickByTextNative('button', UMGC_PROFILE_SAVE_PATTERN, '保存居住州');
        break;
      default:
        throw new Error('UMGC 完善资料停在无法识别的页面');
    }
    waitForPortalPageChangeWithin(rt, page, BROWSER_TRANSITION_TIMEOUT_MS);
  }
  throw new Error(`UMGC 完善资料在 ${UMGC_PORTAL_MAX_STEPS} 步内没有完成`);
}

function cartHasItems(rt: UMGCBrowserRuntime): boolean {
  rt.waitForElement(UMGC_CART_BADGE_SELECTOR, '购物车入口');
  const snap = rt.queryElements({ selector: UMGC_CART_BADGE_SELECTOR, max: 5 });
  return snap.elements.some((el) => umgcCartItemCount(String(el.ariaLabel ?? '')) > 0);
}

export function searchClasses(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const mod = taskModuleConfig(req);
  const keyword = courseKeyword(mod);
  const format = classFormat(mod);

  rt.openURL(UMGC_NEXT_COURSE_URL, '选课页面');
  waitForPortalPageWithin(rt, '选课页面', PORTAL_REDIRECT_TIMEOUT_MS, ['class_search']);

  if (rt.hasElement(UMGC_PROFILE_VALIDATION_ANY_SELECTOR)) {
    const state = loadSelectCourseState(resources);
    const retryCount = state.profileRetryCount ?? 0;
    if (retryCount >= UMGC_PROFILE_RETRY_LIMIT) {
      throw new Error(`UMGC 选课页反复弹出资料校验，补了 ${retryCount} 次仍没通过`);
    }
    state.profileRetryCount = retryCount + 1;
    saveSelectCourseState(resources, state);
    runtimeLog('info', 'UMGC 选课页弹出了资料校验，先回去补居住州。');
    return signalOutcome(SIGNAL_PORTAL_NEEDS_PROFILE);
  }

  if (cartHasItems(rt)) {
    runtimeLog('info', 'UMGC 购物车里已有待注册的课程，跳过搜课与加购。');
    return signalOutcome(SIGNAL_PORTAL_CART_READY);
  }

  rt.waitForElement(UMGC_COURSE_SEARCH_INPUT_SELECTOR, '课程搜索框');
  rt.fillAfterDismissing(
    UMGC_COURSE_DISMISS_PROMO_SELECTOR,
    UMGC_COURSE_DISMISS_PROMO_PATTERN,
    '选课引导弹窗',
    UMGC_COURSE_SEARCH_INPUT_SELECTOR,
    keyword,
    '课程关键字',
  );

  const fmtSelector =
    format === CLASS_FORMAT_ONSITE
      ? UMGC_COURSE_FORMAT_ONSITE_SELECTOR
      : UMGC_COURSE_FORMAT_ONLINE_SELECTOR;
  if (!rt.hasVisibleElement(`${fmtSelector}[aria-checked="true"]`)) {
    rt.click(fmtSelector, `班级形式 ${format}`);
  }
  runtimeLog('info', `UMGC 正在按关键字 ${JSON.stringify(keyword)}、形式 ${JSON.stringify(format)} 搜课。`);
  return successOutcome();
}

export function addToCart(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const state = loadSelectCourseState(resources);

  const courseTr = runBrowserTransition<string>(
    {},
    null,
    () => {
      const snap = rt.queryElements({
        selector: UMGC_COURSE_ADD_TO_PLANNER_SELECTOR,
        visibleOnly: true,
        enabledOnly: true,
        max: 40,
      });
      for (const el of snap.elements) {
        const lbl = courseLabelFromPlannerAria(String(el.ariaLabel ?? ''));
        if (lbl !== '') return lbl;
      }
      return '';
    },
    (lbl) => (lbl !== '' ? 'reached' : 'pending'),
  );
  if (!courseTr.matched) {
    throw new Error('UMGC 搜索结果里没有可选的课程');
  }
  const courseLabel = courseTr.observation;
  rt.click(
    `button[data-testid="btn-class-carrot"][aria-label=${JSON.stringify(courseLabel)}]`,
    `展开课程 ${courseLabel}`,
  );
  rt.waitForVisibleElement(UMGC_COURSE_ADD_TO_CART_SELECTOR, '班次列表');

  const cartBtns = rt.queryElements({
    selector: UMGC_COURSE_ADD_TO_CART_SELECTOR,
    visibleOnly: true,
    enabledOnly: true,
    max: 20,
  });
  if (cartBtns.elements.length === 0) {
    throw new Error('UMGC 这门课没有可加入购物车的班次');
  }
  const classNum =
    umgcClassNumberFromAddToCartLabel(String(cartBtns.elements[0].ariaLabel ?? '')) || '未知班次';
  rt.clickNative(UMGC_COURSE_ADD_TO_CART_SELECTOR, '加入购物车');
  rt.waitForVisibleElement(UMGC_CART_ICON_SELECTOR, '购物车图标');

  state.enrolledClass = classNum;
  saveSelectCourseState(resources, state);
  runtimeLog('info', `UMGC 已加入购物车:${classNum}。`);
  return successOutcome();
}

interface UMGCCartRow {
  number: string;
  title: string;
}

function readCartRows(rt: UMGCBrowserRuntime): UMGCCartRow[] {
  const checkboxes = rt.queryElements({
    selector: UMGC_CART_CHECKBOX_SELECTOR,
    max: UMGC_CART_MAX_ROWS,
  });
  const rows: UMGCCartRow[] = [];
  for (const cb of checkboxes.elements) {
    const id = String(cb.id ?? '');
    const m = UMGC_CART_CHECKBOX_ID_PATTERN.exec(id);
    if (!m || !m[1]) {
      throw new Error(`UMGC 购物车勾选框的 id 里没有班号: ${id}`);
    }
    const labels = rt.queryElements({
      selector: `label[for=${JSON.stringify(id)}]`,
      max: 1,
    });
    const title = labels.elements.length > 0 ? String(labels.elements[0].text ?? '').trim() : '';
    rows.push({ number: m[1], title });
  }
  return rows;
}

export function registerClasses(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  rt.openURL(UMGC_SHOPPING_CART_URL, '购物车');
  waitForPortalPageWithin(rt, '购物车', PORTAL_REDIRECT_TIMEOUT_MS, ['shopping_cart']);

  const state = loadSelectCourseState(resources);
  let classNum = String(state.enrolledClass ?? '').trim();
  if (classNum === '') {
    rt.waitForElement(UMGC_CART_CHECKBOX_SELECTOR, '购物车课程勾选框');
    const rows = readCartRows(rt);
    if (rows.length === 0) {
      throw new Error('UMGC 购物车课程勾选框 不存在');
    }
    classNum = rows[0].number;
    state.enrolledClass = classNum;
    saveSelectCourseState(resources, state);
    runtimeLog('info', `UMGC 从购物车读到待注册班号:${classNum}。`);
  }

  let removed = 0;
  while (removed <= UMGC_CART_MAX_ROWS) {
    let extraRow: UMGCCartRow | null = null;
    const tr = runBrowserTransition<boolean>(
      {},
      null,
      () => {
        const rows = readCartRows(rt);
        if (rows.length === 0) return false;
        if (!rows.some((r) => r.number === classNum)) {
          throw new Error(`UMGC 购物车里没有班号 ${classNum}，不能继续删`);
        }
        extraRow = null;
        for (const r of rows) {
          if (r.number === classNum) continue;
          if (r.title === '') return false;
          extraRow = r;
          break;
        }
        return true;
      },
      (settled) => (settled ? 'reached' : 'pending'),
    );
    if (!tr.matched) {
      throw new Error(`UMGC 购物车列表没有稳定下来，留不下班号 ${classNum}`);
    }
    if (!extraRow) break;
    const targetRow = extraRow as UMGCCartRow;
    rt.clickNative(
      `button[data-testid="button-delete-list"][aria-label=${JSON.stringify(`Remove Class for ${targetRow.title}`)}]`,
      `购物车删除课程 ${targetRow.number}`,
    );
    rt.waitForElement(UMGC_CART_REMOVE_MODAL_SELECTOR, '购物车删除确认框');
    rt.clickNative(UMGC_CART_REMOVE_CONFIRM_SELECTOR, '购物车删除确认');
    const delTr = runBrowserTransition<boolean>(
      {},
      null,
      () => !readCartRows(rt).some((r) => r.number === targetRow.number),
      (gone) => (gone ? 'reached' : 'pending'),
    );
    if (!delTr.matched) {
      throw new Error(`UMGC 购物车班号 ${targetRow.number} 点了删除仍在列表里`);
    }
    removed++;
  }
  if (removed > UMGC_CART_MAX_ROWS) {
    throw new Error(`UMGC 购物车删了 ${removed} 门仍有多余的课，放弃继续删`);
  }
  if (removed > 0) {
    runtimeLog('info', `UMGC 购物车里有多门课，已删掉 ${removed} 门，只留班号 ${classNum}。`);
  }

  rt.clickCheckboxNative(UMGC_CART_CHECKBOX_SELECTOR, '购物车课程勾选框');
  rt.waitForEnabledMatch(UMGC_CART_REGISTER_SELECTOR, '', '注册按钮');
  rt.clickNative(UMGC_CART_REGISTER_SELECTOR, '注册课程');

  const regTr = runBrowserTransition<boolean>(
    { timeoutMs: PORTAL_REDIRECT_TIMEOUT_MS },
    null,
    () => rt.hasVisibleElement(UMGC_CART_REGISTER_SELECTOR),
    (present) => (!present ? 'reached' : 'pending'),
  );
  if (!regTr.matched) {
    throw new Error('UMGC 课程注册没有在超时前完成');
  }
  runtimeLog('info', 'UMGC 课程注册已完成。');
  return successOutcome();
}

export function persistEnrolled(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const binding = runtimeAccount(resources);
  const state = loadSelectCourseState(resources);
  const enrolledClass = String(state.enrolledClass ?? '').trim();
  if (enrolledClass === '') {
    throw new Error('UMGC 选课结果不存在，不能标记为已选课程');
  }
  const nowMs = runtimeNow().unixMs;
  state.enrolledAtUnixMilli = nowMs;
  saveSelectCourseState(resources, state);
  saveAccountPluginData(binding, {
    [ACCOUNT_FIELD_APPLY_STATUS]: UMGC_APPLY_ENROLLED,
    [ACCOUNT_FIELD_ENROLLED_CLASS]: enrolledClass,
    [ACCOUNT_FIELD_ENROLLED_AT_UNIX_MILLI]: String(nowMs),
  });
  runtimeLog('info', `UMGC 选课已完成:${enrolledClass}。`);
  return successOutcome();
}

export type _UnusedBrowserSnap = BrowserElementSnapshot;
