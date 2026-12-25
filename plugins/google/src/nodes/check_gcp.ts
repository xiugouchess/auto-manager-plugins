import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserAddonsList,
  browserAddonsSetEnabled,
  browserClick,
  browserClickAndFollow,
  browserGetNetworkState,
  browserGetState,
  browserQueryElements,
  runtimeNow,
  runtimeSleep,
  type BrowserElement,
  type BrowserState,
  type ControlNode,
} from '@am/compat';
import {
  ACCOUNT_ANTIGRAVITY_STATUS_CANNOT_DOWNGRADE,
  ACCOUNT_ANTIGRAVITY_STATUS_FIRST_REQUIRED,
  ACCOUNT_GCP_VERIFICATION_STATUS_UNVERIFIED,
  ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED,
  MODULE_SETTING_CHECK_GCP_ENABLED,
  MODULE_SETTING_CHECK_GCP_ENABLE_PLUGIN,
  NODE_CHECK_GCP,
} from '../contract.ts';
import {
  appendLog,
  asTask,
  clearGoogleFirstVerificationRequiredIfNeeded,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  getStateString,
  GOOGLE_ERROR_CODE,
  googleErrorWithCode,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  googleSavedGcpVerificationStatus,
  requireBrowserNode,
  setGoogleAntigravityStatus,
  setGoogleGcpVerificationStatus,
  setStateString,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { solveGoogleHumanVerification } from './human_verification.ts';
import {
  completeGoogleBirthdayInterstitial,
  dismissGoogleHomeAddress,
  dismissGooglePasskeyEnrollment,
  dismissGoogleProfilePicture,
  dismissGoogleRecoveryOptions,
  dismissGoogleSelfiePrecollection,
} from './login_challenge_actions.ts';
import {
  classifyGoogleLoginPage,
  containsAny,
  GOOGLE_LOGIN_PAGE,
  googleLoginPageLabel,
  googleLoginURLPath,
  googlePhoneTerminalError,
  isGoogleAccountsHost,
  isGoogleCloudConsoleHost,
  isGoogleGCPVerificationCompleteWithState,
  isGoogleQRCodeChallengePage,
  isGoogleUplevelingSelectionPage,
  probeGoogleLoginPageWithNavRetry,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import { probeGoogleCurrentProxyHealth } from './maintenance.ts';
import {
  getGoogleBrowserState,
  googleNavigationErrorFromState,
  openGoogleURLWithNetworkProtocolRetry,
  recoverGoogleNavigationError,
} from './navigation_error.ts';
import {
  canRotateGoogleProxy,
  isGoogleProxySwitchableError,
  switchGoogleLoginProxy,
} from './open_login_page.ts';
import { verifyGoogleLoginNewPhone, verifyGoogleOriginalOrBoundPhone } from './phone_verification.ts';

const GOOGLE_CLOUD_CONSOLE_URL = 'https://console.cloud.google.com/?hl=en';
const GOOGLE_CLOUD_SHELL_FRAME_ORIGIN = 'https://shell.cloud.google.com';
const GOOGLE_CLOUD_SHELL_FRAME_SELECTOR = 'iframe.cloudshell-frame';

const GOOGLE_CLOUD_TOS_DIALOG_CONTAINER_SELECTOR = 'mat-dialog-container, [role="dialog"]';
const GOOGLE_CLOUD_TOS_CHECKBOX_DIALOG_SELECTOR = 'mat-dialog-container mat-checkbox input[type="checkbox"]';
const GOOGLE_CLOUD_TOS_CHECKBOX_FALLBACK = 'mat-checkbox input[type="checkbox"]';
const GOOGLE_CLOUD_TOS_BUTTON_SELECTOR = 'mat-dialog-container button, [role="dialog"] button, button';
const GOOGLE_CLOUD_TOS_AGREE_PATTERN = '(?i)^\\s*(agree and continue|同意并继续)\\s*$';
const GOOGLE_CLOUD_SHELL_ACTIVATE_SELECTOR = 'button[aria-label*="Cloud Shell" i]';
const GOOGLE_CLOUD_SHELL_ACTIVATE_FALLBACK = 'button[mattooltip*="Cloud Shell" i]';

const GOOGLE_CLOUD_SHELL_DIALOG_BUTTON_SELECTOR = 'mat-dialog-container button, [role="dialog"] button';
const GOOGLE_CLOUD_SHELL_CONTINUE_PATTERN = '(?i)^\\s*continue\\s*$';
const GOOGLE_CLOUD_SHELL_START_PATTERN = '(?i)^\\s*(start cloud shell|启动\\s*cloud\\s*shell)\\s*$';
const GOOGLE_CLOUD_SHELL_VERIFY_PATTERN = '(?i)^\\s*verify\\s*$';
const GOOGLE_CLOUD_SHELL_TERMINAL_SELECTOR = 'xterm-terminal-tab, .xterm-screen';
const GOOGLE_CLOUD_SHELL_VERIFY_CONTENT = '.verify-content';

const GOOGLE_UPLEVELING_PHONE_OPTION_SELECTOR = 'div[role="link"][data-step-type="1"]';
const GOOGLE_UPLEVELING_PHONE_TEXT_SELECTOR = '[role="link"], button';
const GOOGLE_UPLEVELING_PHONE_TEXT_PATTERN = '(?i)verify your phone number';

const GOOGLE_GCP_QR_HELPER_EXTENSION_ID = 'google-qr-sms-helper@nimbo.local';
const STATE_GCP_QR_HELPER_INITIALLY_ENABLED = 'google_gcp_qr_helper_initially_enabled';

const GOOGLE_CLOUD_CONSOLE_WAIT_TIMEOUT_MS = 45_000;
const GOOGLE_CLOUD_CONSOLE_MAX_WAIT_TIMEOUT_MS = 90_000;
const GOOGLE_CLOUD_TOS_SETTLE_WAIT_MS = 4_000;
const GOOGLE_CLOUD_GETTING_STARTED_TOS_WAIT_MS = 12_000;
const GOOGLE_CLOUD_TOS_ENABLE_TIMEOUT_MS = 5_000;
const GOOGLE_CLOUD_TOS_CLOSE_TIMEOUT_MS = 15_000;
const GOOGLE_CLOUD_TOS_POLL_INTERVAL_MS = 300;
const GOOGLE_CLOUD_SHELL_WAIT_TIMEOUT_MS = 60_000;
const GOOGLE_CLOUD_SHELL_MAX_WAIT_TIMEOUT_MS = 120_000;
const GOOGLE_CLOUD_SHELL_NO_VERIFY_WAIT_MS = 8_000;
const GOOGLE_CLOUD_SHELL_POLL_INTERVAL_MS = 2_000;
const GOOGLE_CLOUD_LOADING_LOG_INTERVAL_MS = 15_000;
const GOOGLE_CLOUD_PROXY_PROBE_INTERVAL_MS = 30_000;
const GOOGLE_GCP_VERIFY_SETTLE_TIMEOUT_MS = 20_000;
const GOOGLE_GCP_QR_HELPER_ENABLE_WAIT_MS = 1_000;

const GOOGLE_CLOUD_TOS_CHECKBOX_SELECTORS = [
  GOOGLE_CLOUD_TOS_CHECKBOX_DIALOG_SELECTOR,
  '[role="dialog"] mat-checkbox input[type="checkbox"]',
  'mat-dialog-container input[type="checkbox"]',
  '[role="dialog"] input[type="checkbox"]',
  GOOGLE_CLOUD_TOS_CHECKBOX_FALLBACK,
  'input[type="checkbox"]',
];

const GOOGLE_CLOUD_TOS_CHECKBOX_LABEL_SELECTORS = [
  'mat-dialog-container mat-checkbox label',
  '[role="dialog"] mat-checkbox label',
  'mat-dialog-container mat-checkbox',
  '[role="dialog"] mat-checkbox',
];

class GoogleQRCodeChallengeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleQRCodeChallengeError';
  }
}

class GoogleCloudShellStallTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleCloudShellStallTimeoutError';
  }
}

function googleGCPVerifyFailureAntigravityStatus(task: RuntimeTask, err: unknown): string {
  if (
    googleModuleBool(taskModuleConfig(task), MODULE_SETTING_CHECK_GCP_ENABLE_PLUGIN) &&
    err instanceof GoogleQRCodeChallengeError
  ) {
    return ACCOUNT_ANTIGRAVITY_STATUS_CANNOT_DOWNGRADE;
  }
  return ACCOUNT_ANTIGRAVITY_STATUS_FIRST_REQUIRED;
}

function queryElementsSafe(
  node: ControlNode,
  query: Record<string, unknown>,
): BrowserElement[] {
  try {
    return browserQueryElements(query, node);
  } catch {
    return [];
  }
}

function hasSelector(elements: BrowserElement[], selector: string): boolean {
  return elements.some((el) => el.selector === selector);
}

function firstPresentSelector(elements: BrowserElement[], ...selectors: string[]): string {
  for (const selector of selectors) {
    if (hasSelector(elements, selector)) return selector;
  }
  return '';
}

function hasElementMatchingText(
  elements: BrowserElement[],
  selector: string,
  wantLower: string,
): boolean {
  const target = wantLower.trim().toLowerCase();
  for (const el of elements) {
    if (selector && el.selector !== selector) continue;
    if (String(el.text ?? '').trim().toLowerCase() === target) {
      return true;
    }
  }
  return false;
}

function ensureGoogleGCPQRHelperEnabled(node: ControlNode): void {
  let addons: Array<{ id?: string; enabled?: boolean }>;
  try {
    addons = browserAddonsList(['extension'], false, node) as Array<{ id?: string; enabled?: boolean }>;
  } catch (err) {
    throw new Error(`查询浏览器扩展状态失败: ${errorMessage(err)}`);
  }
  let alreadyEnabled = false;
  for (const addon of addons) {
    if (String(addon.id ?? '').trim().toLowerCase() === GOOGLE_GCP_QR_HELPER_EXTENSION_ID.toLowerCase()) {
      alreadyEnabled = Boolean(addon.enabled);
      break;
    }
  }
  const recorded = getStateString(STATE_GCP_QR_HELPER_INITIALLY_ENABLED).trim();
  if (!recorded) {
    setStateString(STATE_GCP_QR_HELPER_INITIALLY_ENABLED, alreadyEnabled ? 'true' : 'false');
  }
  if (alreadyEnabled) {
    appendLog('info', `Google Cloud 验证插件已处于开启状态，无需重复开启: ${GOOGLE_GCP_QR_HELPER_EXTENSION_ID}。`);
    return;
  }
  let updated: Record<string, unknown>;
  try {
    updated = browserAddonsSetEnabled(GOOGLE_GCP_QR_HELPER_EXTENSION_ID, true, node);
  } catch (err) {
    throw new Error(`开启 Google Cloud 验证插件失败 (${GOOGLE_GCP_QR_HELPER_EXTENSION_ID}): ${errorMessage(err)}`);
  }
  if (!updated.enabled) {
    throw new Error(`开启 Google Cloud 验证插件后仍未启用 (${GOOGLE_GCP_QR_HELPER_EXTENSION_ID})`);
  }
  appendLog('info', `已开启 Google Cloud 验证插件: ${GOOGLE_GCP_QR_HELPER_EXTENSION_ID}，等待插件生效。`);
  if (GOOGLE_GCP_QR_HELPER_ENABLE_WAIT_MS > 0) {
    runtimeSleep(GOOGLE_GCP_QR_HELPER_ENABLE_WAIT_MS);
  }
}

function restoreGoogleGCPQRHelperAfterVerify(node: ControlNode, passed: boolean): void {
  const stagePrefix = passed ? 'GCP 验证通过' : 'GCP 验证结束';
  const initialState = getStateString(STATE_GCP_QR_HELPER_INITIALLY_ENABLED).trim();
  if (!initialState) return;
  if (initialState === 'true') {
    setStateString(STATE_GCP_QR_HELPER_INITIALLY_ENABLED, '');
    appendLog('info', `${stagePrefix}，保留插件原开启状态: ${GOOGLE_GCP_QR_HELPER_EXTENSION_ID}。`);
    return;
  }
  let updated: Record<string, unknown>;
  try {
    updated = browserAddonsSetEnabled(GOOGLE_GCP_QR_HELPER_EXTENSION_ID, false, node);
  } catch (err) {
    throw new Error(`${stagePrefix}后关闭插件失败 (${GOOGLE_GCP_QR_HELPER_EXTENSION_ID}): ${errorMessage(err)}`);
  }
  if (updated.enabled) {
    throw new Error(`${stagePrefix}后插件仍处于开启状态 (${GOOGLE_GCP_QR_HELPER_EXTENSION_ID})`);
  }
  setStateString(STATE_GCP_QR_HELPER_INITIALLY_ENABLED, '');
  appendLog('info', `${stagePrefix}，已关闭临时开启的插件: ${GOOGLE_GCP_QR_HELPER_EXTENSION_ID}。`);
}

function withGoogleGCPQRHelper(
  task: RuntimeTask,
  node: ControlNode,
  run: () => NodeOutcome,
): NodeOutcome {
  const usePlugin = googleModuleBool(taskModuleConfig(task), MODULE_SETTING_CHECK_GCP_ENABLE_PLUGIN);
  if (usePlugin) {
    try {
      ensureGoogleGCPQRHelperEnabled(node);
    } catch (err) {
      return failedOutcome(err);
    }
  }
  let outcome: NodeOutcome;
  try {
    outcome = run();
  } finally {
    if (usePlugin) {
      // Restore handled outside catch so we can adjust outcome on restore error
    }
  }
  if (usePlugin) {
    const passed = outcome.status === 'complete';
    const autoErrorAction = String(task.config?.runtime?.autoErrorAction ?? '').trim().toLowerCase();
    if (!passed && autoErrorAction === 'pause') {
      appendLog('info', `GCP 验证异常且任务已配置异常暂停，暂不关闭临时开启的插件: ${GOOGLE_GCP_QR_HELPER_EXTENSION_ID}。`);
    } else {
      try {
        restoreGoogleGCPQRHelperAfterVerify(node, passed);
      } catch (restoreErr) {
        if (passed) {
          return failedOutcome(restoreErr);
        }
        appendLog('warn', errorMessage(restoreErr));
      }
    }
  }
  return outcome;
}

