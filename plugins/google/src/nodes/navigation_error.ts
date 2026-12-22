import {
  browserOpenURL,
  browserOpenURLNoWait,
  type BrowserActionResult,
  type BrowserState,
  type ControlNode,
} from '@am/compat';
import {
  appendLog,
  errorMessage,
  setStateString,
  stateValue,
  STATE_NAV_PROTOCOL_RETRIED_URL,
} from '../runtime.ts';
export { STATE_NAV_PROTOCOL_RETRIED_URL };
import { getBrowserStateSafe, normalizeReloadableURL } from './transition.ts';

const TRANSIENT_NAV_ERROR_PATTERNS = [
  'ns_error_net_interrupt',
  'ns_error_net_reset',
  'ns_error_net_timeout',
  'ns_error_connection_refused',
  'ns_error_proxy_',
  'ns_error_unknown_host',
  'err_network_',
  'err_connection_',
  'err_proxy_',
  'err_tunnel_',
  'err_timed_out',
  'err_name_not_resolved',
  'err_ssl_',
  'err_empty_response',
  'err_http2_',
  'err_quic_',
  'neterror',
  'connection reset',
  'connection refused',
  'connection closed',
  'proxy server',
  'timed out',
  'timeout',
];

const NAV_ERROR_URL_RE = /https?:\/\/[^\s"'<>)]+/g;

export function isGoogleNetworkProtocolNavigationError(raw: string): boolean {
  const lower = String(raw ?? '').trim().toLowerCase();
  if (!lower) return false;
  return TRANSIENT_NAV_ERROR_PATTERNS.some((p) => lower.includes(p));
}

export function extractGoogleNavigationErrorURL(
  navErr: string,
  lastErrURL: string,
  currentURL: string,
): string {
  for (const candidate of [lastErrURL, currentURL]) {
    const normalized = normalizeReloadableURL(candidate);
    if (normalized) return normalized;
  }
  const matches = String(navErr ?? '').match(NAV_ERROR_URL_RE) ?? [];
  for (const match of matches) {
    const normalized = normalizeReloadableURL(match);
    if (normalized) return normalized;
  }
  return '';
}

export function googleNavigationErrorFromState(state: BrowserState): {
  navErr: string;
  failedURL: string;
  hasErr: boolean;
} {
  if (String(state.pendingUrl ?? '').trim() !== '') {
    return { navErr: '', failedURL: '', hasErr: false };
  }
  const navErr = String(state.lastNavigationError ?? '').trim();
  if (!navErr) {
    return { navErr: '', failedURL: '', hasErr: false };
  }
  const failedURL = extractGoogleNavigationErrorURL(
    navErr,
    String(state.lastNavigationErrorUrl ?? ''),
    String(state.url ?? ''),
  );
  return { navErr, failedURL, hasErr: true };
}

function googleNavProtocolRetryKey(node: ControlNode, failedURL: string): string {
  return `${String(node.id ?? '').trim()}|${String(failedURL ?? '').trim()}`;
}

export interface NavRetryFlag {
  retried?: boolean;
  done?: boolean;
  value?: boolean;
}

function hasRetriedGoogleNavProtocolError(
  node: ControlNode,
  failedURL: string,
  localRefreshed?: NavRetryFlag,
): boolean {
  if (localRefreshed?.retried || localRefreshed?.done || localRefreshed?.value) return true;
  const recorded = stateValue(STATE_NAV_PROTOCOL_RETRIED_URL);
  return Boolean(recorded) && recorded === googleNavProtocolRetryKey(node, failedURL);
}

function markRetriedGoogleNavProtocolError(
  node: ControlNode,
  failedURL: string,
  localRefreshed?: NavRetryFlag,
): void {
  if (localRefreshed) {
    localRefreshed.retried = true;
    if ('done' in localRefreshed) localRefreshed.done = true;
    if ('value' in localRefreshed) localRefreshed.value = true;
  }
  setStateString(STATE_NAV_PROTOCOL_RETRIED_URL, googleNavProtocolRetryKey(node, failedURL));
}

function clearRetriedGoogleNavProtocolErrorIfNavigatedAway(
  node: ControlNode,
  state: BrowserState,
): void {
  if (String(state.lastNavigationError ?? '').trim() !== '' || String(state.pendingUrl ?? '').trim() !== '') {
    return;
  }
  const curURL = String(state.url ?? '').trim();
  if (!curURL) return;
  const recorded = stateValue(STATE_NAV_PROTOCOL_RETRIED_URL);
  if (!recorded) return;
  if (recorded !== googleNavProtocolRetryKey(node, curURL)) {
    setStateString(STATE_NAV_PROTOCOL_RETRIED_URL, '');
  }
}

function formatGoogleNavigationError(prefix: string, navErr: string, failedURL: string): Error {
  if (failedURL && !navErr.includes(failedURL)) {
    return new Error(`${prefix}: ${navErr}（${failedURL}）`);
  }
  return new Error(`${prefix}: ${navErr}`);
}

export function openGoogleURLWithNetworkProtocolRetry(
  node: ControlNode,
  targetURL: string,
): BrowserActionResult {
  try {
    return browserOpenURLNoWait(targetURL, node);
  } catch (err) {
    // Fallback to openURL if openURLNoWait is unavailable, retrying once on transient nav error.
    try {
      return browserOpenURL(targetURL, node);
    } catch (openErr) {
      if (!isGoogleNetworkProtocolNavigationError(errorMessage(openErr))) {
        throw openErr;
      }
      appendLog('info', `检测到浏览器网络协议错误（${String(targetURL).trim()}），正在自动刷新页面重试一次。`);
      return browserOpenURL(targetURL, node);
    }
    void err;
  }
}

export function recoverGoogleNavigationError(
  node: ControlNode,
  navErr: string,
  failedURL: string,
  localRefreshed?: NavRetryFlag,
): void {
  const trimmedErr = String(navErr ?? '').trim();
  if (!trimmedErr) return;
  if (!isGoogleNetworkProtocolNavigationError(trimmedErr)) {
    throw formatGoogleNavigationError('Google 页面导航失败', trimmedErr, failedURL);
  }
  if (!failedURL) {
    throw formatGoogleNavigationError('Google 页面遇到网络协议错误且无法确定刷新地址', trimmedErr, failedURL);
  }
  if (hasRetriedGoogleNavProtocolError(node, failedURL, localRefreshed)) {
    throw formatGoogleNavigationError('Google 页面网络协议错误在自动刷新重试后仍未恢复', trimmedErr, failedURL);
  }
  markRetriedGoogleNavProtocolError(node, failedURL, localRefreshed);
  appendLog('info', `检测到浏览器网络协议错误（${failedURL}），正在自动刷新页面重试一次。`);
  try {
    openGoogleURLWithNetworkProtocolRetry(node, failedURL);
  } catch (err) {
    throw new Error(`浏览器网络协议错误自动刷新失败（${failedURL}）: ${errorMessage(err)}`);
  }
}

export function getGoogleBrowserState(
  node: ControlNode,
  localRefreshed?: NavRetryFlag,
): BrowserState {
  const state = getBrowserStateSafe(node);
  const { navErr, failedURL, hasErr } = googleNavigationErrorFromState(state);
  if (!hasErr) {
    clearRetriedGoogleNavProtocolErrorIfNavigatedAway(node, state);
    return state;
  }
  recoverGoogleNavigationError(node, navErr, failedURL, localRefreshed);
  const refreshedState = getBrowserStateSafe(node);
  const after = googleNavigationErrorFromState(refreshedState);
  if (after.hasErr) {
    throw formatGoogleNavigationError(
      'Google 页面网络协议错误在自动刷新重试后仍未恢复',
      after.navErr,
      after.failedURL,
    );
  }
  return refreshedState;
}

export function reloadGoogleStalledPage(
  node: ControlNode,
  targetURL: string,
  reason: string,
): void {
  const normalized = normalizeReloadableURL(targetURL);
  if (!normalized) {
    throw new Error(`${reason}且无法确定刷新地址`);
  }
  appendLog('warn', `${reason}（${normalized}），正在刷新页面重试一次。`);
  try {
    openGoogleURLWithNetworkProtocolRetry(node, normalized);
  } catch (err) {
    throw new Error(`${reason}，自动刷新页面失败（${normalized}）: ${errorMessage(err)}`);
  }
}
