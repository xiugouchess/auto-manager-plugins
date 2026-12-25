import { importAccounts, listAccounts, updateAccount, deleteAccount } from '../platform_client.ts';
import type { NodeOutcome } from '@am/sdk';
import {
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  utf8ToBytes,
} from '@am/compat';
import { lookupCheckoutRegion } from '../checkout.ts';
import {
  ACCOUNT_AUTHORIZATION_AUTHORIZED,
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_PAYMENT_SHORT_LINK,
  ACCOUNT_FIELD_ZERO_PRICE_PRO,
  ACCOUNT_ZERO_PRICE_PRO_FREE,
  ACCOUNT_ZERO_PRICE_PRO_PAID,
  ACCOUNT_ZERO_PRICE_PRO_UNKNOWN,
  OPENAI_AT_LINK_SETTING_ATTEMPTS,
  OPENAI_AT_LINK_SETTING_COUNTRY,
  OPENAI_AT_LINK_STATE_ATTEMPT,
  OPENAI_EXECUTION_RANGE_SHORT_LINK,
  OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS,
  OPENAI_SIGNAL_LINK_RETRY,
  OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
  OPENAI_SIGNAL_PLATFORM_ACCOUNT_STATE_READY,
  openAIExecutionRangeIsPayPal,
} from '../contract.ts';
import { openAIErrorIsInvalidAccessToken, openAIRegistrationStatusError } from '../errors.ts';
import { prepareLinkProxy } from '../linkproxy.ts';
import { ProPriceChecker } from '../proprice.ts';
import { OpenAIProtocolClient } from '../protocol_client.ts';
import {
  type ActionResult,
  OpenAIRuntimeSession,
  accountRegistrationProxyCountry,
  actionComplete,
  actionError,
  clearChatGPTSession,
  decodeJwtPayload,
  getChatGPTSession,
  getTargetWorkspaceSession,
  getTeamCodexToken,
  getPersonalWorkspaceId,
  mapPath,
  moduleConfigFromTask,
  outcomeComplete,
  outcomeFailed,
  outcomeFromAccountStatusAction,
  authPlatformConfigForTask,
  redactPaymentLogUrl,
  requirePersonalAccessToken,
  runtimeAccount,
  runtimeAccountEmail,
  sessionAccessToken,
  sessionPersonalWorkspaceId,
  setAccountPersonalAccessToken,
  setAccountPluginData,
  setAuthorizedWorkspace,
  setChatGPTLoggedIn,
  setJoinedWorkspace,
  setPersonalAccessTokenState,
  setPersonalWorkspaceId,
  setPlatformAccountId,
  setTargetWorkspaceSession,
  setTeamCodexToken,
  stringPath,
} from '../runtime.ts';
import { ensureProtocolDeviceId } from '../sentinel.ts';
import { ShortLinkExtractor } from '../shortlink.ts';
import { executeFreeRefreshDays } from './free_refresh_days.ts';
import {
  chatGPTBackendSessionProtocol,
  executeProtocolRegistrationSuccess,
  fetchChatGPTSessionProtocol,
  protocolChatGPTUrl,
  protocolExchangeWorkspaceSession,
  protocolAuthUrl,
  protocolPostJson,
  protocolRequireOK,
} from './protocol_auth.ts';

export { executeFreeRefreshDays };

export const STATE_SHORT_LINK_URL = 'openai.short_link.url';
export const TEAM_INVITE_WORKSPACE_NAME = 'myWorkspace';
export const TEAM_CODEX_TOKEN_NAME = 'auto-manager';
export const TEAM_CODEX_TOKEN_TTL = 604800;
export const TEAM_CODEX_TOKEN_SCOPE = 'chatgpt.workspace.feature.allow-codex-local-access.access';
export const AGENT_IDENTITY_VERSION = '0.138.0-alpha.6';

export function targetWorkspaceIdForRuntime(rt: OpenAIRuntimeSession): string {
  return String(rt.task.module?.targetWorkspaceId ?? '').trim();
}

export function atOperationsRegistrationSuccessOutcome(
  rt: OpenAIRuntimeSession,
  outcome: NodeOutcome,
): NodeOutcome {
  const range = String(rt.task.runtime?.executionRange ?? '').trim();
  const sig = String(outcome.signal ?? '').trim();
  if (sig === OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED && !openAIExecutionRangeIsPayPal(range)) {
    return {
      ...outcome,
      status: 'failed',
      signal: 'failed',
      resultMessage: 'AT操作不支持手机号验证',
    };
  }
  const lower = range.toLowerCase();
  if (
    (lower === OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS ||
      lower === OPENAI_EXECUTION_RANGE_SHORT_LINK ||
      openAIExecutionRangeIsPayPal(range)) &&
    sig === OPENAI_SIGNAL_PLATFORM_ACCOUNT_STATE_READY
  ) {
    return {
      ...outcome,
      signal: 'failed',
    };
  }
  return outcome;
}

