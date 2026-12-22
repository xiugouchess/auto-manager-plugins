import type { NodeOutcome } from '@am/sdk';
import { findUMGCAccount } from '@am/compat';
import {
  ACCOUNT_FIELD_APPLY_STATUS,
  ACCOUNT_FIELD_FORWARDED_AT_UNIX_MILLI,
  SIGNAL_PORTAL_NEEDS_SIGN_IN,
  SIGNAL_PORTAL_READY,
  UMGC_APPLY_FORWARDED,
  UMGC_APPLY_MAILBOX_UNAVAILABLE,
} from '../contract.ts';
import {
  BROWSER_TRANSITION_TIMEOUT_MS,
  type ExecuteNodeRequest,
  failedOutcome,
  loadSetForwardingState,
  PORTAL_REDIRECT_TIMEOUT_MS,
  proxyBindingURL,
  runBrowserTransition,
  runtimeAccount,
  runtimeLog,
  runtimeNow,
  RuntimeResourceStore,
  saveAccountPluginData,
  saveSetForwardingState,
  signalOutcome,
  successOutcome,
  UMGCBrowserRuntime,
} from '../runtime.ts';
import {
  prepareStudentAccountBrowser,
  waitForPortalPageWithin,
} from './portal.ts';

const UMGC_OUTLOOK_MAIL_URL = 'https://outlook.office.com/mail/';
const UMGC_OUTLOOK_SETTINGS_BUTTON_SELECTOR = '#owaSettingsBtn_container';
const UMGC_OUTLOOK_SETTINGS_PANEL_SELECTOR = 'div.ms-Dialog-main';
const UMGC_OUTLOOK_FORWARDING_TAB_SELECTOR = 'button[role="tab"][value="forwarding"]';
const UMGC_OUTLOOK_FORWARDING_TAB_SELECTED_SELECTOR =
  'button[role="tab"][value="forwarding"][aria-selected="true"]';
const UMGC_OUTLOOK_DIALOG_SELECTOR = '[role="alertdialog"]';
const UMGC_OUTLOOK_DIALOG_BUTTON_SELECTOR = '[role="alertdialog"] button';
const UMGC_OUTLOOK_PRIVACY_DIALOG_TEXT = 'privacy matters';
const UMGC_OUTLOOK_PRIVACY_CONTINUE_BTN = '(?i)^\\s*continue\\s*$';
const UMGC_OUTLOOK_UNSAVED_DIALOG_TEXT = 'made changes';
const UMGC_OUTLOOK_UNSAVED_DISCARD_BTN = '(?i)^\\s*discard\\s*$';
const UMGC_OUTLOOK_FORWARDING_GROUP_SELECTOR = '[role="group"][aria-label="Forwarding"]';
const UMGC_OUTLOOK_FORWARDING_SWITCH_SELECTOR =
  `${UMGC_OUTLOOK_FORWARDING_GROUP_SELECTOR} input[role="switch"]`;
const UMGC_OUTLOOK_FORWARDING_EMAIL_SELECTOR =
  `${UMGC_OUTLOOK_FORWARDING_GROUP_SELECTOR} input[type="text"][placeholder="Enter an email address"]`;
const UMGC_OUTLOOK_KEEP_COPY_CHECKBOX_SELECTOR =
  `${UMGC_OUTLOOK_FORWARDING_GROUP_SELECTOR} input[type="checkbox"]:not([role="switch"])`;
const UMGC_OUTLOOK_KEEP_COPY_LABEL_SELECTOR = `${UMGC_OUTLOOK_FORWARDING_GROUP_SELECTOR} label`;
const UMGC_OUTLOOK_KEEP_COPY_LABEL_PATTERN = '(?i)keep a copy of forwarded messages';
const UMGC_OUTLOOK_FORWARDING_VALIDATION_SELECTOR =
  `${UMGC_OUTLOOK_FORWARDING_GROUP_SELECTOR} [id$="__validationMessage"]`;
const UMGC_OUTLOOK_SAVE_BUTTON_SELECTOR = 'button';
const UMGC_OUTLOOK_SAVE_BUTTON_PATTERN = '(?i)^\\s*save\\s*$';

