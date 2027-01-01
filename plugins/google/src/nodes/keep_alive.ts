import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserClick,
  browserGetState,
  browserQueryElements,
  browserWheel,
  proxyFailover,
  runtimeSleep,
  type BrowserElement,
  type BrowserState,
  type ControlNode,
  type ProxyRuntimeState,
} from '@am/compat';
import {
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ALLOW_SMS,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH,
  NODE_KEEP_ALIVE,
} from '../contract.ts';
import { keepAliveYouTubeDurationMinutesFromModuleConfig } from '../config/manual_add_account.ts';
import {
  GOOGLE_ERROR_CODE,
  STATE_DB_PASSWORD,
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  googleAnyKeepAliveEnabled,
  googleErrorCodeFromError,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  googleProxyValidationTargets,
  proxyRuntimeStateSafe,
  requireAccountBinding,
  requireBrowserNode,
  setProxyBinding,
  setStateString,
  stateValue,
  taskModuleConfig,
  type ProxyBinding,
  type RuntimeTask,
} from '../runtime.ts';
import { waitAndClickGooglePrimaryOrFallback } from './account_chooser.ts';
import { submitGoogleIdentifier } from './fill_identifier.ts';
import { submitGooglePassword } from './fill_password.ts';
import { solveGoogleHumanVerification } from './human_verification.ts';
import {
  GOOGLE_TWO_FA_STATUS,
  completeGoogleBirthdayInterstitial,
  dismissGoogleHomeAddress,
  dismissGooglePasskeyEnrollment,
  dismissGoogleProfilePicture,
  dismissGoogleRecoveryOptions,
  dismissGoogleSelfiePrecollection,
  googleRuntimeRecoveryEmailValue,
  hasGoogleChallengeAlternateOption,
  submitGoogleRecoveryEmail,
  tryGoogleTwoFA,
  trySelectGoogleAuthenticator,
  trySelectGoogleRecoveryEmail,
} from './login_challenge_actions.ts';
import {
  GOOGLE_LOGIN_PAGE,
  classifyGoogleLoginPage,
  containsAny,
  googleLoginPageLabel,
  googlePhoneTerminalError,
  isGoogleQRCodeChallengePage,
  isGoogleUplevelingSelectionPage,
  isGoogleYouTubeBareShortsURL,
  isGoogleYouTubeConsentHost,
  isGoogleYouTubeContentHost,
  isGoogleYouTubeFeedHistoryURL,
  probeGoogleLoginPage,
  probeGoogleLoginPageWithNavRetry,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import { googleExceptionOutcome } from './maintenance.ts';
import {
  STATE_NAV_PROTOCOL_RETRIED_URL,
  getGoogleBrowserState,
  openGoogleURLWithNetworkProtocolRetry,
  reloadGoogleStalledPage,
} from './navigation_error.ts';
import {
  clickGoogleUplevelingPhoneOption,
  verifyGoogleNewPhoneWithPolicy,
  verifyGoogleOriginalOrBoundPhone,
} from './phone_verification.ts';
import { googleProtocolWrapBrowserNode, googleProtocolHasBrowser } from './protocol_client.ts';
import { isPageLoadingOrBlank, runBrowserTransitionWithRefreshRetry } from './transition.ts';

const GOOGLE_KEEP_ALIVE_YOUTUBE_SHORTS_URL = 'https://www.youtube.com/shorts';
const GOOGLE_KEEP_ALIVE_YOUTUBE_HISTORY_URL = 'https://www.youtube.com/feed/history';
const GOOGLE_KEEP_ALIVE_YOUTUBE_SERVICE_LOGIN_URL =
  'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2Fshorts';

const GOOGLE_YOUTUBE_AVATAR_BUTTON_SELECTOR = '#avatar-btn, button#avatar-btn';
const GOOGLE_YOUTUBE_SIGN_IN_LINK_SELECTOR =
  'a[href*="accounts.google.com/ServiceLogin"], ytd-button-renderer a[href*="ServiceLogin"]';
const GOOGLE_YOUTUBE_CONSENT_BUTTON_PATTERN =
  '(?i)^\\s*(accept all|i agree|agree|全部接受|接受全部|同意|すべて同意|동의|ยอมรับทั้งหมด|terima semua|chấp nhận tất cả)\\s*$';
const GOOGLE_YOUTUBE_CONSENT_LIGHTBOX_PRIMARY =
  'ytd-consent-bump-v2-lightbox button[aria-label*="Accept" i], ytd-consent-bump-v2-lightbox ytd-button-renderer:last-child button';
const GOOGLE_YOUTUBE_WATCH_HISTORY_INTERSTITIAL_SEL = 'yt-player-interstitial-renderer';
const GOOGLE_YOUTUBE_HISTORY_ACTION_BUTTON_SELECTOR = 'ytd-button-renderer button, yt-button-shape button, button';
const GOOGLE_YOUTUBE_HISTORY_CONFIRM_BUTTON_SELECTOR =
  'yt-confirm-dialog-renderer #confirm-button button, #confirm-button button';
const GOOGLE_YOUTUBE_TURN_ON_WATCH_HISTORY_BTN_PATTERN =
  '(?i)^\\s*(turn on watch history|启用观看记录|开启观看记录|開啟觀看記錄|啟用觀看記錄|再生履歴をオンにする|시청 기록 사용|activar historial de reproducciones|activer l\'historique des vidéos regardées|wiedergabeverlauf aktivieren|включить историю просмотра)\\s*$';
const GOOGLE_YOUTUBE_CONFIRM_WATCH_HISTORY_BTN_PATTERN =
  '(?i)^\\s*(turn on|启用|开启|開啟|啟用|オンにする|사용|activar|activer|aktivieren|включить)\\s*$';

// Chrome translates wheel deltaY 1:1 in CSS pixels; 1080p viewports (~946px tall)
// need >50% viewport height to cross YouTube Shorts' mandatory scroll-snap threshold.
const GOOGLE_KEEP_ALIVE_SCROLL_DELTA_MIN = 560;
const GOOGLE_KEEP_ALIVE_SCROLL_DELTA_MAX = 820;
const GOOGLE_KEEP_ALIVE_SCROLL_DURATION_MIN_MS = 80;
const GOOGLE_KEEP_ALIVE_SCROLL_DURATION_MAX_MS = 160;
const GOOGLE_KEEP_ALIVE_STUCK_SCROLL_RELOAD_THRESHOLD = 3;
const GOOGLE_KEEP_ALIVE_CONSECUTIVE_PROXY_SWITCH_LIMIT = 3;
const GOOGLE_KEEP_ALIVE_TOTAL_PROXY_SWITCH_LIMIT = 8;

const GOOGLE_KEEP_ALIVE_SCROLL_MIN_INTERVAL_MS = 20_000;
const GOOGLE_KEEP_ALIVE_SCROLL_MAX_INTERVAL_MS = 60_000;
const GOOGLE_KEEP_ALIVE_STATUS_LOG_INTERVAL_MS = 30 * 60_000;
const GOOGLE_KEEP_ALIVE_HISTORY_DIALOG_TIMEOUT_MS = 8_000;

export const ERR_GOOGLE_KEEP_ALIVE_PAGE_LOAD_TIMEOUT =
  'YouTube 保活页面加载超时（可能网络或代理异常，刷新重试后仍未就绪）';
const ERR_GOOGLE_GCP_QR_CODE_CHALLENGE = 'google gcp qr code challenge';

const GOOGLE_KEEP_ALIVE_PAGE_KIND = {
  UNKNOWN: 0,
  YOUTUBE: 1,
  CONSENT: 2,
  GOOGLE: 3,
} as const;

interface GoogleKeepAlivePageObs {
  kind: number;
  state: BrowserState;
  probe?: GoogleLoginPageProbe;
}

const GOOGLE_KEEP_ALIVE_NON_PROXY_ERROR_PATTERNS = [
  'about:certerror',
  'about:blocked',
  'err_cert_',
  'err_aborted',
  'err_blocked_by_client',
  'err_http_response_code_failure',
  'err_too_many_redirects',
  'context canceled',
  'proxy authentication required',
  'http 407',
  'authentication failed',
];

const GOOGLE_KEEP_ALIVE_DEFINITE_PROXY_ERROR_PATTERNS = [
  'err_proxy_',
  'err_tunnel_',
  'err_socks_',
  'err_no_supported_proxies',
  'err_mandatory_proxy_configuration_failed',
  'err_connection_',
  'err_timed_out',
  'err_empty_response',
  'err_name_not_resolved',
  'err_address_unreachable',
  'err_network_changed',
  'ns_error_proxy_',
  'ns_error_net_timeout',
  'ns_error_net_reset',
  'ns_error_net_interrupt',
  'ns_error_connection_refused',
  'ns_error_unknown_host',
  'socks connect',
];

const GOOGLE_KEEP_ALIVE_FIREFOX_NETERROR_CODES = [
  'e=proxy',
  'e=connectionfailure',
  'e=nettimeout',
  'e=netreset',
  'e=netinterrupt',
  'e=dnsnotfound',
];

export function isGoogleKeepAliveDefiniteProxyError(err: unknown): boolean {
  if (!err) return false;
  const lower = errorMessage(err).trim().toLowerCase();
  if (!lower) return false;
  if (GOOGLE_KEEP_ALIVE_NON_PROXY_ERROR_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return false;
  }
  if (GOOGLE_KEEP_ALIVE_DEFINITE_PROXY_ERROR_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return true;
  }
  if (lower.includes('about:neterror')) {
    return GOOGLE_KEEP_ALIVE_FIREFOX_NETERROR_CODES.some((code) => lower.includes(code));
  }
  return false;
}

export function isGoogleKeepAliveAmbiguousTimeoutError(err: unknown): boolean {
  if (!err) return false;
  if (isGoogleKeepAliveDefiniteProxyError(err)) return false;
  const raw = errorMessage(err).trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (GOOGLE_KEEP_ALIVE_NON_PROXY_ERROR_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return false;
  }
  return (
    raw.includes(ERR_GOOGLE_KEEP_ALIVE_PAGE_LOAD_TIMEOUT) ||
    lower.includes('navigation timed out') ||
    lower.includes('get_state') ||
    lower.includes('timed out') ||
    lower.includes('timeout')
  );
}

export function isGoogleKeepAliveFailoverAllowed(
  cfgModule: Record<string, unknown> | undefined,
  rtState: ProxyRuntimeState | null = proxyRuntimeStateSafe(),
): boolean {
  return (
    Boolean(rtState?.rotatable) &&
    (rtState?.networkFaultPolicy === 'auto_switch' ||
      googleModuleBool(cfgModule, MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH))
  );
}

export class GoogleKeepAliveProxyFailover {
  readonly allowKeepAliveFailover: boolean;
  consecutive = 0;
  total = 0;

  constructor(task: RuntimeTask) {
    const cfgModule = taskModuleConfig(task);
    const rtState = proxyRuntimeStateSafe();
    this.allowKeepAliveFailover = isGoogleKeepAliveFailoverAllowed(cfgModule, rtState);
    if (rtState && typeof rtState.faultSwitchCount === 'number' && rtState.faultSwitchCount > 0) {
      this.total = rtState.faultSwitchCount;
    }
  }

  markHealthy(): void {
    this.consecutive = 0;
  }

  canAttempt(err: unknown): boolean {
    if (!this.allowKeepAliveFailover) return false;
    if (
      !isGoogleKeepAliveDefiniteProxyError(err) &&
      !isGoogleKeepAliveAmbiguousTimeoutError(err)
    ) {
      return false;
    }
    return (
      this.consecutive < GOOGLE_KEEP_ALIVE_CONSECUTIVE_PROXY_SWITCH_LIMIT &&
      this.total < GOOGLE_KEEP_ALIVE_TOTAL_PROXY_SWITCH_LIMIT
    );
  }

  tryRecover(_node: ControlNode, triggerErr: unknown): boolean {
    if (!this.allowKeepAliveFailover) return false;
    const definite = isGoogleKeepAliveDefiniteProxyError(triggerErr);
    const ambiguous = !definite && isGoogleKeepAliveAmbiguousTimeoutError(triggerErr);
    if (!definite && !ambiguous) return false;
    if (
      this.consecutive >= GOOGLE_KEEP_ALIVE_CONSECUTIVE_PROXY_SWITCH_LIMIT ||
      this.total >= GOOGLE_KEEP_ALIVE_TOTAL_PROXY_SWITCH_LIMIT
    ) {
      return false;
    }

    let res;
    try {
      res = proxyFailover(
        ambiguous
          ? {
              reason: errorMessage(triggerErr),
              validationTargets: googleProxyValidationTargets(),
              probeCurrentFirst: true,
            }
          : {
              reason: errorMessage(triggerErr),
              validationTargets: googleProxyValidationTargets(),
            },
      );
    } catch (switchErr) {
      appendLog('warn', `刷油管保活遇到代理异常尝试切换新代理失败: ${errorMessage(switchErr)}。`);
      return false;
    }

    if (ambiguous && res.switched === false && res.probe?.reachable === true) {
      appendLog('warn', 'YouTube 保活超时但当前代理探活连通正常，判定非代理故障，不切换代理');
      return false;
    }

    if (!res.switched || !res.proxy) {
      appendLog(
        'warn',
        `刷油管保活代理故障热切未切换（${firstNonEmptyString(res.reason, '无可用替代代理')}）。`,
      );
      return false;
    }

    setProxyBinding(res.proxy as ProxyBinding);
    setStateString(STATE_NAV_PROTOCOL_RETRIED_URL, '');
    this.consecutive++;
    this.total =
      typeof res.faultSwitchCount === 'number' && res.faultSwitchCount > this.total
        ? res.faultSwitchCount
        : this.total + 1;
    const exitLabel = res.proxy.adminDefault
      ? firstNonEmptyString(res.proxy.sanitizedRegion, '默认代理')
      : firstNonEmptyString(
          res.proxy.ipAddress,
          res.proxy.label,
          res.proxy.hideGatewayDetail ? '' : res.proxy.host,
        );
    appendLog(
      'info',
      `刷油管保活遇到代理连接异常（${errorMessage(triggerErr)}），已热切换新代理（出口:${exitLabel}）并重试恢复（连续 ${this.consecutive}/${GOOGLE_KEEP_ALIVE_CONSECUTIVE_PROXY_SWITCH_LIMIT}，本轮累计 ${this.total}/${GOOGLE_KEEP_ALIVE_TOTAL_PROXY_SWITCH_LIMIT} 次）。`,
    );
    return true;
  }
}

export function cryptoRandInt(minValue: number, maxValue: number): number {
  if (maxValue <= minValue) return minValue;
  const span = maxValue - minValue + 1;
  try {
    const maxUint32 = 0x1_0000_0000;
    const threshold = maxUint32 - (maxUint32 % span);
    for (let i = 0; i < 8; i++) {
      const hex = am.crypto.randomBytes({ size: 4, encoding: 'hex' }).data;
      const val = Number.parseInt(hex, 16) >>> 0;
      if (val < threshold) {
        return minValue + (val % span);
      }
    }
    const hex = am.crypto.randomBytes({ size: 4, encoding: 'hex' }).data;
    return minValue + ((Number.parseInt(hex, 16) >>> 0) % span);
  } catch {
    return minValue + Math.floor(Math.random() * span);
  }
}

export function isGoogleYouTubeShortsVideoURL(rawURL: string): boolean {
  if (!isGoogleYouTubeContentHost(rawURL)) return false;
  try {
    const path = new URL(rawURL.trim()).pathname.trim().replace(/\/+$/, '');
    if (!path.toLowerCase().startsWith('/shorts/')) return false;
    return path.slice('/shorts/'.length).trim() !== '';
  } catch {
    return false;
  }
}

function isGoogleYouTubeWatchHistoryOffText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  return containsAny(
    lower,
    'your watch history is off',
    'watch history is off',
    '你的观看记录已关闭',
    '推荐功能已关闭',
    '你的觀看記錄已關閉',
    '推薦功能已關閉',
    '再生履歴はオフになっています',
    '視聴履歴がオフ',
    '시청 기록이 사용 중지',
    'tu historial de reproducciones está pausado',
    'votre historique des vidéos regardées est désactivé',
    'dein wiedergabeverlauf ist deaktiviert',
    'история просмотра отключена',
  );
}