class GoogleCloudLoadingClock {
  private readonly startedAt: number;
  private lastActivityAt: number;
  private lastLogAt = 0;
  private lastProxyProbeAt = 0;
  private readonly idleTimeoutMs: number;
  private readonly maxWaitMs: number;

  constructor(idleTimeoutMs: number, maxWaitMs: number) {
    const now = Date.now();
    this.startedAt = now;
    this.lastActivityAt = now;
    this.idleTimeoutMs = idleTimeoutMs;
    this.maxWaitMs = maxWaitMs < idleTimeoutMs ? idleTimeoutMs : maxWaitMs;
  }

  touch(now = Date.now()): void {
    this.lastActivityAt = now;
  }

  timedOut(now = Date.now()): { expired: boolean; hitMaxCeiling: boolean } {
    if (now - this.startedAt >= this.maxWaitMs) {
      return { expired: true, hitMaxCeiling: true };
    }
    if (now - this.lastActivityAt >= this.idleTimeoutMs) {
      return { expired: true, hitMaxCeiling: false };
    }
    return { expired: false, hitMaxCeiling: false };
  }

  shouldLogProgress(now: number, intervalMs: number): boolean {
    if (intervalMs <= 0 || now - this.startedAt < intervalMs) return false;
    if (this.lastLogAt > 0 && now - this.lastLogAt < intervalMs) return false;
    this.lastLogAt = now;
    return true;
  }

  shouldProbeProxy(now: number, intervalMs: number): boolean {
    if (intervalMs <= 0 || now - this.startedAt < intervalMs) return false;
    if (this.lastProxyProbeAt > 0 && now - this.lastProxyProbeAt < intervalMs) return false;
    this.lastProxyProbeAt = now;
    return true;
  }
}

function googleCloudPageLoadingReason(node: ControlNode, state: BrowserState): string {
  if (String(state.pendingUrl ?? '').trim()) return '页面跳转加载中';
  const readyState = String(state.readyState ?? '').trim().toLowerCase();
  if (readyState && readyState !== 'complete') return `readyState=${readyState}`;
  try {
    const netState = browserGetNetworkState(1000, node);
    const pending = Number(netState.pendingRequests ?? 0);
    if (Number.isFinite(pending) && pending > 0) {
      return `网络请求加载中(pending=${pending})`;
    }
  } catch {
    // ignore network state failure
  }
  return '';
}

function isGoogleCloudRootURL(rawURL: string): boolean {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    if (parsed.hostname.trim().toLowerCase() !== 'console.cloud.google.com') return false;
    const p = parsed.pathname.trim();
    return p === '' || p === '/';
  } catch {
    return false;
  }
}

function isGoogleCloudGettingStartedURL(rawURL: string): boolean {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    if (parsed.hostname.trim().toLowerCase() !== 'console.cloud.google.com') return false;
    return parsed.pathname.trim().toLowerCase().startsWith('/getting-started');
  } catch {
    return false;
  }
}

function isGoogleCloudWelcomeURL(rawURL: string): boolean {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    if (parsed.hostname.trim().toLowerCase() !== 'console.cloud.google.com') return false;
    return parsed.pathname.trim().toLowerCase().startsWith('/welcome');
  } catch {
    return false;
  }
}

function hasAgreeAndContinueButton(elements: BrowserElement[]): boolean {
  return elements.some((el) => {
    const text = String(el.text ?? '').trim().toLowerCase();
    return text === 'agree and continue' || text === '同意并继续';
  });
}

function hasGoogleCloudShellStartButton(elements: BrowserElement[]): boolean {
  return elements.some((el) => {
    const text = String(el.text ?? '').trim().toLowerCase();
    return text === 'start cloud shell' || text === '启动 cloud shell' || text === '启动cloud shell';
  });
}

function hasVisibleGoogleCloudWelcomeDialog(node: ControlNode): boolean {
  const els = queryElementsSafe(node, {
    selector: GOOGLE_CLOUD_TOS_DIALOG_CONTAINER_SELECTOR,
    visibleOnly: true,
    enabledOnly: false,
    max: 10,
  });
  return els.some((el) =>
    containsAny(
      String(el.text ?? '').trim().toLowerCase(),
      'terms of service',
      '服务条款',
      'agree and continue',
      '同意并继续',
    ),
  );
}

function hasEnabledGoogleCloudAgreeButton(node: ControlNode): boolean {
  const els = queryElementsSafe(node, {
    selector: GOOGLE_CLOUD_TOS_BUTTON_SELECTOR,
    visibleOnly: true,
    enabledOnly: true,
    max: 40,
  });
  return hasAgreeAndContinueButton(els);
}

function waitGoogleCloudAgreeButtonEnabled(node: ControlNode, timeoutMs: number): boolean {
  if (hasEnabledGoogleCloudAgreeButton(node)) return true;
  if (timeoutMs <= 0) return false;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    runtimeSleep(GOOGLE_CLOUD_TOS_POLL_INTERVAL_MS);
    if (hasEnabledGoogleCloudAgreeButton(node)) return true;
  }
  return hasEnabledGoogleCloudAgreeButton(node);
}

function waitGoogleCloudWelcomeDialogClosed(node: ControlNode): void {
  const deadline = Date.now() + GOOGLE_CLOUD_TOS_CLOSE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const buttonEls = browserQueryElements(
        {
          selector: GOOGLE_CLOUD_TOS_BUTTON_SELECTOR,
          visibleOnly: true,
          enabledOnly: false,
          max: 40,
        },
        node,
      );
      if (!hasAgreeAndContinueButton(buttonEls) && !hasVisibleGoogleCloudWelcomeDialog(node)) {
        return;
      }
    } catch {
      // ignore transient query errors
    }
    runtimeSleep(GOOGLE_CLOUD_TOS_POLL_INTERVAL_MS);
  }
  throw new Error('点击 Agree and continue 后 Google Cloud 欢迎与服务条款弹窗未关闭');
}

const WELCOME_NONE = 0;
const WELCOME_PENDING = 1;
const WELCOME_CLOSED = 2;