const ERR_OUTLOOK_MAILBOX_UNAVAILABLE =
  'UMGC 学生账号未开通邮箱：Outlook 网页版显示 Something went wrong，账号状态已记为未开通邮箱';
const SIMPLE_EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function forwardingTargetFromRecord(applyEmail: string): string {
  const trimmed = String(applyEmail ?? '').trim();
  if (trimmed === '') {
    throw new Error('UMGC 学生账号记录上没有申请邮箱，无法确定转发目标');
  }
  if (!SIMPLE_EMAIL_PATTERN.test(trimmed)) {
    throw new Error(`UMGC 学生账号的申请邮箱不是合法地址: ${trimmed}`);
  }
  return trimmed;
}

export function outlookDialogButton(text: string): { label: string; pattern: string } {
  const lower = String(text ?? '').toLowerCase();
  if (lower.includes(UMGC_OUTLOOK_PRIVACY_DIALOG_TEXT)) {
    return { label: 'Continue', pattern: UMGC_OUTLOOK_PRIVACY_CONTINUE_BTN };
  }
  if (lower.includes(UMGC_OUTLOOK_UNSAVED_DIALOG_TEXT)) {
    return { label: 'Discard', pattern: UMGC_OUTLOOK_UNSAVED_DISCARD_BTN };
  }
  const firstLine = String(text ?? '').trim().split('\n')[0].trim();
  throw new Error(`UMGC Outlook 弹出了无法识别的对话框: ${firstLine}`);
}

function dismissOutlookDialog(rt: UMGCBrowserRuntime): void {
  const text = rt.visibleTextRaw(UMGC_OUTLOOK_DIALOG_SELECTOR, 1);
  if (text === '') return;
  const { label, pattern } = outlookDialogButton(text);
  runtimeLog('info', `UMGC Outlook 弹出对话框，点击 ${label}。`);
  const tr = runBrowserTransition<boolean>(
    {},
    () => rt.clickByTextNative(UMGC_OUTLOOK_DIALOG_BUTTON_SELECTOR, pattern, `Outlook 对话框 ${label}`),
    () => rt.hasVisibleElement(UMGC_OUTLOOK_DIALOG_SELECTOR),
    (stillVisible) => (stillVisible ? 'retry_action' : 'reached'),
  );
  if (!tr.matched) {
    const firstLine = text.trim().split('\n')[0].trim();
    throw new Error(`UMGC Outlook 对话框一直没有关闭: ${firstLine}`);
  }
}

function clickUntilVisible(
  rt: UMGCBrowserRuntime,
  targetSelector: string,
  targetPattern: string,
  targetLabel: string,
  holdSelector: string,
  expectSelector: string,
  expectLabel: string,
  timeoutMs: number,
): void {
  let lastClickErr: unknown = null;
  const click = () => {
    dismissOutlookDialog(rt);
    if (holdSelector !== '' && rt.hasVisibleElement(holdSelector)) {
      return;
    }
    try {
      if (targetPattern !== '') {
        rt.clickByTextNative(targetSelector, targetPattern, targetLabel);
      } else {
        rt.clickNative(targetSelector, targetLabel);
      }
      lastClickErr = null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('not clickable, covered by')) {
        lastClickErr = err;
        return;
      }
      throw err;
    }
  };
  const tr = runBrowserTransition<boolean>(
    { timeoutMs },
    click,
    () => rt.hasVisibleElement(expectSelector),
    (appeared) => (appeared ? 'reached' : 'retry_action'),
  );
  if (!tr.matched) {
    if (lastClickErr) {
      throw new Error(
        `点击 UMGC ${targetLabel} 之后 ${expectLabel} 一直没有出现，最后一次点击: ${lastClickErr instanceof Error ? lastClickErr.message : String(lastClickErr)}`,
      );
    }
    throw new Error(`点击 UMGC ${targetLabel} 之后 ${expectLabel} 一直没有出现`);
  }
}

