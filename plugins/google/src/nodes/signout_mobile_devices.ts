import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserClick,
  browserGetHTML,
  browserGetState,
  browserQueryElements,
  type ControlNode,
} from '@am/compat';
import {
  MODULE_SETTING_SIGNOUT_BROWSER_SESSIONS_ENABLED,
  MODULE_SETTING_SIGNOUT_MOBILE_DEVICES_ENABLED,
  NODE_SIGNOUT_MOBILE_DEVICES,
} from '../contract.ts';
import {
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  taskModuleConfig,
} from '../runtime.ts';
import {
  GOOGLE_LOGIN_PAGE,
  classifyGoogleLoginPage,
  isGoogleIdentityVerificationRequired,
  isGoogleMyAccountHost,
  probeGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import {
  googleIdentityExceptionOutcome,
  isGoogleMaintenanceChallengePage,
  openGoogleMaintenancePage,
  resolveGoogleMaintenanceIdentityChallenge,
} from './maintenance.ts';
import {
  getGoogleBrowserState,
  openGoogleURLWithNetworkProtocolRetry,
} from './navigation_error.ts';
import { extractGoogleInitDataArray, googleDeviceJSONInt } from './protocol_client.ts';
import {
  BROWSER_TRANSITION_PENDING,
  BROWSER_TRANSITION_REACHED,
  runBrowserTransition,
} from './transition.ts';

const GOOGLE_DEVICE_ACTIVITY_URL = 'https://myaccount.google.com/device-activity?hl=en';
const GOOGLE_DEVICE_ACTIVITY_HTML_MAX_LENGTH = 4_000_000;
const GOOGLE_DEVICE_FORM_FACTOR_DESKTOP = 1;
const GOOGLE_DEVICE_FORM_FACTOR_PHONE = 2;
const GOOGLE_DEVICE_SIGNOUT_BUTTON_SELECTOR = '#cEoysc button';
const GOOGLE_DEVICE_DETAIL_TOOLBAR_SELECTOR = '[role="toolbar"] button';
const GOOGLE_DEVICE_SIGNOUT_CONFIRM_PRIMARY_SELECTOR =
  '[role="dialog"] > [jsname="c6xFrd"] button[data-id="EBS5u"]';
const GOOGLE_DEVICE_SIGNOUT_CONFIRM_FALLBACK_SELECTOR = '[role="dialog"] button[data-id="EBS5u"]';
const GOOGLE_DEVICE_SIGNOUT_CONFIRM_MDC_SELECTOR =
  '[role="dialog"] button[data-mdc-dialog-action="ok"]';

const GOOGLE_DEVICE_DETAIL_CLICK_WAIT_TIMEOUT_MS = 4_000;
const GOOGLE_DEVICE_DETAIL_READY_TIMEOUT_MS = 15_000;
const GOOGLE_DEVICE_SIGNOUT_CONFIRM_WAIT_TIMEOUT_MS = 15_000;

export interface GoogleMobileDeviceSession {
  id: string;
  name: string;
}

export interface GoogleDeviceSignoutTargets {
  mobileDevices: boolean;
  browserSessions: boolean;
  any(): boolean;
  stageLabel(): string;
  targetDescription(): string;
  matchesFormFactor(formFactor: number): boolean;
}

export function googleDeviceSignoutTargetsFromModule(
  values: Record<string, unknown> | undefined,
): GoogleDeviceSignoutTargets {
  const mobileDevices = googleModuleBool(values, MODULE_SETTING_SIGNOUT_MOBILE_DEVICES_ENABLED);
  const browserSessions = googleModuleBool(values, MODULE_SETTING_SIGNOUT_BROWSER_SESSIONS_ENABLED);
  return {
    mobileDevices,
    browserSessions,
    any: () => mobileDevices || browserSessions,
    stageLabel: () => {
      if (mobileDevices && browserSessions) return '登出设备与会话';
      if (browserSessions) return '登出浏览器会话';
      return '登出手机设备';
    },
    targetDescription: () => {
      if (mobileDevices && browserSessions) return '在线手机设备及其他浏览器会话';
      if (browserSessions) return '其他在线浏览器会话';
      return '在线手机设备';
    },
    matchesFormFactor: (formFactor: number) => {
      if (mobileDevices && formFactor === GOOGLE_DEVICE_FORM_FACTOR_PHONE) return true;
      if (browserSessions && (formFactor === GOOGLE_DEVICE_FORM_FACTOR_DESKTOP || formFactor === 0)) {
        return true;
      }
      return false;
    },
  };
}

function isGoogleDeviceActivityListURL(rawURL: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    if (parsed.hostname.trim().toLowerCase() !== 'myaccount.google.com') return false;
    const path = parsed.pathname.trim().toLowerCase();
    return path === '/device-activity' || path === '/device-activity/';
  } catch {
    return false;
  }
}