function isGoogleYouTubeWatchHistoryEnabledText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  return containsAny(
    lower,
    'pause watch history',
    '暂停观看记录',
    '暫停觀看記錄',
    '再生履歴を一時停止',
    '시청 기록 일시중지',
    'pausar el historial de reproducciones',
    "suspendre l'historique des vidéos regardées",
    'wiedergabeverlauf pausieren',
    'приостановить запись истории просмотра',
  );
}

function hasVisibleYouTubeConsentLightbox(node: ControlNode): boolean {
  try {
    const els = browserQueryElements(
      { selector: 'ytd-consent-bump-v2-lightbox', visibleOnly: true, enabledOnly: false, max: 1 },
      node,
    );
    return els.length > 0;
  } catch {
    return false;
  }
}

function tryDismissYouTubeConsentLightbox(node: ControlNode): boolean {
  if (!hasVisibleYouTubeConsentLightbox(node)) return false;
  try {
    browserClick({ selector: GOOGLE_YOUTUBE_CONSENT_LIGHTBOX_PRIMARY, method: 'dom' }, node);
    return true;
  } catch {
    // fallback
  }
  try {
    browserClick(
      {
        selector: 'ytd-consent-bump-v2-lightbox button, ytd-consent-bump-v2-lightbox [role="button"]',
        pattern: GOOGLE_YOUTUBE_CONSENT_BUTTON_PATTERN,
        method: 'dom',
      },
      node,
    );
    return true;
  } catch {
    return false;
  }
}

