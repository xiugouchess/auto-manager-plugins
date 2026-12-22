import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserGetHTML,
  browserGetState,
  browserPageFetch,
  type ControlNode,
  type ProtocolClientHandle,
} from '@am/compat';
import {
  MODULE_SETTING_CHANGE_COUNTRY_CODE,
  MODULE_SETTING_CHANGE_COUNTRY_ENABLED,
  MODULE_SETTING_CHANGE_COUNTRY_STATE,
  NODE_CHANGE_COUNTRY,
} from '../contract.ts';
import { lookupCountryISO2, normalizeISO2 } from '../country.ts';
import {
  appendLog,
  asTask,
  clearBrowserAssistForProtocol,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  googleModuleBool,
  googleModuleString,
  googleNextMaintenanceSignalAfter,
  requireBrowserNode,
  requireProtocolClient,
  setGoogleAccountRegion,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { googleUSStateLabel, normalizeGoogleUSStateCode } from '../us_states.ts';
import { openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';
import { canRotateGoogleProxy, isGoogleProxySwitchableError, switchGoogleLoginProxy } from './open_login_page.ts';
import {
  ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED,
  GOOGLE_PROTOCOL_POLICIES_BASE_URL,
  type GoogleWizPageContext,
  buildGoogleBatchExecuteRequest,
  decodeSimpleHTMLEntities,
  extractGoogleInitDataArray,
  extractGoogleWizPageContext,
  googleDeviceJSONInt,
  googleProtocolBatchExecuteAt,
  googleProtocolIsAuthRedirect,
  protocolNavigate,
  googleProtocolSyncedClient,
  googleProtocolSyncedClientKeepBrowser,
  googleProtocolWrapBrowserNode,
  isGoogleProtocolAuthRequiredError,
  isWizValidForWrite,
  parseGoogleBatchExecuteResponse,
  stripSimpleHTMLTags,
} from './protocol_client.ts';

const GOOGLE_COUNTRY_ASSOCIATION_FORM_PATH = '/country-association-form?hl=en&source=policies-site';
const GOOGLE_COUNTRY_ASSOCIATION_SUBMIT_RPC_ID = 'OesTQ';
const GOOGLE_COUNTRY_ASSOCIATION_POLICIES_EPT_ZE = '/_/IdentityPoliciesUi/';
const GOOGLE_COUNTRY_ASSOCIATION_REASON_LIVE = 2;
const GOOGLE_COUNTRY_ASSOCIATION_SOURCE_SITE = 3;

const GOOGLE_COUNTRY_ASSOCIATION_DIV_RE = /<div[^>]*class="[^"]*\bpmGs6e\b[^"]*"[^>]*>([\s\S]*?)<\/div>/is;

interface GoogleCountryAssociationSnapshot {
  wiz: GoogleWizPageContext;
  status: number;
  currentCountry: string;
  currentSubregion: string;
  field2: string;
  field5: string;
}

interface GoogleChangeCountryReport {
  alreadyTarget: boolean;
  submitted: boolean;
  beforeCountry: string;
  afterCountry: string;
  targetCountry: string;
  targetState: string;
  pendingReview: boolean;
}

export function extractGoogleAssociatedRegionFromText(pageText: string): string {
  const lower = pageText.toLowerCase();
  const marker = 'your account is associated with:';
  const idx = lower.indexOf(marker);
  if (idx < 0) return '';
  const rest = pageText.slice(idx + marker.length);
  for (const line of rest.split('\n')) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return '';
}

export function extractGoogleRegionFromHTML(rawHTML: string): string {
  const m = GOOGLE_COUNTRY_ASSOCIATION_DIV_RE.exec(rawHTML);
  if (m && m[1]) {
    const cleaned = decodeSimpleHTMLEntities(stripSimpleHTMLTags(m[1])).trim();
    if (cleaned) return cleaned;
  }
  return extractGoogleAssociatedRegionFromText(rawHTML);
}

export function isGoogleChinaRegionName(region: string): boolean {
  const normalized = region.trim().toLowerCase();
  return (
    normalized === 'china' ||
    normalized === 'cn' ||
    normalized === 'china mainland' ||
    normalized === 'mainland china' ||
    normalized === "people's republic of china" ||
    normalized === '中国' ||
    normalized === '中国大陆'
  );
}

function lookupGoogleAccountRegionExactISO2(region: string): string {
  const trimmed = region.trim();
  if (!trimmed) return '';
  if (isGoogleChinaRegionName(trimmed)) return 'CN';
  const item = lookupCountryISO2(trimmed);
  if (item) return item.iso2;
  // Also match English/Chinese names via normalizeISO2
  const code = normalizeISO2(trimmed);
  return code;
}

export function resolveGoogleAccountRegionISO2(region: string): string {
  const trimmed = region.trim();
  if (!trimmed) return '';
  const direct = lookupGoogleAccountRegionExactISO2(trimmed);
  if (direct) return direct;
  const lower = trimmed.toLowerCase();
  if (lower === 'congo - kinshasa' || lower === 'congo – kinshasa' || lower === 'congo (kinshasa)') {
    return 'CD';
  }
  if (lower === 'congo - brazzaville' || lower === 'congo – brazzaville' || lower === 'congo (brazzaville)') {
    return 'CG';
  }
  for (const sep of [' - ', ' – ', ' — ', ' (', '（']) {
    const idx = trimmed.indexOf(sep);
    if (idx > 0) {
      const prefix = lookupGoogleAccountRegionExactISO2(trimmed.slice(0, idx));
      if (prefix) return prefix;
    }
  }
  return '';
}

function resolveGoogleChangeCountryTargets(module: Record<string, unknown>): {
  targetCountry: string;
  targetState: string;
} {
  const targetCountry = normalizeISO2(googleModuleString(module, MODULE_SETTING_CHANGE_COUNTRY_CODE));
  if (!targetCountry) {
    throw new Error('未配置有效的目标国家');
  }
  let targetState = '';
  if (targetCountry === 'US') {
    targetState = normalizeGoogleUSStateCode(googleModuleString(module, MODULE_SETTING_CHANGE_COUNTRY_STATE));
    if (!targetState) {
      throw new Error('目标国家为美国时必须配置有效的美国州');
    }
  }
  return { targetCountry, targetState };
}

function parseGoogleCountryAssociationFormHTML(rawHTML: string): GoogleCountryAssociationSnapshot {
  const wiz = extractGoogleWizPageContext(rawHTML);
  const trimmedEpt = wiz.eptZe.trim();
  if (!trimmedEpt || trimmedEpt === '/_/AccountSettingsUi/') {
    wiz.eptZe = GOOGLE_COUNTRY_ASSOCIATION_POLICIES_EPT_ZE;
  } else {
    const rightTrimmed = trimmedEpt.replace(/\/+$/, '');
    if (rightTrimmed.endsWith('/data/batchexecute')) {
      wiz.eptZe = `${rightTrimmed.slice(0, -'/data/batchexecute'.length)}/`;
    }
  }
  const snap: GoogleCountryAssociationSnapshot = {
    wiz,
    status: 0,
    currentCountry: '',
    currentSubregion: '',
    field2: '',
    field5: '',
  };
  let ds0Raw: string;
  try {
    ds0Raw = extractGoogleInitDataArray(rawHTML, 'ds:0');
  } catch (err) {
    throw new Error(`解析 Google 国家变更表单 ds:0 失败: ${errorMessage(err)}`);
  }
  let root: unknown;
  try {
    root = JSON.parse(ds0Raw);
  } catch (err) {
    throw new Error(`解码 Google 国家变更表单 ds:0 失败: ${errorMessage(err)}`);
  }
  if (Array.isArray(root)) {
    if (root.length > 0) snap.status = googleDeviceJSONInt(root[0]);
    if (root.length > 1 && typeof root[1] === 'string') snap.currentCountry = normalizeISO2(root[1]);
    if (root.length > 2 && typeof root[2] === 'string') snap.field2 = root[2].trim();
    if (root.length > 4 && typeof root[4] === 'string') {
      snap.currentSubregion = normalizeGoogleUSStateCode(root[4]);
    }
    if (root.length > 5 && typeof root[5] === 'string') snap.field5 = root[5].trim();
  }
  if (!snap.currentCountry) {
    const extracted = extractGoogleRegionFromHTML(rawHTML);
    if (extracted) {
      const code = resolveGoogleAccountRegionISO2(extracted);
      if (code) snap.currentCountry = code;
    }
  }
  return snap;
}

function isGoogleCountryAlreadyTarget(
  snap: GoogleCountryAssociationSnapshot,
  targetCountry: string,
  targetState: string,
): boolean {
  if (!snap.currentCountry || snap.currentCountry.toLowerCase() !== targetCountry.toLowerCase()) {
    return false;
  }
  if (targetCountry.toLowerCase() === 'us') {
    return (
      Boolean(snap.currentSubregion) &&
      snap.currentSubregion.toLowerCase() === targetState.toLowerCase()
    );
  }
  return true;
}

function buildGoogleCountryAssociationSubmitPayload(
  snap: GoogleCountryAssociationSnapshot,
  targetCountry: string,
  targetState: string,
): unknown[] {
  const stateVal =
    targetCountry.toLowerCase() === 'us' && targetState.trim()
      ? targetState.trim().toUpperCase()
      : null;
  const currentCountryVal = snap.currentCountry.trim() ? snap.currentCountry.trim().toUpperCase() : null;
  const currentSubregionVal = snap.currentSubregion.trim() ? snap.currentSubregion.trim().toUpperCase() : null;
  const field2Val = snap.field2.trim() ? snap.field2.trim().toUpperCase() : null;
  const field5Val = snap.field5.trim() ? snap.field5.trim().toUpperCase() : null;
  return [
    targetCountry.trim().toUpperCase(),
    [GOOGLE_COUNTRY_ASSOCIATION_REASON_LIVE],
    'en',
    null,
    stateVal,
    false,
    currentCountryVal,
    currentSubregionVal,
    field2Val,
    field5Val,
    GOOGLE_COUNTRY_ASSOCIATION_SOURCE_SITE,
  ];
}

function runProtocolChangeCountry(
  client: ProtocolClientHandle,
  targetCountry: string,
  targetState: string,
): GoogleChangeCountryReport {
  const formURL = `${GOOGLE_PROTOCOL_POLICIES_BASE_URL.replace(/\/+$/, '')}${GOOGLE_COUNTRY_ASSOCIATION_FORM_PATH}`;
  let resp;
  try {
    resp = protocolNavigate(client, formURL);
  } catch (err) {
    throw new Error(`协议拉取 Google 国家变更表单失败: ${errorMessage(err)}`);
  }
  const status = Number(resp.status ?? 0);
  if (googleProtocolIsAuthRedirect(String(resp.finalUrl ?? '')) || status === 401 || status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (status < 200 || status >= 300) {
    throw new Error(`协议拉取 Google 国家变更表单返回异常状态: HTTP ${status}`);
  }
  const snap = parseGoogleCountryAssociationFormHTML(resp.text());
  if (isGoogleCountryAlreadyTarget(snap, targetCountry, targetState)) {
    try {
      setGoogleAccountRegion(snap.currentCountry);
    } catch {
      // optional
    }
    return {
      alreadyTarget: true,
      submitted: false,
      beforeCountry: snap.currentCountry,
      afterCountry: snap.currentCountry,
      targetCountry,
      targetState,
      pendingReview: false,
    };
  }
  if (snap.status === 3 || snap.status === 4) {
    throw new Error(`Google 国家关联表单当前不可提交（状态码=${snap.status}，可能已有待审核请求或受冷却限制）`);
  }
  if (!isWizValidForWrite(snap.wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  const payload = buildGoogleCountryAssociationSubmitPayload(snap, targetCountry, targetState);
  try {
    googleProtocolBatchExecuteAt(
      client,
      GOOGLE_PROTOCOL_POLICIES_BASE_URL,
      snap.wiz,
      '/country-association-form',
      GOOGLE_COUNTRY_ASSOCIATION_SUBMIT_RPC_ID,
      payload,
    );
  } catch (err) {
    throw new Error(`提交 Google 国家变更表单失败: ${errorMessage(err)}`);
  }
  const report: GoogleChangeCountryReport = {
    alreadyTarget: false,
    submitted: true,
    beforeCountry: snap.currentCountry,
    afterCountry: snap.currentCountry,
    targetCountry,
    targetState,
    pendingReview: true,
  };
  try {
    const verifyResp = protocolNavigate(client, formURL);
    if (Number(verifyResp.status ?? 0) === 200 && !googleProtocolIsAuthRedirect(String(verifyResp.finalUrl ?? ''))) {
      const verifySnap = parseGoogleCountryAssociationFormHTML(verifyResp.text());
      if (verifySnap.currentCountry) {
        report.afterCountry = verifySnap.currentCountry;
        try {
          setGoogleAccountRegion(verifySnap.currentCountry);
        } catch {
          // optional
        }
        if (isGoogleCountryAlreadyTarget(verifySnap, targetCountry, targetState)) {
          report.pendingReview = false;
        }
      }
    }
  } catch {
    // ignore verify navigation errors
  }
  return report;
}

function runBrowserPageFetchChangeCountry(
  node: ControlNode,
  initialHTML: string,
  targetCountry: string,
  targetState: string,
): GoogleChangeCountryReport {
  const snap = parseGoogleCountryAssociationFormHTML(initialHTML);
  if (isGoogleCountryAlreadyTarget(snap, targetCountry, targetState)) {
    try {
      setGoogleAccountRegion(snap.currentCountry);
    } catch {
      // optional
    }
    return {
      alreadyTarget: true,
      submitted: false,
      beforeCountry: snap.currentCountry,
      afterCountry: snap.currentCountry,
      targetCountry,
      targetState,
      pendingReview: false,
    };
  }
  if (snap.status === 3 || snap.status === 4) {
    throw new Error(`Google 国家关联表单当前不可提交（状态码=${snap.status}，可能已有待审核请求或受冷却限制）`);
  }
  if (!isWizValidForWrite(snap.wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  const payload = buildGoogleCountryAssociationSubmitPayload(snap, targetCountry, targetState);
  const { endpoint, encodedForm } = buildGoogleBatchExecuteRequest(
    GOOGLE_PROTOCOL_POLICIES_BASE_URL,
    snap.wiz,
    '/country-association-form',
    GOOGLE_COUNTRY_ASSOCIATION_SUBMIT_RPC_ID,
    payload,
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
  const fetchText = String(fetchResp.text ?? '');
  if (fetchStatus < 200 || fetchStatus >= 300) {
    throw new Error(`浏览器内提交 Google 国家变更表单返回 HTTP ${fetchStatus}`);
  }
  parseGoogleBatchExecuteResponse(GOOGLE_COUNTRY_ASSOCIATION_SUBMIT_RPC_ID, fetchText);
  const report: GoogleChangeCountryReport = {
    alreadyTarget: false,
    submitted: true,
    beforeCountry: snap.currentCountry,
    afterCountry: snap.currentCountry,
    targetCountry,
    targetState,
    pendingReview: true,
  };
  const verifyURL = `${GOOGLE_PROTOCOL_POLICIES_BASE_URL.replace(/\/+$/, '')}${GOOGLE_COUNTRY_ASSOCIATION_FORM_PATH}`;
  try {
    const verifyResp = browserPageFetch({ url: verifyURL, method: 'GET', credentials: 'include' }, node);
    const verifyStatus = Number(verifyResp.status ?? 0);
    if (verifyStatus >= 200 && verifyStatus < 300) {
      const verifySnap = parseGoogleCountryAssociationFormHTML(String(verifyResp.text ?? ''));
      if (verifySnap.currentCountry) {
        report.afterCountry = verifySnap.currentCountry;
        try {
          setGoogleAccountRegion(verifySnap.currentCountry);
        } catch {
          // optional
        }
        if (isGoogleCountryAlreadyTarget(verifySnap, targetCountry, targetState)) {
          report.pendingReview = false;
        }
      }
    }
  } catch {
    // ignore
  }
  return report;
}

function formatGoogleCountryTargetLabel(countryCode: string, stateCode: string): string {
  const c = lookupCountryISO2(countryCode);
  const label = c?.chineseName.trim() ? `${c.chineseName}（${c.iso2}）` : countryCode;
  if (countryCode.toLowerCase() === 'us' && stateCode.trim()) {
    return `${label} - ${googleUSStateLabel(stateCode)}（${stateCode.trim().toUpperCase()}）`;
  }
  return label;
}

function buildChangeCountryOutcome(task: RuntimeTask, report: GoogleChangeCountryReport): NodeOutcome {
  const targetLabel = formatGoogleCountryTargetLabel(report.targetCountry, report.targetState);
  let summary: string;
  if (report.alreadyTarget) {
    summary = `Google 账号关联地区已是目标 ${targetLabel}，无需提交变更`;
  } else if (
    !report.pendingReview &&
    report.afterCountry.toLowerCase() === report.targetCountry.toLowerCase()
  ) {
    summary = `Google 账号国家变更已生效：${targetLabel}`;
  } else {
    summary = `已提交 Google 账号国家变更申请：${targetLabel}（等待 Google 审核生效）`;
  }
  appendLog('info', `${summary}。`);
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: summary,
    signal: googleNextMaintenanceSignalAfter(task, NODE_CHANGE_COUNTRY),
  };
}

export function executeChangeCountry(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const cfg = taskModuleConfig(task);
  if (!googleModuleBool(cfg, MODULE_SETTING_CHANGE_COUNTRY_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHANGE_COUNTRY),
    };
  }
  let targetCountry = '';
  let targetState = '';
  try {
    const targets = resolveGoogleChangeCountryTargets(cfg);
    targetCountry = targets.targetCountry;
    targetState = targets.targetState;
  } catch (err) {
    return failedOutcome(err);
  }
  try {
    const node = requireBrowserNode();
    const targetURL = `${GOOGLE_PROTOCOL_POLICIES_BASE_URL.replace(/\/+$/, '')}${GOOGLE_COUNTRY_ASSOCIATION_FORM_PATH}`;
    try {
      openGoogleURLWithNetworkProtocolRetry(node, targetURL);
    } catch (err) {
      return failedOutcome(new Error(`打开 Google 国家变更表单失败: ${errorMessage(err)}`));
    }
    const state = browserGetState(node);
    if (googleProtocolIsAuthRedirect(String(state.url ?? ''))) {
      return failedOutcome(ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED);
    }
    const client = googleProtocolSyncedClientKeepBrowser();
    if (client) {
      try {
        const report = runProtocolChangeCountry(client, targetCountry, targetState);
        clearBrowserAssistForProtocol();
        return buildChangeCountryOutcome(task, report);
      } catch (err) {
        if (!isGoogleProtocolAuthRequiredError(err)) {
          appendLog('warn', `同步协议客户端提交 Google 国家变更失败（${errorMessage(err)}），改用浏览器内请求处理。`);
        }
      }
    }
    const html = browserGetHTML(0, node);
    const report = runBrowserPageFetchChangeCountry(node, html, targetCountry, targetState);
    return buildChangeCountryOutcome(task, report);
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeProtocolChangeCountry(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const cfg = taskModuleConfig(task);
  if (!googleModuleBool(cfg, MODULE_SETTING_CHANGE_COUNTRY_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHANGE_COUNTRY),
    };
  }
  let targetCountry = '';
  let targetState = '';
  try {
    const targets = resolveGoogleChangeCountryTargets(cfg);
    targetCountry = targets.targetCountry;
    targetState = targets.targetState;
  } catch (err) {
    return failedOutcome(err);
  }
  const client = googleProtocolSyncedClient();
  if (!client) {
    appendLog('info', '协议客户端未就绪，转入浏览器提交 Google 国家变更。');
    return googleProtocolWrapBrowserNode(() => executeChangeCountry(req));
  }
  appendLog('info', `正在通过 HTTP 协议提交 Google 国家变更（目标:${formatGoogleCountryTargetLabel(targetCountry, targetState)}）。`);
  try {
    let report: GoogleChangeCountryReport;
    try {
      report = runProtocolChangeCountry(client, targetCountry, targetState);
    } catch (err) {
      if (isGoogleProxySwitchableError(err) && canRotateGoogleProxy(task)) {
        try {
          const nextProxy = switchGoogleLoginProxy(req, task, { id: '' } as ControlNode);
          appendLog(
            'info',
            `HTTP 协议提交 Google 国家变更遇到代理异常，已切换新代理（出口:${firstNonEmptyString(nextProxy.ipAddress, nextProxy.label, nextProxy.host)}）并重试。`,
          );
          const refreshed = requireProtocolClient();
          report = runProtocolChangeCountry(refreshed, targetCountry, targetState);
        } catch (retryErr) {
          if (isGoogleProtocolAuthRequiredError(retryErr)) {
            appendLog('info', '国家关联表单需要浏览器同步登录态，转入浏览器处理。');
            return googleProtocolWrapBrowserNode(() => executeChangeCountry(req));
          }
          return failedOutcome(retryErr);
        }
      } else if (isGoogleProtocolAuthRequiredError(err)) {
        appendLog('info', '国家关联表单需要浏览器同步登录态，转入浏览器处理。');
        return googleProtocolWrapBrowserNode(() => executeChangeCountry(req));
      } else {
        return failedOutcome(err);
      }
    }
    return buildChangeCountryOutcome(task, report);
  } catch (err) {
    return failedOutcome(err);
  }
}
