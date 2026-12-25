import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserClick,
  browserFill,
  browserGetElement,
  browserGetState,
  browserQueryElements,
  upsertGoogleAccount,
  type BrowserElement,
  type ControlNode,
} from '@am/compat';
import {
  MODULE_SETTING_NEW_PASSWORD,
  MODULE_SETTING_PASSWORD_CHANGE_MODE,
  NODE_CHANGE_PASSWORD,
  PASSWORD_CHANGE_MODE_AUTO,
  PASSWORD_CHANGE_MODE_MANUAL,
} from '../contract.ts';
import {
  STATE_DB_PASSWORD,
  STATE_VERIFIED_PASSWORD,
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  googleModuleString,
  googleNextMaintenanceSignalAfter,
  requireAccountBinding,
  setGoogleRuntimeAccountPassword,
  setStateString,
  taskModuleConfig,
} from '../runtime.ts';
import { cssStringValue, waitAndClickGooglePrimaryOrFallback } from './account_chooser.ts';
import {
  GOOGLE_ACTIVE_SPINNER_SELECTOR,
  clickLastVisibleGoogleElement,
  clickGoogleSelectorIfPresent,
  hasVisibleGoogleElementSafe,
  queryGoogleChallengeErrorMessage,
} from './login_challenge_actions.ts';
import {
  GOOGLE_LOGIN_PAGE,
  classifyGoogleLoginPage,
  containsAny,
  googleLoginURLPath,
  googleMyAccountLoginEntry,
  isGoogleIdentityVerificationRequired,
  isGoogleMyAccountHost,
  isGoogleUnusualActivityRejected,
  probeGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import {
  googleChangePasswordPhoneExceptionOutcome,
  googleIdentityExceptionOutcome,
  isGoogleMaintenanceChallengePage,
  isGoogleMaintenancePhoneChallengePage,
  openGoogleMaintenancePage,
  resolveGoogleMaintenanceIdentityChallenge,
} from './maintenance.ts';
import { getGoogleBrowserState } from './navigation_error.ts';
import {
  BROWSER_TRANSITION_PENDING,
  BROWSER_TRANSITION_REACHED,
  runBrowserTransition,
} from './transition.ts';

const GOOGLE_CHANGE_PASSWORD_URL = 'https://myaccount.google.com/signinoptions/password?hl=en';
const GOOGLE_PASSWORD_CONFIRM_DIALOG_SELECTOR = '[role="dialog"]';
const GOOGLE_PASSWORD_CONFIRM_DIALOG_ACTION_SELECT = '[role="dialog"] [data-mdc-dialog-action]';
const GOOGLE_PASSWORD_CONFIRM_DIALOG_BUTTON_SELECT = '[role="dialog"] button';
const GOOGLE_PASSWORD_CONFIRM_DIALOG_PRIMARY_SELECT = '[role="dialog"] div:last-child > button';
const GOOGLE_PASSWORD_PAIR_FILL_ATTEMPTS = 3;
const GOOGLE_FORCE_PASSWORD_MISMATCH_RETRY_LIMIT = 1;
const GOOGLE_FORCE_PASSWORD_INVALID_SELECTOR =
  'input[type="password"][aria-invalid="true"], input[name="Passwd"][aria-invalid="true"], input[name="ConfirmPasswd"][aria-invalid="true"], input[name="PasswdAgain"][aria-invalid="true"]';
const GOOGLE_FORCE_PASSWORD_STALE_ERROR_GUARD_MS = 2_000;

const GOOGLE_PASSWORD_FORM_STATUS = {
  READY: 0,
  IDENTITY_RISK: 1,
  ORIGINAL_PHONE: 2,
  NEW_PHONE: 3,
} as const;

const GOOGLE_NEW_PASSWORD_INPUT_SELECTORS = [
  'input[name="Passwd"]',
  'input[name="PasswdAgain"]',
  'input[name="ConfirmPasswd"]',
  'input[name="password"]',
  'input[name="confirmation_password"]',
  'input[name="confirm_password"]',
  'input[autocomplete="new-password"]',
  'input[id*="passwd" i]',
  'input[type="password"]',
];

function secureRandomIndex(limit: number): number {
  if (limit <= 1) return 0;
  const maxValid = Math.floor(256 / limit) * limit;
  for (let round = 0; round < 16; round++) {
    const hex = am.crypto.randomBytes({ size: 32, encoding: 'hex' }).data;
    for (let i = 0; i + 1 < hex.length; i += 2) {
      const byte = parseInt(hex.slice(i, i + 2), 16);
      if (byte < maxValid) return byte % limit;
    }
  }
  return Math.floor(Math.random() * limit);
}

export function generateGoogleStrongPassword(): string {
  const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const lower = 'abcdefghijklmnopqrstuvwxyz';
  const digits = '0123456789';
  const alphabet = upper + lower + digits;
  const chars: string[] = [
    upper[secureRandomIndex(upper.length)],
    lower[secureRandomIndex(lower.length)],
    digits[secureRandomIndex(digits.length)],
  ];
  while (chars.length < 16) {
    chars.push(alphabet[secureRandomIndex(alphabet.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = secureRandomIndex(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

export function googleNewPasswordSelectors(elements: BrowserElement[]): {
  newSelector: string;
  confirmSelector: string;
} {
  let passwordSelector = '';
  let confirmationSelector = '';
  const distinctSelectors: string[] = [];
  const seen = new Set<string>();
  for (const element of elements) {
    const nameRaw = String(element.name ?? '');
    const idRaw = String(element.id ?? '').trim();
    const name = nameRaw.trim().toLowerCase();
    const id = idRaw.toLowerCase();
    const aria = String(element.ariaLabel ?? '').trim().toLowerCase();
    let selector = String(element.selector ?? '').trim();
    if (!selector) continue;
    if (name) {
      selector = `input[name="${cssStringValue(nameRaw)}"]`;
    } else if (idRaw) {
      selector = `#${idRaw}`;
    }
    if (!seen.has(selector)) {
      seen.add(selector);
      distinctSelectors.push(selector);
    }
    if (
      name.includes('confirm') ||
      name.includes('again') ||
      id.includes('confirm') ||
      id.includes('again') ||
      aria.includes('confirm') ||
      aria.includes('确认') ||
      aria.includes('確認')
    ) {
      if (!confirmationSelector) {
        confirmationSelector = selector;
      }
      continue;
    }
    if (
      !passwordSelector &&
      (name === 'password' ||
        name === 'passwd' ||
        name.includes('passwd') ||
        id.includes('passwd') ||
        selector.includes('new-password') ||
        selector.includes('password') ||
        aria.includes('create password') ||
        aria.includes('new password') ||
        aria.includes('创建密码') ||
        aria.includes('新密码'))
    ) {
      passwordSelector = selector;
    }
  }
  if (passwordSelector && confirmationSelector && passwordSelector !== confirmationSelector) {
    return { newSelector: passwordSelector, confirmSelector: confirmationSelector };
  }
  if (distinctSelectors.length >= 2) {
    if (!passwordSelector) {
      passwordSelector = distinctSelectors[0];
    }
    if (!confirmationSelector || confirmationSelector === passwordSelector) {
      for (const candidate of distinctSelectors) {
        if (candidate !== passwordSelector) {
          confirmationSelector = candidate;
          break;
        }
      }
    }
    if (passwordSelector && confirmationSelector && passwordSelector !== confirmationSelector) {
      return { newSelector: passwordSelector, confirmSelector: confirmationSelector };
    }
  }
  return { newSelector: '', confirmSelector: '' };
}

function googlePasswordPairLengthsMatch(newLen: number, confirmLen: number, wantLen: number): boolean {
  return wantLen > 0 && newLen === wantLen && confirmLen === wantLen;
}

function isGooglePasswordMismatchError(errText: string): boolean {
  return containsAny(
    errText.trim().toLowerCase(),
    "passwords didn't match",
    "passwords don't match",
    'passwords do not match',
    'confirm your password',
    'enter a password',
    '两次输入的密码不一致',
    '密码不一致',
    '密碼不相符',
    '请输入密码',
    '请确认密码',
    'パスワードが一致しません',
    '비밀번호가 일치하지 않습니다',
    'รหัสผ่านไม่ตรงกัน',
    'sandi tidak cocok',
    'mật khẩu không khớp',
  );
}

function fillGooglePasswordPair(
  node: ControlNode,
  newSelector: string,
  confirmSelector: string,
  password: string,
): void {
  const wantLen = password.length;
  let lastNewLen = -1;
  let lastConfirmLen = -1;
  for (let attempt = 0; attempt < GOOGLE_PASSWORD_PAIR_FILL_ATTEMPTS; attempt++) {
    let newResLen = 0;
    try {
      const newRes = browserFill(newSelector, password, node);
      newResLen = Number(newRes.valueLength ?? 0);
    } catch (err) {
      throw new Error(`填写 Google 新密码失败: ${errorMessage(err)}`);
    }
    if (newResLen !== wantLen) {
      lastNewLen = newResLen;
      lastConfirmLen = -1;
      if (attempt + 1 < GOOGLE_PASSWORD_PAIR_FILL_ATTEMPTS) {
        appendLog('warn', `Google 新密码输入长度不符（当前=${newResLen}，应为=${wantLen}），正在重新填写。`);
        continue;
      }
      break;
    }
    let confirmResLen = 0;
    try {
      const confirmRes = browserFill(confirmSelector, password, node);
      confirmResLen = Number(confirmRes.valueLength ?? 0);
    } catch (err) {
      throw new Error(`填写 Google 确认密码失败: ${errorMessage(err)}`);
    }
    let newStateLen = 0;
    try {
      const newState = browserGetElement(newSelector, node);
      newStateLen = Number(newState?.valueLength ?? 0);
    } catch (err) {
      throw new Error(`校验 Google 新密码输入长度失败: ${errorMessage(err)}`);
    }
    if (googlePasswordPairLengthsMatch(newStateLen, confirmResLen, wantLen)) {
      return;
    }
    lastNewLen = newStateLen;
    lastConfirmLen = confirmResLen;
    if (attempt + 1 < GOOGLE_PASSWORD_PAIR_FILL_ATTEMPTS) {
      appendLog(
        'warn',
        `Google 新密码与确认密码输入长度核对未通过（新密码=${newStateLen}，确认密码=${confirmResLen}，应为=${wantLen}），正在重新填写。`,
      );
    }
  }
  throw new Error(
    `Google 新密码与确认密码输入长度核对失败（新密码=${lastNewLen}，确认密码=${lastConfirmLen}，应为=${wantLen}）`,
  );
}

function waitGoogleNewPasswordForm(node: ControlNode): {
  newSelector: string;
  confirmSelector: string;
  formStatus: number;
} {
  const query = {
    selectors: [...GOOGLE_NEW_PASSWORD_INPUT_SELECTORS],
    visibleOnly: true,
    enabledOnly: true,
    max: 10,
  };
  for (let attempts = 0; attempts < 3; attempts++) {
    let transition;
    try {
      transition = runBrowserTransition<{
        probe: GoogleLoginPageProbe;
        page: string;
        newSelector: string;
        confirmSelector: string;
      }>(
        null,
        null,
        () => {
          const probe = probeGoogleLoginPage(node);
          const page = classifyGoogleLoginPage(probe);
          if (
            isGoogleIdentityVerificationRequired(probe) ||
            isGoogleMaintenanceChallengePage(page) ||
            isGoogleMaintenancePhoneChallengePage(page)
          ) {
            return { probe, page, newSelector: '', confirmSelector: '' };
          }
          try {
            const elements = browserQueryElements(query, node);
            const { newSelector, confirmSelector } = googleNewPasswordSelectors(elements);
            return { probe, page, newSelector, confirmSelector };
          } catch {
            return { probe, page, newSelector: '', confirmSelector: '' };
          }
        },
        (obs) => {
          if (
            (obs.newSelector && obs.confirmSelector) ||
            isGoogleIdentityVerificationRequired(obs.probe) ||
            isGoogleMaintenanceChallengePage(obs.page) ||
            isGoogleMaintenancePhoneChallengePage(obs.page)
          ) {
            return BROWSER_TRANSITION_REACHED;
          }
          return BROWSER_TRANSITION_PENDING;
        },
      );
    } catch (err) {
      throw new Error(`读取 Google 新密码输入框失败: ${errorMessage(err)}`);
    }
    if (!transition.matched) {
      throw new Error('Google 密码修改页面缺少新密码或确认密码输入框');
    }
    const obs = transition.observation;
    if (obs.newSelector && obs.confirmSelector) {
      return {
        newSelector: obs.newSelector,
        confirmSelector: obs.confirmSelector,
        formStatus: GOOGLE_PASSWORD_FORM_STATUS.READY,
      };
    }
    const resolved = resolveGoogleMaintenanceIdentityChallenge(node, obs.probe, obs.page);
    if (resolved.identityException) {
      return { newSelector: '', confirmSelector: '', formStatus: GOOGLE_PASSWORD_FORM_STATUS.IDENTITY_RISK };
    }
    if (
      resolved.page === GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE ||
      resolved.page === GOOGLE_LOGIN_PAGE.BOUND_PHONE
    ) {
      return { newSelector: '', confirmSelector: '', formStatus: GOOGLE_PASSWORD_FORM_STATUS.ORIGINAL_PHONE };
    }
    if (resolved.page === GOOGLE_LOGIN_PAGE.NEW_PHONE) {
      return { newSelector: '', confirmSelector: '', formStatus: GOOGLE_PASSWORD_FORM_STATUS.NEW_PHONE };
    }
  }
  throw new Error('Google 密码修改页面缺少新密码或确认密码输入框');
}

function submitGoogleNewPassword(
  node: ControlNode,
  newSelector: string,
  confirmSelector: string,
  password: string,
): void {
  if (!newSelector || !confirmSelector) {
    throw new Error('Google 密码修改页面缺少新密码或确认密码输入框');
  }
  fillGooglePasswordPair(node, newSelector, confirmSelector, password);
  const submitPattern =
    '(?i)^\\s*(change password|save|更改密码|保存|เปลี่ยนรหัสผ่าน|บันทึก|ubah sandi|simpan|đổi mật khẩu|lưu|パスワードを変更|비밀번호 변경|저장)\\s*$';
  let clicked = false;
  try {
    clicked = waitAndClickGooglePrimaryOrFallback(
      node,
      ['button[type="submit"]'],
      'button, [role="button"]',
      submitPattern,
    );
  } catch (err) {
    throw new Error(`提交 Google 新密码失败: ${errorMessage(err)}`);
  }
  if (clicked) return;
  try {
    browserClick({ selector: 'button, [role="button"]', pattern: submitPattern, method: 'dom' }, node);
  } catch (err) {
    throw new Error(`提交 Google 新密码失败: ${errorMessage(err)}`);
  }
}

function clickGooglePasswordConfirmDialog(node: ControlNode): boolean {
  for (const selector of [
    GOOGLE_PASSWORD_CONFIRM_DIALOG_ACTION_SELECT,
    GOOGLE_PASSWORD_CONFIRM_DIALOG_BUTTON_SELECT,
  ]) {
    if (clickLastVisibleGoogleElement(node, selector)) {
      return true;
    }
  }
  return clickGoogleSelectorIfPresent(node, GOOGLE_PASSWORD_CONFIRM_DIALOG_PRIMARY_SELECT);
}

export function googlePasswordChanged(probe: GoogleLoginPageProbe): boolean {
  if (String(probe.lastNavigationError ?? '').trim() !== '') {
    return false;
  }
  if (
    isGoogleIdentityVerificationRequired(probe) ||
    isGoogleUnusualActivityRejected(probe) ||
    googleMyAccountLoginEntry(probe)
  ) {
    return false;
  }
  switch (classifyGoogleLoginPage(probe)) {
    case GOOGLE_LOGIN_PAGE.DISABLED:
    case GOOGLE_LOGIN_PAGE.INVALID:
    case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
    case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
    case GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG:
    case GOOGLE_LOGIN_PAGE.SERVICE_UNAVAILABLE:
    case GOOGLE_LOGIN_PAGE.NAVIGATION_ERROR:
    case GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED:
      return false;
    default:
      break;
  }
  const path = googleLoginURLPath(probe.url);
  if (isGoogleMyAccountHost(probe.url) && path.startsWith('/security-checkup-welcome')) {
    return true;
  }
  const text = `${probe.title}\n${probe.text}`.toLowerCase();
  return (
    text.includes('password changed') ||
    text.includes('password updated') ||
    text.includes('your password was changed') ||
    text.includes('your password has been changed') ||
    text.includes('密码已更改') ||
    text.includes('密码已修改') ||
    text.includes('已更改您的密码') ||
    text.includes('密码已更新') ||
    text.includes('パスワードを変更しました')
  );
}

function waitGooglePasswordChangeConfirmation(node: ControlNode): {
  confirmed: boolean;
  identityException: boolean;
} {
  let dialogConfirmed = false;
  const transition = runBrowserTransition<GoogleLoginPageProbe>(
    null,
    null,
    () => {
      if (!dialogConfirmed) {
        if (hasVisibleGoogleElementSafe(node, GOOGLE_PASSWORD_CONFIRM_DIALOG_SELECTOR)) {
          if (clickGooglePasswordConfirmDialog(node)) {
            dialogConfirmed = true;
          }
        }
      }
      return probeGoogleLoginPage(node);
    },
    (probe) => {
      if (isGoogleIdentityVerificationRequired(probe) || googlePasswordChanged(probe)) {
        return BROWSER_TRANSITION_REACHED;
      }
      return BROWSER_TRANSITION_PENDING;
    },
  );
  const identityException = transition.matched && isGoogleIdentityVerificationRequired(transition.observation);
  const confirmed = transition.matched && googlePasswordChanged(transition.observation);
  return { confirmed, identityException };
}

function waitGoogleForcePasswordChangeForm(node: ControlNode): { newSelector: string; confirmSelector: string } {
  const query = {
    selectors: [...GOOGLE_NEW_PASSWORD_INPUT_SELECTORS],
    visibleOnly: true,
    enabledOnly: true,
    max: 10,
  };
  let transition;
  try {
    transition = runBrowserTransition<{ newSelector: string; confirmSelector: string }>(
      null,
      null,
      () => {
        const elements = browserQueryElements(query, node);
        return googleNewPasswordSelectors(elements);
      },
      (obs) => (obs.newSelector && obs.confirmSelector ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
    );
  } catch (err) {
    throw new Error(`读取 Google 强制改密输入框失败: ${errorMessage(err)}`);
  }
  if (!transition.matched || !transition.observation.newSelector || !transition.observation.confirmSelector) {
    throw new Error('Google 强制改密页面缺少新密码或确认密码输入框');
  }
  return transition.observation;
}

function waitGoogleForcePasswordChangeSubmitted(
  node: ControlNode,
  previousURL: string,
  wasInvalid: boolean,
  submittedAtMs: number,
): boolean {
  const navRefreshed = { done: false };
  let transition;
  try {
    transition = runBrowserTransition<{
      url: string;
      leftPage: boolean;
      rejected: boolean;
      errorMsg: string;
    }>(
      null,
      null,
      () => {
        const state = getGoogleBrowserState(node, navRefreshed);
        const curURL = String(state.url ?? '').trim();
        if (curURL && curURL !== previousURL && !containsAny(googleLoginURLPath(curURL), '/speedbump/changepassword')) {
          return { url: curURL, leftPage: true, rejected: false, errorMsg: '' };
        }
        if (hasVisibleGoogleElementSafe(node, GOOGLE_ACTIVE_SPINNER_SELECTOR)) {
          return { url: curURL, leftPage: false, rejected: false, errorMsg: '' };
        }
        const invalid = hasVisibleGoogleElementSafe(node, GOOGLE_FORCE_PASSWORD_INVALID_SELECTOR);
        const errMsg = queryGoogleChallengeErrorMessage(node);
        return {
          url: curURL,
          leftPage: false,
          rejected: invalid || errMsg !== '',
          errorMsg: errMsg,
        };
      },
      (obs) => {
        if (obs.leftPage) return BROWSER_TRANSITION_REACHED;
        if (obs.rejected) {
          if (wasInvalid && Date.now() - submittedAtMs < GOOGLE_FORCE_PASSWORD_STALE_ERROR_GUARD_MS) {
            return BROWSER_TRANSITION_PENDING;
          }
          return BROWSER_TRANSITION_REACHED;
        }
        return BROWSER_TRANSITION_PENDING;
      },
    );
  } catch (err) {
    throw new Error(`等待 Google 强制改密提交结果失败: ${errorMessage(err)}`);
  }
  if (!transition.matched) {
    throw new Error(`提交 Google 强制改密后页面未跳转: ${previousURL}`);
  }
  if (transition.observation.rejected) {
    const detail = transition.observation.errorMsg.trim();
    const err = new Error(detail ? `Google 强制修改密码被拒绝: ${detail}` : 'Google 强制修改密码被拒绝');
    (err as Error & { mismatchRejected?: boolean }).mismatchRejected = detail ? isGooglePasswordMismatchError(detail) : false;
    throw err;
  }
  return false;
}

export function completeGoogleForcePasswordChange(node: ControlNode, probe: GoogleLoginPageProbe): void {
  const binding = requireAccountBinding();
  const email = String(binding.account.email ?? '').trim();
  if (!email) {
    throw new Error('Google 账号未绑定');
  }
  const newPassword = generateGoogleStrongPassword();
  const { newSelector, confirmSelector } = waitGoogleForcePasswordChangeForm(node);
  let previousURL = probe.url.trim();
  if (!previousURL) {
    try {
      previousURL = String(browserGetState(node).url ?? '').trim();
    } catch {
      previousURL = '';
    }
  }
  const submitSelectors = [
    '#changepasswordNext button',
    '#createpasswordNext button',
    'div[jsname="Njthtb"] button',
    'button[type="submit"]',
  ];
  const submitPattern =
    '(?i)^\\s*(next|change password|save|continue|下一步|更改密码|保存|继续|次へ|パスワードを変更|ถัดไป|เปลี่ยนรหัสผ่าน|berikutnya|ubah sandi|tiếp theo|đổi mật khẩu|다음|비밀번호 변경)\\s*$';
  for (let attempt = 0; attempt <= GOOGLE_FORCE_PASSWORD_MISMATCH_RETRY_LIMIT; attempt++) {
    fillGooglePasswordPair(node, newSelector, confirmSelector, newPassword);
    let wasInvalid = false;
    if (attempt > 0) {
      wasInvalid =
        hasVisibleGoogleElementSafe(node, GOOGLE_FORCE_PASSWORD_INVALID_SELECTOR) ||
        queryGoogleChallengeErrorMessage(node) !== '';
    }
    let clicked = false;
    try {
      clicked = waitAndClickGooglePrimaryOrFallback(
        node,
        submitSelectors,
        'button, [role="button"]',
        submitPattern,
      );
    } catch (err) {
      throw new Error(`提交 Google 强制改密表单失败: ${errorMessage(err)}`);
    }
    if (!clicked) {
      try {
        browserClick({ selector: 'button, [role="button"]', pattern: submitPattern, method: 'dom' }, node);
      } catch (err) {
        throw new Error(`提交 Google 强制改密表单失败: ${errorMessage(err)}`);
      }
    }
    const submittedAtMs = Date.now();
    try {
      waitGoogleForcePasswordChangeSubmitted(node, previousURL, wasInvalid, submittedAtMs);
      break;
    } catch (err) {
      const mismatchRejected = Boolean((err as { mismatchRejected?: boolean })?.mismatchRejected);
      if (mismatchRejected && attempt < GOOGLE_FORCE_PASSWORD_MISMATCH_RETRY_LIMIT) {
        appendLog('warn', 'Google 强制改密提示两次输入密码不一致，正在重新填写并提交。');
        continue;
      }
      throw err;
    }
  }
  try {
    upsertGoogleAccount({ email, password: newPassword });
  } catch (err) {
    throw new Error(`更新 Google 账号池新密码失败: ${errorMessage(err)}`);
  }
  setGoogleRuntimeAccountPassword(newPassword);
  setStateString(STATE_DB_PASSWORD, '');
  setStateString(STATE_VERIFIED_PASSWORD, newPassword);
  appendLog('info', 'Google 强制修改密码已完成并同步更新账号池。');
}

export function executeChangePassword(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const cfg = taskModuleConfig(task);
  const mode = googleModuleString(cfg, MODULE_SETTING_PASSWORD_CHANGE_MODE);
  let newPassword = googleModuleString(cfg, MODULE_SETTING_NEW_PASSWORD);
  if (mode === PASSWORD_CHANGE_MODE_AUTO) {
    try {
      newPassword = generateGoogleStrongPassword();
    } catch (err) {
      return failedOutcome(new Error(`生成 Google 新密码失败: ${errorMessage(err)}`));
    }
  } else if (mode !== PASSWORD_CHANGE_MODE_MANUAL || !newPassword) {
    return failedOutcome(new Error('Google 密码修改配置无效'));
  }

  let opened: { node: ControlNode; probe: GoogleLoginPageProbe; page: string };
  try {
    opened = openGoogleMaintenancePage(GOOGLE_CHANGE_PASSWORD_URL);
  } catch (err) {
    return failedOutcome(err);
  }
  const { node } = opened;
  let { probe, page } = opened;
  try {
    const resolved = resolveGoogleMaintenanceIdentityChallenge(node, probe, page);
    probe = resolved.probe;
    page = resolved.page;
    if (resolved.identityException) {
      return googleIdentityExceptionOutcome(task, NODE_CHANGE_PASSWORD, '修改密码');
    }
  } catch (err) {
    return failedOutcome(err);
  }

  switch (page) {
    case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
    case GOOGLE_LOGIN_PAGE.BOUND_PHONE:
      return googleChangePasswordPhoneExceptionOutcome(task, true);
    case GOOGLE_LOGIN_PAGE.NEW_PHONE:
      return googleChangePasswordPhoneExceptionOutcome(task, false);
  }
  if (page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
    return failedOutcome(new Error(`无法识别 Google 密码修改页面: ${probe.url}`));
  }

  let form: { newSelector: string; confirmSelector: string; formStatus: number };
  try {
    form = waitGoogleNewPasswordForm(node);
  } catch (err) {
    return failedOutcome(err);
  }
  switch (form.formStatus) {
    case GOOGLE_PASSWORD_FORM_STATUS.IDENTITY_RISK:
      return googleIdentityExceptionOutcome(task, NODE_CHANGE_PASSWORD, '修改密码');
    case GOOGLE_PASSWORD_FORM_STATUS.ORIGINAL_PHONE:
      return googleChangePasswordPhoneExceptionOutcome(task, true);
    case GOOGLE_PASSWORD_FORM_STATUS.NEW_PHONE:
      return googleChangePasswordPhoneExceptionOutcome(task, false);
  }
  try {
    submitGoogleNewPassword(node, form.newSelector, form.confirmSelector, newPassword);
    const confirmation = waitGooglePasswordChangeConfirmation(node);
    if (confirmation.identityException) {
      return googleIdentityExceptionOutcome(task, NODE_CHANGE_PASSWORD, '修改密码');
    }
    if (!confirmation.confirmed) {
      return failedOutcome(new Error('Google 未确认新密码修改成功'));
    }
    const binding = requireAccountBinding();
    try {
      upsertGoogleAccount({ email: binding.account.email, password: newPassword });
    } catch (err) {
      return failedOutcome(new Error(`更新 Google 账号池密码失败: ${errorMessage(err)}`));
    }
    setGoogleRuntimeAccountPassword(newPassword);
    setStateString(STATE_DB_PASSWORD, '');
    setStateString(STATE_VERIFIED_PASSWORD, newPassword);
    appendLog('info', 'Google 密码修改已确认并更新账号池。');
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHANGE_PASSWORD),
    };
  } catch (err) {
    return failedOutcome(err);
  }
}