function acceptGoogleYouTubeConsentPage(node: ControlNode): void {
  const clicked = waitAndClickGooglePrimaryOrFallback(
    node,
    [
      'button[aria-label*="Accept all" i]',
      'form[action*="consent"] button[type="submit"]',
      'form button[jsname]',
    ],
    'button, [role="button"], input[type="submit"]',
    GOOGLE_YOUTUBE_CONSENT_BUTTON_PATTERN,
  );
  if (!clicked) {
    browserClick(
      {
        selector: 'button, [role="button"], input[type="submit"]',
        pattern: GOOGLE_YOUTUBE_CONSENT_BUTTON_PATTERN,
        method: 'dom',
      },
      node,
    );
  }
}

function isGoogleYouTubeWatchHistoryOffPage(node: ControlNode, state: BrowserState): boolean {
  if (isGoogleYouTubeWatchHistoryOffText(String(state.text ?? ''))) return true;
  if (!isGoogleYouTubeBareShortsURL(String(state.url ?? ''))) return false;
  try {
    const els = browserQueryElements(
      {
        selector: GOOGLE_YOUTUBE_WATCH_HISTORY_INTERSTITIAL_SEL,
        visibleOnly: true,
        enabledOnly: false,
        max: 1,
      },
      node,
    );
    return els.length > 0;
  } catch {
    return false;
  }
}

function isYouTubePageSignedOut(node: ControlNode): boolean {
  try {
    const els = browserQueryElements(
      {
        selectors: [GOOGLE_YOUTUBE_AVATAR_BUTTON_SELECTOR, GOOGLE_YOUTUBE_SIGN_IN_LINK_SELECTOR],
        visibleOnly: true,
        enabledOnly: false,
        max: 5,
      },
      node,
    );
    let hasAvatar = false;
    let hasSignIn = false;
    for (const el of els) {
      if (el.selector === GOOGLE_YOUTUBE_AVATAR_BUTTON_SELECTOR) hasAvatar = true;
      else if (el.selector === GOOGLE_YOUTUBE_SIGN_IN_LINK_SELECTOR) hasSignIn = true;
    }
    return !hasAvatar && hasSignIn;
  } catch {
    return false;
  }
}

