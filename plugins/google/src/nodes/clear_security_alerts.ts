import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserGetHTML,
  browserGetState,
  browserPageFetch,
  type ControlNode,
  type ProtocolClientHandle,
} from '@am/compat';
import { MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED, NODE_CLEAR_SECURITY_ALERTS } from '../contract.ts';
import {
  appendLog,
  asTask,
  clearBrowserAssistForProtocol,
  errorMessage,
  failedOutcome,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  requireBrowserNode,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';
import {
  ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED,
  GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
  type GoogleWizPageContext,
  buildGoogleBatchExecuteRequest,
  extractGoogleInitDataArray,
  extractGoogleWizPageContext,
  googleProtocolBatchExecute,
  googleProtocolIsAuthRedirect,
  googleProtocolSyncedClient,
  googleProtocolSyncedClientKeepBrowser,
  googleProtocolWrapBrowserNode,
  isGoogleProtocolAuthRequiredError,
  isWizValidForWrite,
  parseGoogleBatchExecuteResponse,
  protocolNavigate,
  stripSimpleHTMLTags,
} from './protocol_client.ts';
import { googleExceptionOutcome } from './maintenance.ts';

const GOOGLE_SECURITY_NOTIFICATIONS_PATH = '/notifications?hl=en';
const GOOGLE_SECURITY_OVERVIEW_PATH = '/security?hl=en';
const GOOGLE_SECURITY_ALERT_RECOGNIZE_RPC_ID = 'B10HMd';
const GOOGLE_SECURITY_ALERT_RECOGNIZE_STATE_CONFIRMED = 2;

const GOOGLE_SECURITY_ALERT_TYPE_AUTHENTICATOR_DISABLED = 434;
const GOOGLE_SECURITY_EVENT_TYPE_AUTHENTICATOR_ADDED = 252;
const GOOGLE_SECURITY_EVENT_TYPE_AUTHENTICATOR_REMOVED = 272;

const GOOGLE_SECURITY_SCRIPT_RE = /<script[^>]*>[\s\S]*?<\/script>/gi;
const GOOGLE_SECURITY_STYLE_RE = /<style[^>]*>[\s\S]*?<\/style>/gi;
const GOOGLE_SECURITY_AUTH_CARD_SNIPPET = /Authenticator[\s\S]{0,400}/i;
const GOOGLE_SECURITY_COLLAPSE_SPACES_RE = /\s+/g;

interface GoogleCriticalSecurityAlert {
  eid: string;
  eventType: number;
  timestampMs: number;
  eventIDs: string[];
  disabledAuthCreatedMs: number;
  disabledAtSec: number;
  removeAtSec: number;
}

interface GoogleAuthenticatorTimelineEvent {
  eid: string;
  eventType: number;
  timestampMs: number;
}

interface GoogleSecurityNotificationsSnapshot {
  wiz: GoogleWizPageContext;
  criticalAlerts: GoogleCriticalSecurityAlert[];
  authenticatorEvents: GoogleAuthenticatorTimelineEvent[];
}

interface GoogleDisabledAuthenticatorAssessment {
  alert: GoogleCriticalSecurityAlert;
  currentAtRisk: boolean;
  replacedAtMs: number;
  securityCardSummary: string;
}

interface GoogleClearSecurityAlertsReport {
  dismissibleFound: number;
  dismissibleCleared: number;
  dismissibleRemain: number;
  disabledTwoFactor: GoogleDisabledAuthenticatorAssessment[];
  currentTwoFactorBad: boolean;
}

function emptyReport(): GoogleClearSecurityAlertsReport {
  return {
    dismissibleFound: 0,
    dismissibleCleared: 0,
    dismissibleRemain: 0,
    disabledTwoFactor: [],
    currentTwoFactorBad: false,
  };
}

function jsonString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function jsonInt64(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string') {
    const n = parseInt(value.trim(), 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function extractGoogleDisabledAuthenticatorTimes(payload: unknown[]): {
  createdMs: number;
  disabledAtSec: number;
  removeAtSec: number;
} {
  for (const el of payload) {
    if (!Array.isArray(el) || el.length === 0) continue;
    const entry = el[0];
    if (!Array.isArray(entry) || entry.length < 3) continue;
    const meta = entry[0];
    if (!Array.isArray(meta) || meta.length < 2) continue;
    const createdArr = meta[1];
    if (!Array.isArray(createdArr) || createdArr.length < 2) continue;
    const cMs = jsonInt64(createdArr[1]);
    const dArr = Array.isArray(entry[1]) ? entry[1] : [];
    const rArr = Array.isArray(entry[2]) ? entry[2] : [];
    const dSec = dArr.length > 0 ? jsonInt64(dArr[0]) : 0;
    const rSec = rArr.length > 0 ? jsonInt64(rArr[0]) : 0;
    if (cMs > 0 || dSec > 0 || rSec > 0) {
      return { createdMs: cMs, disabledAtSec: dSec, removeAtSec: rSec };
    }
  }
  return { createdMs: 0, disabledAtSec: 0, removeAtSec: 0 };
}

function parseGoogleCriticalAlertCard(card: unknown[]): GoogleCriticalSecurityAlert | null {
  const eventsList = Array.isArray(card[0]) ? card[0] : [];
  const eventIDs: string[] = [];
  let firstEID = '';
  let firstType = 0;
  let firstTs = 0;
  let firstEvent: unknown[] | null = null;

  for (const rawEv of eventsList) {
    if (!Array.isArray(rawEv) || rawEv.length === 0) continue;
    const eid = jsonString(rawEv[0]).trim();
    if (eid) eventIDs.push(eid);
    if (!firstEvent) {
      firstEvent = rawEv;
      firstEID = eid;
      if (rawEv.length > 1) firstType = jsonInt64(rawEv[1]);
      if (rawEv.length > 2) firstTs = jsonInt64(rawEv[2]);
    }
  }

  const alert: GoogleCriticalSecurityAlert = {
    eid: firstEID,
    eventType: firstType,
    timestampMs: firstTs,
    eventIDs,
    disabledAuthCreatedMs: 0,
    disabledAtSec: 0,
    removeAtSec: 0,
  };
  if (card.length > 4) {
    const ts = jsonInt64(card[4]);
    if (ts > 0) alert.timestampMs = ts;
  }
  if (card.length > 5) {
    const eid = jsonString(card[5]).trim();
    if (eid) alert.eid = eid;
  }
  if (card.length > 6) {
    const et = jsonInt64(card[6]);
    if (et !== 0) alert.eventType = et;
  }
  if (!alert.eid && alert.eventIDs.length === 0) return null;
  if (alert.eventIDs.length === 0 && alert.eid) {
    alert.eventIDs = [alert.eid];
  }
  if (
    alert.eventType === GOOGLE_SECURITY_ALERT_TYPE_AUTHENTICATOR_DISABLED &&
    firstEvent &&
    firstEvent.length > 6 &&
    Array.isArray(firstEvent[6])
  ) {
    const times = extractGoogleDisabledAuthenticatorTimes(firstEvent[6]);
    alert.disabledAuthCreatedMs = times.createdMs;
    alert.disabledAtSec = times.disabledAtSec;
    alert.removeAtSec = times.removeAtSec;
  }
  return alert;
}

function collectGoogleAuthenticatorTimelineEvents(
  node: unknown,
  seen: Map<string, GoogleAuthenticatorTimelineEvent>,
): void {
  if (!Array.isArray(node)) return;
  if (node.length >= 3) {
    const eid = jsonString(node[0]).trim();
    const etype = jsonInt64(node[1]);
    const ts = jsonInt64(node[2]);
    if (
      eid &&
      ts > 1_000_000_000_000 &&
      (etype === GOOGLE_SECURITY_EVENT_TYPE_AUTHENTICATOR_ADDED ||
        etype === GOOGLE_SECURITY_EVENT_TYPE_AUTHENTICATOR_REMOVED)
    ) {
      seen.set(eid, { eid, eventType: etype, timestampMs: ts });
    }
  }
  for (const child of node) {
    collectGoogleAuthenticatorTimelineEvents(child, seen);
  }
}

function parseGoogleSecurityNotificationsHTML(rawHTML: string): GoogleSecurityNotificationsSnapshot {
  let ds0Raw: string;
  try {
    ds0Raw = extractGoogleInitDataArray(rawHTML, 'ds:0');
  } catch (err) {
    throw new Error(`解析 Google 安全通知页数据失败: ${errorMessage(err)}`);
  }
  let root: unknown;
  try {
    root = JSON.parse(ds0Raw);
  } catch (err) {
    throw new Error(`解码 Google 安全通知 ds:0 失败: ${errorMessage(err)}`);
  }
  const snap: GoogleSecurityNotificationsSnapshot = {
    wiz: extractGoogleWizPageContext(rawHTML),
    criticalAlerts: [],
    authenticatorEvents: [],
  };
  if (Array.isArray(root) && root.length > 0 && Array.isArray(root[0])) {
    for (const rawCard of root[0]) {
      if (!Array.isArray(rawCard) || rawCard.length === 0) continue;
      const alert = parseGoogleCriticalAlertCard(rawCard);
      if (alert) snap.criticalAlerts.push(alert);
    }
  }
  if (Array.isArray(root) && root.length > 1) {
    const seen = new Map<string, GoogleAuthenticatorTimelineEvent>();
    collectGoogleAuthenticatorTimelineEvents(root[1], seen);
    const events = [...seen.values()].sort((a, b) =>
      a.timestampMs !== b.timestampMs ? a.timestampMs - b.timestampMs : a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0,
    );
    snap.authenticatorEvents = events;
  }
  return snap;
}

function buildGoogleRecognizeAlertPayload(eventIDs: string[]): unknown[] {
  const ids = eventIDs.map((id) => id.trim()).filter(Boolean);
  return [null, GOOGLE_SECURITY_ALERT_RECOGNIZE_STATE_CONFIRMED, null, null, null, null, null, [ids]];
}

function evaluateGoogleDisabledAuthenticatorRisk(
  alert: GoogleCriticalSecurityAlert,
  timeline: GoogleAuthenticatorTimelineEvent[],
): { currentAtRisk: boolean; replacedAtMs: number } {
  let latestAddMs = 0;
  for (const ev of timeline) {
    if (
      ev.eventType === GOOGLE_SECURITY_EVENT_TYPE_AUTHENTICATOR_ADDED &&
      ev.timestampMs > latestAddMs
    ) {
      latestAddMs = ev.timestampMs;
    }
  }
  if (alert.disabledAuthCreatedMs > 0 && latestAddMs > alert.disabledAuthCreatedMs + 60_000) {
    return { currentAtRisk: false, replacedAtMs: latestAddMs };
  }
  return { currentAtRisk: true, replacedAtMs: latestAddMs };
}

function extractGoogleSecurityAuthenticatorSummary(rawHTML: string): string {
  const cleaned = rawHTML
    .replace(GOOGLE_SECURITY_SCRIPT_RE, ' ')
    .replace(GOOGLE_SECURITY_STYLE_RE, ' ');
  const m = GOOGLE_SECURITY_AUTH_CARD_SNIPPET.exec(cleaned);
  if (!m) return '';
  let text = m[0].replace(/<[^>]+>/g, ' | ').replace(GOOGLE_SECURITY_COLLAPSE_SPACES_RE, ' ');
  text = text.replace(/^[|\s]+|[|\s]+$/g, '');
  if (text.length > 120) {
    text = text.slice(0, 120).trim();
  }
  return text;
}

function formatGoogleAlertTimestampMs(ms: number): string {
  if (ms <= 0) return '未知';
  const d = new Date(ms + 8 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function runProtocolClearSecurityAlerts(client: ProtocolClientHandle): GoogleClearSecurityAlertsReport {
  const notifURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}${GOOGLE_SECURITY_NOTIFICATIONS_PATH}`;
  let resp;
  try {
    resp = protocolNavigate(client, notifURL);
  } catch (err) {
    throw new Error(`协议拉取 Google 安全通知页失败: ${errorMessage(err)}`);
  }
  const status = Number(resp.status ?? 0);
  if (googleProtocolIsAuthRedirect(String(resp.finalUrl ?? '')) || status === 401 || status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (status < 200 || status >= 300) {
    throw new Error(`协议拉取 Google 安全通知页返回异常状态: HTTP ${status}`);
  }
  const snap = parseGoogleSecurityNotificationsHTML(resp.text());
  if (snap.criticalAlerts.length === 0) {
    return emptyReport();
  }
  const report = emptyReport();
  const dismissible: GoogleCriticalSecurityAlert[] = [];
  const disabledTwoFactor: GoogleCriticalSecurityAlert[] = [];
  for (const alert of snap.criticalAlerts) {
    if (alert.eventType === GOOGLE_SECURITY_ALERT_TYPE_AUTHENTICATOR_DISABLED) {
      disabledTwoFactor.push(alert);
    } else if (alert.eventIDs.length > 0) {
      dismissible.push(alert);
    }
  }
  report.dismissibleFound = dismissible.length;

  if (dismissible.length > 0) {
    if (!isWizValidForWrite(snap.wiz)) {
      throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
    }
    for (const alert of dismissible) {
      const payload = buildGoogleRecognizeAlertPayload(alert.eventIDs);
      try {
        googleProtocolBatchExecute(
          client,
          snap.wiz,
          '/notifications',
          GOOGLE_SECURITY_ALERT_RECOGNIZE_RPC_ID,
          payload,
        );
      } catch (err) {
        if (isGoogleProtocolAuthRequiredError(err)) throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
        throw new Error(`确认安全警报(${alert.eid})为本人操作失败: ${errorMessage(err)}`);
      }
      report.dismissibleCleared++;
    }
    let verifyResp;
    try {
      verifyResp = protocolNavigate(client, notifURL);
    } catch (err) {
      throw new Error(`复查 Google 安全通知页失败: ${errorMessage(err)}`);
    }
    const vStatus = Number(verifyResp.status ?? 0);
    if (vStatus < 200 || vStatus >= 300 || googleProtocolIsAuthRedirect(String(verifyResp.finalUrl ?? ''))) {
      throw new Error(`复查 Google 安全通知页返回异常状态: HTTP ${vStatus}`);
    }
    const verifySnap = parseGoogleSecurityNotificationsHTML(verifyResp.text());
    for (const alert of verifySnap.criticalAlerts) {
      if (alert.eventType !== GOOGLE_SECURITY_ALERT_TYPE_AUTHENTICATOR_DISABLED) {
        report.dismissibleRemain++;
      }
    }
  }

  if (disabledTwoFactor.length > 0) {
    let securitySummary = '';
    const secURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}${GOOGLE_SECURITY_OVERVIEW_PATH}`;
    try {
      const secResp = protocolNavigate(client, secURL);
      if (Number(secResp.status ?? 0) === 200 && !googleProtocolIsAuthRedirect(String(secResp.finalUrl ?? ''))) {
        securitySummary = extractGoogleSecurityAuthenticatorSummary(secResp.text());
      }
    } catch {
      // optional
    }
    for (const alert of disabledTwoFactor) {
      const { currentAtRisk, replacedAtMs } = evaluateGoogleDisabledAuthenticatorRisk(
        alert,
        snap.authenticatorEvents,
      );
      if (currentAtRisk) report.currentTwoFactorBad = true;
      report.disabledTwoFactor.push({
        alert,
        currentAtRisk,
        replacedAtMs,
        securityCardSummary: securitySummary,
      });
    }
  }
  return report;
}

function runBrowserPageFetchClearSecurityAlerts(
  node: ControlNode,
  initialHTML: string,
): GoogleClearSecurityAlertsReport {
  const snap = parseGoogleSecurityNotificationsHTML(initialHTML);
  if (snap.criticalAlerts.length === 0) {
    return emptyReport();
  }
  const report = emptyReport();
  const dismissible: GoogleCriticalSecurityAlert[] = [];
  const disabledTwoFactor: GoogleCriticalSecurityAlert[] = [];
  for (const alert of snap.criticalAlerts) {
    if (alert.eventType === GOOGLE_SECURITY_ALERT_TYPE_AUTHENTICATOR_DISABLED) {
      disabledTwoFactor.push(alert);
    } else if (alert.eventIDs.length > 0) {
      dismissible.push(alert);
    }
  }
  report.dismissibleFound = dismissible.length;

  if (dismissible.length > 0) {
    if (!isWizValidForWrite(snap.wiz)) {
      throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
    }
    for (const alert of dismissible) {
      const { endpoint, encodedForm } = buildGoogleBatchExecuteRequest(
        GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
        snap.wiz,
        '/notifications',
        GOOGLE_SECURITY_ALERT_RECOGNIZE_RPC_ID,
        buildGoogleRecognizeAlertPayload(alert.eventIDs),
      );
      const fetchResp = browserPageFetch(
        {
          url: endpoint,
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
            'X-Same-Domain': '1',
          },
          body: encodedForm,
          credentials: 'include',
        },
        node,
      );
      const fetchStatus = Number(fetchResp.status ?? 0);
      if (fetchStatus < 200 || fetchStatus >= 300) {
        throw new Error(`浏览器内确认安全警报(${alert.eid})返回 HTTP ${fetchStatus}`);
      }
      parseGoogleBatchExecuteResponse(GOOGLE_SECURITY_ALERT_RECOGNIZE_RPC_ID, String(fetchResp.text ?? ''));
      report.dismissibleCleared++;
    }
    const verifyURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}${GOOGLE_SECURITY_NOTIFICATIONS_PATH}`;
    const verifyResp = browserPageFetch({ url: verifyURL, method: 'GET', credentials: 'include' }, node);
    const verifyStatus = Number(verifyResp.status ?? 0);
    if (verifyStatus < 200 || verifyStatus >= 300) {
      throw new Error(`浏览器内复查安全通知页返回 HTTP ${verifyStatus}`);
    }
    const verifySnap = parseGoogleSecurityNotificationsHTML(String(verifyResp.text ?? ''));
    for (const alert of verifySnap.criticalAlerts) {
      if (alert.eventType !== GOOGLE_SECURITY_ALERT_TYPE_AUTHENTICATOR_DISABLED) {
        report.dismissibleRemain++;
      }
    }
  }

  if (disabledTwoFactor.length > 0) {
    let securitySummary = '';
    const secURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}${GOOGLE_SECURITY_OVERVIEW_PATH}`;
    try {
      const secResp = browserPageFetch({ url: secURL, method: 'GET', credentials: 'include' }, node);
      const secStatus = Number(secResp.status ?? 0);
      if (secStatus >= 200 && secStatus < 300) {
        securitySummary = extractGoogleSecurityAuthenticatorSummary(String(secResp.text ?? ''));
      }
    } catch {
      // optional
    }
    for (const alert of disabledTwoFactor) {
      const { currentAtRisk, replacedAtMs } = evaluateGoogleDisabledAuthenticatorRisk(
        alert,
        snap.authenticatorEvents,
      );
      if (currentAtRisk) report.currentTwoFactorBad = true;
      report.disabledTwoFactor.push({
        alert,
        currentAtRisk,
        replacedAtMs,
        securityCardSummary: securitySummary,
      });
    }
  }
  return report;
}

function buildClearSecurityAlertsOutcome(
  task: RuntimeTask,
  report: GoogleClearSecurityAlertsReport,
): NodeOutcome {
  const nextSignal = googleNextMaintenanceSignalAfter(task, NODE_CLEAR_SECURITY_ALERTS);
  for (const item of report.disabledTwoFactor) {
    const createdText = formatGoogleAlertTimestampMs(item.alert.disabledAuthCreatedMs);
    const removeText = formatGoogleAlertTimestampMs(item.alert.removeAtSec * 1000);
    if (item.currentAtRisk) {
      appendLog(
        'warn',
        `检测到 2FA 禁用/撤回警报（eid=${item.alert.eid}，被禁用 2FA 创建时间=${createdText}，预计自动移除=${removeText}，安全页=${item.securityCardSummary}）：未发现更新的 Authenticator 添加记录，当前在用 2FA 面临被撤回风险。`,
      );
    } else {
      appendLog(
        'info',
        `检测到旧 2FA 禁用提醒（eid=${item.alert.eid}，旧 2FA 创建时间=${createdText}，已于 ${formatGoogleAlertTimestampMs(item.replacedAtMs)} 替换新 2FA，安全页=${item.securityCardSummary}）：当前在用 2FA 不受影响。`,
      );
    }
  }
  if (report.currentTwoFactorBad) {
    let msg = '当前 2FA 已被禁用并将自动移除';
    if (report.dismissibleCleared > 0) {
      msg = `已消除 ${report.dismissibleCleared} 条安全警报；${msg}`;
    }
    const outcome = googleExceptionOutcome(msg);
    outcome.signal = nextSignal;
    return outcome;
  }
  if (report.dismissibleRemain > 0) {
    const msg = `安全警报消除未完全归零（已消除 ${report.dismissibleCleared} 条，仍余 ${report.dismissibleRemain} 条）`;
    appendLog('warn', msg);
    const outcome = googleExceptionOutcome(msg);
    outcome.signal = nextSignal;
    return outcome;
  }
  let summary = '无待处理安全警报';
  if (report.dismissibleCleared > 0 && report.disabledTwoFactor.length > 0) {
    summary = `已消除 ${report.dismissibleCleared} 条安全警报（另有旧 2FA 禁用提醒，当前 2FA 已替换）`;
  } else if (report.dismissibleCleared > 0) {
    summary = `已消除 ${report.dismissibleCleared} 条安全警报并复查归零`;
  } else if (report.disabledTwoFactor.length > 0) {
    summary = '无待消除安全警报（仅存在旧 2FA 禁用提醒，当前 2FA 已替换）';
  }
  appendLog('info', summary);
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: summary,
    signal: nextSignal,
  };
}