export function setForwardingInitialize(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  resources.clear();
  const binding = prepareStudentAccountBrowser(req, resources, 'UMGC 设置转发');
  const foundRes = findUMGCAccount(binding.account.id);
  if (!foundRes.found) {
    throw new Error(`UMGC 学生账号不存在: ${binding.account.id}`);
  }
  const applyEmail = String(
    (foundRes.account as { applyEmail?: string; ApplyEmail?: string })?.applyEmail ??
      (foundRes.account as { ApplyEmail?: string })?.ApplyEmail ??
      '',
  );
  const forwardTo = forwardingTargetFromRecord(applyEmail);
  const proxyURL = resources.data.proxy?.enabled ? proxyBindingURL(resources.data.proxy) : '';
  saveSetForwardingState(resources, {
    accountEmail: binding.account.email,
    proxyUrl: proxyURL,
    forwardTo,
  });
  runtimeLog('info', `UMGC 设置转发账号已准备:${binding.account.email}，转发到:${forwardTo}。`);
  return successOutcome();
}

export function resolveOutlookEntry(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  rt.openURL(UMGC_OUTLOOK_MAIL_URL, 'Outlook 网页版');
  const page = waitForPortalPageWithin(rt, 'Outlook 入口', PORTAL_REDIRECT_TIMEOUT_MS, [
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
    'outlook_mailbox',
    'outlook_error',
  ]);
  runtimeLog('info', `UMGC Outlook 入口页面:${page}。`);
  if (page === 'outlook_mailbox' || page === 'outlook_error') {
    return signalOutcome(SIGNAL_PORTAL_READY);
  }
  if (page === 'signin_blocked') {
    throw new Error('UMGC 学生账号被 Entra ID 风控拦截，登录页显示 Your sign-in was blocked');
  }
  return signalOutcome(SIGNAL_PORTAL_NEEDS_SIGN_IN);
}