function enableGoogleYouTubeWatchHistoryOnFeedPage(
  node: ControlNode,
  initialState: BrowserState,
): void {
  if (isGoogleYouTubeWatchHistoryEnabledText(String(initialState.text ?? ''))) return;
  try {
    browserClick(
      {
        selector: GOOGLE_YOUTUBE_HISTORY_ACTION_BUTTON_SELECTOR,
        pattern: GOOGLE_YOUTUBE_TURN_ON_WATCH_HISTORY_BTN_PATTERN,
        method: 'native',
      },
      node,
    );
  } catch (err) {
    throw new Error(`点击“启用观看记录”按钮失败: ${errorMessage(err)}`);
  }
  const deadline = Date.now() + GOOGLE_KEEP_ALIVE_HISTORY_DIALOG_TIMEOUT_MS;
  let dialogConfirmed = false;
  for (;;) {
    try {
      const els = browserQueryElements(
        {
          selector: GOOGLE_YOUTUBE_HISTORY_CONFIRM_BUTTON_SELECTOR,
          visibleOnly: true,
          enabledOnly: true,
          max: 2,
        },
        node,
      );
      if (els.length > 0) {
        try {
          browserClick(
            { selector: GOOGLE_YOUTUBE_HISTORY_CONFIRM_BUTTON_SELECTOR, method: 'native' },
            node,
          );
        } catch (clickErr) {
          try {
            browserClick(
              {
                selector: 'tp-yt-paper-dialog button, yt-confirm-dialog-renderer button',
                pattern: GOOGLE_YOUTUBE_CONFIRM_WATCH_HISTORY_BTN_PATTERN,
                method: 'native',
              },
              node,
            );
          } catch {
            throw new Error(`确认开启 YouTube 观看记录弹窗失败: ${errorMessage(clickErr)}`);
          }
        }
        dialogConfirmed = true;
        break;
      }
    } catch (err) {
      if (errorMessage(err).includes('确认开启')) throw err;
    }
    try {
      const state = browserGetState(node);
      if (isGoogleYouTubeWatchHistoryEnabledText(String(state.text ?? ''))) return;
    } catch {
      // ignore
    }
    if (Date.now() >= deadline) {
      throw new Error('点击“启用观看记录”后未出现确认弹窗');
    }
    runtimeSleep(500);
  }
  if (!dialogConfirmed) return;
  const confirmDeadline = Date.now() + GOOGLE_KEEP_ALIVE_HISTORY_DIALOG_TIMEOUT_MS;
  for (;;) {
    try {
      const state = browserGetState(node);
      if (isGoogleYouTubeWatchHistoryEnabledText(String(state.text ?? ''))) return;
    } catch {
      // ignore
    }
    if (Date.now() >= confirmDeadline) {
      throw new Error('确认开启 YouTube 观看记录后状态未生效');
    }
    runtimeSleep(500);
  }
}

function waitGoogleKeepAlivePage(node: ControlNode): GoogleKeepAlivePageObs {
  const navRefreshed = { done: false };
  const res = runBrowserTransitionWithRefreshRetry<GoogleKeepAlivePageObs>(
    () => {
      const state = getGoogleBrowserState(node, navRefreshed);
      const url = String(state.url ?? '');
      if (String(state.pendingUrl ?? '').trim() !== '') {
        return { kind: GOOGLE_KEEP_ALIVE_PAGE_KIND.UNKNOWN, state };
      }
      if (isGoogleYouTubeConsentHost(url)) {
        if (isPageLoadingOrBlank(state)) {
          return { kind: GOOGLE_KEEP_ALIVE_PAGE_KIND.UNKNOWN, state };
        }
        return { kind: GOOGLE_KEEP_ALIVE_PAGE_KIND.CONSENT, state };
      }
      if (isGoogleYouTubeContentHost(url)) {
        if (isPageLoadingOrBlank(state)) {
          return { kind: GOOGLE_KEEP_ALIVE_PAGE_KIND.UNKNOWN, state };
        }
        if (
          isGoogleYouTubeBareShortsURL(url) &&
          !isGoogleYouTubeWatchHistoryOffPage(node, state) &&
          !isYouTubePageSignedOut(node) &&
          !hasVisibleYouTubeConsentLightbox(node)
        ) {
          return { kind: GOOGLE_KEEP_ALIVE_PAGE_KIND.UNKNOWN, state };
        }
        return { kind: GOOGLE_KEEP_ALIVE_PAGE_KIND.YOUTUBE, state };
      }
      const probe = probeGoogleLoginPageWithNavRetry(node, navRefreshed);
      if (
        isGoogleUplevelingSelectionPage(probe) ||
        classifyGoogleLoginPage(probe) !== GOOGLE_LOGIN_PAGE.UNKNOWN
      ) {
        return { kind: GOOGLE_KEEP_ALIVE_PAGE_KIND.GOOGLE, state, probe };
      }
      return { kind: GOOGLE_KEEP_ALIVE_PAGE_KIND.UNKNOWN, state, probe };
    },
    (obs) => obs.kind !== GOOGLE_KEEP_ALIVE_PAGE_KIND.UNKNOWN,
    {
      pollIntervalMs: 500,
      initialTimeoutMs: 15_000,
      retryTimeoutMs: 15_000,
      fallbackURL: GOOGLE_KEEP_ALIVE_YOUTUBE_SHORTS_URL,
      getState: () => getGoogleBrowserState(node, navRefreshed),
      shouldRefresh: (state) =>
        isPageLoadingOrBlank(state) || isGoogleYouTubeBareShortsURL(String(state.url ?? '')),
      reload: (targetURL) => {
        reloadGoogleStalledPage(node, targetURL, 'YouTube 保活页面加载超时（可能网络波动）');
      },
    },
  );
  if (!res.matched && res.observation.kind === GOOGLE_KEEP_ALIVE_PAGE_KIND.UNKNOWN) {
    const st = res.observation.state;
    if (isPageLoadingOrBlank(st) || isGoogleYouTubeBareShortsURL(String(st.url ?? ''))) {
      throw new Error(ERR_GOOGLE_KEEP_ALIVE_PAGE_LOAD_TIMEOUT);
    }
  }
  return res.observation;
}

function googleKeepAliveExceptionOutcome(
  task: RuntimeTask,
  message: string,
  logMessage: string,
): NodeOutcome {
  if (logMessage.trim()) appendLog('warn', logMessage);
  const outcome = googleExceptionOutcome(message);
  outcome.signal = googleNextMaintenanceSignalAfter(task, NODE_KEEP_ALIVE);
  return outcome;
}

function googleKeepAlivePhoneExceptionOutcome(
  task: RuntimeTask,
  originalPhone: boolean,
  allowSMS: boolean,
): NodeOutcome {
  if (originalPhone) {
    return googleKeepAliveExceptionOutcome(
      task,
      '保活需要原手机',
      '打开 YouTube 需要原手机验证，跳过保活并继续收尾。',
    );
  }
  let logMsg = '打开 YouTube 需要绑定手机号，但未开启「允许接码」，跳过保活并继续收尾。';
  if (allowSMS && !task.config?.sms?.enabled) {
    logMsg =
      '打开 YouTube 需要绑定手机号，已开启「允许接码」但未启用短信服务，跳过保活并继续收尾。';
  }
  return googleKeepAliveExceptionOutcome(task, '保活需要绑定手机', logMsg);
}

