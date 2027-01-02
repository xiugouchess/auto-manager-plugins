import {
  browserClick,
  browserFill,
  browserFillCode,
  browserFillFirst,
  browserGetState,
  browserQueryElements,
  httpRequest,
  runtimeNow,
  runtimeSetPhoneVerification,
  runtimeSleep,
  type ControlNode,
  type SMSUsageResult,
} from '@am/compat';
import {
  acquireGoogleSmsPhone,
  appendLog,
  errorMessage,
  findGoogleByEmail,
  getAccountBinding,
  GOOGLE_ERROR_CODE,
  googleErrorWithCode,
  isGoogleSmsEnabled,
  prepareAdditionalGoogleSmsCode,
  reportGoogleSmsUsage,
  setStateString,
  stateValue,
  STATE_LAST_PLATFORM_PHONE_CODE,
  STATE_PHONE_CODE_URL,
  STATE_PHONE_NUMBER,
  waitGoogleSmsCode,
  type GoogleAccountRecord,
  type SMSLease,
} from '../runtime.ts';
import {
  clickGoogleChallengeAlternateOption,
  firstPresentSelector,
  googleChallengeResendButtonText,
  hasVisibleGoogleElementSafe,
  queryGoogleChallengeErrorMessage,
  trySelectGoogleNewPhoneFromSelection,
} from './login_challenge_actions.ts';
import {
  GOOGLE_ACTIVE_SPINNER_SELECTOR,
  GOOGLE_LOGIN_PAGE,
  GOOGLE_PHONE_INPUT_SELECTOR,
  classifyGoogleLoginPage,
  containsAny,
  googleLoginURLPath,
  googlePhoneProbeText,
  googlePhoneTerminalError,
  googlePhoneTooManyAttempts,
  isGoogleGCPVerificationComplete,
  isGoogleQRCodeChallengePage,
  isGoogleUplevelingSelectionPage,
  isGoogleYouTubeHost,
  probeGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import { openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';
import { googleQRSwitchHKProxyEnabled, tryGoogleQRSwitchHKProxy } from './qr_hk_proxy.ts';
import { BROWSER_TRANSITION_PENDING, BROWSER_TRANSITION_REACHED, runBrowserTransition } from './transition.ts';

const GOOGLE_PHONE_SUBMIT_BUTTON_SELECTOR = 'button, [role="button"]';
const GOOGLE_PHONE_SUBMIT_BUTTON_PATTERN =
  '(?i)^\\s*(next|continue|下一步|继续|次へ|ถัดไป|ดำเนินการต่อ|ยืนยัน|tiếp theo|tiếp tục)\\s*$';
const GOOGLE_PHONE_TRY_ANOTHER_PATTERN =
  '(?i)^\\s*(try another way|more ways to verify|choose another option|use another method|尝试其他方式|试试其他方式|其他验证方式|更多验证方式|选择其他方式|换一种方式|別の方法|他の確認方法|ลองวิธีอื่น)\\s*$';
const GOOGLE_PHONE_REJECTED_SELECTOR = '#phoneNumberId[aria-invalid="true"], input[type="tel"][aria-invalid="true"]';
const GOOGLE_PHONE_CODE_REJECTED_SELECTOR =
  '#idvAnyPhonePin[aria-invalid="true"], #idvPin[aria-invalid="true"], input[name="idvPin"][aria-invalid="true"], input[name="pin"][aria-invalid="true"]';

const GOOGLE_PHONE_SUBMIT_SELECTORS = [
  '#idvanyphonecollectNext button',
  '#idvPreregisteredPhoneNext button',
  '#idvanyphoneverifyNext button',
  'div[jsname="Njthtb"] button',
  'div[jsname="k77Iif"] button',
];

const GOOGLE_PHONE_CODE_INPUT_SELECTORS = [
  '#idvAnyPhonePin',
  '#idvPin',
  'input[name="idvPin"]',
  'input[name="pin"]',
  'input[autocomplete="one-time-code"]',
];

const GOOGLE_PHONE_NUMBER_INPUT_SELECTORS = [
  '#phoneNumberId',
  'input[name="__reservedForPhoneNumberInput_tel"]',
  'input[type="tel"]',
  'input[autocomplete="tel"]',
  GOOGLE_PHONE_INPUT_SELECTOR,
];

const GOOGLE_UPLEVELING_PHONE_OPTION_SELECTOR = 'div[role="link"][data-step-type="1"]';
const GOOGLE_UPLEVELING_PHONE_TEXT_SELECTOR = '[role="link"], button';
const GOOGLE_UPLEVELING_PHONE_TEXT_PATTERN = '(?i)verify your phone number';

const GOOGLE_PHONE_PAGE_POLL_INTERVAL_MS = 5_000;
const GOOGLE_PHONE_PAGE_TIMEOUT_MS = 60_000;
const GOOGLE_ACCOUNT_PHONE_CODE_TIMEOUT_MS = 60_000;
const GOOGLE_ACCOUNT_PHONE_CODE_INTERVAL_MS = 5_000;
const MAX_GOOGLE_DOUBLE_SMS_ROUNDS = 3;

export class GooglePhoneReplacementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GooglePhoneReplacementError';
  }
}

export class GooglePhoneRateLimitedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GooglePhoneRateLimitedError';
  }
}

export function isGooglePhoneRateLimitedError(err: unknown): boolean {
  return err instanceof GooglePhoneRateLimitedError;
}