export function openForwardingSettings(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const page = waitForPortalPageWithin(rt, 'Outlook 收件箱', PORTAL_REDIRECT_TIMEOUT_MS, [
    'outlook_mailbox',
    'outlook_error',
  ]);
  if (page === 'outlook_error') {
    const binding = runtimeAccount(resources);
    try {
      saveAccountPluginData(binding, {
        [ACCOUNT_FIELD_APPLY_STATUS]: UMGC_APPLY_MAILBOX_UNAVAILABLE,
      });
    } catch (err) {
      return failedOutcome(
        `UMGC 学生账号未开通邮箱，但记录状态失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    runtimeLog('warn', `UMGC 学生账号未开通邮箱，已记为未开通邮箱:${binding.account.email}。`);
    throw new Error(ERR_OUTLOOK_MAILBOX_UNAVAILABLE);
  }
  rt.waitForVisibleElement(UMGC_OUTLOOK_SETTINGS_BUTTON_SELECTOR, 'Outlook 设置按钮');
  clickUntilVisible(
    rt,
    UMGC_OUTLOOK_SETTINGS_BUTTON_SELECTOR,
    '',
    'Outlook 设置按钮',
    UMGC_OUTLOOK_SETTINGS_PANEL_SELECTOR,
    UMGC_OUTLOOK_FORWARDING_TAB_SELECTOR,
    'Outlook 转发页签',
    PORTAL_REDIRECT_TIMEOUT_MS,
  );
  clickUntilVisible(
    rt,
    UMGC_OUTLOOK_FORWARDING_TAB_SELECTOR,
    '',
    'Outlook 转发页签',
    '',
    UMGC_OUTLOOK_FORWARDING_TAB_SELECTED_SELECTOR,
    'Outlook 转发页签选中态',
    BROWSER_TRANSITION_TIMEOUT_MS,
  );
  rt.waitForVisibleElement(UMGC_OUTLOOK_FORWARDING_SWITCH_SELECTOR, 'Outlook 转发开关');
  dismissOutlookDialog(rt);
  runtimeLog('info', 'UMGC 已打开 Outlook 转发设置。');
  return successOutcome();
}

export function submitForwarding(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const state = loadSetForwardingState(resources);
  const forwardTo = String(state.forwardTo ?? '').trim();
  if (forwardTo === '') {
    throw new Error('UMGC 转发目标为空');
  }
  dismissOutlookDialog(rt);

  const switchToggled = rt.ensureChecked(
    UMGC_OUTLOOK_FORWARDING_SWITCH_SELECTOR,
    'Outlook 转发开关',
    () => rt.clickNative(UMGC_OUTLOOK_FORWARDING_SWITCH_SELECTOR, 'Outlook 转发开关'),
  );
  rt.waitForVisibleElement(UMGC_OUTLOOK_FORWARDING_EMAIL_SELECTOR, 'Outlook 转发地址输入框');

  const emailSnap = rt.queryElements({ selector: UMGC_OUTLOOK_FORWARDING_EMAIL_SELECTOR, max: 1 });
  if (emailSnap.elements.length === 0) {
    throw new Error('UMGC 转发地址 不存在');
  }
  const currentEmail = String(emailSnap.elements[0].value ?? '').trim();
  const emailChanged = currentEmail.toLowerCase() !== forwardTo.toLowerCase();
  if (emailChanged) {
    rt.fill(UMGC_OUTLOOK_FORWARDING_EMAIL_SELECTOR, forwardTo, '转发地址');
  }

  const keepCopyToggled = rt.ensureChecked(
    UMGC_OUTLOOK_KEEP_COPY_CHECKBOX_SELECTOR,
    'Outlook 保留副本',
    () =>
      rt.clickByTextNative(
        UMGC_OUTLOOK_KEEP_COPY_LABEL_SELECTOR,
        UMGC_OUTLOOK_KEEP_COPY_LABEL_PATTERN,
        'Outlook 保留副本',
      ),
  );

  if (!switchToggled && !emailChanged && !keepCopyToggled) {
    runtimeLog('info', `UMGC Outlook 转发设置已是目标状态，无需保存:${state.accountEmail} → ${forwardTo}。`);
  } else {
    rt.waitForEnabledMatch(
      UMGC_OUTLOOK_SAVE_BUTTON_SELECTOR,
      UMGC_OUTLOOK_SAVE_BUTTON_PATTERN,
      'Outlook 保存按钮',
    );
    rt.clickByTextNative(
      UMGC_OUTLOOK_SAVE_BUTTON_SELECTOR,
      UMGC_OUTLOOK_SAVE_BUTTON_PATTERN,
      'Outlook 保存',
    );
    const savedTr = runBrowserTransition<boolean>(
      {},
      null,
      () => {
        const errText = rt.visibleTextRaw(UMGC_OUTLOOK_FORWARDING_VALIDATION_SELECTOR, 2);
        if (errText !== '') {
          throw new Error(`Outlook 拒收了转发地址: ${errText}`);
        }
        return (
          rt.queryElements({
            selector: UMGC_OUTLOOK_SAVE_BUTTON_SELECTOR,
            pattern: UMGC_OUTLOOK_SAVE_BUTTON_PATTERN,
            visibleOnly: true,
            max: 1,
          }).elements.length === 0
        );
      },
      (saved) => (saved ? 'reached' : 'pending'),
    );
    if (!savedTr.matched) {
      throw new Error('UMGC Outlook 转发保存按钮一直没有消失');
    }
    runtimeLog('info', `UMGC Outlook 转发已保存:${state.accountEmail} → ${forwardTo}。`);
  }

  state.forwardedAtUnixMilli = runtimeNow().unixMs;
  saveSetForwardingState(resources, state);
  return successOutcome();
}

export function persistForwarded(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const binding = runtimeAccount(resources);
  const state = loadSetForwardingState(resources);
  if (!state.forwardedAtUnixMilli || state.forwardedAtUnixMilli <= 0) {
    throw new Error('UMGC 转发尚未保存成功，不能标记为已转发');
  }
  saveAccountPluginData(binding, {
    [ACCOUNT_FIELD_APPLY_STATUS]: UMGC_APPLY_FORWARDED,
    [ACCOUNT_FIELD_FORWARDED_AT_UNIX_MILLI]: String(state.forwardedAtUnixMilli),
  });
  runtimeLog('info', `UMGC 学生邮箱转发已设置:${binding.account.email} → ${state.forwardTo}。`);
  return successOutcome();
}