function tryHandleGoogleCloudWelcomeDialog(node: ControlNode): number {
  let buttonEls: BrowserElement[];
  try {
    buttonEls = browserQueryElements(
      {
        selector: GOOGLE_CLOUD_TOS_BUTTON_SELECTOR,
        visibleOnly: true,
        enabledOnly: false,
        max: 40,
      },
      node,
    );
  } catch {
    return WELCOME_NONE;
  }
  if (!hasAgreeAndContinueButton(buttonEls)) {
    if (hasVisibleGoogleCloudWelcomeDialog(node)) return WELCOME_PENDING;
    return WELCOME_NONE;
  }
  appendLog('info', '检测到 Google Cloud 欢迎与服务条款弹窗，正在勾选条款并点击 Agree and continue。');

  if (!hasEnabledGoogleCloudAgreeButton(node)) {
    const checkboxEls = queryElementsSafe(node, {
      selectors: GOOGLE_CLOUD_TOS_CHECKBOX_SELECTORS,
      visibleOnly: true,
      enabledOnly: false,
      max: 10,
    });
    const sel = firstPresentSelector(checkboxEls, ...GOOGLE_CLOUD_TOS_CHECKBOX_SELECTORS);
    if (sel) {
      try {
        browserClick({ selector: sel, method: 'dom' }, node);
      } catch (err) {
        throw new Error(`勾选 Google Cloud 服务条款失败: ${errorMessage(err)}`);
      }
      runtimeSleep(300);
    }
    if (!waitGoogleCloudAgreeButtonEnabled(node, GOOGLE_CLOUD_TOS_ENABLE_TIMEOUT_MS)) {
      const labelEls = queryElementsSafe(node, {
        selectors: GOOGLE_CLOUD_TOS_CHECKBOX_LABEL_SELECTORS,
        visibleOnly: true,
        enabledOnly: false,
        max: 10,
      });
      const labelSel = firstPresentSelector(labelEls, ...GOOGLE_CLOUD_TOS_CHECKBOX_LABEL_SELECTORS);
      if (labelSel) {
        try {
          browserClick({ selector: labelSel, method: 'dom' }, node);
        } catch {
          // ignore
        }
        waitGoogleCloudAgreeButtonEnabled(node, GOOGLE_CLOUD_TOS_ENABLE_TIMEOUT_MS);
      }
    }
  }
  if (!hasEnabledGoogleCloudAgreeButton(node)) {
    return WELCOME_PENDING;
  }
  try {
    browserClick(
      {
        selector: GOOGLE_CLOUD_TOS_BUTTON_SELECTOR,
        pattern: GOOGLE_CLOUD_TOS_AGREE_PATTERN,
        method: 'dom',
      },
      node,
    );
  } catch (err) {
    throw new Error(`点击 Google Cloud Agree and continue 失败: ${errorMessage(err)}`);
  }
  waitGoogleCloudWelcomeDialogClosed(node);
  appendLog('info', 'Google Cloud 欢迎与服务条款弹窗已关闭。');
  return WELCOME_CLOSED;
}

function findGoogleCloudShellActivateSelector(node: ControlNode): string {
  const els = browserQueryElements(
    {
      selectors: [GOOGLE_CLOUD_SHELL_ACTIVATE_SELECTOR, GOOGLE_CLOUD_SHELL_ACTIVATE_FALLBACK],
      visibleOnly: true,
      enabledOnly: true,
      max: 10,
    },
    node,
  );
  return firstPresentSelector(
    els,
    GOOGLE_CLOUD_SHELL_ACTIVATE_SELECTOR,
    GOOGLE_CLOUD_SHELL_ACTIVATE_FALLBACK,
  );
}

function openGoogleCloudShell(node: ControlNode): void {
  try {
    openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_CLOUD_CONSOLE_URL);
  } catch (err) {
    throw new Error(`打开 Google Cloud 控制台失败: ${errorMessage(err)}`);
  }
  const clock = new GoogleCloudLoadingClock(
    GOOGLE_CLOUD_CONSOLE_WAIT_TIMEOUT_MS,
    GOOGLE_CLOUD_CONSOLE_MAX_WAIT_TIMEOUT_MS,
  );

  let tosHandled = false;
  const navRefreshed = { value: false };
  let lastURL = '';
  let lastLoadingReason = '';
  let shellReadySince = 0;

  while (true) {
    const wasRefreshed = navRefreshed.value;
    let state: BrowserState;
    try {
      state = getGoogleBrowserState(node, navRefreshed);
    } catch (err) {
      throw new Error(`读取 Google Cloud 控制台页面失败: ${errorMessage(err)}`);
    }
    const now = Date.now();
    const curURL = String(state.url ?? '').trim();
    if (navRefreshed.value && !wasRefreshed) {
      clock.touch(now);
      shellReadySince = 0;
    }
    if (curURL && curURL !== lastURL) {
      lastURL = curURL;
      clock.touch(now);
    }

    const loadingReason = googleCloudPageLoadingReason(node, state);
    if (loadingReason) {
      lastLoadingReason = loadingReason;
      clock.touch(now);
      if (clock.shouldLogProgress(now, GOOGLE_CLOUD_LOADING_LOG_INTERVAL_MS)) {
        appendLog('info', `Google Cloud 控制台仍在加载中（${loadingReason}），继续等待。`);
      }
      if (clock.shouldProbeProxy(now, GOOGLE_CLOUD_PROXY_PROBE_INTERVAL_MS)) {
        probeGoogleCurrentProxyHealth();
      }
    } else {
      lastLoadingReason = '';
    }

    if (!String(state.pendingUrl ?? '').trim()) {
      if (isGoogleAccountsHost(curURL)) {
        throw new Error(`打开 Google Cloud 控制台需要重新登录: ${curURL}`);
      }
      if (isGoogleCloudConsoleHost(curURL)) {
        const welcomeState = tryHandleGoogleCloudWelcomeDialog(node);
        if (welcomeState === WELCOME_PENDING) {
          shellReadySince = 0;
          clock.touch(Date.now());
        } else if (welcomeState === WELCOME_CLOSED) {
          tosHandled = true;
          shellReadySince = 0;
          clock.touch(Date.now());
        }

        if (welcomeState === WELCOME_PENDING) {
          // continue waiting for dialog completion
        } else if (isGoogleCloudRootURL(curURL)) {
          shellReadySince = 0;
        } else if (!tosHandled && String(state.readyState ?? '').trim().toLowerCase() !== 'complete') {
          shellReadySince = 0;
        } else if (
          !tosHandled &&
          (isGoogleCloudGettingStartedURL(curURL) || isGoogleCloudWelcomeURL(curURL)) &&
          !String(state.text ?? '').trim()
        ) {
          shellReadySince = 0;
        } else {
          let shellSelector = '';
          try {
            shellSelector = findGoogleCloudShellActivateSelector(node);
          } catch {
            shellSelector = '';
          }
          if (shellSelector) {
            if (shellReadySince === 0) shellReadySince = Date.now();
            clock.touch(Date.now());
            const settleWait =
              !tosHandled && isGoogleCloudGettingStartedURL(curURL)
                ? GOOGLE_CLOUD_GETTING_STARTED_TOS_WAIT_MS
                : GOOGLE_CLOUD_TOS_SETTLE_WAIT_MS;
            if (tosHandled || Date.now() - shellReadySince >= settleWait) {
              try {
                browserClick({ selector: shellSelector, method: 'dom' }, node);
              } catch (err) {
                throw new Error(`点击 Activate Cloud Shell 失败: ${errorMessage(err)}`);
              }
              appendLog('info', '已点击 Activate Cloud Shell，等待进入 Cloud Shell 终端。');
              return;
            }
          }
        }
      }
    }

    const { expired, hitMaxCeiling } = clock.timedOut(Date.now());
    if (expired) {
      if (hitMaxCeiling && lastLoadingReason) {
        throw new GoogleCloudShellStallTimeoutError(
          `等待 Google Cloud 控制台并唤出 Cloud Shell 超时（页面持续${lastLoadingReason}超过总等待上限）: ${curURL}`,
        );
      }
      throw new GoogleCloudShellStallTimeoutError(
        `等待 Google Cloud 控制台并唤出 Cloud Shell 超时: ${curURL}`,
      );
    }

    runtimeSleep(GOOGLE_CLOUD_SHELL_POLL_INTERVAL_MS);
  }
}