function trySwitchGoogleKeepAliveChallengeAlternative(
  node: ControlNode,
  probe: GoogleLoginPageProbe,
  page: string,
): boolean {
  if (page === GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE || page === GOOGLE_LOGIN_PAGE.BOUND_PHONE) {
    if (!hasGoogleChallengeAlternateOption(node, probe.text)) {
      return false;
    }
  }
  try {
    if (trySelectGoogleAuthenticator(node, page)) return true;
  } catch {
    // try recovery email
  }
  const recoveryEmail = googleRuntimeRecoveryEmailValue();
  if (recoveryEmail) {
    let currentPage = page;
    try {
      currentPage = classifyGoogleLoginPage(probeGoogleLoginPage(node));
    } catch {
      // keep page
    }
    if (currentPage === GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL) return true;
    try {
      if (trySelectGoogleRecoveryEmail(node, currentPage)) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

function clickGoogleKeepAliveAccountOption(node: ControlNode, email: string): void {
  const lower = email.trim().toLowerCase();
  const els = browserQueryElements(
    { selector: '[data-identifier], [data-email]', visibleOnly: true, enabledOnly: true, max: 10 },
    node,
  );
  for (const el of els) {
    const attrs = (el.attributes ?? {}) as Record<string, string>;
    const candidate = String(attrs['data-identifier'] ?? attrs['data-email'] ?? el.text ?? '')
      .trim()
      .toLowerCase();
    if (candidate === lower) {
      browserClick({ selector: `[data-identifier=${JSON.stringify(email)}]`, method: 'dom' }, node);
      return;
    }
  }
  browserClick(
    {
      selector: '[data-identifier], li button, li [role="link"], button, [role="link"]',
      pattern: '(?i)(use another account|使用其他账号|別のアカウントを使用|다른 계정 사용)',
      method: 'dom',
    },
    node,
  );
}

function confirmGoogleKeepAliveIdentifier(
  node: ControlNode,
  _probe: GoogleLoginPageProbe,
): void {
  const nextPattern =
    '(?i)^\\s*(next|continue|下一步|继续|次へ|続行|ถัดไป|ดำเนินการต่อ|berikutnya|lanjutkan|tiếp theo|tiếp tục|다음)\\s*$';
  const clicked = waitAndClickGooglePrimaryOrFallback(
    node,
    ['#identifierNext button', 'div[jsname="Njthtb"] button', 'button[type="submit"]'],
    'button, [role="button"]',
    nextPattern,
  );
  if (!clicked) {
    browserClick({ selector: 'button, [role="button"]', pattern: nextPattern, method: 'dom' }, node);
  }
}

function submitGoogleKeepAlivePassword(node: ControlNode, primaryPassword: string): void {
  const primary = primaryPassword.trim();
  submitGooglePassword(node, primary);
  const obs = waitGoogleKeepAlivePage(node);
  if (obs.kind === GOOGLE_KEEP_ALIVE_PAGE_KIND.GOOGLE && obs.probe) {
    const page = classifyGoogleLoginPage(obs.probe);
    if (page === GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED || page === GOOGLE_LOGIN_PAGE.PASSWORD) {
      const fallback = stateValue(STATE_DB_PASSWORD);
      if (fallback && fallback !== primary) {
        appendLog('warn', '保活二次验证当前密码失败，尝试使用账号池已有密码重试。');
        submitGooglePassword(node, fallback);
      }
    }
  }
}

function handleGoogleKeepAliveChallengePage(
  task: RuntimeTask,
  node: ControlNode,
  probe: GoogleLoginPageProbe,
  allowSMS: boolean,
  shortsNavState: { attempts: number },
): { outcome: NodeOutcome; stopped: boolean } {
  if (isGoogleUplevelingSelectionPage(probe)) {
    if (!allowSMS) {
      return {
        outcome: googleKeepAlivePhoneExceptionOutcome(task, false, false),
        stopped: true,
      };
    }
    appendLog('info', '保活遇到 Google 验证方式选择页，正在选择手机号验证。');
    clickGoogleUplevelingPhoneOption(node);
    return { outcome: { status: 'complete' }, stopped: false };
  }

  const page = classifyGoogleLoginPage(probe);
  switch (page) {
    case GOOGLE_LOGIN_PAGE.COMPLETE:
      if (shortsNavState.attempts >= 3) {
        return {
          outcome: failedOutcome(new Error(`验证完成后多次跳转仍未进入 YouTube Shorts: ${probe.url}`)),
          stopped: true,
        };
      }
      shortsNavState.attempts++;
      try {
        openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_KEEP_ALIVE_YOUTUBE_SHORTS_URL);
      } catch (err) {
        const wrapped = new Error(`重新打开 YouTube Shorts 失败: ${errorMessage(err)}`);
        if (
          isGoogleKeepAliveDefiniteProxyError(wrapped) ||
          isGoogleKeepAliveAmbiguousTimeoutError(wrapped)
        ) {
          throw wrapped;
        }
        return { outcome: failedOutcome(wrapped), stopped: true };
      }
      return { outcome: { status: 'complete' }, stopped: false };

    case GOOGLE_LOGIN_PAGE.NEW_PHONE: {
      if (!allowSMS) {
        return {
          outcome: googleKeepAlivePhoneExceptionOutcome(task, false, false),
          stopped: true,
        };
      }
      try {
        const handled = verifyGoogleNewPhoneWithPolicy(node, Boolean(task.config?.sms?.enabled));
        if (!handled) {
          return {
            outcome: googleKeepAlivePhoneExceptionOutcome(task, false, true),
            stopped: true,
          };
        }
        return { outcome: { status: 'complete' }, stopped: false };
      } catch (phoneErr) {
        if (googleErrorCodeFromError(phoneErr) === GOOGLE_ERROR_CODE.ORIGINAL_PHONE_REQUIRED) {
          return {
            outcome: googleKeepAlivePhoneExceptionOutcome(task, true, true),
            stopped: true,
          };
        }
        if (errorMessage(phoneErr).includes(ERR_GOOGLE_GCP_QR_CODE_CHALLENGE)) {
          return {
            outcome: googleKeepAliveExceptionOutcome(
              task,
              '保活需要扫码验证',
              '保活手机验证跳转至二维码扫码页，跳过保活。',
            ),
            stopped: true,
          };
        }
        return {
          outcome: failedOutcome(new Error(`保活绑定手机短信验证失败: ${errorMessage(phoneErr)}`)),
          stopped: true,
        };
      }
    }

    case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
    case GOOGLE_LOGIN_PAGE.BOUND_PHONE:
      if (trySwitchGoogleKeepAliveChallengeAlternative(node, probe, page)) {
        return { outcome: { status: 'complete' }, stopped: false };
      }
      try {
        const handled = verifyGoogleOriginalOrBoundPhone(node, probe, page);
        if (!handled) {
          return {
            outcome: googleKeepAlivePhoneExceptionOutcome(task, true, allowSMS),
            stopped: true,
          };
        }
        return { outcome: { status: 'complete' }, stopped: false };
      } catch (phoneErr) {
        return {
          outcome: googleKeepAliveExceptionOutcome(
            task,
            '保活需要原手机',
            `保活原手机验证未通过（${errorMessage(phoneErr)}），跳过保活。`,
          ),
          stopped: true,
        };
      }

    case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
      return {
        outcome: googleKeepAliveExceptionOutcome(
          task,
          '保活手机验证限流',
          `保活遇到 Google 手机验证限流（${googlePhoneTerminalError(probe)}），跳过保活。`,
        ),
        stopped: true,
      };
    case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
      return {
        outcome: googleKeepAliveExceptionOutcome(
          task,
          '保活遇到异常活动风控',
          '保活遇到 Google 账号异常活动风控（已被强制登出），跳过保活。',
        ),
        stopped: true,
      };
    case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
      return {
        outcome: googleKeepAliveExceptionOutcome(
          task,
          '保活遇到身份验证风控',
          '保活遇到 Google 身份验证拒绝，跳过保活。',
        ),
        stopped: true,
      };
    case GOOGLE_LOGIN_PAGE.QR_CODE:
      if (trySwitchGoogleKeepAliveChallengeAlternative(node, probe, page)) {
        return { outcome: { status: 'complete' }, stopped: false };
      }
      return {
        outcome: googleKeepAliveExceptionOutcome(
          task,
          '保活需要扫码验证',
          '保活遇到 Google 二维码扫码验证，跳过保活。',
        ),
        stopped: true,
      };
    case GOOGLE_LOGIN_PAGE.FACE_VERIFICATION:
      return {
        outcome: googleKeepAliveExceptionOutcome(
          task,
          '保活需要人脸验证',
          '保活遇到 Google 人脸验证，跳过保活。',
        ),
        stopped: true,
      };
    case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
      return {
        outcome: googleKeepAliveExceptionOutcome(
          task,
          '保活需要邮箱验证',
          '保活遇到 Google 邮箱验证码挑战，跳过保活。',
        ),
        stopped: true,
      };
    case GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT: {
      const binding = requireAccountBinding();
      if (!String(binding.account.email ?? '').trim()) {
        return { outcome: failedOutcome(new Error('Google 账号未绑定')), stopped: true };
      }
      clickGoogleKeepAliveAccountOption(node, binding.account.email);
      return { outcome: { status: 'complete' }, stopped: false };
    }
    case GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER:
      confirmGoogleKeepAliveIdentifier(node, probe);
      return { outcome: { status: 'complete' }, stopped: false };
    case GOOGLE_LOGIN_PAGE.IDENTIFIER: {
      const binding = requireAccountBinding();
      submitGoogleIdentifier(node, binding.account.email);
      return { outcome: { status: 'complete' }, stopped: false };
    }
    case GOOGLE_LOGIN_PAGE.PASSWORD: {
      const binding = requireAccountBinding();
      const pwd = String(binding.account.password ?? '').trim();
      if (!pwd) {
        return {
          outcome: failedOutcome(new Error('保活二次验证需要 Google 账号密码，但账号未保存密码')),
          stopped: true,
        };
      }
      submitGoogleKeepAlivePassword(node, pwd);
      return { outcome: { status: 'complete' }, stopped: false };
    }
    case GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED:
      return {
        outcome: failedOutcome(new Error('保活二次验证 Google 密码错误或已变更')),
        stopped: true,
      };
    case GOOGLE_LOGIN_PAGE.TWO_FA: {
      const binding = requireAccountBinding();
      const twoFAResult = tryGoogleTwoFA(node, binding.account.email);
      if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.SUBMITTED) {
        return { outcome: { status: 'complete' }, stopped: false };
      }
      if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.REJECTED) {
        return {
          outcome: failedOutcome(
            new Error(twoFAResult.reason.trim() || 'Google 2FA 验证码连续验证被拒绝'),
          ),
          stopped: true,
        };
      }
      if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.ERROR) {
        return {
          outcome: failedOutcome(new Error(twoFAResult.reason.trim() || '执行 Google 2FA 验证失败')),
          stopped: true,
        };
      }
      return {
        outcome: googleKeepAliveExceptionOutcome(
          task,
          '保活需要 2FA 验证',
          '保活需要 2FA 验证但未配置可用验证器密钥，跳过保活。',
        ),
        stopped: true,
      };
    }
    case GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL: {
      const recoveryEmail = googleRuntimeRecoveryEmailValue();
      if (!recoveryEmail) {
        return {
          outcome: googleKeepAliveExceptionOutcome(
            task,
            '保活需要确认辅助邮箱',
            '保活需要确认辅助邮箱，但账号未配置辅助邮箱，跳过保活。',
          ),
          stopped: true,
        };
      }
      submitGoogleRecoveryEmail(node, recoveryEmail);
      return { outcome: { status: 'complete' }, stopped: false };
    }
    case GOOGLE_LOGIN_PAGE.DEVICE_PROMPT:
    case GOOGLE_LOGIN_PAGE.SELECTION:
      if (trySwitchGoogleKeepAliveChallengeAlternative(node, probe, page)) {
        return { outcome: { status: 'complete' }, stopped: false };
      }
      return {
        outcome: googleKeepAliveExceptionOutcome(
          task,
          '保活需要人工确认',
          '保活遇到设备确认/验证方式选择且无可切换方式，跳过保活。',
        ),
        stopped: true,
      };
    case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
      solveGoogleHumanVerification(node, probe);
      return { outcome: { status: 'complete' }, stopped: false };
    case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
      dismissGoogleRecoveryOptions(node, probe);
      return { outcome: { status: 'complete' }, stopped: false };
    case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
      dismissGoogleHomeAddress(node, probe);
      return { outcome: { status: 'complete' }, stopped: false };
    case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
      dismissGoogleProfilePicture(node, probe);
      return { outcome: { status: 'complete' }, stopped: false };
    case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
      dismissGooglePasskeyEnrollment(node, probe);
      return { outcome: { status: 'complete' }, stopped: false };
    case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
      dismissGoogleSelfiePrecollection(node, probe);
      return { outcome: { status: 'complete' }, stopped: false };
    case GOOGLE_LOGIN_PAGE.BIRTHDAY:
      completeGoogleBirthdayInterstitial(node, probe);
      return { outcome: { status: 'complete' }, stopped: false };
    case GOOGLE_LOGIN_PAGE.DISABLED:
    case GOOGLE_LOGIN_PAGE.INVALID:
      return {
        outcome: failedOutcome(
          new Error(`保活检测到 Google 账号失效（${googleLoginPageLabel(page)}）: ${probe.url}`),
        ),
        stopped: true,
      };
    default:
      return {
        outcome: googleKeepAliveExceptionOutcome(
          task,
          '保活遇到不支持的验证',
          `保活遇到无法自动处理的验证页（${googleLoginPageLabel(page)}），跳过保活。`,
        ),
        stopped: true,
      };
  }
}