function isGoogleDeviceActivityDetailURL(rawURL: string, deviceID: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    if (parsed.hostname.trim().toLowerCase() !== 'myaccount.google.com') return false;
    const expected = `/device-activity/id/${deviceID.trim().toLowerCase()}`;
    const path = parsed.pathname.trim().toLowerCase();
    return path === expected || path.startsWith(`${expected}/`);
  } catch {
    return false;
  }
}

function extractGoogleRAPTParam(rawURL: string): string {
  try {
    const parsed = new URL(rawURL.trim());
    return (parsed.searchParams.get('rapt') ?? '').trim();
  } catch {
    return '';
  }
}

function buildGoogleDeviceDetailURL(listURL: string, deviceID: string): string {
  const base = `https://myaccount.google.com/device-activity/id/${encodeURIComponent(deviceID.trim())}`;
  const q = new URLSearchParams();
  q.set('hl', 'en');
  const rapt = extractGoogleRAPTParam(listURL);
  if (rapt) q.set('rapt', rapt);
  return `${base}?${q.toString()}`;
}

function buildGoogleDeviceListReloadURL(listURL: string): string {
  try {
    const parsed = new URL(GOOGLE_DEVICE_ACTIVITY_URL);
    const rapt = extractGoogleRAPTParam(listURL);
    if (rapt) parsed.searchParams.set('rapt', rapt);
    return parsed.toString();
  } catch {
    return GOOGLE_DEVICE_ACTIVITY_URL;
  }
}

export function parseGoogleActiveDeviceSessions(
  rawHTML: string,
  targets: GoogleDeviceSignoutTargets,
): GoogleMobileDeviceSession[] {
  if (!targets.any()) return [];
  let payload: string;
  try {
    payload = extractGoogleInitDataArray(rawHTML, 'ds:0');
  } catch (err) {
    throw new Error(`解析 Google 设备管理数据失败: ${errorMessage(err)}`);
  }
  let root: unknown;
  try {
    root = JSON.parse(payload);
  } catch (err) {
    throw new Error(`反序列化 Google 设备管理数据失败: ${errorMessage(err)}`);
  }
  if (!Array.isArray(root) || root.length < 2 || root[1] == null) {
    return [];
  }
  if (!Array.isArray(root[1])) {
    throw new Error('Google 设备管理分组数据格式无效');
  }
  const seen = new Set<string>();
  const result: GoogleMobileDeviceSession[] = [];
  for (const group of root[1]) {
    if (!Array.isArray(group) || group.length < 3) continue;
    const groupFormFactor = googleDeviceJSONInt(group[0]);
    const sessions = group[2];
    if (!Array.isArray(sessions)) continue;
    for (const session of sessions) {
      if (!Array.isArray(session) || session.length <= 12) continue;
      const deviceID = typeof session[0] === 'string' ? session[0].trim() : '';
      if (!deviceID) continue;
      let sessionFormFactor = googleDeviceJSONInt(session[3]);
      if (sessionFormFactor === 0) sessionFormFactor = groupFormFactor;
      if (!targets.matchesFormFactor(sessionFormFactor)) continue;
      if (googleDeviceJSONInt(session[2]) === 1) continue;
      if (googleDeviceJSONInt(session[12]) !== 1) continue;
      if (seen.has(deviceID)) continue;
      seen.add(deviceID);
      const name = (typeof session[1] === 'string' ? session[1].trim() : '') || deviceID;
      result.push({ id: deviceID, name });
    }
  }
  return result;
}

export function parseGoogleActiveMobileDevices(rawHTML: string): GoogleMobileDeviceSession[] {
  return parseGoogleActiveDeviceSessions(rawHTML, {
    mobileDevices: true,
    browserSessions: false,
    any: () => true,
    stageLabel: () => '登出手机设备',
    targetDescription: () => '在线手机设备',
    matchesFormFactor: (ff: number) => ff === GOOGLE_DEVICE_FORM_FACTOR_PHONE,
  });
}

