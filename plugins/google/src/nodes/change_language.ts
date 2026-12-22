import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserGetHTML,
  browserGetState,
  browserPageFetch,
  type ControlNode,
  type ProtocolClientHandle,
} from '@am/compat';
import { MODULE_SETTING_CHANGE_LANGUAGE_ENABLED, NODE_CHANGE_LANGUAGE } from '../contract.ts';
import {
  appendLog,
  asTask,
  clearBrowserAssistForProtocol,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  requireBrowserNode,
  requireProtocolClient,
  syncProtocolSnapshot,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';
import { canRotateGoogleProxy, isGoogleProxySwitchableError, switchGoogleLoginProxy } from './open_login_page.ts';
import {
  ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED,
  GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
  type GoogleWizPageContext,
  extractGoogleInitDataArray,
  extractGoogleWizPageContext,
  googleDeviceJSONInt,
  googleProtocolBatchExecute,
  googleProtocolIsAuthRedirect,
  googleProtocolSyncedClient,
  googleProtocolSyncedClientKeepBrowser,
  googleProtocolWrapBrowserNode,
  isGoogleProtocolAuthRequiredError,
  isWizValidForWrite,
  nextGoogleProtocolReqId,
  parseGoogleBatchExecuteResponse,
  buildGoogleBatchExecuteRequest,
  protocolNavigate,
  protocolXHR,
} from './protocol_client.ts';

const GOOGLE_LANGUAGE_SETTINGS_PATH = '/language?hl=en';
const GOOGLE_LANGUAGE_UPDATE_PATH = '/_/language_update';
const GOOGLE_LANGUAGE_PREFERRED_TARGET = 'en';
const GOOGLE_LANGUAGE_AUTO_REMOVE_RPC_ID = 'w9OE8d';
const GOOGLE_LANGUAGE_AUTO_ADD_TOGGLE_RPC_ID = 'NeP2w';
const GOOGLE_LANGUAGE_AUTO_REMOVE_ACTION = 2;
const GOOGLE_LANGUAGE_AUTO_ADD_OFF_STATE = 2;

const GOOGLE_AUTO_ADD_SWITCH_CHECKED_RE =
  /role="switch"[^>]*aria-checked="(true|false)"[^>]*aria-label="Automatically add languages"|aria-label="Automatically add languages"[^>]*aria-checked="(true|false)"/is;

interface GoogleLanguageSettingsSnapshot {
  wiz: GoogleWizPageContext;
  manualLanguages: string[];
  autoAddedLanguages: string[];
  autoAddEnabled: boolean;
}

interface GoogleChangeLanguageReport {
  alreadyClean: boolean;
  updatedPreferred: boolean;
  removedManualCount: number;
  removedAutoCount: number;
  disabledAutoAdd: boolean;
  finalManualCount: number;
  finalAutoAddedCount: number;
  finalAutoAddEnabled: boolean;
}

function isCleanEnglishUS(snap: GoogleLanguageSettingsSnapshot): boolean {
  return (
    snap.manualLanguages.length === 1 &&
    snap.manualLanguages[0].trim().toLowerCase() === GOOGLE_LANGUAGE_PREFERRED_TARGET &&
    snap.autoAddedLanguages.length === 0 &&
    !snap.autoAddEnabled
  );
}

function extractGoogleManualLanguageCode(raw: unknown): string {
  if (!Array.isArray(raw) || raw.length === 0) return '';
  if (raw.length > 2 && Array.isArray(raw[2]) && raw[2].length > 0 && typeof raw[2][0] === 'string') {
    const code = raw[2][0].trim();
    if (code) return code;
  }
  if (Array.isArray(raw[0]) && raw[0].length > 2 && typeof raw[0][2] === 'string') {
    const code = raw[0][2].trim();
    if (code) return code;
  }
  return '';
}

function extractGoogleAutoAddedLanguageCode(raw: unknown): string {
  if (!Array.isArray(raw) || raw.length === 0) return '';
  if (Array.isArray(raw[0]) && raw[0].length > 2 && typeof raw[0][2] === 'string') {
    const code = raw[0][2].trim();
    if (code) return code;
  }
  return '';
}

function parseGoogleLanguagePageHTML(rawHTML: string): GoogleLanguageSettingsSnapshot {
  const snap: GoogleLanguageSettingsSnapshot = {
    wiz: extractGoogleWizPageContext(rawHTML),
    manualLanguages: [],
    autoAddedLanguages: [],
    autoAddEnabled: false,
  };

  let ds2Raw: string;
  try {
    ds2Raw = extractGoogleInitDataArray(rawHTML, 'ds:2');
  } catch (err) {
    throw new Error(`解析 Google 语言设置页 ds:2 失败: ${errorMessage(err)}`);
  }
  let ds2: unknown;
  try {
    ds2 = JSON.parse(ds2Raw);
  } catch (err) {
    throw new Error(`解码 Google 语言设置页 ds:2 失败: ${errorMessage(err)}`);
  }
  if (Array.isArray(ds2) && ds2.length > 15 && Array.isArray(ds2[15])) {
    for (const rawItem of ds2[15]) {
      const code = extractGoogleManualLanguageCode(rawItem);
      if (code) snap.manualLanguages.push(code);
    }
  }

  try {
    const ds0Raw = extractGoogleInitDataArray(rawHTML, 'ds:0');
    const ds0 = JSON.parse(ds0Raw);
    if (Array.isArray(ds0) && ds0.length > 0 && Array.isArray(ds0[0])) {
      const container = ds0[0];
      if (container.length > 0 && Array.isArray(container[0])) {
        for (const rawItem of container[0]) {
          const code = extractGoogleAutoAddedLanguageCode(rawItem);
          if (code) snap.autoAddedLanguages.push(code);
        }
      }
      if (container.length > 1) {
        snap.autoAddEnabled = googleDeviceJSONInt(container[1]) === 1;
      }
    }
  } catch {
    const m = GOOGLE_AUTO_ADD_SWITCH_CHECKED_RE.exec(rawHTML);
    if (m) {
      const state = firstNonEmptyString(m[1], m[2]);
      snap.autoAddEnabled = state.toLowerCase() === 'true';
    }
  }
  return snap;
}

function buildGoogleLanguageUpdateRequest(
  baseURL: string,
  wiz: GoogleWizPageContext,
  languages: string[],
): { endpoint: string; encodedForm: string } {
  if (!isWizValidForWrite(wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  const freqStr = JSON.stringify([languages]);
  const query = new URLSearchParams();
  query.set('hl', 'en');
  if (wiz.fSid.trim()) query.set('f.sid', wiz.fSid);
  if (wiz.bl.trim()) query.set('bl', wiz.bl);
  query.set('_reqid', nextGoogleProtocolReqId());
  query.set('rt', 'j');

  const trimmedBase = baseURL.trim().replace(/\/+$/, '');
  const endpoint = `${trimmedBase}${GOOGLE_LANGUAGE_UPDATE_PATH}?${query.toString()}`;
  const form = new URLSearchParams();
  form.set('f.req', freqStr);
  form.set('at', wiz.at);
  return { endpoint, encodedForm: form.toString() };
}

function protocolUpdateGoogleManualLanguages(
  client: ProtocolClientHandle,
  wiz: GoogleWizPageContext,
  languages: string[],
): void {
  const { endpoint, encodedForm } = buildGoogleLanguageUpdateRequest(
    GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
    wiz,
    languages,
  );
  const trimmedBase = GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '');
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
    'X-Same-Domain': '1',
    Origin: trimmedBase,
    Referer: `${trimmedBase}${GOOGLE_LANGUAGE_SETTINGS_PATH}`,
  };
  let resp;
  try {
    resp = protocolXHR(client, 'POST', endpoint, headers, encodedForm);
  } catch (err) {
    throw new Error(`请求更新 Google 首选语言失败: ${errorMessage(err)}`);
  }
  const status = Number(resp.status ?? 0);
  if (googleProtocolIsAuthRedirect(String(resp.finalUrl ?? '')) || status === 401 || status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (status < 200 || status >= 300) {
    throw new Error(`更新 Google 首选语言返回异常 HTTP ${status}`);
  }
  let body = resp.text().trim();
  if (body.startsWith(")]}'")) body = body.slice(4).trim();
  if (!body) {
    throw new Error('更新 Google 首选语言返回空响应');
  }
  syncProtocolSnapshot();
}

function runProtocolChangeLanguage(client: ProtocolClientHandle): GoogleChangeLanguageReport {
  const langURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}${GOOGLE_LANGUAGE_SETTINGS_PATH}`;
  let resp;
  try {
    resp = protocolNavigate(client, langURL);
  } catch (err) {
    throw new Error(`协议拉取 Google 语言设置页失败: ${errorMessage(err)}`);
  }
  const status = Number(resp.status ?? 0);
  if (googleProtocolIsAuthRedirect(String(resp.finalUrl ?? '')) || status === 401 || status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (status < 200 || status >= 300) {
    throw new Error(`协议拉取 Google 语言设置页返回异常状态: HTTP ${status}`);
  }
  const snap = parseGoogleLanguagePageHTML(resp.text());
  if (isCleanEnglishUS(snap)) {
    return {
      alreadyClean: true,
      updatedPreferred: false,
      removedManualCount: 0,
      removedAutoCount: 0,
      disabledAutoAdd: false,
      finalManualCount: snap.manualLanguages.length,
      finalAutoAddedCount: 0,
      finalAutoAddEnabled: false,
    };
  }
  if (!isWizValidForWrite(snap.wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }

  const report: GoogleChangeLanguageReport = {
    alreadyClean: false,
    updatedPreferred: false,
    removedManualCount: 0,
    removedAutoCount: 0,
    disabledAutoAdd: false,
    finalManualCount: 0,
    finalAutoAddedCount: 0,
    finalAutoAddEnabled: false,
  };

  if (
    snap.manualLanguages.length !== 1 ||
    snap.manualLanguages[0].toLowerCase() !== GOOGLE_LANGUAGE_PREFERRED_TARGET
  ) {
    protocolUpdateGoogleManualLanguages(client, snap.wiz, [GOOGLE_LANGUAGE_PREFERRED_TARGET]);
    if (
      snap.manualLanguages.length === 0 ||
      snap.manualLanguages[0].toLowerCase() !== GOOGLE_LANGUAGE_PREFERRED_TARGET
    ) {
      report.updatedPreferred = true;
    }
    if (snap.manualLanguages.length > 1) {
      report.removedManualCount = snap.manualLanguages.length - 1;
    }
  }

  for (const code of snap.autoAddedLanguages) {
    try {
      googleProtocolBatchExecute(
        client,
        snap.wiz,
        '/language',
        GOOGLE_LANGUAGE_AUTO_REMOVE_RPC_ID,
        [GOOGLE_LANGUAGE_AUTO_REMOVE_ACTION, code],
      );
    } catch (err) {
      throw new Error(`删除自动添加语言(${code})失败: ${errorMessage(err)}`);
    }
    report.removedAutoCount++;
  }

  if (snap.autoAddEnabled) {
    try {
      googleProtocolBatchExecute(
        client,
        snap.wiz,
        '/language',
        GOOGLE_LANGUAGE_AUTO_ADD_TOGGLE_RPC_ID,
        [GOOGLE_LANGUAGE_AUTO_ADD_OFF_STATE],
      );
    } catch (err) {
      throw new Error(`关闭自动添加语言失败: ${errorMessage(err)}`);
    }
    report.disabledAutoAdd = true;
  }

  let verifyResp;
  try {
    verifyResp = protocolNavigate(client, langURL);
  } catch (err) {
    throw new Error(`复查 Google 语言设置页失败: ${errorMessage(err)}`);
  }
  const verifyStatus = Number(verifyResp.status ?? 0);
  if (
    googleProtocolIsAuthRedirect(String(verifyResp.finalUrl ?? '')) ||
    verifyStatus < 200 ||
    verifyStatus >= 300
  ) {
    throw new Error(`复查 Google 语言设置页返回异常状态: HTTP ${verifyStatus}`);
  }
  const verifySnap = parseGoogleLanguagePageHTML(verifyResp.text());
  report.finalManualCount = verifySnap.manualLanguages.length;
  report.finalAutoAddedCount = verifySnap.autoAddedLanguages.length;
  report.finalAutoAddEnabled = verifySnap.autoAddEnabled;
  if (!isCleanEnglishUS(verifySnap)) {
    throw new Error(
      `Google 语言变更复查未达预期（手动语言=${JSON.stringify(verifySnap.manualLanguages)}，自动添加语言=${JSON.stringify(verifySnap.autoAddedLanguages)}，自动添加开关=${verifySnap.autoAddEnabled}）`,
    );
  }
  return report;
}

function runBrowserPageFetchChangeLanguage(
  node: ControlNode,
  initialHTML: string,
): GoogleChangeLanguageReport {
  const snap = parseGoogleLanguagePageHTML(initialHTML);
  if (isCleanEnglishUS(snap)) {
    return {
      alreadyClean: true,
      updatedPreferred: false,
      removedManualCount: 0,
      removedAutoCount: 0,
      disabledAutoAdd: false,
      finalManualCount: snap.manualLanguages.length,
      finalAutoAddedCount: 0,
      finalAutoAddEnabled: false,
    };
  }
  if (!isWizValidForWrite(snap.wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }

  const report: GoogleChangeLanguageReport = {
    alreadyClean: false,
    updatedPreferred: false,
    removedManualCount: 0,
    removedAutoCount: 0,
    disabledAutoAdd: false,
    finalManualCount: 0,
    finalAutoAddedCount: 0,
    finalAutoAddEnabled: false,
  };

  if (
    snap.manualLanguages.length !== 1 ||
    snap.manualLanguages[0].toLowerCase() !== GOOGLE_LANGUAGE_PREFERRED_TARGET
  ) {
    const { endpoint, encodedForm } = buildGoogleLanguageUpdateRequest(
      GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
      snap.wiz,
      [GOOGLE_LANGUAGE_PREFERRED_TARGET],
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
      throw new Error(`浏览器内更新首选语言返回 HTTP ${fetchStatus}`);
    }
    if (
      snap.manualLanguages.length === 0 ||
      snap.manualLanguages[0].toLowerCase() !== GOOGLE_LANGUAGE_PREFERRED_TARGET
    ) {
      report.updatedPreferred = true;
    }
    if (snap.manualLanguages.length > 1) {
      report.removedManualCount = snap.manualLanguages.length - 1;
    }
  }

  for (const code of snap.autoAddedLanguages) {
    const { endpoint, encodedForm } = buildGoogleBatchExecuteRequest(
      GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
      snap.wiz,
      '/language',
      GOOGLE_LANGUAGE_AUTO_REMOVE_RPC_ID,
      [GOOGLE_LANGUAGE_AUTO_REMOVE_ACTION, code],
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
    const fetchStatus2 = Number(fetchResp.status ?? 0);
    if (fetchStatus2 < 200 || fetchStatus2 >= 300) {
      throw new Error(`浏览器内删除自动添加语言(${code})返回 HTTP ${fetchStatus2}`);
    }
    parseGoogleBatchExecuteResponse(GOOGLE_LANGUAGE_AUTO_REMOVE_RPC_ID, String(fetchResp.text ?? ''));
    report.removedAutoCount++;
  }

  if (snap.autoAddEnabled) {
    const { endpoint, encodedForm } = buildGoogleBatchExecuteRequest(
      GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
      snap.wiz,
      '/language',
      GOOGLE_LANGUAGE_AUTO_ADD_TOGGLE_RPC_ID,
      [GOOGLE_LANGUAGE_AUTO_ADD_OFF_STATE],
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
    const fetchStatus3 = Number(fetchResp.status ?? 0);
    if (fetchStatus3 < 200 || fetchStatus3 >= 300) {
      throw new Error(`浏览器内关闭自动添加语言返回 HTTP ${fetchStatus3}`);
    }
    parseGoogleBatchExecuteResponse(GOOGLE_LANGUAGE_AUTO_ADD_TOGGLE_RPC_ID, String(fetchResp.text ?? ''));
    report.disabledAutoAdd = true;
  }

  const verifyURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}${GOOGLE_LANGUAGE_SETTINGS_PATH}`;
  const verifyResp = browserPageFetch(
    { url: verifyURL, method: 'GET', credentials: 'include' },
    node,
  );
  const verifyStatus2 = Number(verifyResp.status ?? 0);
  if (verifyStatus2 < 200 || verifyStatus2 >= 300) {
    throw new Error(`浏览器内复查 Google 语言设置页返回 HTTP ${verifyStatus2}`);
  }
  const verifySnap = parseGoogleLanguagePageHTML(String(verifyResp.text ?? ''));
  report.finalManualCount = verifySnap.manualLanguages.length;
  report.finalAutoAddedCount = verifySnap.autoAddedLanguages.length;
  report.finalAutoAddEnabled = verifySnap.autoAddEnabled;
  if (!isCleanEnglishUS(verifySnap)) {
    throw new Error(
      `Google 语言变更复查未达预期（手动语言=${JSON.stringify(verifySnap.manualLanguages)}，自动添加语言=${JSON.stringify(verifySnap.autoAddedLanguages)}，自动添加开关=${verifySnap.autoAddEnabled}）`,
    );
  }
  return report;
}

function buildChangeLanguageOutcome(
  task: RuntimeTask,
  report: GoogleChangeLanguageReport,
): NodeOutcome {
  let summary = '';
  if (report.alreadyClean) {
    summary = 'Google 语言已是 English (United States)，无其他语言且自动添加已关闭';
  } else {
    const parts: string[] = [];
    if (report.updatedPreferred) parts.push('首选语言已改为 English (United States)');
    if (report.removedManualCount > 0) parts.push(`已删除 ${report.removedManualCount} 项其他语言`);
    if (report.removedAutoCount > 0) parts.push(`已删除 ${report.removedAutoCount} 项自动添加语言`);
    if (report.disabledAutoAdd) parts.push('已关闭自动添加语言');
    summary =
      parts.length === 0
        ? 'Google 语言变更已完成并复查通过'
        : `Google 语言变更完成：${parts.join('，')}`;
  }
  appendLog('info', `${summary}。`);
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: summary,
    signal: googleNextMaintenanceSignalAfter(task, NODE_CHANGE_LANGUAGE),
  };
}