function googleCloudShellFrameNode(node: ControlNode): ControlNode {
  return {
    ...node,
    frameOrigin: GOOGLE_CLOUD_SHELL_FRAME_ORIGIN,
    frameSelector: GOOGLE_CLOUD_SHELL_FRAME_SELECTOR,
  };
}

function hasEnabledGoogleCloudShellStartButton(frameNode: ControlNode): boolean {
  const els = queryElementsSafe(frameNode, {
    selector: GOOGLE_CLOUD_TOS_BUTTON_SELECTOR,
    visibleOnly: true,
    enabledOnly: true,
    max: 30,
  });
  return hasGoogleCloudShellStartButton(els);
}

function waitGoogleCloudShellStartButtonEnabled(frameNode: ControlNode, timeoutMs: number): boolean {
  if (hasEnabledGoogleCloudShellStartButton(frameNode)) return true;
  if (timeoutMs <= 0) return false;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    runtimeSleep(GOOGLE_CLOUD_TOS_POLL_INTERVAL_MS);
    if (hasEnabledGoogleCloudShellStartButton(frameNode)) return true;
  }
  return hasEnabledGoogleCloudShellStartButton(frameNode);
}

function handleGoogleCloudShellStartDialog(frameNode: ControlNode): void {
  appendLog('info', '检测到 Cloud Shell 条款引导弹窗，正在勾选条款并点击 Start Cloud Shell。');
  if (!hasEnabledGoogleCloudShellStartButton(frameNode)) {
    const checkboxEls = queryElementsSafe(frameNode, {
      selectors: GOOGLE_CLOUD_TOS_CHECKBOX_SELECTORS,
      visibleOnly: true,
      enabledOnly: false,
      max: 10,
    });
    const sel = firstPresentSelector(checkboxEls, ...GOOGLE_CLOUD_TOS_CHECKBOX_SELECTORS);
    if (sel) {
      try {
        browserClick({ selector: sel, method: 'dom' }, frameNode);
      } catch (err) {
        throw new Error(`勾选 Cloud Shell 条款复选框失败: ${errorMessage(err)}`);
      }
    }
    if (!waitGoogleCloudShellStartButtonEnabled(frameNode, GOOGLE_CLOUD_TOS_ENABLE_TIMEOUT_MS)) {
      const labelEls = queryElementsSafe(frameNode, {
        selectors: GOOGLE_CLOUD_TOS_CHECKBOX_LABEL_SELECTORS,
        visibleOnly: true,
        enabledOnly: false,
        max: 10,
      });
      const labelSel = firstPresentSelector(labelEls, ...GOOGLE_CLOUD_TOS_CHECKBOX_LABEL_SELECTORS);
      if (labelSel) {
        try {
          browserClick({ selector: labelSel, method: 'dom' }, frameNode);
        } catch {
          // ignore
        }
        waitGoogleCloudShellStartButtonEnabled(frameNode, GOOGLE_CLOUD_TOS_ENABLE_TIMEOUT_MS);
      }
    }
  }
  if (!hasEnabledGoogleCloudShellStartButton(frameNode)) {
    throw new Error('Cloud Shell 条款引导弹窗勾选后 Start Cloud Shell 按钮仍未启用');
  }
  try {
    browserClick(
      {
        selector: GOOGLE_CLOUD_TOS_BUTTON_SELECTOR,
        pattern: GOOGLE_CLOUD_SHELL_START_PATTERN,
        method: 'dom',
      },
      frameNode,
    );
  } catch (err) {
    throw new Error(`点击 Start Cloud Shell 失败: ${errorMessage(err)}`);
  }

  const deadline = Date.now() + GOOGLE_CLOUD_TOS_CLOSE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const els = browserQueryElements(
        {
          selector: GOOGLE_CLOUD_TOS_BUTTON_SELECTOR,
          visibleOnly: true,
          enabledOnly: false,
          max: 30,
        },
        frameNode,
      );
      if (!hasGoogleCloudShellStartButton(els)) {
        appendLog('info', 'Cloud Shell 条款引导弹窗已关闭。');
        return;
      }
    } catch {
      // ignore
    }
    runtimeSleep(GOOGLE_CLOUD_TOS_POLL_INTERVAL_MS);
  }
  throw new Error('点击 Start Cloud Shell 后 Cloud Shell 条款引导弹窗未关闭');
}

function isGoogleCloudShellReadyText(lowerText: string): boolean {
  return containsAny(
    lowerText,
    'welcome to cloud shell',
    '@cloudshell',
    'cloudshell:~',
    'your cloud platform project in this session is set to',
  );
}

function isGoogleCloudShellPendingText(lowerText: string): boolean {
  return containsAny(
    lowerText,
    'provisioning',
    'connecting',
    'establishing connection',
    'transferring',
    'starting cloud shell',
    'authorizing',
    'initializing',
    'loading',
    '正在加载',
    '正在预配',
    '正在连接',
    '正在启动',
    'verify your account',
  );
}