export function executeClearSecurityAlerts(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CLEAR_SECURITY_ALERTS),
    };
  }
  try {
    const node = requireBrowserNode();
    const targetURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}${GOOGLE_SECURITY_NOTIFICATIONS_PATH}`;
    try {
      openGoogleURLWithNetworkProtocolRetry(node, targetURL);
    } catch (err) {
      return failedOutcome(new Error(`打开 Google 安全通知页失败: ${errorMessage(err)}`));
    }
    const state = browserGetState(node);
    if (googleProtocolIsAuthRedirect(String(state.url ?? ''))) {
      return failedOutcome(ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED);
    }
    const client = googleProtocolSyncedClientKeepBrowser();
    if (client) {
      try {
        const report = runProtocolClearSecurityAlerts(client);
        clearBrowserAssistForProtocol();
        return buildClearSecurityAlertsOutcome(task, report);
      } catch (err) {
        if (!isGoogleProtocolAuthRequiredError(err)) {
          appendLog('warn', `同步协议客户端处理安全警报失败（${errorMessage(err)}），改用浏览器内请求处理。`);
        }
      }
    }
    const html = browserGetHTML(0, node);
    const report = runBrowserPageFetchClearSecurityAlerts(node, html);
    return buildClearSecurityAlertsOutcome(task, report);
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeProtocolClearSecurityAlerts(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CLEAR_SECURITY_ALERTS),
    };
  }
  const client = googleProtocolSyncedClient();
  if (!client) {
    appendLog('info', '协议客户端未就绪，转入浏览器处理 Google 安全警报。');
    return googleProtocolWrapBrowserNode(() => executeClearSecurityAlerts(req));
  }
  appendLog('info', '正在通过 HTTP 协议扫描 Google Critical security alert。');
  try {
    const report = runProtocolClearSecurityAlerts(client);
    return buildClearSecurityAlertsOutcome(task, report);
  } catch (err) {
    if (isGoogleProtocolAuthRequiredError(err)) {
      appendLog('info', '安全通知页需要浏览器同步登录态，转入浏览器处理。');
      return googleProtocolWrapBrowserNode(() => executeClearSecurityAlerts(req));
    }
    return failedOutcome(err);
  }
}

export { stripSimpleHTMLTags };
