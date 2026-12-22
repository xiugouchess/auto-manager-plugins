import type { NodeOutcome } from '@am/sdk';
import {
  ACCOUNT_STATUS,
  browserClick,
  browserFillFirst,
  browserQueryElements,
  runtimeNow,
  type ControlNode,
} from '@am/compat';
import {
  ACCOUNT_FIELD_APPEAL_SUBMITTED_AT,
  ACCOUNT_FIELD_CONTACT_EMAIL,
  ACCOUNT_FIELD_RISK_STATUS,
  ACCOUNT_RISK_STATUS_BANNED,
  MODULE_SETTING_APPEAL_CONTACT_DOMAIN,
  SIGNAL_COMPLETE_REQUIRED,
} from '../contract.ts';
import {
  appendLog,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  formatTimestampYMDHM,
  getAccountBinding,
  GOOGLE_ERROR_CODE,
  googleErrorWithCode,
  googleFailedOutcome,
  googleModuleString,
  googleTransientAccount,
  requireAccountBinding,
  saveGoogleAccount,
  setGoogleAccountStatus,
  setGooglePluginFields,
  stateValue,
  STATE_APPEAL_CONTACT_DOMAIN,
  STATE_PHONE_CODE_URL,
  STATE_PHONE_NUMBER,
  STATE_RECOVERY_EMAIL,
  STATE_TWO_FACTOR_SECRET,
  STATE_VERIFIED_PASSWORD,
  STATE_VERIFIED_RECOVERY_EMAIL,
  STATE_VERIFIED_TWO_FACTOR_SECRET,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { waitAndClickGooglePrimaryOrFallback } from './account_chooser.ts';
import {
  clickGoogleChallengeAlternateOption,
  waitGoogleLoginURLChange,
  waitGoogleSelectorMounted,
} from './login_challenge_actions.ts';
import {
  containsAny,
  googleLoginURLPath,
  waitGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import { BROWSER_TRANSITION_PENDING, BROWSER_TRANSITION_REACHED, runBrowserTransition } from './transition.ts';

const GOOGLE_DISABLED_APPEAL_REASON = "I'm not sure what happened.";

const DISABLED_STAGE = {
  EXPLANATION: 'explanation',
  REVIEW_CONSENT: 'reviewconsent',
  ADDITIONAL_INFO: 'additionalinformation',
  CONTACT_ADDRESS: 'contactaddress',
  CONFIRMATION: 'confirmation',
  UNKNOWN: 'unknown',
} as const;

const DISABLED_PRIMARY_BUTTON_SELECTORS = [
  '#ahdSpeedBumpNext button',
  'div[jsname="Njthtb"] button',
  'div[jsname="k77Iif"] button',
  'button[type="submit"]',
];

const DISABLED_REASON_INPUT_SELECTORS = ['textarea', 'textarea[aria-label]', '[role="textbox"]'];
const DISABLED_CONTACT_EMAIL_SELECTORS = [
  'input[type="email"]',
  'input[autocomplete="email"]',
  'input[name*="email" i]',
  'main input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])',
  'input[type="text"]',
];

export function googleAppealContactDomain(task: RuntimeTask): string {
  return googleModuleString(taskModuleConfig(task), MODULE_SETTING_APPEAL_CONTACT_DOMAIN)
    .toLowerCase()
    .replace(/^@+/, '');
}

export function resolveGoogleAppealContactDomain(task: RuntimeTask): string {
  const fromTask = googleAppealContactDomain(task);
  if (fromTask) return fromTask;
  return stateValue(STATE_APPEAL_CONTACT_DOMAIN).toLowerCase().replace(/^@+/, '');
}

export function buildGoogleAppealContactEmail(accountEmail: string, domain: string): string {
  const email = String(accountEmail ?? '').trim().toLowerCase();
  const cleanDomain = String(domain ?? '').trim().toLowerCase().replace(/^@+/, '');
  if (!cleanDomain) throw new Error('未配置申诉联系邮箱域名');
  const at = email.indexOf('@');
  if (at <= 0) {
    throw new Error(`Google 账号邮箱格式无效，无法生成申诉联系邮箱: ${accountEmail}`);
  }
  const localPart = email.slice(0, at).trim();
  if (!localPart) {
    throw new Error(`Google 账号邮箱前缀为空，无法生成申诉联系邮箱: ${accountEmail}`);
  }
  const contactEmail = `g_${localPart}@${cleanDomain}`;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    throw new Error(`生成的申诉联系邮箱无效: ${contactEmail}`);
  }
  return contactEmail;
}

export function classifyGoogleDisabledAppealStage(probe: GoogleLoginPageProbe): string {
  const path = googleLoginURLPath(probe.url);
  if (containsAny(path, '/signin/speedbump/disabled/confirmation')) return DISABLED_STAGE.CONFIRMATION;
  if (containsAny(path, '/signin/speedbump/disabled/contactaddress')) return DISABLED_STAGE.CONTACT_ADDRESS;
  if (containsAny(path, '/signin/speedbump/disabled/additionalinformation')) return DISABLED_STAGE.ADDITIONAL_INFO;
  if (containsAny(path, '/signin/speedbump/disabled/reviewconsent')) return DISABLED_STAGE.REVIEW_CONSENT;
  if (containsAny(path, '/signin/speedbump/disabled/explanation')) return DISABLED_STAGE.EXPLANATION;

  const pageText = `${probe.title}\n${probe.text}`.toLowerCase().replace(/\u2019/g, "'");
  if (containsAny(pageText, 'your appeal was submitted', '您的申诉已提交')) return DISABLED_STAGE.CONFIRMATION;
  if (containsAny(pageText, 'provide a contact email', 'enter contact email', '请提供联系电子邮件地址', '请输入联系电子邮件地址')) {
    return DISABLED_STAGE.CONTACT_ADDRESS;
  }
  if (containsAny(pageText, 'tell us why your account should be restored', 'enter appeal reason', '请说明我们为何应恢复您的账号', '输入申诉原因')) {
    return DISABLED_STAGE.ADDITIONAL_INFO;
  }
  if (containsAny(pageText, 'request a review of your account', '提交账号审核请求')) return DISABLED_STAGE.REVIEW_CONSENT;
  if (containsAny(pageText, 'your account has been disabled', 'account has been disabled', '账号已被停用', '帐号已被停用', '账号已停用')) {
    return DISABLED_STAGE.EXPLANATION;
  }
  return DISABLED_STAGE.UNKNOWN;
}

function isGoogleDisabledDownloadButtonText(text: string): boolean {
  const lower = String(text ?? '').trim().toLowerCase();
  if (!lower) return false;
  return containsAny(
    lower,
    'download your data',
    'download data',
    '下载您的数据',
    '下载数据',
    'データをダウンロード',
    '데이터 다운로드',
    'ดาวน์โหลดข้อมูล',
    'tải xuống dữ liệu',
  );
}

function isGoogleDisabledStartAppealButtonText(text: string): boolean {
  const lower = String(text ?? '').trim().toLowerCase();
  if (!lower) return false;
  return containsAny(lower, 'start appeal', 'submit an appeal', '发起申诉', '開始申訴', '異議申し立て', '이의 제기', 'ยื่นอุทธรณ์');
}

function waitGoogleDisabledReviewConsentReady(node: ControlNode): void {
  runBrowserTransition(
    { timeoutMs: 15_000, pollIntervalMs: 250 },
    null,
    () => {
      try {
        const prog = browserQueryElements(
          { selector: '[role="progressbar"]:not([aria-hidden="true"])', visibleOnly: true, enabledOnly: false, max: 1 },
          node,
        );
        if (prog.length > 0) return false;
      } catch {
        // ignore
      }
      const selectors = [...DISABLED_PRIMARY_BUTTON_SELECTORS, 'main button'];
      const els = browserQueryElements({ selectors, visibleOnly: true, enabledOnly: true, max: 15 }, node);
      let hasReady = false;
      for (const el of els) {
        const text = String(el.text ?? '').trim();
        if (isGoogleDisabledDownloadButtonText(text) || isGoogleDisabledStartAppealButtonText(text)) {
          return false;
        }
        if (text) hasReady = true;
      }
      return hasReady;
    },
    (ready) => (ready ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
}

function clickGoogleDisabledPrimaryAction(
  node: ControlNode,
  fallbackPattern: string,
  actionLabel: string,
): void {
  for (const selector of DISABLED_PRIMARY_BUTTON_SELECTORS) {
    try {
      const els = browserQueryElements({ selector, visibleOnly: true, enabledOnly: true, max: 5 }, node);
      for (const el of els) {
        if (isGoogleDisabledDownloadButtonText(String(el.text ?? ''))) continue;
        try {
          browserClick(
            {
              selector,
              text: els.length > 1 && String(el.text ?? '').trim() ? String(el.text).trim() : undefined,
              method: 'dom',
            },
            node,
          );
          return;
        } catch {
          // continue
        }
      }
    } catch {
      // continue
    }
  }
  try {
    const mainEls = browserQueryElements({ selector: 'main button', visibleOnly: true, enabledOnly: true, max: 10 }, node);
    for (const el of mainEls) {
      const text = String(el.text ?? '').trim();
      if (!text || isGoogleDisabledDownloadButtonText(text)) continue;
      try {
        browserClick(
          {
            selector: 'main button',
            text: mainEls.length > 1 ? text : undefined,
            method: 'dom',
          },
          node,
        );
        return;
      } catch {
        // continue
      }
    }
  } catch {
    // fallback below
  }
  const clicked = waitAndClickGooglePrimaryOrFallback(
    node,
    DISABLED_PRIMARY_BUTTON_SELECTORS,
    'button, [role="button"]',
    fallbackPattern,
  );
  if (!clicked) {
    throw new Error(`未找到 ${actionLabel}`);
  }
}

function saveGoogleDisabledAppealResult(
  task: RuntimeTask,
  contactEmail: string,
  submittedNow: boolean,
): { contactEmail: string; submittedAt: string } {
  let binding = requireAccountBinding();
  if (googleTransientAccount()) {
    saveGoogleAccount(task, {
      email: binding.account.email,
      password: firstNonEmptyString(stateValue(STATE_VERIFIED_PASSWORD), binding.account.password),
      recoveryEmail: firstNonEmptyString(stateValue(STATE_VERIFIED_RECOVERY_EMAIL), stateValue(STATE_RECOVERY_EMAIL)),
      twoFactorSecret: firstNonEmptyString(stateValue(STATE_VERIFIED_TWO_FACTOR_SECRET), stateValue(STATE_TWO_FACTOR_SECRET)),
      phoneNumber: stateValue(STATE_PHONE_NUMBER),
      phoneCodeUrl: stateValue(STATE_PHONE_CODE_URL),
      status: ACCOUNT_STATUS.INVALID,
    });
    binding = getAccountBinding()!;
  }
  setGoogleAccountStatus(ACCOUNT_STATUS.INVALID);

  const prevContact = String(binding.account.pluginData?.google?.[ACCOUNT_FIELD_CONTACT_EMAIL] ?? '').trim();
  const prevSubmittedAt = String(binding.account.pluginData?.google?.[ACCOUNT_FIELD_APPEAL_SUBMITTED_AT] ?? '').trim();

  let finalContact = contactEmail.trim();
  if (!submittedNow && prevContact) finalContact = prevContact;
  let finalSubmittedAt = formatTimestampYMDHM(runtimeNow().unixMs);
  if (!submittedNow && prevSubmittedAt) finalSubmittedAt = prevSubmittedAt;

  const fields: Record<string, string> = {
    [ACCOUNT_FIELD_RISK_STATUS]: ACCOUNT_RISK_STATUS_BANNED,
    [ACCOUNT_FIELD_APPEAL_SUBMITTED_AT]: finalSubmittedAt,
  };
  if (finalContact) fields[ACCOUNT_FIELD_CONTACT_EMAIL] = finalContact;
  setGooglePluginFields(fields, true);
  return { contactEmail: finalContact, submittedAt: finalSubmittedAt };
}

export function handleGoogleDisabledAppeal(
  task: RuntimeTask,
  node: ControlNode,
  initialProbe: GoogleLoginPageProbe,
): NodeOutcome {
  const domain = resolveGoogleAppealContactDomain(task);
  if (!domain) {
    return googleFailedOutcome(
      googleErrorWithCode(GOOGLE_ERROR_CODE.ACCOUNT_BANNED, 'Google 账号已被封禁'),
    );
  }
  const binding = requireAccountBinding();
  const contactEmail = buildGoogleAppealContactEmail(binding.account.email, domain);

  let probe = initialProbe;
  let submittedNow = false;
  for (let step = 0; step < 10; step++) {
    const stage = classifyGoogleDisabledAppealStage(probe);
    const previousURL = probe.url.trim();
    switch (stage) {
      case DISABLED_STAGE.EXPLANATION:
        appendLog('info', '检测到 Google 账号已停用，正在发起封禁申诉。');
        try {
          clickGoogleDisabledPrimaryAction(
            node,
            '(?i)(start appeal|submit an appeal|发起申诉|提交申诉|開始申訴|異議申し立て|이의 제기|ยื่นอุทธรณ์)',
            'Google 停用页发起申诉按钮',
          );
        } catch (err) {
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.ACCOUNT_BANNED,
              `Google 账号已停用，但点击发起申诉失败: ${errorMessage(err)}`,
              err,
            ),
          );
        }
        break;
      case DISABLED_STAGE.REVIEW_CONSENT:
        appendLog('info', '进入封禁申诉第 1 步（同意账号审查），正在点击下一步。');
        try {
          waitGoogleDisabledReviewConsentReady(node);
        } catch {
          // ignore readiness wait failure
        }
        try {
          clickGoogleDisabledPrimaryAction(
            node,
            '(?i)^\\s*(next|continue|下一步|继续|次へ|ถัดไป|ดำเนินการต่อ|tiếp theo|다음)\\s*$',
            'Google 封禁申诉第 1 步下一步按钮',
          );
        } catch (err) {
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.ACCOUNT_BANNED,
              `Google 封禁申诉第 1 步失败: ${errorMessage(err)}`,
              err,
            ),
          );
        }
        break;
      case DISABLED_STAGE.ADDITIONAL_INFO:
        appendLog('info', '进入封禁申诉第 2 步，正在填写申诉原因并继续。');
        try {
          waitGoogleSelectorMounted(node, 'textarea');
        } catch {
          // ignore
        }
        try {
          browserFillFirst(DISABLED_REASON_INPUT_SELECTORS, GOOGLE_DISABLED_APPEAL_REASON, node);
        } catch (err) {
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.ACCOUNT_BANNED,
              `填写 Google 封禁申诉原因失败: ${errorMessage(err)}`,
              err,
            ),
          );
        }
        try {
          clickGoogleDisabledPrimaryAction(
            node,
            '(?i)^\\s*(next|continue|下一步|继续|次へ|ถัดไป|ดำเนินการต่อ|tiếp theo|다음)\\s*$',
            'Google 封禁申诉第 2 步下一步按钮',
          );
        } catch (err) {
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.ACCOUNT_BANNED,
              `Google 封禁申诉第 2 步提交失败: ${errorMessage(err)}`,
              err,
            ),
          );
        }
        break;
      case DISABLED_STAGE.CONTACT_ADDRESS:
        appendLog('info', `进入封禁申诉第 3 步，正在填写联系邮箱 ${contactEmail} 并提交申诉。`);
        try {
          waitGoogleSelectorMounted(node, 'input[type="email"], main input:not([type="hidden"])');
        } catch {
          // ignore
        }
        try {
          browserFillFirst(DISABLED_CONTACT_EMAIL_SELECTORS, contactEmail, node);
        } catch (err) {
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.ACCOUNT_BANNED,
              `填写 Google 封禁申诉联系邮箱失败: ${errorMessage(err)}`,
              err,
            ),
          );
        }
        try {
          clickGoogleDisabledPrimaryAction(
            node,
            '(?i)(submit appeal|提交申诉|提交|submit|送信|ส่ง)',
            'Google 封禁申诉提交按钮',
          );
        } catch (err) {
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.ACCOUNT_BANNED,
              `点击 Google 封禁申诉提交按钮失败: ${errorMessage(err)}`,
              err,
            ),
          );
        }
        submittedNow = true;
        break;
      case DISABLED_STAGE.CONFIRMATION: {
        try {
          const saved = saveGoogleDisabledAppealResult(task, contactEmail, submittedNow);
          const msg = submittedNow
            ? `Google 账号已停用，已提交申诉（联系邮箱: ${saved.contactEmail}，申诉时间: ${saved.submittedAt}）`
            : `Google 账号已停用且已存在申诉记录（联系邮箱: ${saved.contactEmail}，申诉时间: ${saved.submittedAt}）`;
          appendLog('warn', `${msg}。`);
          return {
            status: 'complete',
            resultCode: 'exception',
            resultMessage: msg,
            signal: SIGNAL_COMPLETE_REQUIRED,
          };
        } catch (err) {
          return failedOutcome(err);
        }
      }
      default:
        return googleFailedOutcome(
          googleErrorWithCode(
            GOOGLE_ERROR_CODE.ACCOUNT_BANNED,
            `Google 账号停用申诉出现无法识别的页面: ${probe.url}`,
          ),
        );
    }

    try {
      waitGoogleLoginURLChange(node, previousURL);
    } catch (err) {
      return googleFailedOutcome(
        googleErrorWithCode(
          GOOGLE_ERROR_CODE.ACCOUNT_BANNED,
          `Google 封禁申诉步骤(${stage})跳转超时: ${errorMessage(err)}`,
          err,
        ),
      );
    }
    try {
      probe = waitGoogleLoginPage(node).probe;
    } catch (err) {
      return googleFailedOutcome(
        googleErrorWithCode(
          GOOGLE_ERROR_CODE.ACCOUNT_BANNED,
          `Google 封禁申诉等待下一页失败: ${errorMessage(err)}`,
          err,
        ),
      );
    }
  }
  return googleFailedOutcome(
    googleErrorWithCode(GOOGLE_ERROR_CODE.ACCOUNT_BANNED, `Google 封禁申诉步骤超过上限: ${probe.url}`),
  );
}

export { clickGoogleChallengeAlternateOption };