function waitGoogleCloudShellVerification(node: ControlNode): boolean {
  const frameNode = googleCloudShellFrameNode(node);
  const clock = new GoogleCloudLoadingClock(
    GOOGLE_CLOUD_SHELL_WAIT_TIMEOUT_MS,
    GOOGLE_CLOUD_SHELL_MAX_WAIT_TIMEOUT_MS,
  );

  let terminalReadySince = 0;
  let continueClicked = false;
  let startShellClicked = false;
  const navRefreshed = { value: false };
  let lastLoadingReason = '';

  while (true) {
    const now = Date.now();
    let loadingReason = '';

    try {
      const topState = browserGetState(node);
      const nav = googleNavigationErrorFromState(topState);
      if (nav.hasErr) {
        recoverGoogleNavigationError(node, nav.navErr, nav.failedURL, navRefreshed);
        terminalReadySince = 0;
        clock.touch(Date.now());
        try {
          const shellSel = findGoogleCloudShellActivateSelector(node);
          if (shellSel) browserClick({ selector: shellSel, method: 'dom' }, node);
        } catch {
          // ignore
        }
        continue;
      }
      loadingReason = googleCloudPageLoadingReason(node, topState);
    } catch {
      // ignore topState error when transient
    }

    const welcomeState = tryHandleGoogleCloudWelcomeDialog(node);
    if (welcomeState === WELCOME_PENDING) {
      terminalReadySince = 0;
      clock.touch(Date.now());
    } else if (welcomeState === WELCOME_CLOSED) {
      terminalReadySince = 0;
      clock.touch(Date.now());
      try {
        const shellSel = findGoogleCloudShellActivateSelector(node);
        if (shellSel) browserClick({ selector: shellSel, method: 'dom' }, node);
      } catch {
        // ignore
      }
    } else {
      let state: BrowserState | null = null;
      try {
        state = browserGetState(frameNode);
      } catch {
        state = null;
      }
      if (state) {
        const nav = googleNavigationErrorFromState(state);
        if (nav.hasErr) {
          throw new Error(
            `Google Cloud Shell 终端 iframe 导航失败: ${nav.navErr}${nav.failedURL ? ` (${nav.failedURL})` : ''}`,
          );
        }
        const frameLoading = googleCloudPageLoadingReason(frameNode, state);
        if (frameLoading) {
          loadingReason = `Cloud Shell iframe ${frameLoading}`;
        }
        let elements: BrowserElement[] | null = null;
        try {
          elements = browserQueryElements(
            {
              selectors: [
                GOOGLE_CLOUD_SHELL_DIALOG_BUTTON_SELECTOR,
                'button',
                GOOGLE_CLOUD_SHELL_TERMINAL_SELECTOR,
                GOOGLE_CLOUD_SHELL_VERIFY_CONTENT,
              ],
              visibleOnly: true,
              enabledOnly: false,
              max: 30,
            },
            frameNode,
          );
        } catch {
          elements = null;
        }
        if (elements) {
          const stateText = String(state.text ?? '');
          const hasVerifyDialog =
            hasElementMatchingText(elements, GOOGLE_CLOUD_SHELL_DIALOG_BUTTON_SELECTOR, 'verify') ||
            (hasSelector(elements, GOOGLE_CLOUD_SHELL_VERIFY_CONTENT) &&
              hasElementMatchingText(elements, 'button', 'verify')) ||
            (containsAny(stateText.toLowerCase(), 'verify your account') &&
              hasElementMatchingText(elements, 'button', 'verify'));
          if (hasVerifyDialog) {
            return true;
          }

          if (!startShellClicked && hasGoogleCloudShellStartButton(elements)) {
            handleGoogleCloudShellStartDialog(frameNode);
            startShellClicked = true;
            terminalReadySince = 0;
            clock.touch(Date.now());
          } else if (!continueClicked && hasElementMatchingText(elements, 'button', 'continue')) {
            appendLog('info', '检测到 Cloud Shell 引导确认弹窗，正在点击 Continue。');
            try {
              browserClick(
                { selector: 'button', pattern: GOOGLE_CLOUD_SHELL_CONTINUE_PATTERN, method: 'dom' },
                frameNode,
              );
            } catch (err) {
              throw new Error(`点击 Cloud Shell Continue 失败: ${errorMessage(err)}`);
            }
            continueClicked = true;
            terminalReadySince = 0;
            clock.touch(Date.now());
          } else {
            const lowerText = stateText.toLowerCase();
            if (isGoogleCloudShellReadyText(lowerText)) {
              return false;
            }
            if (isGoogleCloudShellPendingText(lowerText)) {
              loadingReason = 'Cloud Shell 正在预配/连接';
            }
            const terminalMounted = hasSelector(elements, GOOGLE_CLOUD_SHELL_TERMINAL_SELECTOR);
            if (terminalMounted && !isGoogleCloudShellPendingText(lowerText)) {
              if (terminalReadySince === 0) terminalReadySince = Date.now();
              clock.touch(Date.now());
              if (Date.now() - terminalReadySince >= GOOGLE_CLOUD_SHELL_NO_VERIFY_WAIT_MS) {
                return false;
              }
            } else {
              terminalReadySince = 0;
            }
          }
        }
      }
    }

    if (loadingReason) {
      lastLoadingReason = loadingReason;
      clock.touch(now);
      if (clock.shouldLogProgress(now, GOOGLE_CLOUD_LOADING_LOG_INTERVAL_MS)) {
        appendLog('info', `Google Cloud Shell 仍在加载中（${loadingReason}），继续等待。`);
      }
      if (clock.shouldProbeProxy(now, GOOGLE_CLOUD_PROXY_PROBE_INTERVAL_MS)) {
        probeGoogleCurrentProxyHealth();
      }
    } else {
      lastLoadingReason = '';
    }

    const { expired, hitMaxCeiling } = clock.timedOut(Date.now());
    if (expired) {
      if (hitMaxCeiling && lastLoadingReason) {
        throw new GoogleCloudShellStallTimeoutError(
          `等待进入 Google Cloud Shell 终端超时（未进入终端也未出现验证弹窗；持续${lastLoadingReason}超过总等待上限）`,
        );
      }
      throw new GoogleCloudShellStallTimeoutError(
        '等待进入 Google Cloud Shell 终端超时（未进入终端也未出现验证弹窗）',
      );
    }

    runtimeSleep(GOOGLE_CLOUD_SHELL_POLL_INTERVAL_MS);
  }
}

function openAndWaitGoogleCloudShellWithProxyFailover(task: RuntimeTask, node: ControlNode): boolean {
  const canSwitch = canRotateGoogleProxy(task);
  let stallSwitches = 0;
  for (let switchAttempt = 0; ; switchAttempt++) {
    let stepErr: unknown = null;
    let needsVerify = false;
    try {
      openGoogleCloudShell(node);
      needsVerify = waitGoogleCloudShellVerification(node);
    } catch (err) {
      stepErr = err;
    }
    if (!stepErr) return needsVerify;

    const isProxyErr = isGoogleProxySwitchableError(stepErr);
    const isStallErr = stepErr instanceof GoogleCloudShellStallTimeoutError && stallSwitches < 1;
    if (!canSwitch || switchAttempt >= 2 || (!isProxyErr && !isStallErr)) {
      throw stepErr;
    }
    if (!isProxyErr && isStallErr) stallSwitches++;
    let nextProxy;
    try {
      nextProxy = switchGoogleLoginProxy(undefined, task, node);
    } catch (switchErr) {
      appendLog('warn', `Google Cloud / Cloud Shell 异常后切换新代理失败: ${errorMessage(switchErr)}。`);
      throw stepErr;
    }
    appendLog(
      'info',
      `Google Cloud / Cloud Shell 异常（${errorMessage(stepErr)}），已切换新代理（出口:${firstNonEmptyString(
        nextProxy.ipAddress,
        nextProxy.label,
        nextProxy.host,
      )}）重试（第 ${switchAttempt + 1}/2 次切换）。`,
    );
  }
}