function ensureGoogleYouTubeShortsReadyOnce(
  task: RuntimeTask,
  node: ControlNode,
  allowSMS: boolean,
  openInitial: boolean,
  flags: { serviceLoginAttempted: boolean; watchHistoryAttempted: boolean },
): { outcome: NodeOutcome; done: boolean } {
  if (openInitial) {
    try {
      openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_KEEP_ALIVE_YOUTUBE_SHORTS_URL);
    } catch (err) {
      throw new Error(`打开 YouTube Shorts 失败: ${errorMessage(err)}`);
    }
  }
  const shortsNavState = { attempts: 0 };
  let consentClicks = 0;

  for (let attempts = 0; attempts < 16; attempts++) {
    const obs = waitGoogleKeepAlivePage(node);
    if (obs.kind === GOOGLE_KEEP_ALIVE_PAGE_KIND.CONSENT) {
      if (consentClicks >= 2) {
        return {
          outcome: failedOutcome(new Error(`YouTube Cookie 同意页未能通过: ${obs.state.url}`)),
          done: true,
        };
      }
      consentClicks++;
      appendLog('info', '检测到 YouTube Cookie 同意页，正在点击接受。');
      acceptGoogleYouTubeConsentPage(node);
      continue;
    }
    if (obs.kind === GOOGLE_KEEP_ALIVE_PAGE_KIND.YOUTUBE) {
      if (consentClicks < 2 && tryDismissYouTubeConsentLightbox(node)) {
        consentClicks++;
        appendLog('info', '检测到 YouTube 站内 Cookie 同意弹窗，已点击接受。');
        continue;
      }
      if (!flags.serviceLoginAttempted && isYouTubePageSignedOut(node)) {
        flags.serviceLoginAttempted = true;
        appendLog('info', '检测到 YouTube 页面尚未同步 Google 登录态，正在进入 YouTube 登录同步。');
        openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_KEEP_ALIVE_YOUTUBE_SERVICE_LOGIN_URL);
        continue;
      }
      const curURL = String(obs.state.url ?? '');
      if (isGoogleYouTubeFeedHistoryURL(curURL)) {
        enableGoogleYouTubeWatchHistoryOnFeedPage(node, obs.state);
        appendLog('info', '已开启 YouTube 观看记录，正在重新打开 YouTube Shorts。');
        openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_KEEP_ALIVE_YOUTUBE_SHORTS_URL);
        continue;
      }
      if (isGoogleYouTubeWatchHistoryOffPage(node, obs.state)) {
        if (!flags.watchHistoryAttempted) {
          flags.watchHistoryAttempted = true;
          appendLog('info', '检测到 YouTube 观看记录已关闭，正在前往历史记录页开启观看记录。');
          openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_KEEP_ALIVE_YOUTUBE_HISTORY_URL);
          continue;
        }
        return {
          outcome: failedOutcome(new Error(`YouTube 观看记录已关闭，无法加载 Shorts 推荐视频: ${curURL}`)),
          done: true,
        };
      }
      if (!isGoogleYouTubeShortsVideoURL(curURL)) {
        if (shortsNavState.attempts >= 3) {
          return {
            outcome: failedOutcome(new Error(`未能进入 YouTube Shorts 视频播放页，当前页面: ${curURL}`)),
            done: true,
          };
        }
        shortsNavState.attempts++;
        openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_KEEP_ALIVE_YOUTUBE_SHORTS_URL);
        continue;
      }
      return { outcome: { status: 'complete' }, done: false };
    }
    if (obs.kind === GOOGLE_KEEP_ALIVE_PAGE_KIND.GOOGLE && obs.probe) {
      const res = handleGoogleKeepAliveChallengePage(
        task,
        node,
        obs.probe,
        allowSMS,
        shortsNavState,
      );
      if (res.stopped) return { outcome: res.outcome, done: true };
      continue;
    }
    return {
      outcome: failedOutcome(new Error(`打开 YouTube Shorts 停留在未识别页面: ${obs.state.url}`)),
      done: true,
    };
  }
  return {
    outcome: failedOutcome(new Error('打开 YouTube Shorts 并处理验证次数超限')),
    done: true,
  };
}