export function executeProtocolATOperationsRegistrationSuccess(rt: OpenAIRuntimeSession): NodeOutcome {
  const outcome = executeProtocolRegistrationSuccess(rt);
  return atOperationsRegistrationSuccessOutcome(rt, outcome);
}

// --- Prepare AT ---

export function prepareATWithSession(
  rt: OpenAIRuntimeSession,
  requiresSession: boolean,
  fetchSession: (rt: OpenAIRuntimeSession) => Record<string, unknown>,
): NodeOutcome {
  try {
    if (!requiresSession) {
      try {
        requirePersonalAccessToken(rt);
        return { status: 'complete' };
      } catch {
        // need to prepare AT from session
      }
    }

    let session = getChatGPTSession(rt);
    let sessionToken = sessionAccessToken(session);
    let personalWorkspaceId = sessionPersonalWorkspaceId(session);
    if (!session || !sessionToken || !personalWorkspaceId) {
      session = fetchSession(rt);
      sessionToken = sessionAccessToken(session);
      personalWorkspaceId = sessionPersonalWorkspaceId(session);
    }
    if (!sessionToken) {
      return outcomeFailed('ChatGPT Session 缺少 Access Token');
    }
    if (!personalWorkspaceId) {
      clearChatGPTSession(rt);
      return outcomeFailed('ChatGPT Session 不是个人空间');
    }
    setPersonalWorkspaceId(rt, personalWorkspaceId);
    setAccountPersonalAccessToken(rt, sessionToken);
    setPersonalAccessTokenState(rt, sessionToken);
    setChatGPTLoggedIn(rt, true);
    rt.appendLog('info', 'AT已准备。');
    return { status: 'complete' };
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executeProtocolPrepareAT(rt: OpenAIRuntimeSession): NodeOutcome {
  const range = String(rt.task.runtime?.executionRange ?? '').trim().toLowerCase();
  const requiresSession = range === OPENAI_EXECUTION_RANGE_SHORT_LINK;
  return prepareATWithSession(rt, requiresSession, (sessionRt) => {
    const client = sessionRt.getProtocolClient('default');
    if (!client) throw new Error('协议客户端未初始化');
    return fetchChatGPTSessionProtocol(sessionRt, client);
  });
}

// --- Pro Price Check ---

function zeroPriceProStatus(status: string): string {
  const s = status.trim();
  if (s === 'free') return ACCOUNT_ZERO_PRICE_PRO_FREE;
  if (s === 'paid') return ACCOUNT_ZERO_PRICE_PRO_PAID;
  return ACCOUNT_ZERO_PRICE_PRO_UNKNOWN;
}

function zeroPriceProLabel(status: string): string {
  const s = status.trim();
  if (s === ACCOUNT_ZERO_PRICE_PRO_FREE) return '免费';
  if (s === ACCOUNT_ZERO_PRICE_PRO_PAID) return '付费';
  return '未知';
}

export function executeProtocolProPriceCheck(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const client = rt.getProtocolClient('default');
    if (!client) return outcomeFailed('OpenAI 协议 Session 未初始化');
    const { accessToken } = chatGPTBackendSessionProtocol(rt, client);
    if (!accessToken) return outcomeFailed('运行数据缺少个人空间 Access Token');
    setPersonalAccessTokenState(rt, accessToken);

    const countryHint = accountRegistrationProxyCountry(rt);
    const result = new ProPriceChecker(client).check(accessToken, countryHint);
    const status = zeroPriceProStatus(result.status);
    setAccountPluginData(rt, { [ACCOUNT_FIELD_ZERO_PRICE_PRO]: status });
    rt.appendLog(
      'info',
      `Pro价格检查完成：Checkout国家=${result.country}，币种=${result.currency}，金额=${result.amount}，0元Pro=${zeroPriceProLabel(status)}。`,
    );
    return {
      status: 'complete',
      resultCode: 'success',
      data: {
        status,
        planName: result.planName,
        country: result.country,
        currency: result.currency,
        amount: result.amount,
        amountSource: result.amountSource,
        checkoutSessionId: result.checkoutSessionId,
      },
    };
  } catch (err) {
    return outcomeFailed(`查询Pro价格失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// --- Link Proxy & Short Link ---

function linkAttemptValue(rt: OpenAIRuntimeSession): number {
  const raw = rt.getStateValue(OPENAI_AT_LINK_STATE_ATTEMPT).trim();
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function setLinkAttemptValue(rt: OpenAIRuntimeSession, attempt: number): void {
  rt.setStateValue(OPENAI_AT_LINK_STATE_ATTEMPT, String(Math.max(0, attempt)));
}

function linkAttemptLabel(attempt: number, attempts: number): string {
  return attempts === 0 ? `第${attempt}次` : `第${attempt}/${attempts}次`;
}

export function executePrepareLinkProxy(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    prepareLinkProxy(rt.task, rt, linkAttemptValue(rt));
    return { status: 'complete' };
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executeExtractShortLink(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const token = requirePersonalAccessToken(rt);
    const client = rt.requireProtocolClient('default');
    const mod = moduleConfigFromTask(rt.task);
    const country = String(mod[OPENAI_AT_LINK_SETTING_COUNTRY] ?? '').trim().toUpperCase();
    const region = lookupCheckoutRegion(country);
    const attempts = Number.parseInt(String(mod[OPENAI_AT_LINK_SETTING_ATTEMPTS] ?? '0'), 10) || 0;
    const attempt = linkAttemptValue(rt) + 1;
    rt.appendLog('info', `短链提取${linkAttemptLabel(attempt, attempts)}开始，Checkout 国家=${region.country}。`);
    let result: { url: string; checkoutSessionId: string };
    try {
      result = new ShortLinkExtractor(client).extract(token, region);
      setLinkAttemptValue(rt, attempt);
    } catch (err) {
      setLinkAttemptValue(rt, attempt);
      const msg = err instanceof Error ? err.message : String(err);
      rt.appendLog('warn', `短链提取${linkAttemptLabel(attempt, attempts)}失败:${msg}`);
      if (attempts === 0 || attempt < attempts) {
        return {
          status: 'complete',
          signal: OPENAI_SIGNAL_LINK_RETRY,
          resultMessage: `短链提取失败: ${msg}`,
        };
      }
      return outcomeFailed(`提链尝试耗尽: 短链提取失败: ${msg}`);
    }
    rt.setStateValue(STATE_SHORT_LINK_URL, result.url.trim());
    setAccountPluginData(rt, { [ACCOUNT_FIELD_PAYMENT_SHORT_LINK]: result.url });
    rt.appendLog('info', `短链提取成功:${redactPaymentLogUrl(result.url)}`);
    return {
      status: 'complete',
      data: {
        url: result.url,
        checkoutSessionId: result.checkoutSessionId,
      },
    };
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

// --- Platform Import Helpers ---

function firstStr(...vals: unknown[]): string {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

function asRec(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function platformImportResultError(operation: string, resp: Record<string, unknown>): string {
  const op = operation.trim() || '授权平台导入';
  const statusTokens = [resp.type, resp.status, resp.result]
    .map((v) => String(v ?? '').trim().toLowerCase())
    .filter(Boolean);
  const hasMarker = (...markers: string[]) =>
    statusTokens.some((tok) =>
      markers.some((m) => tok === m || tok.includes(m)),
    );
  const message = String(resp.message ?? '').trim();
  if (hasMarker('error', 'failed', 'fail', 'failure', '失败')) {
    return `${op}失败: ${message || '授权平台返回导入错误'}`;
  }
  if (hasMarker('skipped', 'skip', '跳过')) {
    return message ? `${op}跳过: ${message}` : `${op}跳过`;
  }
  const failed = Number(resp.failed ?? 0) || 0;
  const skipped = Number(resp.skipped ?? 0) || 0;
  const total = Number(resp.total ?? 0) || 0;
  if (failed > 0) {
    return message ? `${op}失败: ${message}` : `${op}失败: failed=${failed} total=${total}`;
  }
  if (skipped > 0) {
    return message ? `${op}跳过: ${message}` : `${op}跳过: skipped=${skipped} total=${total}`;
  }
  if (hasMarker('updated', 'update', '更新', 'success', 'succeeded', 'imported', 'created')) {
    return '';
  }
  const okCount =
    (Number(resp.success ?? 0) || 0) +
    (Number(resp.updated ?? 0) || 0) +
    (Number(resp.duplicate ?? 0) || 0) +
    (Number(resp.imported ?? 0) || 0);
  if (okCount <= 0) {
    return message ? `${op}未返回成功结果: ${message}` : `${op}未返回成功结果`;
  }
  return '';
}

function appendPlatformImportResultLog(
  rt: OpenAIRuntimeSession,
  resp: Record<string, unknown>,
  errText: string,
): void {
  if (!errText) return;
  rt.appendLog(
    'warn',
    `授权失败，success=${Number(resp.success ?? 0)} updated=${Number(resp.updated ?? 0)} imported=${Number(resp.imported ?? 0)} duplicate=${Number(resp.duplicate ?? 0)} skipped=${Number(resp.skipped ?? 0)} failed=${Number(resp.failed ?? 0)} total=${Number(resp.total ?? 0)}。`,
  );
}

// --- K12 Workspace ---

export function k12InviteKnownError(statusCode: number): string {
  if (statusCode === 401) return '无法加入K12工作区，账号邮箱域名与目标工作区不一致';
  if (statusCode === 404) return 'K12工作区不存在';
  return '';
}

export function executeProtocolK12Join(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    const token = requirePersonalAccessToken(rt);
    const client = rt.requireProtocolClient();
    rt.appendLog('info', '请求加入指定K12工作区。');
    const targetUrl = protocolChatGPTUrl(`/backend-api/accounts/${workspaceId}/invites/request`);
    const headers = client.xhrHeaders(targetUrl, protocolChatGPTUrl('/'), 'application/json', '*/*');
    headers.Authorization = `Bearer ${token.trim()}`;
    const did = ensureProtocolDeviceId(client);
    if (did) headers['OAI-Device-ID'] = did;
    headers['OAI-Language'] = headers['Accept-Language']?.split(',')[0]?.split(';')[0]?.trim() || 'en-US';
    const resp = client.xhr('POST', targetUrl, headers, '{}');
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      const known = k12InviteKnownError(resp.statusCode);
      if (known) throw new Error(`请求K12工作区邀请失败: ${known}`);
      protocolRequireOK(resp, '请求K12工作区邀请');
    }
    setJoinedWorkspace(rt, workspaceId, '');
    rt.appendLog('info', 'K12工作区加入请求已完成。');
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

export function executeProtocolK12Session(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    requirePersonalAccessToken(rt);
    const personalWsId = getPersonalWorkspaceId(rt);
    if (!personalWsId) throw new Error('运行数据缺少个人空间ID');
    const client = rt.requireProtocolClient();
    const session = protocolExchangeWorkspaceSession(
      rt,
      client,
      workspaceId,
      'setCurrentAccount',
      protocolChatGPTUrl('/'),
      '获取K12工作区 Session',
    );
    setTargetWorkspaceSession(rt, session);
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

function k12EmailKey(email: string): string {
  const s = email.trim().toLowerCase();
  if (!s) return '';
  return s.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function k12StripUnavailable(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((v) => k12StripUnavailable(v)).filter((v) => v !== undefined && v !== null);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const stripped = k12StripUnavailable(v);
      if (stripped !== undefined && stripped !== null) out[k] = stripped;
    }
    return Object.keys(out).length === 0 ? undefined : out;
  }
  if (typeof value === 'string') {
    return value.trim() ? value : undefined;
  }
  if (value === null || value === undefined) return undefined;
  return value;
}

function k12UnixSeconds(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return Math.floor(v);
  if (typeof v === 'string') {
    const n = Number.parseInt(v.trim(), 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

function k12TimestampIso(v: unknown): string {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
    const ms = v > 1e11 ? v : v * 1000;
    return new Date(ms).toISOString();
  }
  if (typeof v === 'string' && v.trim()) {
    const ms = Date.parse(v.trim());
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return '';
}

export function buildK12PlatformImportDocument(
  session: Record<string, unknown>,
  targetWorkspaceId: string,
  nowMs = am.runtime.now().unixMs,
): Record<string, unknown> {
  const at = sessionAccessToken(session);
  if (!at) {
    throw openAIRegistrationStatusError('missing_ac', 'ChatGPT session 缺少 accessToken');
  }
  const sessionToken = firstStr(
    stringPath(session, 'sessionToken'),
    stringPath(session, 'session_token'),
    stringPath(session, 'tokens', 'sessionToken'),
    stringPath(session, 'tokens', 'session_token'),
    stringPath(session, 'token', 'sessionToken'),
    stringPath(session, 'token', 'session_token'),
    stringPath(session, 'credentials', 'session_token'),
  );
  const refreshToken = firstStr(
    stringPath(session, 'refreshToken'),
    stringPath(session, 'refresh_token'),
    stringPath(session, 'tokens', 'refreshToken'),
    stringPath(session, 'tokens', 'refresh_token'),
    stringPath(session, 'token', 'refreshToken'),
    stringPath(session, 'token', 'refresh_token'),
    stringPath(session, 'credentials', 'refresh_token'),
  );
  const idToken = firstStr(
    stringPath(session, 'idToken'),
    stringPath(session, 'id_token'),
    stringPath(session, 'tokens', 'idToken'),
    stringPath(session, 'tokens', 'id_token'),
    stringPath(session, 'token', 'idToken'),
    stringPath(session, 'token', 'id_token'),
    stringPath(session, 'credentials', 'id_token'),
  );

  const accessPayload = decodeJwtPayload(at);
  const idPayload = decodeJwtPayload(idToken);
  const auth = mapPath(accessPayload, 'https://api.openai.com/auth');
  const idAuth = mapPath(idPayload, 'https://api.openai.com/auth');
  const profile = mapPath(accessPayload, 'https://api.openai.com/profile');

  const hasRefresh = Boolean(refreshToken);
  const accessTokenExpiresAt = hasRefresh ? 0 : k12UnixSeconds(accessPayload.exp);
  const expiresAt = hasRefresh
    ? ''
    : firstStr(
        k12UnixSeconds(accessPayload.exp) > 0 ? new Date(k12UnixSeconds(accessPayload.exp) * 1000).toISOString() : '',
        k12TimestampIso(session.expires),
        k12TimestampIso(session.expiresAt),
        k12TimestampIso(session.expired),
        k12TimestampIso(session.expires_at),
      );
  let expiresIn: number | undefined;
  if (expiresAt) {
    const expMs = Date.parse(expiresAt);
    if (Number.isFinite(expMs)) {
      expiresIn = Math.max(0, Math.floor((expMs - nowMs) / 1000));
    }
  }

  const email = firstStr(
    stringPath(session, 'user', 'email'),
    stringPath(session, 'email'),
    stringPath(session, 'meta', 'label'),
    stringPath(session, 'label'),
    stringPath(session, 'credentials', 'email'),
    stringPath(session, 'providerSpecificData', 'email'),
    stringPath(profile, 'email'),
    stringPath(idPayload, 'email'),
    stringPath(accessPayload, 'email'),
  );
  const accountId = firstStr(
    stringPath(session, 'account', 'id'),
    stringPath(session, 'account_id'),
    stringPath(session, 'tokens', 'accountId'),
    stringPath(session, 'tokens', 'account_id'),
    stringPath(session, 'chatgptAccountId'),
    stringPath(session, 'chatgpt_account_id'),
    stringPath(session, 'meta', 'chatgptAccountId'),
    stringPath(session, 'meta', 'chatgpt_account_id'),
    stringPath(session, 'tokens', 'chatgptAccountId'),
    stringPath(session, 'tokens', 'chatgpt_account_id'),
    stringPath(session, 'providerSpecificData', 'chatgptAccountId'),
    stringPath(session, 'providerSpecificData', 'chatgpt_account_id'),
    stringPath(session, 'credentials', 'chatgpt_account_id'),
    stringPath(auth, 'chatgpt_account_id'),
    stringPath(idAuth, 'chatgpt_account_id'),
  );
  const chatgptAccountId = firstStr(
    stringPath(session, 'chatgptAccountId'),
    stringPath(session, 'chatgpt_account_id'),
    stringPath(session, 'meta', 'chatgptAccountId'),
    stringPath(session, 'meta', 'chatgpt_account_id'),
    stringPath(session, 'tokens', 'chatgptAccountId'),
    stringPath(session, 'tokens', 'chatgpt_account_id'),
    stringPath(session, 'providerSpecificData', 'chatgptAccountId'),
    stringPath(session, 'providerSpecificData', 'chatgpt_account_id'),
    stringPath(session, 'credentials', 'chatgpt_account_id'),
    stringPath(auth, 'chatgpt_account_id'),
    stringPath(idAuth, 'chatgpt_account_id'),
    accountId,
  );
  const workspaceId = firstStr(
    targetWorkspaceId.trim(),
    stringPath(session, 'account', 'workspaceId'),
    stringPath(session, 'account', 'workspace_id'),
    stringPath(session, 'workspaceId'),
    stringPath(session, 'workspace_id'),
    stringPath(session, 'meta', 'workspaceId'),
    stringPath(session, 'meta', 'workspace_id'),
    stringPath(session, 'providerSpecificData', 'workspaceId'),
    stringPath(session, 'providerSpecificData', 'workspace_id'),
    stringPath(session, 'credentials', 'workspace_id'),
    stringPath(accessPayload, 'workspace_id'),
    stringPath(idPayload, 'workspace_id'),
  );
  const userId = firstStr(
    stringPath(session, 'user', 'id'),
    stringPath(session, 'user_id'),
    stringPath(session, 'chatgptUserId'),
    stringPath(session, 'providerSpecificData', 'chatgptUserId'),
    stringPath(session, 'providerSpecificData', 'chatgpt_user_id'),
    stringPath(auth, 'chatgpt_user_id'),
    stringPath(auth, 'user_id'),
    stringPath(idAuth, 'chatgpt_user_id'),
    stringPath(idAuth, 'user_id'),
  );
  const planType = firstStr(
    stringPath(session, 'account', 'planType'),
    stringPath(session, 'account', 'plan_type'),
    stringPath(session, 'planType'),
    stringPath(session, 'plan_type'),
    stringPath(session, 'providerSpecificData', 'chatgptPlanType'),
    stringPath(session, 'providerSpecificData', 'chatgpt_plan_type'),
    stringPath(session, 'credentials', 'plan_type'),
    stringPath(auth, 'chatgpt_plan_type'),
    stringPath(idAuth, 'chatgpt_plan_type'),
  );

  const exportedAt = new Date(nowMs).toISOString();
  const name = email || 'ChatGPT Account';
  const account = {
    name,
    platform: 'openai',
    type: 'oauth',
    ...(accessTokenExpiresAt > 0 ? { expires_at: accessTokenExpiresAt, auto_pause_on_expired: true } : {}),
    concurrency: 10,
    priority: 1,
    credentials: {
      access_token: at,
      refresh_token: refreshToken,
      session_token: sessionToken,
      id_token: idToken,
      account_id: accountId,
      chatgpt_account_id: chatgptAccountId,
      chatgpt_user_id: userId,
      email,
      expires_at: expiresAt,
      ...(expiresIn !== undefined ? { expires_in: expiresIn } : {}),
      plan_type: planType,
    },
    extra: {
      email,
      email_key: k12EmailKey(email),
      name,
      workspace_id: workspaceId,
      source: 'chatgpt_web_session',
      last_refresh: exportedAt,
    },
  };
  const doc = k12StripUnavailable({
    exported_at: exportedAt,
    proxies: [],
    accounts: [account],
  }) as Record<string, unknown> | undefined;
  if (!doc) throw new Error('生成授权平台导入JSON失败');
  return doc;
}

export function executeK12Authorization(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const session = getTargetWorkspaceSession(rt);
    if (!session) throw new Error('运行数据缺少指定工作区 Session');
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    const doc = buildK12PlatformImportDocument(session, workspaceId);
    const contentBase64 = bytesToBase64(utf8ToBytes(JSON.stringify(doc)));
    const platformConfig = authPlatformConfigForTask(rt.task);
    const resp = importAccounts(platformConfig, {
        filename: 'k12-authorization.json',
        format: 'json',
        contentBase64,
      }) as Record<string, unknown>;
    const errText = platformImportResultError('K12授权', resp);
    appendPlatformImportResultLog(rt, resp, errText);
    if (errText) throw new Error(errText);
    setAccountPluginData(rt, { [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: ACCOUNT_AUTHORIZATION_AUTHORIZED });
    setAuthorizedWorkspace(rt, workspaceId, '');
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

export const executeProtocolK12Authorization = executeK12Authorization;

// --- Team Workspace ---

export function teamInviteUrl(workspaceId: string, email: string): string {
  const params = new URLSearchParams({
    inv_ws_name: TEAM_INVITE_WORKSPACE_NAME,
    inv_email: email.trim(),
    wId: workspaceId.trim(),
    accept_wId: workspaceId.trim(),
  });
  return `${protocolChatGPTUrl('/accept-invite')}?${params.toString()}`;
}

export function teamCodexTokenRequestPayload(): Record<string, unknown> {
  return {
    name: TEAM_CODEX_TOKEN_NAME,
    scopes: [TEAM_CODEX_TOKEN_SCOPE],
    ttl: TEAM_CODEX_TOKEN_TTL,
  };
}

export function extractTeamCodexToken(payload: Record<string, unknown>): string {
  const token = String(payload.access_token ?? '').trim();
  if (!token) throw new Error('创建Team Codex Personal Access Token响应缺少 access_token');
  return token;
}

export function executeProtocolTeamJoin(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    const token = requirePersonalAccessToken(rt);
    const email = runtimeAccountEmail(rt);
    const client = rt.requireProtocolClient();
    rt.appendLog('info', '请求加入指定 Team 工作区。');
    const targetUrl = teamInviteUrl(workspaceId, email);
    const headers = client.navigationHeaders(targetUrl, protocolChatGPTUrl('/'));
    headers.Authorization = `Bearer ${token.trim()}`;
    const personalWsId = getPersonalWorkspaceId(rt);
    if (personalWsId) headers['ChatGPT-Account-ID'] = personalWsId;
    const did = ensureProtocolDeviceId(client);
    if (did) headers['OAI-Device-ID'] = did;
    headers['OAI-Language'] = headers['Accept-Language']?.split(',')[0]?.split(';')[0]?.trim() || 'en-US';
    const resp = client.document(targetUrl, headers);
    protocolRequireOK(resp, '请求Team工作区邀请');
    setJoinedWorkspace(rt, workspaceId, 'Team');
    rt.appendLog('info', 'Team 工作区加入请求已完成。');
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

export function executeProtocolTeamSession(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    requirePersonalAccessToken(rt);
    const personalWsId = getPersonalWorkspaceId(rt);
    if (!personalWsId) throw new Error('运行数据缺少个人空间ID');
    const client = rt.requireProtocolClient();
    const session = protocolExchangeWorkspaceSession(
      rt,
      client,
      workspaceId,
      'setCurrentAccount',
      protocolChatGPTUrl('/'),
      '获取Team工作区 Session',
    );
    setTargetWorkspaceSession(rt, session);
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

export function executeProtocolTeamCreateCodexToken(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    const session = getTargetWorkspaceSession(rt);
    if (!session) throw new Error('运行数据缺少指定工作区 Session');
    const workspaceAT = sessionAccessToken(session);
    if (!workspaceAT) throw new Error('指定工作区 Session 缺少 Access Token');
    const client = rt.requireProtocolClient();
    const targetUrl = protocolChatGPTUrl('/backend-api/wham/auth-credentials');
    const headers = client.xhrHeaders(targetUrl, protocolChatGPTUrl('/'), 'application/json', '*/*');
    headers.Authorization = `Bearer ${workspaceAT.trim()}`;
    headers['ChatGPT-Account-ID'] = workspaceId.trim();
    headers['X-OpenAI-Target-Path'] = '/backend-api/wham/auth-credentials';
    headers['X-OpenAI-Target-Route'] = '/backend-api/wham/auth-credentials';
    const did = ensureProtocolDeviceId(client);
    if (did) headers['OAI-Device-ID'] = did;
    headers['OAI-Language'] = headers['Accept-Language']?.split(',')[0]?.split(';')[0]?.trim() || 'en-US';
    const resp = protocolPostJson(client, targetUrl, protocolChatGPTUrl('/'), teamCodexTokenRequestPayload(), headers);
    protocolRequireOK(resp, '创建Team Codex Personal Access Token');
    const token = extractTeamCodexToken(resp.jsonObject());
    setTeamCodexToken(rt, token);
    rt.appendLog('info', 'Team Codex Personal Access Token 已创建。');
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

export function executeTeamAuthorization(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const workspaceId = targetWorkspaceIdForRuntime(rt);
    if (!workspaceId) throw new Error('指定工作区ID为空');
    const token = getTeamCodexToken(rt);
    if (!token) throw new Error('运行数据缺少 Team Codex Personal Access Token');
    const email = runtimeAccountEmail(rt);
    const platformConfig = authPlatformConfigForTask(rt.task);
    const resp = importAccounts(platformConfig, {
        kind: 'codex_personal_access_token',
        filename: 'codex-pat.txt',
        format: 'at_txt',
        name: email,
        contentBase64: bytesToBase64(utf8ToBytes(token)),
      }) as Record<string, unknown>;
    const errText = platformImportResultError('Team授权', resp);
    appendPlatformImportResultLog(rt, resp, errText);
    if (errText) throw new Error(errText);
    const accountId = Number(resp.accountId ?? resp.id ?? 0) || 0;
    if (accountId > 0) setPlatformAccountId(rt, accountId);
    setAccountPluginData(rt, { [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: ACCOUNT_AUTHORIZATION_AUTHORIZED });
    setAuthorizedWorkspace(rt, workspaceId, 'Team');
    return outcomeFromAccountStatusAction(rt, actionComplete());
  } catch (err) {
    return outcomeFromAccountStatusAction(rt, actionError(err));
  }
}

export const executeProtocolTeamAuthorization = executeTeamAuthorization;

// --- Identity Authorization ---

function stripPemWrapper(pem: string): string {
  return pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '')
    .trim();
}

export function generateAgentIdentityKeyPair(): { privateKey: string; publicKey: string } {
  const pair = am.crypto.generateKeyPair({ algorithm: 'ed25519' });
  const privateDerB64 = stripPemWrapper(pair.privateKeyPem);
  const pubSpkiBytes = base64ToBytes(stripPemWrapper(pair.publicKeyPem));
  if (pubSpkiBytes.length < 32) {
    throw new Error('Ed25519 公钥长度无效');
  }
  const rawPub = pubSpkiBytes.slice(pubSpkiBytes.length - 32);
  const keyType = utf8ToBytes('ssh-ed25519');
  const blob = new Uint8Array(4 + keyType.length + 4 + rawPub.length);
  const view = new DataView(blob.buffer);
  view.setUint32(0, keyType.length, false);
  blob.set(keyType, 4);
  view.setUint32(4 + keyType.length, rawPub.length, false);
  blob.set(rawPub, 8 + keyType.length);
  return {
    privateKey: privateDerB64,
    publicKey: `ssh-ed25519 ${bytesToBase64(blob)}`,
  };
}

export function registerAgentIdentityWithClient(
  client: OpenAIProtocolClient,
  token: string,
  publicKey: string,
): string {
  const rawUrl = protocolAuthUrl('/api/accounts/v1/agent/register');
  const headers = client.xhrHeaders(rawUrl, protocolAuthUrl('/'), 'application/json', 'application/json');
  headers.Authorization = `Bearer ${token.trim()}`;
  const resp = protocolPostJson(
    client,
    rawUrl,
    protocolAuthUrl('/'),
    {
      abom: {
        agent_version: AGENT_IDENTITY_VERSION,
        agent_harness_id: 'codex-cli',
        running_location: 'local',
      },
      agent_public_key: publicKey.trim(),
    },
    headers,
  );
  protocolRequireOK(resp, 'Identity授权');
  const payload = resp.jsonObject();
  const runtimeId = String(payload.agent_runtime_id ?? '').trim();
  if (!runtimeId) throw new Error('Identity授权响应缺少 agent_runtime_id');
  return runtimeId;
}

export function executeIdentityAuthorizationWithRegister(
  rt: OpenAIRuntimeSession,
  register: (rt: OpenAIRuntimeSession, token: string, publicKey: string) => string,
): NodeOutcome {
  try {
    const platformConfig = authPlatformConfigForTask(rt.task);
    const token = requirePersonalAccessToken(rt);
    const { privateKey, publicKey } = generateAgentIdentityKeyPair();
    const runtimeId = register(rt, token, publicKey);

    const claims = decodeJwtPayload(token);
    const auth = mapPath(claims, 'https://api.openai.com/auth');
    const profile = mapPath(claims, 'https://api.openai.com/profile');
    let email = firstStr(stringPath(profile, 'email'), stringPath(claims, 'email'));
    if (!email) email = runtimeAccountEmail(rt);
    const accountId = stringPath(auth, 'chatgpt_account_id');
    const userId = firstStr(stringPath(auth, 'chatgpt_user_id'), stringPath(auth, 'user_id'));
    const planType = firstStr(stringPath(auth, 'chatgpt_plan_type'), 'free');
    if (!accountId) throw new Error('Access Token 缺少 chatgpt_account_id');
    if (!userId) throw new Error('Access Token 缺少 chatgpt_user_id');

    const importJson = JSON.stringify({
      auth_mode: 'agent_identity',
      agent_identity: {
        agent_runtime_id: runtimeId,
        agent_private_key: privateKey,
        account_id: accountId,
        chatgpt_user_id: userId,
        email: email.toLowerCase(),
        plan_type: planType,
        chatgpt_account_is_fedramp: false,
      },
    });
    const resp = importAccounts(platformConfig, {
        kind: 'agent_identity',
        filename: 'identity-authorization.json',
        format: 'json',
        contentBase64: bytesToBase64(utf8ToBytes(importJson)),
      }) as Record<string, unknown>;
    const errText = platformImportResultError('Identity授权', resp);
    if (errText) throw new Error(errText);
    const platformAccountId = Number(resp.accountId ?? resp.id ?? 0) || 0;
    if (platformAccountId <= 0) throw new Error('Identity授权响应缺少平台账号ID');
    setPlatformAccountId(rt, platformAccountId);
    setAccountPluginData(rt, { [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: ACCOUNT_AUTHORIZATION_AUTHORIZED });
    rt.appendLog('info', 'Identity授权完成。');
    return { status: 'complete' };
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executeProtocolIdentityAuthorization(rt: OpenAIRuntimeSession): NodeOutcome {
  return executeIdentityAuthorizationWithRegister(rt, (sessionRt, token, publicKey) => {
    const client = sessionRt.getProtocolClient('default');
    if (!client) throw new Error('协议客户端未初始化');
    return registerAgentIdentityWithClient(client, token, publicKey);
  });
}