function clickGoogleCloudShellVerify(node: ControlNode): void {
  const frameNode = googleCloudShellFrameNode(node);
  try {
    browserClickAndFollow(
      {
        selector: GOOGLE_CLOUD_SHELL_DIALOG_BUTTON_SELECTOR,
        pattern: GOOGLE_CLOUD_SHELL_VERIFY_PATTERN,
        method: 'human',
      },
      15_000,
      frameNode,
    );
  } catch (err) {
    throw new Error(`点击 Cloud Shell Verify 并跟随新页面失败: ${errorMessage(err)}`);
  }
}

function clickGoogleUplevelingPhoneOption(node: ControlNode): void {
  try {
    browserClick({ selector: GOOGLE_UPLEVELING_PHONE_OPTION_SELECTOR, method: 'dom' }, node);
    return;
  } catch {
    // fallback to role=link / button text match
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

function isGoogleGCPVerificationLoading(probe: GoogleLoginPageProbe): boolean {
  const rawURL = String(probe.url ?? '').trim();
  if (!rawURL || rawURL.toLowerCase() === 'about:blank') return true;
  const path = googleLoginURLPath(rawURL);
  if (containsAny(path, '/signin/continue')) return true;
  if (String(probe.readyState ?? '').trim().toLowerCase() !== 'complete') return true;
  const lowerText = String(probe.text ?? '').trim().toLowerCase();
  return !lowerText || lowerText === 'loading' || lowerText === 'loading\nloading';
}

export const GOOGLE_GCP_VERIFY_MAX_DURATION_MS = 5 * 60_000;
export const GOOGLE_GCP_VERIFY_MAX_LOADING_MS = 60_000;
export const GOOGLE_GCP_VERIFY_MAX_SELECTION_ATTEMPTS = 5;

export interface GcpVerifyLoopGuardState {
  startedAtMs: number;
  loadingSinceMs: number;
  selectionAttempts: number;
  unrecognizedSinceMs: number;
}

export type GcpVerifyLoopEvent = 'loading' | 'selection' | 'progress' | 'unrecognized';

export function advanceGcpVerifyLoopGuard(
  state: GcpVerifyLoopGuardState,
  event: GcpVerifyLoopEvent,
  nowMs: number,
  url: string,
): GcpVerifyLoopGuardState {
  if (nowMs - state.startedAtMs >= GOOGLE_GCP_VERIFY_MAX_DURATION_MS) {
    throw new Error(
      `Google Cloud 验证超过总时长上限（${Math.round(GOOGLE_GCP_VERIFY_MAX_DURATION_MS / 1000)}s）: ${url}`,
    );
  }
  switch (event) {
    case 'loading': {
      const loadingSinceMs = state.loadingSinceMs === 0 ? nowMs : state.loadingSinceMs;
      if (nowMs - loadingSinceMs >= GOOGLE_GCP_VERIFY_MAX_LOADING_MS) {
        throw new Error(
          `Google Cloud 验证页面连续加载超时（${Math.round(GOOGLE_GCP_VERIFY_MAX_LOADING_MS / 1000)}s）: ${url}`,
        );
      }
      return { ...state, loadingSinceMs, unrecognizedSinceMs: 0 };
    }
    case 'selection': {
      const selectionAttempts = state.selectionAttempts + 1;
      if (selectionAttempts > GOOGLE_GCP_VERIFY_MAX_SELECTION_ATTEMPTS) {
        throw new Error(
          `Google Cloud 验证方式选择页连续点击超过上限（${GOOGLE_GCP_VERIFY_MAX_SELECTION_ATTEMPTS}）: ${url}`,
        );
      }
      return { ...state, loadingSinceMs: 0, selectionAttempts, unrecognizedSinceMs: 0 };
    }
    case 'progress':
      return { ...state, loadingSinceMs: 0, selectionAttempts: 0, unrecognizedSinceMs: 0 };
    case 'unrecognized': {
      const unrecognizedSinceMs = state.unrecognizedSinceMs === 0 ? nowMs : state.unrecognizedSinceMs;
      if (nowMs - unrecognizedSinceMs >= GOOGLE_GCP_VERIFY_SETTLE_TIMEOUT_MS) {
        throw new Error(`Google Cloud 验证停留在未识别页面: ${url}`);
      }
      return { ...state, loadingSinceMs: 0, unrecognizedSinceMs };
    }
  }
}

function completeGoogleGCPVerificationWithState(
  task: RuntimeTask,
  node: ControlNode,
  initialEnteredVerifyFlow: boolean,
): void {
  let guardState: GcpVerifyLoopGuardState = {
    startedAtMs: runtimeNow().unixMs,
    loadingSinceMs: 0,
    selectionAttempts: 0,
    unrecognizedSinceMs: 0,
  };
  let enteredVerifyFlow = initialEnteredVerifyFlow;
  const navRefreshed = { value: false };

  while (true) {
    let probe: GoogleLoginPageProbe;
    try {
      probe = probeGoogleLoginPageWithNavRetry(node, navRefreshed);
    } catch (err) {
      throw new Error(`检测 Google Cloud 验证页面失败: ${errorMessage(err)}`);
    }
    if (isGoogleGCPVerificationCompleteWithState(probe, enteredVerifyFlow)) {
      return;
    }
    const nowMs = runtimeNow().unixMs;
    if (isGoogleGCPVerificationLoading(probe)) {
      guardState = advanceGcpVerifyLoopGuard(guardState, 'loading', nowMs, probe.url);
      runtimeSleep(1_000);
      continue;
    }
    if (isGoogleUplevelingSelectionPage(probe)) {
      enteredVerifyFlow = true;
      guardState = advanceGcpVerifyLoopGuard(guardState, 'selection', nowMs, probe.url);
      appendLog('info', '检测到 Google 验证方式选择页，正在点击 Verify your phone number。');
      clickGoogleUplevelingPhoneOption(node);
      runtimeSleep(1_500);
      continue;
    }
    if (isGoogleQRCodeChallengePage(probe)) {
      throw new GoogleQRCodeChallengeError(
        `Google Cloud 验证需要扫码验证，无法自动完成短信接码: ${probe.url}`,
      );
    }

    const page = classifyGoogleLoginPage(probe);
    switch (page) {
      case GOOGLE_LOGIN_PAGE.COMPLETE:
        return;
      case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
        throw new Error(`Google Cloud 手机验证触发限流（失败次数过多）: ${googlePhoneTerminalError(probe)}`);
      case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
        throw googleErrorWithCode(
          GOOGLE_ERROR_CODE.ORIGINAL_EMAIL_REQUIRED,
          'Google Cloud 需要完成邮箱验证，无法自动收取邮件验证码',
        );
      case GOOGLE_LOGIN_PAGE.NEW_PHONE: {
        enteredVerifyFlow = true;
        guardState = advanceGcpVerifyLoopGuard(guardState, 'progress', nowMs, probe.url);
        let handled = false;
        try {
          handled = verifyGoogleLoginNewPhone(task, node);
        } catch (err) {
          throw new Error(`Google Cloud 手机短信验证失败: ${errorMessage(err)}`);
        }
        if (!handled) {
          throw googleErrorWithCode(
            GOOGLE_ERROR_CODE.NEW_PHONE_REQUIRED,
            'Google Cloud 需要新手机号验证，但未开启短信服务',
          );
        }
        break;
      }
      case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
      case GOOGLE_LOGIN_PAGE.BOUND_PHONE: {
        enteredVerifyFlow = true;
        guardState = advanceGcpVerifyLoopGuard(guardState, 'progress', nowMs, probe.url);
        let handled = false;
        try {
          handled = verifyGoogleOriginalOrBoundPhone(node, probe, page);
        } catch (err) {
          throw new Error(`Google Cloud ${googleLoginPageLabel(page)}失败: ${errorMessage(err)}`);
        }
        if (!handled) {
          if (page === GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE) {
            throw googleErrorWithCode(
              GOOGLE_ERROR_CODE.ORIGINAL_PHONE_REQUIRED,
              'Google Cloud 需要完成原始手机验证，账号未保存手机号',
            );
          }
          throw googleErrorWithCode(
            GOOGLE_ERROR_CODE.ORIGINAL_PHONE_REQUIRED,
            `Google Cloud 需要完成${googleLoginPageLabel(page)}，无法自动获取短信验证码`,
          );
        }
        break;
      }
      case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
        enteredVerifyFlow = true;
        guardState = advanceGcpVerifyLoopGuard(guardState, 'progress', nowMs, probe.url);
        solveGoogleHumanVerification(node, probe);
        break;
      case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
        guardState = advanceGcpVerifyLoopGuard(guardState, 'progress', nowMs, probe.url);
        try {
          dismissGoogleRecoveryOptions(node, probe);
        } catch (err) {
          throw new Error(`跳过 Google 恢复信息确认页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
        guardState = advanceGcpVerifyLoopGuard(guardState, 'progress', nowMs, probe.url);
        try {
          dismissGoogleHomeAddress(node, probe);
        } catch (err) {
          throw new Error(`跳过 Google 家庭住址引导页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
        guardState = advanceGcpVerifyLoopGuard(guardState, 'progress', nowMs, probe.url);
        try {
          dismissGoogleProfilePicture(node, probe);
        } catch (err) {
          throw new Error(`跳过 Google 头像引导页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
        guardState = advanceGcpVerifyLoopGuard(guardState, 'progress', nowMs, probe.url);
        try {
          dismissGooglePasskeyEnrollment(node, probe);
        } catch (err) {
          throw new Error(`跳过 Google 通行密钥引导页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
        guardState = advanceGcpVerifyLoopGuard(guardState, 'progress', nowMs, probe.url);
        try {
          dismissGoogleSelfiePrecollection(node, probe);
        } catch (err) {
          throw new Error(`跳过 Google 自拍登录引导页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.BIRTHDAY:
        guardState = advanceGcpVerifyLoopGuard(guardState, 'progress', nowMs, probe.url);
        try {
          completeGoogleBirthdayInterstitial(node, probe);
        } catch (err) {
          throw new Error(`处理 Google 生日信息补全页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.DISABLED:
      case GOOGLE_LOGIN_PAGE.INVALID:
      case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
      case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
        throw new Error(`Google Cloud 验证失败，当前页面为${googleLoginPageLabel(page)}: ${probe.url}`);
      default:
        guardState = advanceGcpVerifyLoopGuard(guardState, 'unrecognized', nowMs, probe.url);
        runtimeSleep(1_000);
        break;
    }
  }
}

export function runGoogleGCPDirectVerification(task: RuntimeTask, uplevelURI: string): NodeOutcome {
  let node: ControlNode;
  try {
    node = requireBrowserNode();
  } catch (err) {
    return failedOutcome(err);
  }
  return withGoogleGCPQRHelper(task, node, () => {
    appendLog('info', '正在直接打开 Google Cloud 账号验证地址。');
    try {
      openGoogleURLWithNetworkProtocolRetry(node, uplevelURI);
    } catch (err) {
      try {
        setGoogleGcpVerificationStatus(ACCOUNT_GCP_VERIFICATION_STATUS_UNVERIFIED);
      } catch {
        // ignore
      }
      return failedOutcome(new Error(`打开 Google Cloud 验证地址失败: ${errorMessage(err)}`));
    }
    try {
      completeGoogleGCPVerificationWithState(task, node, true);
    } catch (err) {
      try {
        setGoogleGcpVerificationStatus(ACCOUNT_GCP_VERIFICATION_STATUS_UNVERIFIED);
        setGoogleAntigravityStatus(googleGCPVerifyFailureAntigravityStatus(task, err));
      } catch {
        // ignore
      }
      return failedOutcome(err);
    }
    setGoogleGcpVerificationStatus(ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED);
    clearGoogleFirstVerificationRequiredIfNeeded();
    appendLog('info', 'Google Cloud 账号短信验证已完成。');
    return {
      status: 'complete',
      resultMessage: 'GCP 验证已完成',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_GCP),
    };
  });
}

export function executeCheckGCP(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_CHECK_GCP_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_GCP),
    };
  }
  if (googleSavedGcpVerificationStatus() === ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED) {
    appendLog('info', '账号 GCP 验证状态已为已验证，跳过重复查询。');
    return {
      status: 'complete',
      resultMessage: 'GCP 已验证（跳过）',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_GCP),
    };
  }
  let node: ControlNode;
  try {
    node = requireBrowserNode();
  } catch (err) {
    return failedOutcome(err);
  }
  return withGoogleGCPQRHelper(task, node, () => {
    appendLog('info', '正在打开 Google Cloud 控制台并唤出 Cloud Shell。');
    let needsVerify = false;
    try {
      needsVerify = openAndWaitGoogleCloudShellWithProxyFailover(task, node);
    } catch (err) {
      return failedOutcome(err);
    }
    if (!needsVerify) {
      setGoogleGcpVerificationStatus(ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED);
      clearGoogleFirstVerificationRequiredIfNeeded();
      appendLog('info', 'Google Cloud Shell 已正常进入终端且未出现账号验证弹窗，视为无需验证。');
      return {
        status: 'complete',
        resultMessage: 'GCP 无需验证',
        signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_GCP),
      };
    }
    setGoogleGcpVerificationStatus(ACCOUNT_GCP_VERIFICATION_STATUS_UNVERIFIED);
    appendLog('info', '检测到 Google Cloud Shell 账号验证弹窗，正在点击 Verify 进入验证。');
    try {
      clickGoogleCloudShellVerify(node);
      completeGoogleGCPVerificationWithState(task, node, false);
    } catch (err) {
      try {
        setGoogleAntigravityStatus(googleGCPVerifyFailureAntigravityStatus(task, err));
      } catch {
        // ignore
      }
      return failedOutcome(err);
    }
    setGoogleGcpVerificationStatus(ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED);
    clearGoogleFirstVerificationRequiredIfNeeded();
    appendLog('info', 'Google Cloud 账号短信验证已完成。');
    return {
      status: 'complete',
      resultMessage: 'GCP 验证已完成',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_GCP),
    };
  });
}
