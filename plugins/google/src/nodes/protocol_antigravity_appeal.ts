import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserGetHTML,
  browserGetState,
  browserPageFetch,
  type ControlNode,
  type ProtocolClientHandle,
} from '@am/compat';
import {
  ACCOUNT_ANTIGRAVITY_STATUS_BANNED,
  ACCOUNT_ANTIGRAVITY_STATUS_FAMILY_MANAGER_BANNED,
  ACCOUNT_ANTIGRAVITY_STATUS_NORMAL,
  ACCOUNT_ANTIGRAVITY_STATUS_NOT_BANNED,
  ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN,
  ACCOUNT_FIELD_ANTIGRAVITY_APPEAL_SUBMITTED_AT,
  ACCOUNT_FIELD_ANTIGRAVITY_BANNED_AT,
  ACCOUNT_FIELD_ANTIGRAVITY_STATUS,
  antigravityStatusLabel,
  hasAppealedCurrentAntigravityBan,
  MODULE_SETTING_ANTIGRAVITY_BAN_APPEAL_ENABLED,
  NODE_CHECK_ANTIGRAVITY,
  PLUGIN_ID,
  resolveAntigravityCheckStatus,
  SIGNAL_COMPLETE_REQUIRED,
} from '../contract.ts';
import {
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  getAccountBinding,
  googleAnyAntigravityCheckEnabled,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  recordGoogleAntigravityAppealSubmittedAt,
  requireBrowserNode,
  requireProtocolClient,
  setGoogleAntigravityStatus,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';
import {
  canRotateGoogleProxy,
  isGoogleProxySwitchableError,
  switchGoogleLoginProxy,
} from './open_login_page.ts';
import {
  buildGoogleBatchExecuteRequest,
  decodeSimpleHTMLEntities,
  ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED,
  extractGoogleWizPageContext,
  googleDeviceJSONInt,
  googleProtocolBatchExecuteAt,
  googleProtocolHasBrowser,
  googleProtocolSyncedClient,
  googleProtocolSyncedClientKeepBrowser,
  googleProtocolWrapBrowserNode,
  isGoogleProtocolAuthRequiredError,
  isWizValidForWrite,
  parseGoogleBatchExecuteResponse,
  protocolIsAuthRedirect,
  protocolNavigate,
  type GoogleWizPageContext,
} from './protocol_client.ts';

const GOOGLE_ANTIGRAVITY_APPEAL_ELIGIBILITY_RPC_ID = 'x1XYxc';
const GOOGLE_ANTIGRAVITY_APPEAL_SUBMIT_RPC_ID = 'UA1Goc';

const GOOGLE_ANTIGRAVITY_ELIGIBILITY_NOT_BANNED = 1;
const GOOGLE_ANTIGRAVITY_ELIGIBILITY_RESTRICTED = 2;
const GOOGLE_ANTIGRAVITY_ELIGIBILITY_FAMILY_MANAGER_RESTRICTED = 3;

const GOOGLE_ANTIGRAVITY_OUTCOME_SUBMITTED = 1;
const GOOGLE_ANTIGRAVITY_OUTCOME_NOT_BANNED = 2;
const GOOGLE_ANTIGRAVITY_OUTCOME_APPROVED = 3;

const GOOGLE_ANTIGRAVITY_APPEAL_BASE_URL = 'https://antigravity.google.com';
const GOOGLE_ANTIGRAVITY_APPEAL_FORM_URL = 'https://forms.gle/hGzM9MEUv2azZsrb9';

export interface ProtocolAntigravityAppealCheckResult {
  state: number;
  banned: boolean;
  familyManagerRestricted?: boolean;
  displayText?: string;
}

interface GoogleFormSubmissionEntry {
  entryId: string;
  value: string;
}

export function parseAntigravityAppealEligibility(eligRaw: string): ProtocolAntigravityAppealCheckResult {
  const trimmedRaw = String(eligRaw ?? '').trim();
  if (!trimmedRaw || trimmedRaw === 'null') {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  let eligArr: unknown;
  try {
    eligArr = JSON.parse(trimmedRaw);
  } catch (err) {
    throw new Error(`解析反重力申诉资格响应失败: ${errorMessage(err)}`);
  }
  if (!Array.isArray(eligArr)) {
    throw new Error('解析反重力申诉资格响应失败: 响应不是 JSON 数组');
  }
  const state = eligArr.length >= 1 ? googleDeviceJSONInt(eligArr[0]) : 0;
  const displayText =
    eligArr.length >= 2 && typeof eligArr[1] === 'string' ? eligArr[1].trim() : '';
  if (state <= 0) {
    throw new Error(`反重力申诉页返回未知状态: ${state}`);
  }
  const familyManagerRestricted =
    state === GOOGLE_ANTIGRAVITY_ELIGIBILITY_FAMILY_MANAGER_RESTRICTED;
  // Matches Google Antigravity /appeal frontend switch(getState()):
  // case 1 -> notBanned, case 3 -> familyManagerRestricted, default -> appealForm (restricted/banned).
  const banned = state !== GOOGLE_ANTIGRAVITY_ELIGIBILITY_NOT_BANNED && !familyManagerRestricted;
  return {
    state,
    banned,
    familyManagerRestricted,
    displayText,
  };
}

export function fetchAntigravityAppealEligibility(client: ProtocolClientHandle): {
  result: ProtocolAntigravityAppealCheckResult;
  wiz: GoogleWizPageContext;
} {
  const appealURL = `${GOOGLE_ANTIGRAVITY_APPEAL_BASE_URL.replace(/\/+$/, '')}/appeal`;
  let resp;
  try {
    resp = protocolNavigate(client, appealURL);
  } catch (err) {
    throw new Error(`打开反重力申诉页失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`打开反重力申诉页返回 HTTP ${resp.status}`);
  }
  const wiz = extractGoogleWizPageContext(resp.text());
  if (!isWizValidForWrite(wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (!wiz.eptZe.trim() || wiz.eptZe === '/_/AccountSettingsUi/') {
    wiz.eptZe = '/_/GoogleAntigravity/';
  }

  let eligRaw: string;
  try {
    eligRaw = googleProtocolBatchExecuteAt(
      client,
      GOOGLE_ANTIGRAVITY_APPEAL_BASE_URL,
      wiz,
      '/appeal',
      GOOGLE_ANTIGRAVITY_APPEAL_ELIGIBILITY_RPC_ID,
      [],
      '',
    );
  } catch (err) {
    throw new Error(`查询反重力申诉资格失败: ${errorMessage(err)}`);
  }
  return {
    result: parseAntigravityAppealEligibility(eligRaw),
    wiz,
  };
}

export function protocolCheckAntigravityAppealStatus(
  client: ProtocolClientHandle,
): ProtocolAntigravityAppealCheckResult {
  return fetchAntigravityAppealEligibility(client).result;
}

function saveAntigravityCheckOutcome(res: ProtocolAntigravityAppealCheckResult): string {
  const binding = getAccountBinding();
  const current =
    binding?.account?.pluginData?.[PLUGIN_ID]?.[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] ||
    ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN;
  const [nextStatus, changed] = resolveAntigravityCheckStatus(
    current,
    res.banned,
    Boolean(res.familyManagerRestricted),
  );
  const stateDetail = `state=${res.state}${res.displayText ? `，${res.displayText}` : ''}`;
  let summary = '';
  if (res.banned) {
    summary = `检查反重力完成：封禁（${stateDetail}）`;
  } else if (res.familyManagerRestricted) {
    summary = `检查反重力完成：家庭管理员封禁（非本账号封禁，${stateDetail}）`;
  } else if (changed && nextStatus === ACCOUNT_ANTIGRAVITY_STATUS_NORMAL) {
    summary = `检查反重力完成：正常（原封禁已恢复，${stateDetail}）`;
  } else if (changed && nextStatus === ACCOUNT_ANTIGRAVITY_STATUS_NOT_BANNED) {
    summary = `检查反重力完成：未封禁（${stateDetail}）`;
  } else {
    summary = `检查反重力完成：未被封禁（保持原状态：${antigravityStatusLabel(nextStatus)}，${stateDetail}）`;
  }
  if (changed || res.banned) {
    setGoogleAntigravityStatus(nextStatus);
  }
  appendLog('info', summary);
  return summary;
}

export function parseGoogleFormSubmissionEntries(body: string): GoogleFormSubmissionEntry[] {
  const m = /var\s+FB_PUBLIC_LOAD_DATA_\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/s.exec(body);
  if (!m) return [];
  let root: unknown;
  try {
    root = JSON.parse(m[1]);
  } catch {
    return [];
  }
  if (!Array.isArray(root) || root.length < 2) return [];
  const formBody = root[1];
  if (!Array.isArray(formBody) || formBody.length < 2) return [];
  const questions = formBody[1];
  if (!Array.isArray(questions)) return [];

  const entries: GoogleFormSubmissionEntry[] = [];
  for (const rawQ of questions) {
    if (!Array.isArray(rawQ) || rawQ.length < 5) continue;
    const subList = rawQ[4];
    if (!Array.isArray(subList)) continue;
    for (const sub of subList) {
      if (!Array.isArray(sub) || sub.length < 2) continue;
      const entryIdNum = googleDeviceJSONInt(sub[0]);
      if (entryIdNum <= 0) continue;
      const opts = sub[1];
      if (!Array.isArray(opts) || opts.length === 0) continue;
      const firstOpt = opts[0];
      if (!Array.isArray(firstOpt) || firstOpt.length === 0) continue;
      const optText = firstOpt[0];
      if (typeof optText !== 'string' || !optText.trim()) continue;
      entries.push({ entryId: String(entryIdNum), value: optText });
    }
  }
  return entries;
}

export function parseAntigravityAppealSubmitOutcome(submitRaw: string): number {
  const raw = String(submitRaw ?? '').trim();
  if (!raw) {
    throw new Error('解析反重力页面申诉提交响应失败: 响应为空');
  }
  let submitArr: unknown;
  try {
    submitArr = JSON.parse(raw);
  } catch (err) {
    throw new Error(`解析反重力页面申诉提交响应失败: ${errorMessage(err)}`);
  }
  if (!Array.isArray(submitArr) || submitArr.length < 1 || submitArr[0] === null) {
    throw new Error(`解析反重力页面申诉提交响应失败: 非法响应结构 (${raw.slice(0, 120)})`);
  }
  const outcome = googleDeviceJSONInt(submitArr[0]);
  if (
    outcome !== GOOGLE_ANTIGRAVITY_OUTCOME_SUBMITTED &&
    outcome !== GOOGLE_ANTIGRAVITY_OUTCOME_NOT_BANNED &&
    outcome !== GOOGLE_ANTIGRAVITY_OUTCOME_APPROVED
  ) {
    throw new Error(`反重力页面申诉提交返回未知或异常 outcome=${outcome}`);
  }
  return outcome;
}

function protocolSubmitAntigravityAppealPage(
  client: ProtocolClientHandle,
  prefetchedElig?: ProtocolAntigravityAppealCheckResult,
  prefetchedWiz?: GoogleWizPageContext,
): { summary: string; submitted: boolean; skipForm: boolean } {
  let elig: ProtocolAntigravityAppealCheckResult;
  let wiz: GoogleWizPageContext;
  if (prefetchedElig && prefetchedWiz && isWizValidForWrite(prefetchedWiz)) {
    elig = prefetchedElig;
    wiz = prefetchedWiz;
  } else {
    const fetched = fetchAntigravityAppealEligibility(client);
    elig = fetched.result;
    wiz = fetched.wiz;
  }

  if (elig.state === GOOGLE_ANTIGRAVITY_ELIGIBILITY_NOT_BANNED) {
    appendLog('info', '反重力申诉页检测：账号未被封禁，跳过页面申诉。');
    const binding = getAccountBinding();
    const current =
      binding?.account?.pluginData?.[PLUGIN_ID]?.[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] || '';
    const [nextStatus, changed] = resolveAntigravityCheckStatus(current, false, false);
    if (changed) {
      try {
        setGoogleAntigravityStatus(nextStatus);
      } catch {
        // ignore
      }
    }
    return { summary: '申诉页：账号未被封禁', submitted: false, skipForm: true };
  }

  if (elig.state === GOOGLE_ANTIGRAVITY_ELIGIBILITY_FAMILY_MANAGER_RESTRICTED) {
    try {
      setGoogleAntigravityStatus(ACCOUNT_ANTIGRAVITY_STATUS_FAMILY_MANAGER_BANNED);
    } catch {
      // ignore
    }
    let msg = '申诉页：家庭管理员封禁（非本账号封禁，需由管理员申诉）';
    if (elig.displayText) msg += ` (${elig.displayText})`;
    appendLog('info', `${msg}，跳过子号申诉提交。`);
    return { summary: msg, submitted: false, skipForm: true };
  }

  try {
    setGoogleAntigravityStatus(ACCOUNT_ANTIGRAVITY_STATUS_BANNED);
  } catch {
    // ignore
  }
  appendLog('info', `反重力申诉页检测：状态=${elig.state}（受限/封禁），正在协议勾选同意并提交申诉。`);

  let submitRaw: string;
  try {
    submitRaw = googleProtocolBatchExecuteAt(
      client,
      GOOGLE_ANTIGRAVITY_APPEAL_BASE_URL,
      wiz,
      '/appeal',
      GOOGLE_ANTIGRAVITY_APPEAL_SUBMIT_RPC_ID,
      [true],
      '',
    );
  } catch (err) {
    throw new Error(`提交反重力页面申诉失败: ${errorMessage(err)}`);
  }

  const outcome = parseAntigravityAppealSubmitOutcome(submitRaw);

  switch (outcome) {
    case GOOGLE_ANTIGRAVITY_OUTCOME_APPROVED:
      try {
        setGoogleAntigravityStatus(ACCOUNT_ANTIGRAVITY_STATUS_NORMAL);
      } catch {
        // ignore
      }
      appendLog('info', '反重力页面申诉已当场通过，账号反重力状态已更新为正常。');
      return { summary: '申诉页：已当场通过解封', submitted: true, skipForm: false };
    case GOOGLE_ANTIGRAVITY_OUTCOME_NOT_BANNED:
      appendLog('info', '反重力页面申诉返回：账号未被封禁。');
      return { summary: '申诉页：账号未被封禁', submitted: false, skipForm: true };
    case GOOGLE_ANTIGRAVITY_OUTCOME_SUBMITTED:
      appendLog('info', '反重力页面申诉已提交成功（等待审核）。');
      return { summary: '申诉页：已提交申诉', submitted: true, skipForm: false };
    default:
      throw new Error(`反重力页面申诉提交返回未知或异常 outcome=${outcome}`);
  }
}

function protocolSubmitAntigravityAppealForm(
  client: ProtocolClientHandle,
  accountEmail: string,
): string {
  let resp;
  try {
    resp = protocolNavigate(client, GOOGLE_ANTIGRAVITY_APPEAL_FORM_URL);
  } catch (err) {
    throw new Error(`打开反重力申诉 Google 表单失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`打开反重力申诉 Google 表单返回 HTTP ${resp.status}`);
  }
  const body = resp.text();
  const lowerBody = body.toLowerCase();
  if (
    lowerBody.includes("you've already responded") ||
    lowerBody.includes('you&#39;ve already responded') ||
    body.includes('您已回复') ||
    lowerBody.includes('already responded')
  ) {
    appendLog('info', '反重力申诉 Google 表单此前已提交，跳过重复提交。');
    return '表单：此前已提交';
  }

  const actionMatch = /<form[^>]+action="([^"]+)"/i.exec(body);
  if (!actionMatch || !actionMatch[1].trim()) {
    throw new Error('未在反重力申诉 Google 表单页面解析到提交地址');
  }
  let actionURL = decodeSimpleHTMLEntities(actionMatch[1].trim());
  if (!/^https?:\/\//i.test(actionURL)) {
    try {
      actionURL = new URL(actionURL, resp.finalUrl).toString();
    } catch {
      // keep raw actionURL
    }
  }

  let verifiedEmail = accountEmail.trim();
  const em = /data-user-email-address="([^"]+)"/i.exec(body);
  if (em && em[1].trim()) {
    verifiedEmail = decodeSimpleHTMLEntities(em[1].trim());
  }
  if (!verifiedEmail) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }

  const form = new URLSearchParams();
  form.set('emailAddress', verifiedEmail);

  const hiddenKeep = new Set([
    'fvv',
    'partialResponse',
    'pageHistory',
    'token',
    'tag',
    'fbzx',
    'submissionTimestamp',
  ]);
  const inputTags = body.match(/<input\b[^>]*>/gi) ?? [];
  for (const tag of inputTags) {
    const nm = /\bname="([^"]+)"/i.exec(tag);
    if (!nm) continue;
    const name = decodeSimpleHTMLEntities(nm[1].trim());
    if (!hiddenKeep.has(name)) continue;
    const vm = /\bvalue="([^"]*)"/i.exec(tag);
    const val = vm ? decodeSimpleHTMLEntities(vm[1]) : '';
    form.set(name, val);
  }
  if (!form.get('fvv')) form.set('fvv', '1');
  if (!form.get('pageHistory')) form.set('pageHistory', '0');
  form.set('dlut', String(Date.now()));

  const entries = parseGoogleFormSubmissionEntries(body);
  if (entries.length === 0) {
    throw new Error('未在反重力申诉 Google 表单页面解析到确认选项');
  }
  for (const entry of entries) {
    form.set(`entry.${entry.entryId}`, entry.value);
    form.set(`entry.${entry.entryId}_sentinel`, '');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Referer: resp.finalUrl,
  };
  try {
    const parsedAction = new URL(actionURL);
    if (parsedAction.origin && parsedAction.origin !== 'null') {
      headers.Origin = parsedAction.origin;
    }
  } catch {
    // ignore
  }

  let postResp;
  try {
    postResp = client.request({
      kind: 'document',
      method: 'POST',
      url: actionURL,
      headers,
      body: form.toString(),
    });
  } catch (err) {
    throw new Error(`提交反重力申诉 Google 表单失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(postResp.finalUrl) || postResp.status === 401 || postResp.status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (postResp.status < 200 || postResp.status >= 300) {
    throw new Error(`提交反重力申诉 Google 表单返回 HTTP ${postResp.status}`);
  }
  const postBody = postResp.text();
  const postLower = postBody.toLowerCase();
  if (postLower.includes('this is a required question') || postBody.includes('这是必填问题')) {
    throw new Error('提交反重力申诉 Google 表单未通过必填校验');
  }
  if (
    !postLower.includes('freebirdformviewerviewresponseconfirmationmessage') &&
    !postLower.includes('your response has been recorded') &&
    !postBody.includes('我们已记录您的回复') &&
    !postLower.includes('submit another response') &&
    !postBody.includes('提交另一份回复') &&
    !postResp.finalUrl.toLowerCase().includes('/formresponse')
  ) {
    throw new Error(`提交反重力申诉 Google 表单后未收到确认页面（URL: ${postResp.finalUrl}）`);
  }
  appendLog('info', '反重力申诉 Google 表单（forms.gle/hGzM9MEUv2azZsrb9）已提交成功。');
  return '表单：已提交成功';
}

function antigravityCheckNodeOutcome(
  task: RuntimeTask,
  client: ProtocolClientHandle | null,
  res: ProtocolAntigravityAppealCheckResult,
  wiz: GoogleWizPageContext | null,
  summary: string,
): NodeOutcome {
  if (!res.banned) {
    return {
      status: 'complete',
      resultMessage: summary,
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_ANTIGRAVITY),
    };
  }
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_ANTIGRAVITY_BAN_APPEAL_ENABLED)) {
    return failedOutcome(new Error(summary));
  }
  const binding = getAccountBinding();
  const email = String(binding?.account?.email ?? '').trim().toLowerCase();
  const pd = binding?.account?.pluginData?.[PLUGIN_ID] ?? {};
  const bannedAt = String(pd[ACCOUNT_FIELD_ANTIGRAVITY_BANNED_AT] ?? '').trim();
  const appealSubmittedAt = String(pd[ACCOUNT_FIELD_ANTIGRAVITY_APPEAL_SUBMITTED_AT] ?? '').trim();
  if (hasAppealedCurrentAntigravityBan(bannedAt, appealSubmittedAt)) {
    const skipMsg = `${summary}（本次封禁已于 ${appealSubmittedAt} 提交过申诉，跳过重复提交）`;
    appendLog('info', skipMsg);
    return {
      status: 'complete',
      resultMessage: skipMsg,
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_ANTIGRAVITY),
    };
  }

  let effectiveClient = client;
  if (!effectiveClient) {
    effectiveClient = googleProtocolSyncedClient();
    if (!effectiveClient) {
      return failedOutcome(new Error('Google 协议客户端未初始化，无法提交反重力封禁申诉'));
    }
  }

  let pageRes: { summary: string; submitted: boolean; skipForm: boolean };
  let formSummary = '';
  try {
    pageRes = protocolSubmitAntigravityAppealPage(effectiveClient, res, wiz ?? undefined);
    if (!pageRes.skipForm) {
      formSummary = protocolSubmitAntigravityAppealForm(effectiveClient, email);
    }
  } catch (err) {
    return failedOutcome(err);
  }
  let fullSummary = `${summary}；${pageRes.summary}`;
  if (formSummary) {
    fullSummary += `；${formSummary}`;
  }
  if (pageRes.submitted) {
    try {
      recordGoogleAntigravityAppealSubmittedAt();
    } catch (recErr) {
      appendLog('warn', `记录反重力申诉时间失败: ${errorMessage(recErr)}`);
    }
  }
  appendLog('info', `反重力封禁申诉完成：${fullSummary}`);
  return {
    status: 'complete',
    resultMessage: fullSummary,
    signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_ANTIGRAVITY),
  };
}

export function executeProtocolAntigravityAppeal(): NodeOutcome {
  const binding = getAccountBinding();
  if (!binding) {
    return failedOutcome(new Error('Google 账号未绑定'));
  }
  const email = String(binding.account.email ?? '').trim().toLowerCase();
  const client = googleProtocolSyncedClient();
  if (!client) {
    return failedOutcome(new Error('Google 协议客户端未初始化'));
  }

  try {
    const pageRes = protocolSubmitAntigravityAppealPage(client);
    let summary = pageRes.summary;
    if (!pageRes.skipForm) {
      const formSummary = protocolSubmitAntigravityAppealForm(client, email);
      summary = `${pageRes.summary}；${formSummary}`;
    }
    if (pageRes.submitted) {
      try {
        recordGoogleAntigravityAppealSubmittedAt();
      } catch (recErr) {
        appendLog('warn', `记录反重力申诉时间失败: ${errorMessage(recErr)}`);
      }
    }
    appendLog('info', `反重力申诉流程完成：${summary}`);
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: summary,
      signal: SIGNAL_COMPLETE_REQUIRED,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeCheckAntigravity(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleAnyAntigravityCheckEnabled(taskModuleConfig(task))) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_ANTIGRAVITY),
    };
  }
  let node: ControlNode;
  try {
    node = requireBrowserNode();
  } catch (err) {
    return failedOutcome(err);
  }
  const appealURL = `${GOOGLE_ANTIGRAVITY_APPEAL_BASE_URL.replace(/\/+$/, '')}/appeal`;
  try {
    openGoogleURLWithNetworkProtocolRetry(node, appealURL);
  } catch (err) {
    return failedOutcome(new Error(`打开反重力申诉页失败: ${errorMessage(err)}`));
  }
  let state;
  try {
    state = browserGetState(node);
  } catch (err) {
    return failedOutcome(new Error(`读取反重力申诉页状态失败: ${errorMessage(err)}`));
  }
  if (protocolIsAuthRedirect(String(state.url ?? ''))) {
    return failedOutcome(ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED);
  }

  try {
    const client = googleProtocolSyncedClientKeepBrowser();
    if (client) {
      try {
        const { result, wiz } = fetchAntigravityAppealEligibility(client);
        const summary = saveAntigravityCheckOutcome(result);
        return antigravityCheckNodeOutcome(task, client, result, wiz, summary);
      } catch {
        // fallback to in-browser pageFetch
      }
    }

    const html = browserGetHTML(0, node);
    const wiz = extractGoogleWizPageContext(html);
    if (!isWizValidForWrite(wiz)) {
      return failedOutcome(ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED);
    }
    if (!wiz.eptZe.trim() || wiz.eptZe === '/_/AccountSettingsUi/') {
      wiz.eptZe = '/_/GoogleAntigravity/';
    }
    const { endpoint, encodedForm } = buildGoogleBatchExecuteRequest(
      GOOGLE_ANTIGRAVITY_APPEAL_BASE_URL,
      wiz,
      '/appeal',
      GOOGLE_ANTIGRAVITY_APPEAL_ELIGIBILITY_RPC_ID,
      [],
      '',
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
    const status = Number(fetchResp.status ?? 0);
    if (status < 200 || status >= 300) {
      return failedOutcome(new Error(`浏览器内查询反重力申诉资格返回 HTTP ${status}`));
    }
    const eligRaw = parseGoogleBatchExecuteResponse(
      GOOGLE_ANTIGRAVITY_APPEAL_ELIGIBILITY_RPC_ID,
      String(fetchResp.text ?? ''),
    );
    const result = parseAntigravityAppealEligibility(eligRaw);
    const summary = saveAntigravityCheckOutcome(result);
    return antigravityCheckNodeOutcome(task, null, result, null, summary);
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeProtocolCheckAntigravity(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleAnyAntigravityCheckEnabled(taskModuleConfig(task))) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_ANTIGRAVITY),
    };
  }

  let client = googleProtocolSyncedClient();
  if (!client) {
    return googleProtocolWrapBrowserNode(() => executeCheckAntigravity(req));
  }

  appendLog('info', '正在通过 HTTP 协议检查反重力封禁状态。');
  let fetched: { result: ProtocolAntigravityAppealCheckResult; wiz: GoogleWizPageContext } | null = null;
  let checkErr: unknown = null;
  try {
    fetched = fetchAntigravityAppealEligibility(client);
  } catch (err) {
    checkErr = err;
  }

  if (checkErr && isGoogleProxySwitchableError(checkErr) && canRotateGoogleProxy(task)) {
    try {
      const nextProxy = switchGoogleLoginProxy(req, task, { id: '' } as ControlNode);
      appendLog(
        'info',
        `HTTP 协议检查反重力遇到代理异常，已切换新代理（出口:${firstNonEmptyString(
          nextProxy.ipAddress,
          nextProxy.label,
          nextProxy.host,
        )}）并重试。`,
      );
      try {
        client = requireProtocolClient();
        fetched = fetchAntigravityAppealEligibility(client);
        checkErr = null;
      } catch (retryErr) {
        checkErr = retryErr;
      }
    } catch {
      // keep checkErr
    }
  }

  if (checkErr || !fetched) {
    if (isGoogleProtocolAuthRequiredError(checkErr)) {
      appendLog('info', '反重力申诉页需要浏览器同步登录态，转入浏览器复查。');
      return googleProtocolWrapBrowserNode(() => executeCheckAntigravity(req));
    }
    return failedOutcome(checkErr);
  }

  try {
    const summary = saveAntigravityCheckOutcome(fetched.result);
    return antigravityCheckNodeOutcome(task, client, fetched.result, fetched.wiz, summary);
  } catch (err) {
    return failedOutcome(err);
  }
}

export { googleProtocolHasBrowser };