function ensureGoogleYouTubeShortsReady(
  task: RuntimeTask,
  node: ControlNode,
  allowSMS: boolean,
  openInitial: boolean,
  flags: { serviceLoginAttempted: boolean; watchHistoryAttempted: boolean },
  failover: GoogleKeepAliveProxyFailover,
): { outcome: NodeOutcome; done: boolean } {
  let needOpen = openInitial;
  for (;;) {
    const prevService = flags.serviceLoginAttempted;
    const prevHistory = flags.watchHistoryAttempted;
    try {
      const res = ensureGoogleYouTubeShortsReadyOnce(task, node, allowSMS, needOpen, flags);
      if (!res.done) failover.markHealthy();
      return res;
    } catch (err) {
      if (failover.tryRecover(node, err)) {
        flags.serviceLoginAttempted = prevService;
        flags.watchHistoryAttempted = prevHistory;
        needOpen = true;
        continue;
      }
      return { outcome: failedOutcome(err), done: true };
    }
  }
}

function readGoogleKeepAliveStateWithProxyFailover(
  task: RuntimeTask,
  node: ControlNode,
  allowSMS: boolean,
  navRefreshed: { done: boolean },
  flags: { serviceLoginAttempted: boolean; watchHistoryAttempted: boolean },
  failover: GoogleKeepAliveProxyFailover,
): { state: BrowserState; outcome: NodeOutcome; done: boolean; recovered: boolean } {
  let recovered = false;
  for (;;) {
    try {
      const state = getGoogleBrowserState(node, navRefreshed);
      return { state, outcome: { status: 'complete' }, done: false, recovered };
    } catch (err) {
      if (!failover.tryRecover(node, err)) {
        return {
          state: { url: '', title: '' },
          outcome: failedOutcome(new Error(`刷油管保活读取页面状态失败: ${errorMessage(err)}`)),
          done: true,
          recovered,
        };
      }
      navRefreshed.done = false;
      const ready = ensureGoogleYouTubeShortsReady(task, node, allowSMS, true, flags, failover);
      if (ready.done) {
        return {
          state: { url: '', title: '' },
          outcome: ready.outcome,
          done: true,
          recovered,
        };
      }
      recovered = true;
    }
  }
}