export function executeChangeLanguage(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_CHANGE_LANGUAGE_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHANGE_LANGUAGE),
    };
  }
  try {
    const node = requireBrowserNode();
    const targetURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}${GOOGLE_LANGUAGE_SETTINGS_PATH}`;
    try {
      openGoogleURLWithNetworkProtocolRetry(node, targetURL);
    } catch (err) {
      return failedOutcome(new Error(`打开 Google 语言设置页失败: ${errorMessage(err)}`));
    }
    const state = browserGetState(node);
    if (googleProtocolIsAuthRedirect(String(state.url ?? ''))) {
      return failedOutcome(ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED);
    }
    const client = googleProtocolSyncedClientKeepBrowser();
    if (client) {
      try {
        const report = runProtocolChangeLanguage(client);
        clearBrowserAssistForProtocol();
        return buildChangeLanguageOutcome(task, report);
      } catch (err) {
        if (!isGoogleProtocolAuthRequiredError(err)) {
          appendLog('warn', `同步协议客户端变更 Google 语言失败（${errorMessage(err)}），改用浏览器内请求处理。`);
        }
      }
    }
    const html = browserGetHTML(0, node);
    const report = runBrowserPageFetchChangeLanguage(node, html);
    return buildChangeLanguageOutcome(task, report);
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeProtocolChangeLanguage(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_CHANGE_LANGUAGE_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHANGE_LANGUAGE),
    };
  }
  const client = googleProtocolSyncedClient();
  if (!client) {
    appendLog('info', '协议客户端未就绪，转入浏览器执行 Google 语言变更。');
    return googleProtocolWrapBrowserNode(() => executeChangeLanguage(req));
  }
  appendLog('info', '正在通过 HTTP 协议变更 Google 语言设置（English US、删除其他语言、关闭自动添加语言）。');
  try {
    let report: GoogleChangeLanguageReport;
    try {
      report = runProtocolChangeLanguage(client);
    } catch (err) {
      if (isGoogleProxySwitchableError(err) && canRotateGoogleProxy(task)) {
        try {
          const nextProxy = switchGoogleLoginProxy(req, task, { id: '' } as ControlNode);
          appendLog(
            'info',
            `HTTP 协议变更 Google 语言遇到代理异常，已切换新代理（出口:${firstNonEmptyString(nextProxy.ipAddress, nextProxy.label, nextProxy.host)}）并重试。`,
          );
          const refreshed = requireProtocolClient();
          report = runProtocolChangeLanguage(refreshed);
        } catch (retryErr) {
          if (isGoogleProtocolAuthRequiredError(retryErr)) {
            appendLog('info', '语言设置页需要浏览器同步登录态，转入浏览器处理。');
            return googleProtocolWrapBrowserNode(() => executeChangeLanguage(req));
          }
          return failedOutcome(retryErr);
        }
      } else if (isGoogleProtocolAuthRequiredError(err)) {
        appendLog('info', '语言设置页需要浏览器同步登录态，转入浏览器处理。');
        return googleProtocolWrapBrowserNode(() => executeChangeLanguage(req));
      } else {
        return failedOutcome(err);
      }
    }
    return buildChangeLanguageOutcome(task, report);
  } catch (err) {
    return failedOutcome(err);
  }
}