export function isGooglePhoneRejectedError(err: unknown): boolean {
  return err instanceof GooglePhoneReplacementError;
}

function isPhoneCodeTimeoutError(err: unknown): boolean {
  const msg = errorMessage(err).toLowerCase();
  return msg.includes('timeout') || msg.includes('超时') || msg.includes('timed out');
}

export function googlePhoneNeedsReplacement(err: unknown): boolean {
  return err instanceof GooglePhoneReplacementError || isPhoneCodeTimeoutError(err);
}

export function extractGoogleAccountPhoneCode(text: string): string {
  const fields = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  return fields.length > 0 ? fields[0] : '';
}

export function googlePhoneNumberE164(phoneNumber: string): string {
  const digits = String(phoneNumber ?? '').replace(/\D+/g, '');
  return digits ? `+${digits}` : '';
}

export function validateGooglePhoneCodeURL(phoneCodeURL: string): void {
  const raw = String(phoneCodeURL ?? '').trim();
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Google 账号手机验证码地址无效: ${raw}`);
  }
  const scheme = parsed.protocol.toLowerCase();
  if ((scheme !== 'http:' && scheme !== 'https:') || !parsed.host.trim()) {
    throw new Error(`Google 账号手机验证码地址无效: ${raw}`);
  }
}

export function clickGoogleUplevelingPhoneOption(node: ControlNode): void {
  try {
    browserClick({ selector: GOOGLE_UPLEVELING_PHONE_OPTION_SELECTOR, method: 'dom' }, node);
    return;
  } catch {
    // fallback
  }
  try {
    browserClick(
      {
        selector: GOOGLE_UPLEVELING_PHONE_TEXT_SELECTOR,
        pattern: GOOGLE_UPLEVELING_PHONE_TEXT_PATTERN,
        method: 'dom',
      },
      node,
    );
  } catch (err) {
    throw new Error(`点击 Verify your phone number 失败: ${errorMessage(err)}`);
  }
}

export function verifyGoogleLoginNewPhone(task: { config?: { sms?: { enabled?: boolean } } }, node: ControlNode): boolean {
  return verifyGoogleNewPhoneWithPolicy(node, Boolean(task.config?.sms?.enabled));
}

export function verifyGoogleNewPhoneWithPolicy(node: ControlNode, allowSMSService: boolean): boolean {
  prepareGooglePhoneNumberInput(node);
  const { phoneNumber, phoneCodeURL } = resolveGoogleRuntimeAccountPhone();
  if (phoneNumber && phoneCodeURL) {
    validateGooglePhoneCodeURL(phoneCodeURL);
    appendLog('info', '检测到账号已配置平台手机号与收码地址，优先尝试使用平台手机号完成 Google 手机验证。');
    try {
      verifyGoogleAccountPhoneWithMode(node, phoneNumber, phoneCodeURL, false);
      return true;
    } catch (err) {
      if (!isGooglePhoneRejectedError(err) || !allowSMSService) {
        throw err;
      }
      appendLog('warn', `Google 拒绝平台手机号（${errorMessage(err)}），回退使用短信平台接码验证。`);
      try {
        recoverGoogleNewPhonePage(node);
      } catch (recoveryErr) {
        throw new Error(`${errorMessage(err)}; 准备更换 Google 验证手机号失败: ${errorMessage(recoveryErr)}`);
      }
      return verifyGoogleNewPhoneWithRuntime(node);
    }
  }
  if (!allowSMSService) return false;
  return verifyGoogleNewPhoneWithRuntime(node);
}

export function verifyGoogleAccountPhone(
  node: ControlNode,
  phoneNumber: string,
  phoneCodeURL: string,
): void {
  verifyGoogleAccountPhoneWithMode(node, phoneNumber, phoneCodeURL, false);
}

export function verifyGoogleAccountPhoneWithMode(
  node: ControlNode,
  phoneNumber: string,
  phoneCodeURL: string,
  allowOriginalPhone: boolean,
): void {
  const cleanCodeURL = phoneCodeURL.trim();
  if (cleanCodeURL) validateGooglePhoneCodeURL(cleanCodeURL);
  try {
    runtimeSetPhoneVerification(phoneNumber, '');
  } catch {
    // ignore optional hook
  }
  const previousURL = submitGooglePhoneNumberWithMode(node, phoneNumber, allowOriginalPhone);
  const codeRequired = waitGooglePhoneNumberResult(node, previousURL);
  if (!codeRequired) {
    appendLog('info', 'Google 平台手机号验证已完成。');
    return;
  }
  if (!cleanCodeURL) {
    throw new Error('Google 手机验证需要短信验证码，但账号未配置手机验证码获取地址');
  }
  appendLog('info', '正在从 Google 账号手机验证码地址获取验证码。');
  const excludeCode = stateValue(STATE_LAST_PLATFORM_PHONE_CODE);
  const code = pollGoogleAccountPhoneCode(cleanCodeURL, excludeCode);
  try {
    runtimeSetPhoneVerification(phoneNumber, code);
  } catch {
    // ignore
  }
  const prevCodeURL = submitGooglePhoneCode(node, code);
  waitGooglePhoneCodeResult(node, prevCodeURL);
  setStateString(STATE_LAST_PLATFORM_PHONE_CODE, code);
  appendLog('info', 'Google 平台手机号及短信验证码验证已完成。');
}

export function resolveGoogleRuntimeAccountPhone(): { phoneNumber: string; phoneCodeURL: string } {
  let phoneNumber = stateValue(STATE_PHONE_NUMBER);
  let phoneCodeURL = stateValue(STATE_PHONE_CODE_URL);
  if (phoneNumber && phoneCodeURL) {
    return { phoneNumber, phoneCodeURL };
  }
  const binding = getAccountBinding();
  if (!binding?.account.id || !binding.account.email) {
    return { phoneNumber, phoneCodeURL };
  }
  try {
    const res = findGoogleByEmail(binding.account.email);
    if (res.found && res.account) {
      const rec = res.account as GoogleAccountRecord;
      if (!phoneNumber) phoneNumber = String(rec.phoneNumber ?? '').trim();
      if (!phoneCodeURL) phoneCodeURL = String(rec.phoneCodeUrl ?? '').trim();
    }
  } catch (err) {
    throw new Error(`读取 Google 账号手机号信息失败: ${errorMessage(err)}`);
  }
  return { phoneNumber, phoneCodeURL };
}

export const MAX_GOOGLE_SMS_PHONE_ATTEMPTS = 3;
export const GOOGLE_NEW_PHONE_TOTAL_TIMEOUT_MS = 5 * 60_000;

export function checkGoogleNewPhoneLoopGuard(
  attempts: number,
  startedAtMs: number,
  nowMs: number,
  maxAttempts = MAX_GOOGLE_SMS_PHONE_ATTEMPTS,
  totalTimeoutMs = GOOGLE_NEW_PHONE_TOTAL_TIMEOUT_MS,
): { stop: boolean; reason?: string } {
  if (attempts >= maxAttempts) {
    return {
      stop: true,
      reason: `已达到 Google 新手机号最大更换次数（${maxAttempts}）`,
    };
  }
  if (nowMs - startedAtMs >= totalTimeoutMs) {
    return {
      stop: true,
      reason: `Google 新手机号验证总耗时超时（${Math.round(totalTimeoutMs / 1000)}s）`,
    };
  }
  return { stop: false };
}

export function isGooglePhoneLandingFailurePage(page: string): boolean {
  switch (page) {
    case GOOGLE_LOGIN_PAGE.NAVIGATION_ERROR:
    case GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG:
    case GOOGLE_LOGIN_PAGE.SERVICE_UNAVAILABLE:
    case GOOGLE_LOGIN_PAGE.DISABLED:
    case GOOGLE_LOGIN_PAGE.INVALID:
    case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
    case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
    case GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED:
    case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
      return true;
    default:
      return false;
  }
}

export function verifyGoogleNewPhoneWithRuntime(node: ControlNode): boolean {
  if (!isGoogleSmsEnabled()) {
    throw new Error('未配置短信能力');
  }
  const startedAtMs = runtimeNow().unixMs;
  let attempts = 0;
  let lastErr: Error | null = null;

  while (true) {
    const startGuard = checkGoogleNewPhoneLoopGuard(attempts, startedAtMs, runtimeNow().unixMs);
    if (startGuard.stop) {
      throw lastErr
        ? new Error(`${startGuard.reason}: ${errorMessage(lastErr)}`)
        : new Error(startGuard.reason || 'Google 新手机号验证已终止');
    }
    attempts++;

    prepareGooglePhoneNumberInput(node);
    const lease: SMSLease = acquireGoogleSmsPhone();
    const leaseId = String(lease.leaseId ?? lease.id ?? '').trim();
    const phoneNumber = String(lease.phoneNumber ?? '').trim();
    if (!phoneNumber) {
      reportPhoneSafe(leaseId, 'failure');
      throw new Error('短信服务返回的 Google 验证手机号为空');
    }

    let needNewPhone = false;
    for (let round = 1; round <= MAX_GOOGLE_DOUBLE_SMS_ROUNDS; round++) {
      if (round > 1) {
        try {
          prepareGooglePhoneNumberInput(node);
        } catch (err) {
          reportPhoneSafe(leaseId, 'success');
          throw err;
        }
      }
      try {
        runtimeSetPhoneVerification(phoneNumber, '');
      } catch {
        // ignore
      }

      let previousURL = '';
      let hadPriorError = false;
      try {
        ({ previousURL, hadPriorError } = submitGooglePhoneNumberWithPriorError(node, phoneNumber, false));
      } catch (err) {
        const submitErr = new Error(`填写并提交 Google 验证手机号失败: ${errorMessage(err)}`);
        appendLog('error', submitErr.message);
        reportPhoneSafe(leaseId, 'failure');
        throw submitErr;
      }

      let codeRequired = false;
      try {
        codeRequired = waitGooglePhoneNumberResultWithPriorError(node, previousURL, hadPriorError);
      } catch (err) {
        const usage: SMSUsageResult = isGooglePhoneRejectedError(err) ? 'rejected' : 'failure';
        reportPhoneSafe(leaseId, usage);
        if (!googlePhoneNeedsReplacement(err)) throw err;
        lastErr = err instanceof Error ? err : new Error(errorMessage(err));
        const guard = checkGoogleNewPhoneLoopGuard(attempts, startedAtMs, runtimeNow().unixMs);
        if (guard.stop) {
          throw new Error(`${guard.reason}: ${errorMessage(lastErr)}`);
        }
        try {
          recoverGoogleNewPhonePage(node);
        } catch (recoveryErr) {
          throw new Error(`${errorMessage(err)}; 准备更换 Google 验证手机号失败: ${errorMessage(recoveryErr)}`);
        }
        needNewPhone = true;
        break;
      }

      if (!codeRequired) {
        let landedFailure = false;
        try {
          const landed = probeGoogleLoginPage(node);
          landedFailure = isGooglePhoneLandingFailurePage(classifyGoogleLoginPage(landed));
        } catch {
          // ignore
        }
        if (landedFailure) {
          reportPhoneSafe(leaseId, 'failure');
          return true;
        }
        reportPhoneSafe(leaseId, 'success');
        appendLog('info', 'Google 新手机号验证已完成。');
        return true;
      }

      let code = '';
      try {
        const codeResult = waitGoogleSmsCode(leaseId);
        code = String(codeResult.code ?? '').trim();
      } catch (err) {
        const pollErr = new Error(`获取 Google 手机验证码失败: ${errorMessage(err)}`);
        reportPhoneSafe(leaseId, 'failure');
        if (!googlePhoneNeedsReplacement(pollErr)) throw pollErr;
        lastErr = pollErr;
        const guard = checkGoogleNewPhoneLoopGuard(attempts, startedAtMs, runtimeNow().unixMs);
        if (guard.stop) {
          throw new Error(`${guard.reason}: ${errorMessage(lastErr)}`);
        }
        try {
          recoverGoogleNewPhonePage(node);
        } catch (recoveryErr) {
          throw new Error(`${pollErr.message}; 准备更换 Google 验证手机号失败: ${errorMessage(recoveryErr)}`);
        }
        needNewPhone = true;
        break;
      }

      if (!code) {
        reportPhoneSafe(leaseId, 'failure');
        throw new Error('短信服务返回的 Google 手机验证码为空');
      }
      try {
        runtimeSetPhoneVerification(phoneNumber, code);
      } catch {
        // ignore
      }
      let prevCodeURL = '';
      try {
        prevCodeURL = submitGooglePhoneCode(node, code);
      } catch (err) {
        reportPhoneSafe(leaseId, 'failure');
        throw err;
      }

      let codeOutcome: 'complete' | 'repeat_phone' = 'complete';
      try {
        codeOutcome = waitGooglePhoneCodeResultOutcome(node, prevCodeURL);
      } catch (err) {
        reportPhoneSafe(leaseId, 'failure');
        if (!googlePhoneNeedsReplacement(err)) throw err;
        lastErr = err instanceof Error ? err : new Error(errorMessage(err));
        const guard = checkGoogleNewPhoneLoopGuard(attempts, startedAtMs, runtimeNow().unixMs);
        if (guard.stop) {
          throw new Error(`${guard.reason}: ${errorMessage(lastErr)}`);
        }
        try {
          recoverGoogleNewPhonePage(node);
        } catch (recoveryErr) {
          throw new Error(`${errorMessage(err)}; 准备更换 Google 验证手机号失败: ${errorMessage(recoveryErr)}`);
        }
        needNewPhone = true;
        break;
      }

      if (codeOutcome === 'repeat_phone') {
        if (round < MAX_GOOGLE_DOUBLE_SMS_ROUNDS) {
          appendLog('info', `Google 第 ${round} 次短信验证通过后再次返回手机号输入页，尝试复用当前手机号接收下一次验证码。`);
          try {
            prepareAdditionalGoogleSmsCode(leaseId);
            continue;
          } catch (prepErr) {
            appendLog('warn', `当前手机号无法继续请求下一条验证码（${errorMessage(prepErr)}），上报本次成功并改用新手机号继续二次验证。`);
          }
        }
        reportPhoneSafe(leaseId, 'success');
        needNewPhone = true;
        break;
      }

      let landedFailure = false;
      try {
        const landed = probeGoogleLoginPage(node);
        landedFailure = isGooglePhoneLandingFailurePage(classifyGoogleLoginPage(landed));
      } catch {
        // ignore
      }
      if (landedFailure) {
        reportPhoneSafe(leaseId, 'failure');
        return true;
      }
      reportPhoneSafe(leaseId, 'success');
      appendLog('info', 'Google 新手机号及短信验证码验证已完成。');
      return true;
    }

    if (needNewPhone) continue;
    throw new Error(`Google 手机二次验证超过最大连续接码轮次（${MAX_GOOGLE_DOUBLE_SMS_ROUNDS}）`);
  }
}

function reportPhoneSafe(leaseId: string, result: SMSUsageResult): void {
  try {
    reportGoogleSmsUsage(result, leaseId);
  } catch (err) {
    throw new Error(`上报 Google 短信手机号状态失败: ${errorMessage(err)}`);
  }
}

export function verifyGoogleOriginalOrBoundPhone(
  node: ControlNode,
  probe: GoogleLoginPageProbe,
  page: string,
): boolean {
  if (probe.codeInput) {
    return verifyGooglePhoneCode(node, probe);
  }
  if (page !== GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE || !probe.phoneInput) {
    return false;
  }
  const terminalMsg = googlePhoneTerminalError(probe);
  if (terminalMsg) {
    throw new Error(`Google 手机验证触发限流（失败次数过多）: ${terminalMsg}`);
  }
  const { phoneNumber, phoneCodeURL } = resolveGoogleRuntimeAccountPhone();
  if (!phoneNumber.trim()) return false;
  appendLog('info', '检测到 Google 原始手机验证，尝试使用账号已保存手机号进行验证。');
  verifyGoogleAccountPhoneWithMode(node, phoneNumber.trim(), phoneCodeURL, true);
  return true;
}

export function verifyGooglePhoneCode(node: ControlNode, probe: GoogleLoginPageProbe): boolean {
  if (!probe.codeInput) return false;
  getAccountBinding();
  const { phoneCodeURL } = resolveGoogleRuntimeAccountPhone();
  if (!phoneCodeURL.trim()) return false;
  const cleanCodeURL = phoneCodeURL.trim();
  validateGooglePhoneCodeURL(cleanCodeURL);
  appendLog('info', '正在从 Google 账号手机验证码地址获取验证码。');
  const excludeCode = stateValue(STATE_LAST_PLATFORM_PHONE_CODE);
  const code = pollGoogleAccountPhoneCode(cleanCodeURL, excludeCode);
  const previousURL = submitGooglePhoneCode(node, code);
  waitGooglePhoneCodeResult(node, previousURL);
  setStateString(STATE_LAST_PLATFORM_PHONE_CODE, code);
  appendLog('info', 'Google 账号手机验证码已提交。');
  return true;
}

export function pollGoogleAccountPhoneCode(phoneCodeURL: string, excludeCode: string): string {
  const cleanExclude = excludeCode.trim();
  const deadline = runtimeNow().unixMs + GOOGLE_ACCOUNT_PHONE_CODE_TIMEOUT_MS;
  while (true) {
    const resp = httpRequest({
      method: 'GET',
      url: phoneCodeURL,
      timeoutMs: 15_000,
    });
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`请求 Google 手机验证码地址返回 HTTP ${resp.status}`);
    }
    const code = extractGoogleAccountPhoneCode(resp.text());
    if (code && code !== cleanExclude) {
      return code;
    }
    const now = runtimeNow().unixMs;
    if (now >= deadline) {
      throw new Error('获取 Google 手机验证码超时（60 秒）');
    }
    runtimeSleep(Math.min(GOOGLE_ACCOUNT_PHONE_CODE_INTERVAL_MS, deadline - now));
  }
}

export function prepareGooglePhoneNumberInput(node: ControlNode, allowOriginalPhone = false): GoogleLoginPageProbe {
  const probe = probeGoogleLoginPage(node);
  const msg = googlePhoneTerminalError(probe);
  if (msg) {
    throw new Error(`Google 手机验证触发限流（失败次数过多）: ${msg}`);
  }
  if (!allowOriginalPhone && classifyGoogleLoginPage(probe) === GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE) {
    throw googleErrorWithCode(
      GOOGLE_ERROR_CODE.ORIGINAL_PHONE_REQUIRED,
      'Google 手机验证需要确认账号原绑定手机号，无法使用新手机号接码',
    );
  }
  return probe;
}

export function submitGooglePhoneNumberWithMode(
  node: ControlNode,
  phoneNumber: string,
  allowOriginalPhone: boolean,
): string {
  return submitGooglePhoneNumberWithPriorError(node, phoneNumber, allowOriginalPhone).previousURL;
}

export function submitGooglePhoneNumberWithPriorError(
  node: ControlNode,
  phoneNumber: string,
  allowOriginalPhone: boolean,
): { previousURL: string; hadPriorError: boolean } {
  const probe = prepareGooglePhoneNumberInput(node, allowOriginalPhone);
  const previousURL = probe.url.trim();
  if (!previousURL) throw new Error('读取 Google 手机号页面地址为空');
  const hadPriorError = googlePhonePageError(probe) !== '';
  const e164 = googlePhoneNumberE164(phoneNumber);
  if (!e164) throw new Error('Google 验证手机号为空');
  try {
    browserFillFirst(GOOGLE_PHONE_NUMBER_INPUT_SELECTORS, e164, node);
  } catch (err) {
    throw new Error(`填写 Google 验证手机号失败: ${errorMessage(err)}`);
  }
  try {
    clickGooglePhoneSubmitButton(node);
  } catch (err) {
    throw new Error(`点击 Google 手机号下一步失败: ${errorMessage(err)}`);
  }
  return { previousURL, hadPriorError };
}

export function submitGooglePhoneCode(node: ControlNode, code: string): string {
  const state = browserGetState(node);
  const previousURL = String(state.url ?? '').trim();
  if (!previousURL) throw new Error('读取 Google 手机验证码页面地址为空');
  try {
    fillGooglePhoneCodeInput(node, code);
  } catch (err) {
    throw new Error(`填写 Google 手机验证码失败: ${errorMessage(err)}`);
  }
  try {
    clickGooglePhoneSubmitButton(node);
  } catch (err) {
    throw new Error(`提交 Google 手机验证码失败: ${errorMessage(err)}`);
  }
  return previousURL;
}

function fillGooglePhoneCodeInput(node: ControlNode, code: string): void {
  try {
    const els = browserQueryElements(
      { selectors: [...GOOGLE_PHONE_CODE_INPUT_SELECTORS], visibleOnly: true, enabledOnly: true, max: 5 },
      node,
    );
    const sel = firstPresentSelector(els, ...GOOGLE_PHONE_CODE_INPUT_SELECTORS);
    if (sel) {
      browserFill(sel, code, node);
      return;
    }
  } catch {
    // fallback
  }
  browserFillCode(code, node);
}

function clickGooglePhoneSubmitButton(node: ControlNode): void {
  try {
    const els = browserQueryElements(
      { selectors: [...GOOGLE_PHONE_SUBMIT_SELECTORS], visibleOnly: true, enabledOnly: true, max: 5 },
      node,
    );
    const sel = firstPresentSelector(els, ...GOOGLE_PHONE_SUBMIT_SELECTORS);
    if (sel) {
      browserClick({ selector: sel, method: 'dom' }, node);
      return;
    }
  } catch {
    // fallback
  }
  browserClick(
    {
      selector: GOOGLE_PHONE_SUBMIT_BUTTON_SELECTOR,
      pattern: GOOGLE_PHONE_SUBMIT_BUTTON_PATTERN,
      method: 'dom',
    },
    node,
  );
}

export function waitGooglePhoneNumberResult(node: ControlNode, previousURL: string): boolean {
  return waitGooglePhoneNumberResultWithPriorError(node, previousURL, false);
}

export function waitGooglePhoneNumberResultWithPriorError(
  node: ControlNode,
  previousURL: string,
  hadPriorError: boolean,
): boolean {
  let pollCount = 0;
  let terminalErr: Error | null = null;
  const res = runBrowserTransition(
    { timeoutMs: GOOGLE_PHONE_PAGE_TIMEOUT_MS, pollIntervalMs: GOOGLE_PHONE_PAGE_POLL_INTERVAL_MS },
    null,
    () => {
      pollCount++;
      return probeGoogleLoginPage(node);
    },
    (probe) => {
      const termMsg = googlePhoneTerminalError(probe);
      if (termMsg) {
        terminalErr = new GooglePhoneRateLimitedError(`Google 手机验证失败: ${termMsg}`);
        return BROWSER_TRANSITION_REACHED;
      }
      const errMsg = googlePhonePageError(probe);
      if (errMsg) {
        if (!googlePhonePageChanged(probe, previousURL)) {
          if (hadPriorError && pollCount === 1) return BROWSER_TRANSITION_PENDING;
          if (hasVisibleGoogleElementSafe(node, GOOGLE_ACTIVE_SPINNER_SELECTOR)) return BROWSER_TRANSITION_PENDING;
        }
        terminalErr = new GooglePhoneReplacementError(`Google 拒绝验证手机号: ${errMsg}`);
        return BROWSER_TRANSITION_REACHED;
      }
      if (
        !googlePhonePageChanged(probe, previousURL) ||
        (probe.phoneInput && !googlePhoneVerificationCodePage(probe, previousURL))
      ) {
        if (hasVisibleGoogleElementSafe(node, GOOGLE_PHONE_REJECTED_SELECTOR)) {
          if (hadPriorError && pollCount === 1 && !googlePhonePageChanged(probe, previousURL)) {
            return BROWSER_TRANSITION_PENDING;
          }
          if (!hasVisibleGoogleElementSafe(node, GOOGLE_ACTIVE_SPINNER_SELECTOR)) {
            const detail = queryGoogleChallengeErrorMessage(node);
            if (googlePhoneTooManyAttempts(detail)) {
              terminalErr = new GooglePhoneRateLimitedError(`Google 手机验证失败: ${detail}`);
            } else {
              terminalErr = new GooglePhoneReplacementError(`Google 拒绝验证手机号: ${detail || '手机号被页面拒绝'}`);
            }
            return BROWSER_TRANSITION_REACHED;
          }
        }
        if (!googlePhonePageChanged(probe, previousURL)) return BROWSER_TRANSITION_PENDING;
      }
      if (isGoogleQRCodeChallengePage(probe)) {
        terminalErr = googleErrorWithCode(
          GOOGLE_ERROR_CODE.LOGIN_RISK_CONTROLLED,
          `Google 手机验证跳转至二维码验证页（仅支持扫码验证）: ${probe.url}`,
        );
        return BROWSER_TRANSITION_REACHED;
      }
      const navErr = probe.lastNavigationError.trim();
      if (navErr !== '') {
        terminalErr = new Error(`Google 手机验证页面导航失败: ${navErr}`);
        return BROWSER_TRANSITION_REACHED;
      }
      if (googlePhoneVerificationCodePage(probe, previousURL) || googlePhoneResultPageReady(probe)) {
        return BROWSER_TRANSITION_REACHED;
      }
      return BROWSER_TRANSITION_PENDING;
    },
  );
  if (terminalErr) throw terminalErr;
  if (!res.matched) {
    throw new Error('提交 Google 验证手机号后等待验证码页面超时');
  }
  return googlePhoneVerificationCodePage(res.observation, previousURL);
}

export function waitGooglePhoneCodeResult(node: ControlNode, previousURL: string): void {
  waitGooglePhoneCodeResultOutcome(node, previousURL);
}

function googlePhoneCodeReturnedToNewPhone(probe: GoogleLoginPageProbe, previousURL: string): boolean {
  if (!googlePhonePageChanged(probe, previousURL)) return false;
  return (
    probe.phoneInput &&
    !probe.codeInput &&
    classifyGoogleLoginPage(probe) === GOOGLE_LOGIN_PAGE.NEW_PHONE &&
    googlePhoneTerminalError(probe) === '' &&
    googlePhonePageError(probe) === ''
  );
}

export function waitGooglePhoneCodeResultOutcome(
  node: ControlNode,
  previousURL: string,
): 'complete' | 'repeat_phone' {
  let terminalErr: Error | null = null;
  const res = runBrowserTransition(
    { timeoutMs: GOOGLE_PHONE_PAGE_TIMEOUT_MS, pollIntervalMs: GOOGLE_PHONE_PAGE_POLL_INTERVAL_MS },
    null,
    () => probeGoogleLoginPage(node),
    (probe) => {
      const termMsg = googlePhoneTerminalError(probe);
      if (termMsg) {
        terminalErr = new GooglePhoneRateLimitedError(`Google 手机验证失败: ${termMsg}`);
        return BROWSER_TRANSITION_REACHED;
      }
      const codeErr = googlePhoneCodePageError(probe);
      if (codeErr) {
        terminalErr = new GooglePhoneReplacementError(`Google 拒绝手机验证码: ${codeErr}`);
        return BROWSER_TRANSITION_REACHED;
      }
      if (!googlePhonePageChanged(probe, previousURL)) {
        if (hasVisibleGoogleElementSafe(node, GOOGLE_PHONE_CODE_REJECTED_SELECTOR)) {
          if (!hasVisibleGoogleElementSafe(node, GOOGLE_ACTIVE_SPINNER_SELECTOR)) {
            const detail = queryGoogleChallengeErrorMessage(node) || '验证码被页面拒绝';
            terminalErr = new GooglePhoneReplacementError(`Google 拒绝手机验证码: ${detail}`);
            return BROWSER_TRANSITION_REACHED;
          }
        }
        return BROWSER_TRANSITION_PENDING;
      }
      const navErr = probe.lastNavigationError.trim();
      if (navErr !== '') {
        terminalErr = new Error(`Google 手机验证码提交后页面导航失败: ${navErr}`);
        return BROWSER_TRANSITION_REACHED;
      }
      if (googlePhoneCodeReturnedToNewPhone(probe, previousURL) || googlePhoneResultPageReady(probe)) {
        return BROWSER_TRANSITION_REACHED;
      }
      return BROWSER_TRANSITION_PENDING;
    },
  );
  if (terminalErr) throw terminalErr;
  if (!res.matched) {
    throw new Error('提交 Google 手机验证码后等待后续页面超时');
  }
  return googlePhoneCodeReturnedToNewPhone(res.observation, previousURL) ? 'repeat_phone' : 'complete';
}

export function googlePhoneResultPageReady(probe: GoogleLoginPageProbe): boolean {
  if (isGoogleGCPVerificationComplete(probe)) return true;
  if (probe.lastNavigationError.trim() === '' && isGoogleYouTubeHost(probe.url)) return true;
  switch (classifyGoogleLoginPage(probe)) {
    case GOOGLE_LOGIN_PAGE.UNKNOWN:
    case GOOGLE_LOGIN_PAGE.NEW_PHONE:
    case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
    case GOOGLE_LOGIN_PAGE.BOUND_PHONE:
    case GOOGLE_LOGIN_PAGE.NAVIGATION_ERROR:
      return false;
    default:
      return true;
  }
}

export function recoverGoogleNewPhonePage(node: ControlNode): void {
  let probe: GoogleLoginPageProbe | null = null;
  try {
    probe = probeGoogleLoginPage(node);
    if (googleNewPhoneInputPresent(probe)) return;
  } catch {
    probe = null;
  }

  let clickedAlternate = false;
  try {
    const altEls = browserQueryElements(
      { selector: 'div[jsname="QkNstf"] button', visibleOnly: true, enabledOnly: true, max: 10 },
      node,
    );
    let candidateText = '';
    let foundNonResend = false;
    for (const el of altEls) {
      if (googleChallengeResendButtonText(String(el.text ?? ''))) continue;
      foundNonResend = true;
      candidateText = String(el.text ?? '').trim();
    }
    if (foundNonResend) {
      appendLog('info', '正在通过通用备选方式按钮返回 Google 新手机号填写页。');
      browserClick(
        {
          selector: 'div[jsname="QkNstf"] button',
          text: candidateText && altEls.length > 1 ? candidateText : undefined,
          method: 'dom',
        },
        node,
      );
      clickedAlternate = true;
    }
  } catch {
    // fallback below
  }

  if (!clickedAlternate) {
    const tryEls = browserQueryElements(
      {
        selector: GOOGLE_PHONE_SUBMIT_BUTTON_SELECTOR,
        pattern: GOOGLE_PHONE_TRY_ANOTHER_PATTERN,
        visibleOnly: true,
        enabledOnly: true,
        max: 1,
      },
      node,
    );
    if (tryEls.length > 0) {
      appendLog('info', '正在通过“Try another way”返回 Google 新手机号填写页。');
      browserClick(
        {
          selector: GOOGLE_PHONE_SUBMIT_BUTTON_SELECTOR,
          pattern: GOOGLE_PHONE_TRY_ANOTHER_PATTERN,
          method: 'dom',
        },
        node,
      );
    } else {
      const selectionURL = probe ? extractGoogleUplevelingSelectionURL(probe.url) : '';
      if (selectionURL) {
        appendLog('info', '验证码页未提供“Try another way”，正在返回验证方式选择页重新进入手机号填写页。');
        openGoogleURLWithNetworkProtocolRetry(node, selectionURL);
      } else {
        appendLog('info', '正在通过“Try another way”返回 Google 新手机号填写页。');
        try {
          browserClick(
            {
              selector: GOOGLE_PHONE_SUBMIT_BUTTON_SELECTOR,
              pattern: GOOGLE_PHONE_TRY_ANOTHER_PATTERN,
              method: 'dom',
            },
            node,
          );
        } catch (clickErr) {
          if (
            probe &&
            probe.phoneInput &&
            classifyGoogleLoginPage(probe) === GOOGLE_LOGIN_PAGE.NEW_PHONE &&
            googlePhoneTerminalError(probe) === ''
          ) {
            return;
          }
          throw new Error(`点击 Google“Try another way”失败: ${errorMessage(clickErr)}`);
        }
      }
    }
  }

  let selectionClicked = false;
  let hkRetried = false;
  const res = runBrowserTransition(
    { timeoutMs: GOOGLE_PHONE_PAGE_TIMEOUT_MS, pollIntervalMs: GOOGLE_PHONE_PAGE_POLL_INTERVAL_MS },
    null,
    () => {
      let current = probeGoogleLoginPage(node);
      if (!selectionClicked && isGoogleUplevelingSelectionPage(current)) {
        try {
          clickGoogleUplevelingPhoneOption(node);
          selectionClicked = true;
        } catch {
          // ignore
        }
      } else if (!selectionClicked && classifyGoogleLoginPage(current) === GOOGLE_LOGIN_PAGE.SELECTION) {
        try {
          if (trySelectGoogleNewPhoneFromSelection(node)) selectionClicked = true;
        } catch {
          // ignore
        }
      }
      if (!hkRetried && isGoogleQRCodeChallengePage(current) && googleQRSwitchHKProxyEnabled({})) {
        hkRetried = true;
        try {
          tryGoogleQRSwitchHKProxy(node, current, GOOGLE_LOGIN_PAGE.QR_CODE, true, false, () => true);
          current = probeGoogleLoginPage(node);
        } catch (hkErr) {
          if (errorMessage(hkErr).includes('切回原浏览器代理失败')) {
            throw hkErr;
          }
          appendLog('warn', `更换手机号返回扫码页后切换扫码临时代理失败: ${errorMessage(hkErr)}。`);
        }
      }
      return current;
    },
    (p) => (googleNewPhoneInputPresent(p) ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  if (!res.matched) {
    throw new Error('等待 Google 新手机号填写页超时');
  }
}

export function extractGoogleUplevelingSelectionURL(rawURL: string): string {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    const cont = (parsed.searchParams.get('continue') ?? '').trim();
    if (!cont) return '';
    const target = new URL(cont);
    if (target.hostname.trim().toLowerCase() !== 'accounts.google.com') return '';
    if (!target.pathname.trim().toLowerCase().includes('/uplevelingstep/selection')) return '';
    return cont;
  } catch {
    return '';
  }
}

export function googleNewPhoneInputPresent(probe: GoogleLoginPageProbe): boolean {
  return (
    probe.phoneInput &&
    classifyGoogleLoginPage(probe) === GOOGLE_LOGIN_PAGE.NEW_PHONE &&
    googlePhoneTerminalError(probe) === ''
  );
}

function googlePhonePageChanged(probe: GoogleLoginPageProbe, previousURL: string): boolean {
  const cur = probe.url.trim();
  const prev = previousURL.trim();
  return Boolean(cur && prev && cur !== prev);
}

function googlePhoneVerificationCodePage(probe: GoogleLoginPageProbe, previousURL: string): boolean {
  if (!probe.codeInput || !googlePhonePageChanged(probe, previousURL)) return false;
  const path = googleLoginURLPath(probe.url);
  return !probe.phoneInput || containsAny(path, '/challenge/ipp/verify', '/challenge/iap/verify');
}

export function googlePhonePageError(probe: GoogleLoginPageProbe): string {
  const text = googlePhoneProbeText(probe).toLowerCase();
  if (
    containsAny(
      text,
      'this phone number cannot be used for verification',
      "this phone number can't be used for verification",
      'this phone number is not available for verification',
      'this phone number has been used too many times',
      'this phone number was used too many times',
      'this phone number is invalid',
      'this number cannot be used for verification',
      "this number can't be used for verification",
      'this number is not available for verification',
      'this number has been used too many times',
      'this number was used too many times',
      'this number is invalid',
      "couldn't use this phone number",
      "couldn't use this number",
      'invalid phone number',
      'enter a valid phone number',
      'please enter a valid phone number',
      'enter a different phone number',
      'enter another phone number',
      'try a different phone number',
      'use a different phone number',
      'try another phone number',
      "doesn't match",
      'does not match',
      'wrong phone number',
      '此电话号码无法用于验证',
      '此电话号码不能用于验证',
      '此电话号码不适用于验证',
      '此电话号码已被使用过多次',
      '此电话号码使用次数过多',
      '此号码用于验证的次数过多',
      '此号码的使用次数过多',
      '电话号码无效',
      '电话号码不匹配',
      '号码不匹配',
      '请输入有效的电话号码',
      '请使用其他电话号码',
      '请换个电话号码',
      '尝试其他电话号码',
      'この電話番号は確認に使用できません',
      'この電話番号は確認に何度も使用されています',
      '有効な電話番号を入力してください',
      '別の電話番号をお試しください',
      '別の電話番号を使用',
    )
  ) {
    return googlePhoneProbeText(probe);
  }
  return '';
}

export function googlePhoneCodePageError(probe: GoogleLoginPageProbe): string {
  const text = googlePhoneProbeText(probe).toLowerCase();
  if (
    containsAny(
      text,
      'wrong code',
      'incorrect code',
      'invalid code',
      "code doesn't match",
      '验证码错误',
      '验证码不正确',
      '验证码无效',
    )
  ) {
    return googlePhoneProbeText(probe);
  }
  return '';
}

export { clickGoogleChallengeAlternateOption };