function nextGoogleKeepAliveScrollWaitMs(remainingMs: number): number {
  const minSec = Math.floor(GOOGLE_KEEP_ALIVE_SCROLL_MIN_INTERVAL_MS / 1000);
  const maxSec = Math.floor(GOOGLE_KEEP_ALIVE_SCROLL_MAX_INTERVAL_MS / 1000);
  let waitMs = cryptoRandInt(minSec, maxSec) * 1000;
  if (waitMs <= 0) waitMs = 1000;
  if (remainingMs > 0 && waitMs > remainingMs) return remainingMs;
  return waitMs;
}

export function executeKeepAlive(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const cfgModule = taskModuleConfig(task);
  if (!googleAnyKeepAliveEnabled(cfgModule)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_KEEP_ALIVE),
    };
  }
  try {
    const node = requireBrowserNode();
    const durationMinutes = keepAliveYouTubeDurationMinutesFromModuleConfig(cfgModule);
    const allowSMS = googleModuleBool(cfgModule, MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ALLOW_SMS);

    appendLog(
      'info',
      `正在打开 YouTube Shorts 开始保活（计划时长 ${durationMinutes} 分钟，允许接码: ${allowSMS}）。`,
    );
    const flags = { serviceLoginAttempted: false, watchHistoryAttempted: false };
    const failover = new GoogleKeepAliveProxyFailover(task);
    const ready0 = ensureGoogleYouTubeShortsReady(task, node, allowSMS, true, flags, failover);
    if (ready0.done) return ready0.outcome;

    const totalMs = durationMinutes * 60_000;
    const startedAt = Date.now();
    const deadline = startedAt + totalMs;
    let nextStatusLogAt = startedAt + GOOGLE_KEEP_ALIVE_STATUS_LOG_INTERVAL_MS;
    let scrollCount = 0;
    const navRefreshed = { done: false };
    let lastScrolledURL = '';
    let unchangedScrolls = 0;

    for (;;) {
      const now0 = Date.now();
      const remaining = deadline - now0;
      if (remaining <= 0) break;
      runtimeSleep(nextGoogleKeepAliveScrollWaitMs(remaining));
      if (Date.now() >= deadline) break;

      let stateRes = readGoogleKeepAliveStateWithProxyFailover(
        task,
        node,
        allowSMS,
        navRefreshed,
        flags,
        failover,
      );
      if (stateRes.done) return stateRes.outcome;
      let state = stateRes.state;
      if (stateRes.recovered) {
        unchangedScrolls = 0;
        lastScrolledURL = '';
      }

      const curURLText = String(state.url ?? '');
      const curBodyText = String(state.text ?? '');
      if (!isGoogleYouTubeShortsVideoURL(curURLText) || isGoogleYouTubeWatchHistoryOffText(curBodyText)) {
        const needOpenShorts =
          isGoogleYouTubeContentHost(curURLText) && !isGoogleYouTubeWatchHistoryOffText(curBodyText);
        const ready1 = ensureGoogleYouTubeShortsReady(
          task,
          node,
          allowSMS,
          needOpenShorts,
          flags,
          failover,
        );
        if (ready1.done) return ready1.outcome;
        navRefreshed.done = false;
        unchangedScrolls = 0;
        lastScrolledURL = '';
        stateRes = readGoogleKeepAliveStateWithProxyFailover(
          task,
          node,
          allowSMS,
          navRefreshed,
          flags,
          failover,
        );
        if (stateRes.done) return stateRes.outcome;
        state = stateRes.state;
      }

      let currentURL = String(state.url ?? '').trim();
      if (lastScrolledURL) {
        if (currentURL === lastScrolledURL) unchangedScrolls++;
        else unchangedScrolls = 0;
      }
      if (unchangedScrolls >= GOOGLE_KEEP_ALIVE_STUCK_SCROLL_RELOAD_THRESHOLD) {
        appendLog(
          'warn',
          `检测到 YouTube Shorts 连续 ${unchangedScrolls} 次滚动未切换视频（${currentURL}），正在重新打开 Shorts 刷新视频流。`,
        );
        const ready2 = ensureGoogleYouTubeShortsReady(task, node, allowSMS, true, flags, failover);
        if (ready2.done) return ready2.outcome;
        navRefreshed.done = false;
        unchangedScrolls = 0;
        lastScrolledURL = '';
        stateRes = readGoogleKeepAliveStateWithProxyFailover(
          task,
          node,
          allowSMS,
          navRefreshed,
          flags,
          failover,
        );
        if (stateRes.done) return stateRes.outcome;
        state = stateRes.state;
        currentURL = String(state.url ?? '').trim();
      }

      const deltaY = cryptoRandInt(GOOGLE_KEEP_ALIVE_SCROLL_DELTA_MIN, GOOGLE_KEEP_ALIVE_SCROLL_DELTA_MAX);
      const durationMs = cryptoRandInt(
        GOOGLE_KEEP_ALIVE_SCROLL_DURATION_MIN_MS,
        GOOGLE_KEEP_ALIVE_SCROLL_DURATION_MAX_MS,
      );
      try {
        browserWheel({ deltaY, durationMs }, node);
      } catch (err) {
        return failedOutcome(new Error(`刷油管保活滚动滚轮失败: ${errorMessage(err)}`));
      }
      lastScrolledURL = currentURL;
      scrollCount++;

      const now1 = Date.now();
      if (now1 >= nextStatusLogAt && now1 < deadline) {
        const elapsedMinutes = Math.floor((now1 - startedAt) / 60_000);
        appendLog(
          'info',
          `刷油管保活状态：已运行 ${elapsedMinutes}/${durationMinutes} 分钟，累计滚动 ${scrollCount} 次，当前页面：${String(state.url ?? '').trim()}。`,
        );
        while (nextStatusLogAt <= now1) {
          nextStatusLogAt += GOOGLE_KEEP_ALIVE_STATUS_LOG_INTERVAL_MS;
        }
      }
    }

    const elapsedMinutes = Math.floor((Date.now() - startedAt) / 60_000);
    appendLog(
      'info',
      `刷油管保活已完成：共运行 ${elapsedMinutes}/${durationMinutes} 分钟，累计滚动 ${scrollCount} 次。`,
    );
    return {
      status: 'complete',
      resultMessage: `刷油管保活已完成（${durationMinutes} 分钟）`,
      signal: googleNextMaintenanceSignalAfter(task, NODE_KEEP_ALIVE),
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeProtocolKeepAlive(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleAnyKeepAliveEnabled(taskModuleConfig(task))) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_KEEP_ALIVE),
    };
  }
  if (!googleProtocolHasBrowser()) {
    appendLog('info', '已开启刷油管保活，正在启动浏览器执行。');
  }
  return googleProtocolWrapBrowserNode(() => executeKeepAlive(req));
}
