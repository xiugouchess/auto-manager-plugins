import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserClick,
  browserFill,
  browserGetState,
  browserQueryElements,
  parseTotpSecret,
  upsertGoogleAccount,
  type ControlNode,
} from '@am/compat';
import {
  MODULE_SETTING_TWO_FACTOR_ALLOW_BIND_PHONE,
  MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED,
  MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED,
  NODE_CHANGE_TWO_FACTOR,
  NODE_ENSURE_TWO_FACTOR_ENABLED,
} from '../contract.ts';
import {
  GOOGLE_ERROR_CODE,
  STATE_DB_TWO_FACTOR_SECRET,
  STATE_TWO_FACTOR_SECRET,
  STATE_VERIFIED_TWO_FACTOR_SECRET,
  acquireLocalTwoFACode,
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  googleErrorCodeFromError,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  recordLocalTwoFACooldown,
  requireAccountBinding,
  setStateString,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import {
  GOOGLE_TWO_FA_STATUS,
  clickLastVisibleGoogleElement,
  clickGoogleSelectorIfPresent,
  fillGoogleTOTPCodeInput,
  googleTOTPChallengeErrorText,
  hasVisibleGoogleElementSafe,
  tryGoogleTwoFA,
  waitGoogleSelectorMounted,
} from './login_challenge_actions.ts';
import {
  GOOGLE_LOGIN_PAGE,
  classifyGoogleLoginPage,
  containsAny,
  googleLoginPageIsComplete,
  googleMaskedPhonePresent,
  isGoogleIdentityVerificationRequired,
  probeGoogleLoginPage,
  waitGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import {
  googleEnsureTwoFactorPhoneExceptionOutcome,
  googleEnsureTwoFactorRiskExceptionOutcome,
  googleIdentityExceptionOutcome,
  isGoogleMaintenanceChallengePage,
  isGoogleMaintenancePhoneChallengePage,
  openGoogleMaintenancePage,
  resolveGoogleMaintenanceIdentityChallenge,
} from './maintenance.ts';
import { verifyGoogleNewPhoneWithPolicy } from './phone_verification.ts';
import {
  BROWSER_TRANSITION_PENDING,
  BROWSER_TRANSITION_REACHED,
  runBrowserTransition,
} from './transition.ts';

const GOOGLE_CHANGE_TWO_FACTOR_URL =
  'https://myaccount.google.com/two-step-verification/authenticator?hl=en';
const GOOGLE_TWO_STEP_VERIFICATION_URL =
  'https://myaccount.google.com/signinoptions/twosv?hl=en';
const GOOGLE_TWO_SV_AUTHENTICATOR_LINK_SELECTOR =
  'a[href*="two-step-verification/authenticator"]';
const GOOGLE_TWO_SV_BACKUP_CODES_LINK_SELECTOR =
  'a[href*="two-step-verification/backup-codes"]';
const GOOGLE_TWO_SV_POST_ARTICLE_BUTTON_SELECTOR =
  '[jsname="Cxsq4c"] button, [role="main"] :has(> article) ~ * button, main :has(> article) ~ * button';
const GOOGLE_TWO_SV_DIALOG_LIST_SELECTOR = '[role="dialog"] ul, [role="dialog"] [role="list"]';
const GOOGLE_TWO_SV_DIALOG_BUTTON_SELECTOR = '[role="dialog"] button';
const GOOGLE_AUTHENTICATOR_MAIN_ACTION_SELECTOR = 'div[role="main"] button:not([aria-label])';
const GOOGLE_AUTHENTICATOR_DIALOG_SELECTOR = '[role="dialog"]';
const GOOGLE_AUTHENTICATOR_MANUAL_KEY_BTN_SELECTOR = '[role="dialog"] button:not([jsname="LgbsSe"])';
const GOOGLE_AUTHENTICATOR_DIALOG_ACTION_SELECTOR = '[role="dialog"] [jsname="LgbsSe"]';
const GOOGLE_AUTHENTICATOR_DIALOG_VERIFY_SELECTOR = '[role="dialog"] div:last-child > button';
const GOOGLE_AUTHENTICATOR_DIALOG_CODE_INPUT_SELECT = '[role="dialog"] input[type="text"]';
const GOOGLE_AUTHENTICATOR_DIALOG_INVALID_SELECTOR = '[role="dialog"] [aria-invalid="true"]';

const GOOGLE_TOTP_GROUPED_CANDIDATE_RE = /\b[A-Z2-7]{4}(?:[ \t-][A-Z2-7]{4}){3,15}\b/gi;
const GOOGLE_TOTP_CONTINUOUS_CANDIDATE_RE = /\b[A-Z2-7]{16,64}\b/gi;

export const GOOGLE_TWO_SV_CHALLENGE_STATUS = {
  OK: 0,
  IDENTITY_RISK: 1,
  NEW_PHONE_REQUIRED: 2,
  ORIGINAL_PHONE_REQUIRED: 3,
} as const;

export type GoogleTwoSVChallengeStatus =
  (typeof GOOGLE_TWO_SV_CHALLENGE_STATUS)[keyof typeof GOOGLE_TWO_SV_CHALLENGE_STATUS];

function normalizeBase32Secret(raw: string): string | null {
  try {
    const normalized = parseTotpSecret(raw);
    return normalized.length >= 16 ? normalized : null;
  } catch {
    return null;
  }
}

function containsBase32Digit(value: string): boolean {
  return /[2-7]/.test(value);
}

function containsLetter(value: string): boolean {
  return /[A-Za-z]/.test(value);
}

export function findGoogleTOTPSecret(value: string): string | null {
  const lines = value.replace(/\r\n/g, '\n').split('\n');
  let fallback = '';
  for (const line of lines) {
    // Strip email addresses so long local-parts (e.g. "verylongaccountname@example.com")
    // are never mistaken for a continuous Base32 TOTP secret before clicking "Can't scan it?".
    const sanitizedLine = line.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ');
    const groupedMatches = sanitizedLine.match(GOOGLE_TOTP_GROUPED_CANDIDATE_RE) ?? [];
    for (const match of groupedMatches) {
      const groups = match.split(/[ \t-]+/).filter(Boolean);
      for (let size = groups.length; size >= 4; size--) {
        for (let start = 0; start + size <= groups.length; start++) {
          const candidate = groups.slice(start, start + size).join('');
          if (!containsLetter(candidate)) continue;
          const secret = normalizeBase32Secret(candidate);
          if (!secret) continue;
          if (containsBase32Digit(secret)) return secret;
          if (!fallback) fallback = secret;
        }
      }
    }
    const continuousMatches = sanitizedLine.match(GOOGLE_TOTP_CONTINUOUS_CANDIDATE_RE) ?? [];
    for (const match of continuousMatches) {
      if (!containsLetter(match)) continue;
      const secret = normalizeBase32Secret(match);
      if (!secret) continue;
      if (containsBase32Digit(secret)) return secret;
      if (!fallback) fallback = secret;
    }
  }
  return fallback || null;
}

function acquireFreshTwoFACode(secret: string): { code: string; generatedAt: number; period: number } {
  const codeRes = acquireLocalTwoFACode(secret, 6);
  if (!codeRes.code.trim()) {
    throw new Error('生成 Google TOTP 验证码失败');
  }
  return { code: codeRes.code.trim(), generatedAt: codeRes.generatedAt, period: codeRes.period };
}

function googleAuthenticatorDialogReady(probe: GoogleLoginPageProbe): boolean {
  if (findGoogleTOTPSecret(probe.text)) return true;
  const text = `${probe.title}\n${probe.text}`.toLowerCase();
  return containsAny(
    text,
    "can't scan it",
    'can’t scan it',
    '无法扫描',
    'スキャンできない',
    'scan qr code',
    '扫描二维码',
    'enter the 6-digit code',
    '输入 6 位数验证码',
  );
}

function googleAuthenticatorBound(title: string, textBody: string): boolean {
  const text = `${title}\n${textBody}`.toLowerCase();
  return (
    text.includes('change authenticator app') ||
    text.includes('更改身份验证器应用') ||
    text.includes('authenticator app is set up') ||
    text.includes('身份验证器应用已设置') ||
    text.includes('認証システム アプリを変更')
  );
}

function queryGoogleDialogTOTPSecret(node: ControlNode): string | null {
  try {
    const elements = browserQueryElements(
      {
        selectors: [
          '[role="dialog"] ol li:nth-child(2) strong',
          '[role="dialog"] strong',
          '[role="dialog"] code',
          '[data-secret]',
        ],
        visibleOnly: true,
        enabledOnly: false,
        max: 20,
      },
      node,
    );
    for (const element of elements) {
      const secret = findGoogleTOTPSecret(String(element.text ?? ''));
      if (secret) return secret;
    }
  } catch {
    // ignore
  }
  return null;
}

function extractGoogleTOTPSecret(node: ControlNode): string {
  const direct = queryGoogleDialogTOTPSecret(node);
  if (direct) return direct;
  const state = browserGetState(node);
  const fromState = findGoogleTOTPSecret(String(state.text ?? ''));
  if (fromState) return fromState;

  waitGoogleSelectorMounted(node, GOOGLE_AUTHENTICATOR_MANUAL_KEY_BTN_SELECTOR, (s) =>
    Boolean(findGoogleTOTPSecret(String(s.text ?? ''))),
  );
  const afterWait = queryGoogleDialogTOTPSecret(node);
  if (afterWait) return afterWait;

  let clicked = false;
  try {
    clicked = clickGoogleSelectorIfPresent(node, GOOGLE_AUTHENTICATOR_MANUAL_KEY_BTN_SELECTOR);
  } catch (err) {
    throw new Error(`打开 Google 身份验证器手动输入密钥失败: ${errorMessage(err)}`);
  }
  if (!clicked) {
    const pattern = "(?i)(can't scan it|can’t scan it|无法扫描|スキャンできない|สแกนไม่ได้)";
    try {
      browserClick({ selector: 'button, [role="button"], a', pattern, method: 'dom' }, node);
    } catch (err) {
      throw new Error(`打开 Google 身份验证器手动输入密钥失败: ${errorMessage(err)}`);
    }
  }

  let transition;
  try {
    transition = runBrowserTransition<string>(
      null,
      null,
      () => {
        const qSecret = queryGoogleDialogTOTPSecret(node);
        if (qSecret) return qSecret;
        const current = browserGetState(node);
        return findGoogleTOTPSecret(String(current.text ?? '')) ?? '';
      },
      (secret) => (secret.trim() ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
    );
  } catch (err) {
    throw new Error(`读取 Google 身份验证器设置失败: ${errorMessage(err)}`);
  }
  if (!transition.matched || !transition.observation.trim()) {
    throw new Error('Google 身份验证器页面没有可识别的 TOTP 密钥');
  }
  return transition.observation.trim();
}

function openGoogleAuthenticatorSetup(
  task: RuntimeTask,
  node: ControlNode,
): { probe: GoogleLoginPageProbe; page: string; identityException: boolean } {
  type ReadyAction = {
    probe: GoogleLoginPageProbe;
    page: string;
    usePrimary: boolean;
    pattern: string;
    stateURL: string;
  };
  const waitAction = (): ReadyAction => {
    const transition = runBrowserTransition<ReadyAction>(
      null,
      null,
      () => {
        const probe = probeGoogleLoginPage(node);
        const page = classifyGoogleLoginPage(probe);
        if (isGoogleIdentityVerificationRequired(probe) || isGoogleMaintenanceChallengePage(page)) {
          return { probe, page, usePrimary: false, pattern: '', stateURL: '' };
        }
        try {
          const primary = browserQueryElements(
            {
              selector: GOOGLE_AUTHENTICATOR_MAIN_ACTION_SELECTOR,
              visibleOnly: true,
              enabledOnly: true,
              max: 1,
            },
            node,
          );
          if (primary.length > 0) {
            return {
              probe,
              page,
              usePrimary: true,
              pattern: '',
              stateURL: probe.url.trim(),
            };
          }
        } catch {
          // try fallback
        }
        const pattern = googleAuthenticatorBound(probe.title, probe.text)
          ? '(?i)(change authenticator app|更改身份验证器应用|認証システム アプリを変更)'
          : '(?i)(set up authenticator|add authenticator|set up|设置身份验证器|添加身份验证器|设置|認証システムを設定)';
        try {
          const fallback = browserQueryElements(
            {
              selector: 'button, [role="button"], a',
              pattern,
              visibleOnly: true,
              enabledOnly: true,
              max: 1,
            },
            node,
          );
          if (fallback.length > 0) {
            return {
              probe,
              page,
              usePrimary: false,
              pattern,
              stateURL: probe.url.trim(),
            };
          }
        } catch {
          // keep waiting
        }
        return { probe, page, usePrimary: false, pattern: '', stateURL: '' };
      },
      (obs) =>
        obs.usePrimary ||
        obs.pattern !== '' ||
        isGoogleIdentityVerificationRequired(obs.probe) ||
        isGoogleMaintenanceChallengePage(obs.page)
          ? BROWSER_TRANSITION_REACHED
          : BROWSER_TRANSITION_PENDING,
    );
    if (!transition.matched) {
      throw new Error('Google 身份验证器页面未找到对应的绑定或更改操作');
    }
    return transition.observation;
  };

  let action: ReadyAction | null = null;
  for (let attempts = 0; attempts < 3; attempts++) {
    action = waitAction();
    if (action.usePrimary || action.pattern) {
      break;
    }
    const resolved = resolveGoogleMaintenanceIdentityChallenge(node, action.probe, action.page);
    if (resolved.identityException) {
      return { probe: resolved.probe, page: resolved.page, identityException: true };
    }
  }
  if (!action || (!action.usePrimary && !action.pattern)) {
    throw new Error('Google 身份验证器页面未找到对应的绑定或更改操作');
  }

  try {
    if (action.usePrimary) {
      browserClick({ selector: GOOGLE_AUTHENTICATOR_MAIN_ACTION_SELECTOR, method: 'dom' }, node);
    } else {
      browserClick(
        { selector: 'button, [role="button"], a', pattern: action.pattern, method: 'dom' },
        node,
      );
    }
  } catch (err) {
    throw new Error(`打开 Google 身份验证器设置失败: ${errorMessage(err)}`);
  }

  const previousURL = action.stateURL.trim();
  const transition = runBrowserTransition<{ page: GoogleLoginPageProbe; dialogOpen: boolean }>(
    null,
    null,
    () => {
      const probe = probeGoogleLoginPage(node);
      const dialogOpen = hasVisibleGoogleElementSafe(node, GOOGLE_AUTHENTICATOR_DIALOG_SELECTOR);
      return { page: probe, dialogOpen };
    },
    (current) => {
      const p = current.page;
      if (
        isGoogleIdentityVerificationRequired(p) ||
        isGoogleMaintenanceChallengePage(classifyGoogleLoginPage(p))
      ) {
        return BROWSER_TRANSITION_REACHED;
      }
      if (
        current.dialogOpen ||
        googleAuthenticatorDialogReady(p) ||
        (p.url.trim() !== '' && p.url.trim() !== previousURL)
      ) {
        return BROWSER_TRANSITION_REACHED;
      }
      return BROWSER_TRANSITION_PENDING;
    },
  );
  const probe = transition.observation.page;
  if (!transition.matched) {
    throw new Error('等待 Google 身份验证器设置弹窗超时');
  }
  void task;
  return {
    probe,
    page: classifyGoogleLoginPage(probe),
    identityException: isGoogleIdentityVerificationRequired(probe),
  };
}

function ensureGoogleTOTPConfirmationInput(node: ControlNode): {
  dialogCodeInput: boolean;
  hadDialog: boolean;
} {
  let dialogCodeInput = hasVisibleGoogleElementSafe(
    node,
    GOOGLE_AUTHENTICATOR_DIALOG_CODE_INPUT_SELECT,
  );
  const probe = probeGoogleLoginPage(node);
  if (!dialogCodeInput && !probe.totpInput && !probe.codeInput) {
    let clicked = false;
    try {
      clicked = clickLastVisibleGoogleElement(node, GOOGLE_AUTHENTICATOR_DIALOG_ACTION_SELECTOR);
    } catch (err) {
      throw new Error(`进入 Google 身份验证器验证码确认步骤失败: ${errorMessage(err)}`);
    }
    if (!clicked) {
      try {
        browserClick(
          {
            selector: 'button, [role="button"]',
            pattern:
              '(?i)^\\s*(next|continue|下一页|下一步|继续|次へ|ถัดไป|ดำเนินการต่อ|berikutnya|lanjutkan|tiếp theo|tiếp tục|다음)\\s*$',
            method: 'dom',
          },
          node,
        );
      } catch (err) {
        throw new Error(`进入 Google 身份验证器验证码确认步骤失败: ${errorMessage(err)}`);
      }
    }
    const transition = runBrowserTransition<{ dialogInput: boolean; page: GoogleLoginPageProbe }>(
      null,
      null,
      () => ({
        dialogInput: hasVisibleGoogleElementSafe(
          node,
          GOOGLE_AUTHENTICATOR_DIALOG_CODE_INPUT_SELECT,
        ),
        page: probeGoogleLoginPage(node),
      }),
      (next) =>
        next.dialogInput || next.page.totpInput || next.page.codeInput
          ? BROWSER_TRANSITION_REACHED
          : BROWSER_TRANSITION_PENDING,
    );
    if (!transition.matched) {
      throw new Error('等待 Google 身份验证器验证码输入框超时');
    }
    dialogCodeInput = transition.observation.dialogInput;
  }
  const hadDialog = hasVisibleGoogleElementSafe(node, GOOGLE_AUTHENTICATOR_DIALOG_SELECTOR);
  return { dialogCodeInput, hadDialog };
}

function googleTOTPCodeRejected(probe: GoogleLoginPageProbe): boolean {
  return googleTOTPChallengeErrorText(`${probe.title}\n${probe.text}`);
}

function googleTOTPConfirmationComplete(probe: GoogleLoginPageProbe): boolean {
  if (googleTOTPCodeRejected(probe) || probe.totpInput || probe.codeInput) {
    return false;
  }
  const text = `${probe.title}\n${probe.text}`.toLowerCase();
  return (
    googleLoginPageIsComplete(probe.url) &&
    containsAny(
      text,
      'authenticator app added',
      'authenticator app changed',
      'authenticator app is set up',
      '身份验证器应用已添加',
      '身份验证器应用已更改',
      '身份验证器应用已设置',
      'authenticator',
      '身份验证器',
    )
  );
}

function fillAndSubmitGoogleTOTPConfirmation(
  node: ControlNode,
  dialogCodeInput: boolean,
  code: string,
): boolean {
  let beforeInvalid = false;
  let wasRejected = false;
  try {
    const beforeProbe = probeGoogleLoginPage(node);
    beforeInvalid = hasVisibleGoogleElementSafe(node, GOOGLE_AUTHENTICATOR_DIALOG_INVALID_SELECTOR);
    wasRejected = beforeInvalid || googleTOTPCodeRejected(beforeProbe);
  } catch {
    wasRejected = false;
  }
  if (dialogCodeInput) {
    try {
      browserFill(GOOGLE_AUTHENTICATOR_DIALOG_CODE_INPUT_SELECT, code, node);
    } catch (err) {
      throw new Error(`填写 Google 身份验证器确认码失败: ${errorMessage(err)}`);
    }
  } else {
    try {
      fillGoogleTOTPCodeInput(node, code);
    } catch (err) {
      throw new Error(`填写 Google 身份验证器确认码失败: ${errorMessage(err)}`);
    }
  }
  let clicked = false;
  try {
    clicked = clickLastVisibleGoogleElement(node, GOOGLE_AUTHENTICATOR_DIALOG_ACTION_SELECTOR);
    if (!clicked) {
      clicked = clickGoogleSelectorIfPresent(node, GOOGLE_AUTHENTICATOR_DIALOG_VERIFY_SELECTOR);
    }
  } catch (err) {
    throw new Error(`提交 Google 身份验证器确认码失败: ${errorMessage(err)}`);
  }
  if (!clicked) {
    try {
      browserClick(
        {
          selector: 'button, [role="button"]',
          pattern:
            '(?i)^\\s*(verify|confirm|done|next|验证|确认|完成|下一页|下一步|確認|次へ|ยืนยัน|เสร็จสิ้น|ถัดไป|verifikasi|konfirmasi|selesai|xác minh|xác nhận|xong|확인|완료)\\s*$',
          method: 'dom',
        },
        node,
      );
    } catch (err) {
      throw new Error(`提交 Google 身份验证器确认码失败: ${errorMessage(err)}`);
    }
  }
  return wasRejected;
}

function waitGoogleTOTPConfirmation(
  node: ControlNode,
  hadDialog: boolean,
  wasRejected: boolean,
): { confirmed: boolean; identityException: boolean } {
  type ConfirmationState = {
    probe: GoogleLoginPageProbe;
    dialogOpen: boolean;
    dialogCodeInput: boolean;
    dialogInvalid: boolean;
  };
  const submittedAtMs = Date.now();
  const isConfirmed = (state: ConfirmationState): boolean => {
    if (
      state.dialogInvalid ||
      googleTOTPCodeRejected(state.probe) ||
      state.dialogCodeInput ||
      state.probe.totpInput ||
      state.probe.codeInput
    ) {
      return false;
    }
    if (hadDialog) {
      return !state.dialogOpen && googleLoginPageIsComplete(state.probe.url);
    }
    return googleTOTPConfirmationComplete(state.probe);
  };
  const isRejected = (state: ConfirmationState): boolean => {
    if (!state.dialogInvalid && !googleTOTPCodeRejected(state.probe)) {
      return false;
    }
    if (wasRejected && Date.now() - submittedAtMs < 8_000) {
      return false;
    }
    return true;
  };
  const transition = runBrowserTransition<ConfirmationState>(
    null,
    null,
    () => ({
      probe: probeGoogleLoginPage(node),
      dialogOpen: hasVisibleGoogleElementSafe(node, GOOGLE_AUTHENTICATOR_DIALOG_SELECTOR),
      dialogCodeInput: hasVisibleGoogleElementSafe(
        node,
        GOOGLE_AUTHENTICATOR_DIALOG_CODE_INPUT_SELECT,
      ),
      dialogInvalid: hasVisibleGoogleElementSafe(
        node,
        GOOGLE_AUTHENTICATOR_DIALOG_INVALID_SELECTOR,
      ),
    }),
    (state) => {
      if (isGoogleIdentityVerificationRequired(state.probe) || isConfirmed(state) || isRejected(state)) {
        return BROWSER_TRANSITION_REACHED;
      }
      return BROWSER_TRANSITION_PENDING;
    },
  );
  const identityException =
    transition.matched && isGoogleIdentityVerificationRequired(transition.observation.probe);
  const confirmed = transition.matched && isConfirmed(transition.observation);
  return { confirmed, identityException };
}

export function googleTwoSVButtonLooksLikeTurnOff(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (lower.replace(/เปิด/g, '').includes('ปิด')) return true;
  return containsAny(
    lower,
    'turn off',
    '关闭',
    '關閉',
    '停用',
    'オフにする',
    'nonaktifkan',
    'tắt',
    '사용 중지',
    '끄기',
    'desactivar',
    'desativar',
    'отключить',
  );
}

function classifyGoogleTwoSVMyAccountPhonePage(probe: GoogleLoginPageProbe): string {
  if (!probe.phoneInput) return '';
  if (googleMaskedPhonePresent(probe)) return GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE;
  return GOOGLE_LOGIN_PAGE.NEW_PHONE;
}

export function resolveGoogleTwoSVMaintenanceChallenge(
  task: RuntimeTask,
  node: ControlNode,
  initialProbe: GoogleLoginPageProbe,
  initialPage: string,
): { probe: GoogleLoginPageProbe; page: string; status: GoogleTwoSVChallengeStatus } {
  let probe = initialProbe;
  let page = initialPage;
  for (let attempts = 0; attempts < 6; attempts++) {
    const resolved = resolveGoogleMaintenanceIdentityChallenge(node, probe, page);
    probe = resolved.probe;
    page = resolved.page;
    if (resolved.identityException) {
      return { probe, page, status: GOOGLE_TWO_SV_CHALLENGE_STATUS.IDENTITY_RISK };
    }
    if (page === GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE || page === GOOGLE_LOGIN_PAGE.BOUND_PHONE) {
      return { probe, page, status: GOOGLE_TWO_SV_CHALLENGE_STATUS.ORIGINAL_PHONE_REQUIRED };
    }
    if (page === GOOGLE_LOGIN_PAGE.NEW_PHONE) {
      if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_TWO_FACTOR_ALLOW_BIND_PHONE)) {
        return { probe, page, status: GOOGLE_TWO_SV_CHALLENGE_STATUS.NEW_PHONE_REQUIRED };
      }
      try {
        const handled = verifyGoogleNewPhoneWithPolicy(node, Boolean(task.config?.sms?.enabled));
        if (!handled) {
          return { probe, page, status: GOOGLE_TWO_SV_CHALLENGE_STATUS.NEW_PHONE_REQUIRED };
        }
      } catch (err) {
        if (googleErrorCodeFromError(err) === GOOGLE_ERROR_CODE.ORIGINAL_PHONE_REQUIRED) {
          return { probe, page, status: GOOGLE_TWO_SV_CHALLENGE_STATUS.ORIGINAL_PHONE_REQUIRED };
        }
        throw err;
      }
      const next = waitGoogleLoginPage(node);
      probe = next.probe;
      page = next.page;
      continue;
    }
    return { probe, page, status: GOOGLE_TWO_SV_CHALLENGE_STATUS.OK };
  }
  throw new Error('Google 两步验证身份校验未完成');
}

export function ensureGoogleTwoStepVerificationEnabled(
  task: RuntimeTask,
): GoogleTwoSVChallengeStatus {
  appendLog('info', '正在检测 Google 两步验证开启状态。');
  const opened = openGoogleMaintenancePage(GOOGLE_TWO_STEP_VERIFICATION_URL);
  const { node } = opened;
  const challenge = resolveGoogleTwoSVMaintenanceChallenge(task, node, opened.probe, opened.page);
  if (challenge.status !== GOOGLE_TWO_SV_CHALLENGE_STATUS.OK) {
    return challenge.status;
  }
  if (challenge.page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
    throw new Error(`无法识别 Google 两步验证设置页面: ${challenge.probe.url}`);
  }

  type TwoSVReady = {
    probe: GoogleLoginPageProbe;
    page: string;
    phonePage: string;
    hasBackupCodes: boolean;
    hasAuthLink: boolean;
    turnOnSelector: string;
    turnOnText: string;
  };
  const turnOnPattern =
    '(?i)(turn on 2-step verification|turn on|开启两步验证|启用两步验证|開啟兩步驟驗證|2 段階認証プロセスを有効にする|เปิดใช้การยืนยันแบบ 2 ขั้นตอน|aktifkan verifikasi 2 langkah|bật xác minh 2 bước|2단계 인증 사용)';
  const waitReady = (): TwoSVReady => {
    let transition;
    try {
      transition = runBrowserTransition<TwoSVReady>(
        { timeoutMs: 20_000, pollIntervalMs: 500 },
        null,
        () => {
          const curProbe = probeGoogleLoginPage(node);
          const curPage = classifyGoogleLoginPage(curProbe);
          if (
            isGoogleIdentityVerificationRequired(curProbe) ||
            isGoogleMaintenanceChallengePage(curPage) ||
            isGoogleMaintenancePhoneChallengePage(curPage)
          ) {
            return {
              probe: curProbe,
              page: curPage,
              phonePage: '',
              hasBackupCodes: false,
              hasAuthLink: false,
              turnOnSelector: '',
              turnOnText: '',
            };
          }
          const hasBackupCodes = hasVisibleGoogleElementSafe(
            node,
            GOOGLE_TWO_SV_BACKUP_CODES_LINK_SELECTOR,
          );
          const hasAuthLink = hasVisibleGoogleElementSafe(
            node,
            GOOGLE_TWO_SV_AUTHENTICATOR_LINK_SELECTOR,
          );
          const obs: TwoSVReady = {
            probe: curProbe,
            page: curPage,
            phonePage: '',
            hasBackupCodes,
            hasAuthLink,
            turnOnSelector: '',
            turnOnText: '',
          };
          if (hasBackupCodes) return obs;
          if (!hasAuthLink) {
            const phonePage = classifyGoogleTwoSVMyAccountPhonePage(curProbe);
            if (phonePage) {
              obs.phonePage = phonePage;
              return obs;
            }
          }
          try {
            const postEls = browserQueryElements(
              {
                selector: GOOGLE_TWO_SV_POST_ARTICLE_BUTTON_SELECTOR,
                visibleOnly: true,
                enabledOnly: true,
                max: 3,
              },
              node,
            );
            if (postEls.length > 0) {
              obs.turnOnSelector = GOOGLE_TWO_SV_POST_ARTICLE_BUTTON_SELECTOR;
              obs.turnOnText = String(postEls[0].text ?? '').trim();
              return obs;
            }
          } catch {
            // fallback below
          }
          try {
            const btnEls = browserQueryElements(
              {
                selector: 'button, [role="button"]',
                pattern: turnOnPattern,
                visibleOnly: true,
                enabledOnly: true,
                max: 1,
              },
              node,
            );
            if (btnEls.length > 0) {
              obs.turnOnSelector = 'button, [role="button"]';
              obs.turnOnText = String(btnEls[0].text ?? '').trim();
            }
          } catch {
            // ignore
          }
          return obs;
        },
        (obs) => {
          if (
            isGoogleIdentityVerificationRequired(obs.probe) ||
            isGoogleMaintenanceChallengePage(obs.page) ||
            isGoogleMaintenancePhoneChallengePage(obs.page) ||
            obs.phonePage !== ''
          ) {
            return BROWSER_TRANSITION_REACHED;
          }
          if (obs.hasBackupCodes || (obs.hasAuthLink && obs.turnOnSelector !== '')) {
            return BROWSER_TRANSITION_REACHED;
          }
          return BROWSER_TRANSITION_PENDING;
        },
      );
    } catch (err) {
      throw new Error(`等待 Google 两步验证页面加载失败: ${errorMessage(err)}`);
    }
    if (!transition.matched) {
      throw new Error(`等待 Google 两步验证页面元素超时: ${transition.observation.probe.url}`);
    }
    return transition.observation;
  };

  let ready: TwoSVReady | null = null;
  for (let attempts = 0; attempts < 3; attempts++) {
    ready = waitReady();
    if (ready.hasBackupCodes || ready.turnOnSelector) break;
    const challengePage = ready.phonePage || ready.page;
    const nextChallenge = resolveGoogleTwoSVMaintenanceChallenge(task, node, ready.probe, challengePage);
    if (nextChallenge.status !== GOOGLE_TWO_SV_CHALLENGE_STATUS.OK) {
      return nextChallenge.status;
    }
  }
  if (ready && (ready.hasBackupCodes || googleTwoSVButtonLooksLikeTurnOff(ready.turnOnText))) {
    appendLog('info', 'Google 两步验证已开启，无需重复启用。');
    return GOOGLE_TWO_SV_CHALLENGE_STATUS.OK;
  }
  if (!ready || !ready.turnOnSelector) {
    throw new Error('Google 两步验证页面未找到开启按钮');
  }

  appendLog('info', '检测到 Google 两步验证尚未开启，正在点击启用。');
  try {
    browserClick(
      {
        selector: ready.turnOnSelector,
        pattern: ready.turnOnSelector === 'button, [role="button"]' ? turnOnPattern : undefined,
        method: 'dom',
      },
      node,
    );
  } catch (err) {
    throw new Error(`点击启用 Google 两步验证失败: ${errorMessage(err)}`);
  }

  let skipClicked = false;
  type EnableState = {
    probe: GoogleLoginPageProbe;
    page: string;
    phonePage: string;
    hasBackupCodes: boolean;
    completionDialog: boolean;
  };
  for (let attempts = 0; attempts < 3; attempts++) {
    let transition;
    try {
      transition = runBrowserTransition<EnableState>(
        { timeoutMs: 25_000, pollIntervalMs: 500 },
        null,
        () => {
          const curProbe = probeGoogleLoginPage(node);
          const curPage = classifyGoogleLoginPage(curProbe);
          if (
            isGoogleIdentityVerificationRequired(curProbe) ||
            isGoogleMaintenanceChallengePage(curPage) ||
            isGoogleMaintenancePhoneChallengePage(curPage)
          ) {
            return {
              probe: curProbe,
              page: curPage,
              phonePage: '',
              hasBackupCodes: false,
              completionDialog: false,
            };
          }
          const hasBackupCodes = hasVisibleGoogleElementSafe(
            node,
            GOOGLE_TWO_SV_BACKUP_CODES_LINK_SELECTOR,
          );
          const dialogOpen = hasVisibleGoogleElementSafe(node, GOOGLE_AUTHENTICATOR_DIALOG_SELECTOR);
          let dialogHasList = false;
          if (dialogOpen) {
            dialogHasList = hasVisibleGoogleElementSafe(node, GOOGLE_TWO_SV_DIALOG_LIST_SELECTOR);
            if (!dialogHasList && !skipClicked) {
              try {
                const btns = browserQueryElements(
                  {
                    selector: GOOGLE_TWO_SV_DIALOG_BUTTON_SELECTOR,
                    visibleOnly: true,
                    enabledOnly: true,
                    max: 6,
                  },
                  node,
                );
                if (btns.length >= 2) {
                  if (clickLastVisibleGoogleElement(node, GOOGLE_TWO_SV_DIALOG_BUTTON_SELECTOR)) {
                    skipClicked = true;
                    appendLog('info', '检测到两步验证添加手机号提示弹窗，已点击跳过。');
                  }
                }
              } catch (clickErr) {
                throw new Error(`跳过两步验证添加手机号弹窗失败: ${errorMessage(clickErr)}`);
              }
            }
          }
          const phonePage =
            !hasBackupCodes && !dialogOpen ? classifyGoogleTwoSVMyAccountPhonePage(curProbe) : '';
          return {
            probe: curProbe,
            page: curPage,
            phonePage,
            hasBackupCodes,
            completionDialog: dialogOpen && dialogHasList,
          };
        },
        (obs) => {
          if (
            isGoogleIdentityVerificationRequired(obs.probe) ||
            isGoogleMaintenanceChallengePage(obs.page) ||
            isGoogleMaintenancePhoneChallengePage(obs.page) ||
            obs.phonePage !== ''
          ) {
            return BROWSER_TRANSITION_REACHED;
          }
          if (obs.hasBackupCodes || obs.completionDialog) {
            return BROWSER_TRANSITION_REACHED;
          }
          return BROWSER_TRANSITION_PENDING;
        },
      );
    } catch (err) {
      throw new Error(`等待 Google 两步验证启用完成失败: ${errorMessage(err)}`);
    }
    const obs = transition.observation;
    if (obs.hasBackupCodes || obs.completionDialog) {
      appendLog('info', 'Google 两步验证已确认启用。');
      return GOOGLE_TWO_SV_CHALLENGE_STATUS.OK;
    }
    if (
      isGoogleIdentityVerificationRequired(obs.probe) ||
      isGoogleMaintenanceChallengePage(obs.page) ||
      isGoogleMaintenancePhoneChallengePage(obs.page) ||
      obs.phonePage !== ''
    ) {
      const challengePage = obs.phonePage || obs.page;
      const nextChallenge = resolveGoogleTwoSVMaintenanceChallenge(task, node, obs.probe, challengePage);
      if (nextChallenge.status !== GOOGLE_TWO_SV_CHALLENGE_STATUS.OK) {
        return nextChallenge.status;
      }
      continue;
    }
    throw new Error('等待 Google 两步验证启用完成超时');
  }
  throw new Error('Google 两步验证未能确认启用');
}

export function executeChangeTwoFactor(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED)) {
    return failedOutcome(new Error('Google 2FA 修改未启用'));
  }
  try {
    const opened = openGoogleMaintenancePage(GOOGLE_CHANGE_TWO_FACTOR_URL);
    const { node } = opened;
    let challenge = resolveGoogleTwoSVMaintenanceChallenge(task, node, opened.probe, opened.page);
    if (challenge.status === GOOGLE_TWO_SV_CHALLENGE_STATUS.IDENTITY_RISK) {
      return googleIdentityExceptionOutcome(task, NODE_CHANGE_TWO_FACTOR, '修改2FA');
    }
    if (challenge.status === GOOGLE_TWO_SV_CHALLENGE_STATUS.NEW_PHONE_REQUIRED) {
      return googleEnsureTwoFactorPhoneExceptionOutcome(task, NODE_CHANGE_TWO_FACTOR, '修改2FA', false);
    }
    if (challenge.status === GOOGLE_TWO_SV_CHALLENGE_STATUS.ORIGINAL_PHONE_REQUIRED) {
      return googleEnsureTwoFactorPhoneExceptionOutcome(task, NODE_CHANGE_TWO_FACTOR, '修改2FA', true);
    }
    if (challenge.page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
      return failedOutcome(new Error(`无法识别 Google 身份验证器页面: ${challenge.probe.url}`));
    }

    const setup = openGoogleAuthenticatorSetup(task, node);
    if (setup.identityException) {
      return googleIdentityExceptionOutcome(task, NODE_CHANGE_TWO_FACTOR, '修改2FA');
    }
    if (setup.page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
      challenge = resolveGoogleTwoSVMaintenanceChallenge(task, node, setup.probe, setup.page);
      if (challenge.status === GOOGLE_TWO_SV_CHALLENGE_STATUS.IDENTITY_RISK) {
        return googleIdentityExceptionOutcome(task, NODE_CHANGE_TWO_FACTOR, '修改2FA');
      }
      if (challenge.status === GOOGLE_TWO_SV_CHALLENGE_STATUS.NEW_PHONE_REQUIRED) {
        return googleEnsureTwoFactorPhoneExceptionOutcome(task, NODE_CHANGE_TWO_FACTOR, '修改2FA', false);
      }
      if (challenge.status === GOOGLE_TWO_SV_CHALLENGE_STATUS.ORIGINAL_PHONE_REQUIRED) {
        return googleEnsureTwoFactorPhoneExceptionOutcome(task, NODE_CHANGE_TWO_FACTOR, '修改2FA', true);
      }
      if (challenge.page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
        return failedOutcome(new Error(`打开 Google 身份验证器设置后页面不可识别: ${challenge.probe.url}`));
      }
    }

    const secret = extractGoogleTOTPSecret(node);
    const { dialogCodeInput, hadDialog } = ensureGoogleTOTPConfirmationInput(node);
    let codeRes = acquireFreshTwoFACode(secret);
    let wasRejected = fillAndSubmitGoogleTOTPConfirmation(node, dialogCodeInput, codeRes.code);
    let confirm = waitGoogleTOTPConfirmation(node, hadDialog, wasRejected);
    if (confirm.identityException) {
      return googleIdentityExceptionOutcome(task, NODE_CHANGE_TWO_FACTOR, '修改2FA');
    }
    if (!confirm.confirmed) {
      codeRes = acquireFreshTwoFACode(secret);
      wasRejected = fillAndSubmitGoogleTOTPConfirmation(node, dialogCodeInput, codeRes.code);
      confirm = waitGoogleTOTPConfirmation(node, hadDialog, wasRejected);
      if (confirm.identityException) {
        return googleIdentityExceptionOutcome(task, NODE_CHANGE_TWO_FACTOR, '修改2FA');
      }
    }
    if (!confirm.confirmed) {
      return failedOutcome(new Error('Google 未确认新的身份验证器'));
    }

    const binding = requireAccountBinding();
    try {
      upsertGoogleAccount({ email: binding.account.email, twoFactorSecret: secret });
    } catch (err) {
      return failedOutcome(new Error(`更新 Google 账号池 2FA 密钥失败: ${errorMessage(err)}`));
    }
    setStateString(STATE_TWO_FACTOR_SECRET, secret);
    setStateString(STATE_DB_TWO_FACTOR_SECRET, '');
    setStateString(STATE_VERIFIED_TWO_FACTOR_SECRET, secret);
    recordLocalTwoFACooldown(secret, codeRes.generatedAt, codeRes.period, 2);
    appendLog('info', 'Google 身份验证器更改已确认并更新账号池。');
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHANGE_TWO_FACTOR),
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeEnsureTwoFactorEnabled(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_ENSURE_TWO_FACTOR_ENABLED),
    };
  }
  try {
    const status = ensureGoogleTwoStepVerificationEnabled(task);
    if (status === GOOGLE_TWO_SV_CHALLENGE_STATUS.IDENTITY_RISK) {
      return googleEnsureTwoFactorRiskExceptionOutcome(task);
    }
    if (status === GOOGLE_TWO_SV_CHALLENGE_STATUS.NEW_PHONE_REQUIRED) {
      return googleEnsureTwoFactorPhoneExceptionOutcome(task, NODE_ENSURE_TWO_FACTOR_ENABLED, '开启2FA', false);
    }
    if (status === GOOGLE_TWO_SV_CHALLENGE_STATUS.ORIGINAL_PHONE_REQUIRED) {
      return googleEnsureTwoFactorPhoneExceptionOutcome(task, NODE_ENSURE_TWO_FACTOR_ENABLED, '开启2FA', true);
    }
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_ENSURE_TWO_FACTOR_ENABLED),
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export { tryGoogleTwoFA };