function waitGoogleDeviceActivityListReady(node: ControlNode): string {
  const navRefreshed = { done: false };
  try {
    const transition = runBrowserTransition<string>(
      { timeoutMs: 15_000, pollIntervalMs: 500 },
      null,
      () => {
        const state = getGoogleBrowserState(node, navRefreshed);
        const curURL = String(state.url ?? '').trim();
        if (!isGoogleDeviceActivityListURL(curURL) || String(state.pendingUrl ?? '').trim() !== '') {
          return '';
        }
        const ready = String(state.readyState ?? '').trim().toLowerCase();
        if ((ready === 'complete' || ready === 'interactive') && String(state.text ?? '').trim() !== '') {
          return curURL;
        }
        return '';
      },
      (curURL) => (curURL ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
    );
    return transition.observation;
  } catch (err) {
    throw new Error(`等待 Google 设备管理列表页加载失败: ${errorMessage(err)}`);
  }
}

function openGoogleDeviceActivityList(targetURL: string): {
  node: ControlNode;
  listURL: string;
  identityException: boolean;
} {
  const opened = openGoogleMaintenancePage(targetURL);
  const { node } = opened;
  const resolved = resolveGoogleMaintenanceIdentityChallenge(node, opened.probe, opened.page);
  if (resolved.identityException) {
    return { node, listURL: '', identityException: true };
  }
  if (resolved.page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
    throw new Error(`无法识别 Google 设备管理页面: ${resolved.probe.url}`);
  }
  const listURL = waitGoogleDeviceActivityListReady(node);
  return { node, listURL, identityException: false };
}

function fetchGoogleActiveDeviceSessions(
  node: ControlNode,
  targets: GoogleDeviceSignoutTargets,
): GoogleMobileDeviceSession[] {
  let html: string;
  try {
    html = browserGetHTML(GOOGLE_DEVICE_ACTIVITY_HTML_MAX_LENGTH, node);
  } catch (err) {
    throw new Error(`获取 Google 设备管理页面源码失败: ${errorMessage(err)}`);
  }
  return parseGoogleActiveDeviceSessions(html, targets);
}

function waitGoogleActiveDeviceSessionsCleared(
  node: ControlNode,
  targets: GoogleDeviceSignoutTargets,
): GoogleMobileDeviceSession[] {
  let lastRemaining: GoogleMobileDeviceSession[] = [];
  let lastParseErr: unknown = null;
  const navRefreshed = { done: false };
  try {
    const transition = runBrowserTransition<GoogleMobileDeviceSession[] | null>(
      { timeoutMs: 15_000, pollIntervalMs: 500 },
      null,
      () => {
        const state = getGoogleBrowserState(node, navRefreshed);
        if (
          !isGoogleDeviceActivityListURL(String(state.url ?? '')) ||
          String(state.pendingUrl ?? '').trim() !== ''
        ) {
          return null;
        }
        try {
          const remaining = fetchGoogleActiveDeviceSessions(node, targets);
          lastParseErr = null;
          lastRemaining = remaining;
          return remaining;
        } catch (parseErr) {
          lastParseErr = parseErr;
          return null;
        }
      },
      (remaining) =>
        lastParseErr == null && remaining !== null && remaining.length === 0
          ? BROWSER_TRANSITION_REACHED
          : BROWSER_TRANSITION_PENDING,
    );
    return transition.observation ?? [];
  } catch (err) {
    if (lastParseErr) throw lastParseErr;
    if (lastRemaining.length > 0) return lastRemaining;
    throw new Error(`核对 Google ${targets.stageLabel()}结果失败: ${errorMessage(err)}`);
  }
}

function openGoogleMobileDeviceDetail(
  node: ControlNode,
  listURL: string,
  deviceID: string,
): void {
  let state;
  try {
    state = browserGetState(node);
  } catch (err) {
    throw new Error(`读取设备列表页状态失败: ${errorMessage(err)}`);
  }
  if (isGoogleDeviceActivityListURL(String(state.url ?? ''))) {
    const selector = `a[data-device-id=${JSON.stringify(deviceID)}]`;
    let els;
    try {
      els = browserQueryElements({ selector, visibleOnly: true, enabledOnly: false, max: 1 }, node);
    } catch (err) {
      throw new Error(`查找手机设备 ${deviceID} 链接失败: ${errorMessage(err)}`);
    }
    if (els.length > 0) {
      try {
        browserClick({ selector, method: 'dom' }, node);
      } catch (err) {
        throw new Error(`打开手机设备 ${deviceID} 详情页失败: ${errorMessage(err)}`);
      }
      const navRefreshed = { done: false };
      let transition;
      try {
        transition = runBrowserTransition<boolean>(
          { timeoutMs: GOOGLE_DEVICE_DETAIL_CLICK_WAIT_TIMEOUT_MS, pollIntervalMs: 500 },
          null,
          () => {
            const cur = getGoogleBrowserState(node, navRefreshed);
            return (
              !isGoogleDeviceActivityListURL(String(cur.url ?? '')) ||
              String(cur.pendingUrl ?? '').trim() !== ''
            );
          },
          (navigated) => (navigated ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
        );
      } catch (err) {
        throw new Error(`等待手机设备 ${deviceID} 详情页跳转失败: ${errorMessage(err)}`);
      }
      if (transition.matched) return;
    }
  }
  const detailURL = buildGoogleDeviceDetailURL(listURL, deviceID);
  try {
    openGoogleURLWithNetworkProtocolRetry(node, detailURL);
  } catch (err) {
    throw new Error(`直接打开手机设备 ${deviceID} 详情页失败: ${errorMessage(err)}`);
  }
}

function waitGoogleMobileDeviceDetailReady(
  node: ControlNode,
  listURL: string,
  deviceID: string,
): { hasSignout: boolean; identityException: boolean } {
  let directFallbackTried = false;
  for (let attempts = 0; attempts < 3; attempts++) {
    type DetailState = {
      ready: boolean;
      hasSignout: boolean;
      challenge: boolean;
      probe?: GoogleLoginPageProbe;
      page?: string;
    };
    let transition;
    try {
      transition = runBrowserTransition<DetailState>(
        { timeoutMs: GOOGLE_DEVICE_DETAIL_READY_TIMEOUT_MS, pollIntervalMs: 500 },
        null,
        () => {
          const probe = probeGoogleLoginPage(node);
          const page = classifyGoogleLoginPage(probe);
          if (isGoogleIdentityVerificationRequired(probe) || isGoogleMaintenanceChallengePage(page)) {
            return { ready: false, hasSignout: false, challenge: true, probe, page };
          }
          if (!isGoogleDeviceActivityDetailURL(probe.url, deviceID)) {
            return { ready: false, hasSignout: false, challenge: false };
          }
          const els = browserQueryElements(
            {
              selectors: [GOOGLE_DEVICE_SIGNOUT_BUTTON_SELECTOR, GOOGLE_DEVICE_DETAIL_TOOLBAR_SELECTOR],
              visibleOnly: true,
              enabledOnly: false,
              max: 10,
            },
            node,
          );
          let hasSignout = false;
          let hasToolbar = false;
          for (const el of els) {
            if (el.selector === GOOGLE_DEVICE_SIGNOUT_BUTTON_SELECTOR) hasSignout = true;
            else if (el.selector === GOOGLE_DEVICE_DETAIL_TOOLBAR_SELECTOR) hasToolbar = true;
          }
          if (hasSignout) {
            return { ready: true, hasSignout: true, challenge: false };
          }
          if (hasToolbar && probe.readyState.trim().toLowerCase() === 'complete') {
            return { ready: true, hasSignout: false, challenge: false };
          }
          return { ready: false, hasSignout: false, challenge: false };
        },
        (obs) => (obs.ready || obs.challenge ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
      );
    } catch (err) {
      throw new Error(`等待手机设备 ${deviceID} 详情页加载失败: ${errorMessage(err)}`);
    }
    if (transition.observation.ready) {
      return { hasSignout: transition.observation.hasSignout, identityException: false };
    }
    if (!transition.matched || !transition.observation.challenge) {
      let curURL = '';
      try {
        const curProbe = probeGoogleLoginPage(node);
        curURL = curProbe.url.trim();
        if (!isGoogleDeviceActivityDetailURL(curURL, deviceID) && !directFallbackTried && attempts < 2) {
          directFallbackTried = true;
          const detailURL = buildGoogleDeviceDetailURL(listURL, deviceID);
          try {
            openGoogleURLWithNetworkProtocolRetry(node, detailURL);
          } catch (openErr) {
            throw new Error(`重新打开手机设备 ${deviceID} 详情页失败: ${errorMessage(openErr)}`);
          }
          continue;
        }
      } catch (innerErr) {
        if (errorMessage(innerErr).includes('详情页失败')) throw innerErr;
      }
      if (curURL) {
        throw new Error(`手机设备 ${deviceID} 详情页未加载完成（当前页: ${curURL}）`);
      }
      throw new Error(`手机设备 ${deviceID} 详情页未加载完成`);
    }
    const resolved = resolveGoogleMaintenanceIdentityChallenge(
      node,
      transition.observation.probe!,
      transition.observation.page!,
    );
    if (resolved.identityException) {
      return { hasSignout: false, identityException: true };
    }
  }
  throw new Error(`手机设备 ${deviceID} 详情页未加载完成`);
}

type GoogleDeviceSignoutConfirmResult = {
  selector: string;
  returnedToList: boolean;
  returnedURL: string;
  challenge: boolean;
  probe?: GoogleLoginPageProbe;
  page?: string;
};

function waitGoogleDeviceSignoutConfirmButton(node: ControlNode): GoogleDeviceSignoutConfirmResult {
  const navRefreshed = { done: false };
  const transition = runBrowserTransition<GoogleDeviceSignoutConfirmResult>(
    { timeoutMs: GOOGLE_DEVICE_SIGNOUT_CONFIRM_WAIT_TIMEOUT_MS, pollIntervalMs: 500 },
    null,
    () => {
      const state = getGoogleBrowserState(node, navRefreshed);
      const curURL = String(state.url ?? '').trim();
      if (isGoogleDeviceActivityListURL(curURL) && String(state.pendingUrl ?? '').trim() === '') {
        const ready = String(state.readyState ?? '').trim().toLowerCase();
        if ((ready === 'complete' || ready === 'interactive') && String(state.text ?? '').trim() !== '') {
          return {
            selector: '',
            returnedToList: true,
            returnedURL: curURL,
            challenge: false,
          };
        }
      }
      if (curURL && !isGoogleMyAccountHost(curURL) && String(state.pendingUrl ?? '').trim() === '') {
        try {
          const probe = probeGoogleLoginPage(node);
          const page = classifyGoogleLoginPage(probe);
          if (isGoogleIdentityVerificationRequired(probe) || isGoogleMaintenanceChallengePage(page)) {
            return {
              selector: '',
              returnedToList: false,
              returnedURL: '',
              challenge: true,
              probe,
              page,
            };
          }
        } catch {
          // keep polling
        }
      }
      const els = browserQueryElements(
        {
          selectors: [
            GOOGLE_DEVICE_SIGNOUT_CONFIRM_PRIMARY_SELECTOR,
            GOOGLE_DEVICE_SIGNOUT_CONFIRM_FALLBACK_SELECTOR,
            GOOGLE_DEVICE_SIGNOUT_CONFIRM_MDC_SELECTOR,
          ],
          visibleOnly: true,
          enabledOnly: false,
          max: 10,
        },
        node,
      );
      let hasFallback = false;
      let hasMDC = false;
      for (const el of els) {
        if (el.selector === GOOGLE_DEVICE_SIGNOUT_CONFIRM_PRIMARY_SELECTOR) {
          return {
            selector: GOOGLE_DEVICE_SIGNOUT_CONFIRM_PRIMARY_SELECTOR,
            returnedToList: false,
            returnedURL: '',
            challenge: false,
          };
        }
        if (el.selector === GOOGLE_DEVICE_SIGNOUT_CONFIRM_FALLBACK_SELECTOR) hasFallback = true;
        else if (el.selector === GOOGLE_DEVICE_SIGNOUT_CONFIRM_MDC_SELECTOR) hasMDC = true;
      }
      if (hasFallback) {
        return {
          selector: GOOGLE_DEVICE_SIGNOUT_CONFIRM_FALLBACK_SELECTOR,
          returnedToList: false,
          returnedURL: '',
          challenge: false,
        };
      }
      if (hasMDC) {
        return {
          selector: GOOGLE_DEVICE_SIGNOUT_CONFIRM_MDC_SELECTOR,
          returnedToList: false,
          returnedURL: '',
          challenge: false,
        };
      }
      return {
        selector: '',
        returnedToList: false,
        returnedURL: '',
        challenge: false,
      };
    },
    (res) =>
      res.selector !== '' || res.returnedToList || res.challenge
        ? BROWSER_TRANSITION_REACHED
        : BROWSER_TRANSITION_PENDING,
  );
  if (!transition.matched) {
    throw new Error('确认登出弹窗未出现或超时');
  }
  return transition.observation;
}

function signoutSingleGoogleMobileDevice(
  node: ControlNode,
  listURL: string,
  device: GoogleMobileDeviceSession,
): { returnedURL: string; signedOut: boolean; identityException: boolean } {
  openGoogleMobileDeviceDetail(node, listURL, device.id);
  const ready = waitGoogleMobileDeviceDetailReady(node, listURL, device.id);
  if (ready.identityException) {
    return { returnedURL: '', signedOut: false, identityException: true };
  }
  if (!ready.hasSignout) {
    return { returnedURL: listURL, signedOut: false, identityException: false };
  }
  try {
    browserClick({ selector: GOOGLE_DEVICE_SIGNOUT_BUTTON_SELECTOR, method: 'dom' }, node);
  } catch (err) {
    throw new Error(`点击手机设备 ${device.id} 登出按钮失败: ${errorMessage(err)}`);
  }
  let confirm: GoogleDeviceSignoutConfirmResult;
  try {
    confirm = waitGoogleDeviceSignoutConfirmButton(node);
  } catch (err) {
    throw new Error(`等待手机设备 ${device.id} 登出确认弹窗失败: ${errorMessage(err)}`);
  }
  if (confirm.challenge) {
    const resolved = resolveGoogleMaintenanceIdentityChallenge(
      node,
      confirm.probe!,
      confirm.page!,
    );
    if (resolved.identityException) {
      return { returnedURL: '', signedOut: false, identityException: true };
    }
    try {
      const returnedURL = waitGoogleDeviceActivityListReady(node);
      return { returnedURL, signedOut: true, identityException: false };
    } catch (err) {
      throw new Error(`等待手机设备 ${device.id} 登出后返回设备列表失败: ${errorMessage(err)}`);
    }
  }
  if (confirm.returnedToList) {
    return { returnedURL: confirm.returnedURL, signedOut: true, identityException: false };
  }
  try {
    browserClick({ selector: confirm.selector, method: 'dom' }, node);
  } catch (err) {
    throw new Error(`确认登出手机设备 ${device.id} 失败: ${errorMessage(err)}`);
  }
  try {
    const returnedURL = waitGoogleDeviceActivityListReady(node);
    return { returnedURL, signedOut: true, identityException: false };
  } catch (err) {
    throw new Error(`等待手机设备 ${device.id} 登出后返回设备列表失败: ${errorMessage(err)}`);
  }
}

export function executeSignoutMobileDevices(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const targets = googleDeviceSignoutTargetsFromModule(taskModuleConfig(task));
  if (!targets.any()) {
    return failedOutcome(new Error('未启用登出手机设备或登出浏览器会话'));
  }
  const stageLabel = targets.stageLabel();
  const targetDesc = targets.targetDescription();
  try {
    const opened = openGoogleDeviceActivityList(GOOGLE_DEVICE_ACTIVITY_URL);
    if (opened.identityException) {
      return googleIdentityExceptionOutcome(task, NODE_SIGNOUT_MOBILE_DEVICES, stageLabel);
    }
    let { node, listURL } = opened;
    const activeDevices = fetchGoogleActiveDeviceSessions(node, targets);
    if (activeDevices.length === 0) {
      appendLog('info', `Google 账号当前没有${targetDesc}，跳过登出。`);
      return {
        status: 'complete',
        signal: googleNextMaintenanceSignalAfter(task, NODE_SIGNOUT_MOBILE_DEVICES),
      };
    }

    appendLog('info', `检测到 ${activeDevices.length} 个${targetDesc}，开始逐个登出。`);
    let signedOutCount = 0;
    for (const device of activeDevices) {
      const step = signoutSingleGoogleMobileDevice(node, listURL, device);
      if (step.identityException) {
        return googleIdentityExceptionOutcome(task, NODE_SIGNOUT_MOBILE_DEVICES, stageLabel);
      }
      if (step.returnedURL) listURL = step.returnedURL;
      if (step.signedOut) {
        signedOutCount++;
        appendLog('info', `已登出设备/会话: ${device.name} (${device.id})。`);
      }
    }

    const reloadURL = buildGoogleDeviceListReloadURL(listURL);
    const reloaded = openGoogleDeviceActivityList(reloadURL);
    if (reloaded.identityException) {
      return googleIdentityExceptionOutcome(task, NODE_SIGNOUT_MOBILE_DEVICES, stageLabel);
    }
    node = reloaded.node;
    const remaining = waitGoogleActiveDeviceSessionsCleared(node, targets);
    if (remaining.length > 0) {
      return failedOutcome(new Error(`${stageLabel}后仍有 ${remaining.length} 个${targetDesc}未退出`));
    }
    appendLog('info', `已完成 Google ${stageLabel}（共 ${signedOutCount} 个）。`);
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_SIGNOUT_MOBILE_DEVICES),
    };
  } catch (err) {
    return failedOutcome(err);
  }
}
