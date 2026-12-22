import type { NodeOutcome } from '@am/sdk';
import { base64ToBytes, bytesToUtf8 } from '@am/compat';
import {
  ACCOUNT_FIELD_FREE_REFRESH_DAYS,
  ACCOUNT_FREE_REFRESH_DAYS_30D,
  ACCOUNT_FREE_REFRESH_DAYS_7D,
  OPENAI_SIGNAL_AT_INVALID,
  TASK_TYPE_OPENAI,
} from '../contract.ts';
import {
  OPENAI_ERROR_CODE_MISSING_ACCESS_TOKEN,
  OpenAIInvalidAccessTokenError,
  openAIErrorIsInvalidAccessToken,
  openAIErrorWithCode,
} from '../errors.ts';
import {
  OpenAIRuntimeSession,
  accessTokenMatchesWorkspace,
  accountPersonalAccessToken,
  accountPersonalWorkspaceId,
  actionError,
  applyActionProxySignals,
  clearChatGPTSession,
  getPersonalAccessTokenState,
  getPersonalWorkspaceId,
  markATReloginRequired,
  outcomeFailed,
  type ProxyBinding,
  requirePersonalAccessToken,
  runtimeAccount,
  setAccountPersonalAccessToken,
  setAccountPluginData,
  setPersonalAccessTokenState,
  setWebSessionRestored,
} from '../runtime.ts';

export const OPENAI_WHAM_USAGE_PATH = '/backend-api/wham/usage';
export const OPENAI_WHAM_USAGE_DEFAULT_URL = `https://chatgpt.com${OPENAI_WHAM_USAGE_PATH}`;
export const OPENAI_FREE_REFRESH_THRESHOLD_SECONDS = 8 * 24 * 60 * 60;
export const OPENAI_WHAM_HTTP_TIMEOUT_MS = 30_000;
export const OPENAI_WHAM_MAX_BODY_BYTES = 64 * 1024;
export const OPENAI_WHAM_USER_AGENT =
  'codex-tui/0.144.6 (Mac OS 15.5.0; arm64) xterm-256color (codex-tui; 0.144.6)';
export const OPENAI_WHAM_ORIGINATOR = 'codex-tui';

export interface WhamUsageWindow {
  reset_after_seconds?: number | null;
}

export interface WhamUsagePayload {
  plan_type?: string;
  rate_limit?: {
    primary_window?: WhamUsageWindow | null;
    secondary_window?: WhamUsageWindow | null;
  };
}

export class WhamTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WhamTransportError';
  }
}

export function freeRefreshDaysKnown(value: string): boolean {
  const v = value.trim();
  return v === ACCOUNT_FREE_REFRESH_DAYS_7D || v === ACCOUNT_FREE_REFRESH_DAYS_30D;
}

export function freeRefreshDaysLabel(value: string): string {
  const v = value.trim();
  if (v === ACCOUNT_FREE_REFRESH_DAYS_7D) return '7天';
  if (v === ACCOUNT_FREE_REFRESH_DAYS_30D) return '30天';
  return v;
}

export function whamProxyUrl(binding?: ProxyBinding): string {
  if (!binding?.enabled) return '';
  const host = String(binding.host ?? '').trim();
  const port = Number(binding.port ?? 0);
  if (!host || port <= 0) {
    throw new Error('当前代理地址无效');
  }
  const scheme = String(binding.scheme ?? '').trim().toLowerCase() || 'socks5';
  if (!['http', 'https', 'socks5', 'socks5h'].includes(scheme)) {
    throw new Error(`不支持的代理类型: ${scheme}`);
  }
  const formattedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  const user = String(binding.username ?? '').trim();
  const auth = user
    ? `${encodeURIComponent(user)}:${encodeURIComponent(String(binding.password ?? ''))}@`
    : '';
  return `${scheme}://${auth}${formattedHost}:${port}`;
}

export function longestWhamResetAfter(...windows: Array<WhamUsageWindow | null | undefined>): number | undefined {
  let longest: number | undefined;
  for (const w of windows) {
    if (!w || w.reset_after_seconds === null || w.reset_after_seconds === undefined) continue;
    const sec = Number(w.reset_after_seconds);
    if (!Number.isFinite(sec) || sec < 0) continue;
    if (longest === undefined || sec > longest) {
      longest = sec;
    }
  }
  return longest;
}

export function freeRefreshDaysFromUsage(usage: WhamUsagePayload): string {
  if (String(usage.plan_type ?? '').trim().toLowerCase() !== 'free') {
    return '';
  }
  const resetAfter = longestWhamResetAfter(
    usage.rate_limit?.primary_window,
    usage.rate_limit?.secondary_window,
  );
  if (resetAfter === undefined) {
    return '';
  }
  return resetAfter < OPENAI_FREE_REFRESH_THRESHOLD_SECONDS
    ? ACCOUNT_FREE_REFRESH_DAYS_7D
    : ACCOUNT_FREE_REFRESH_DAYS_30D;
}

export function parseWhamUsageBody(bodyText: string): WhamUsagePayload {
  try {
    return JSON.parse(bodyText) as WhamUsagePayload;
  } catch (err) {
    throw new Error(`解析额度响应失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function fetchWhamUsage(
  proxyBinding: ProxyBinding | undefined,
  accessToken: string,
  workspaceId: string,
  usageUrl = OPENAI_WHAM_USAGE_DEFAULT_URL,
): WhamUsagePayload {
  const targetUrl = usageUrl.trim();
  if (!targetUrl) throw new Error('查询额度失败: API 地址为空');
  try {
    new URL(targetUrl);
  } catch (err) {
    throw new Error(`查询额度失败: API 地址无效: ${err instanceof Error ? err.message : String(err)}`);
  }

  let proxy = '';
  try {
    proxy = whamProxyUrl(proxyBinding);
  } catch (err) {
    throw new Error(`查询额度失败: ${err instanceof Error ? err.message : String(err)}`);
  }

  let resp: { status: number; bodyBase64?: string };
  try {
    resp = am.http.request({
      method: 'GET',
      url: targetUrl,
      headers: {
        Authorization: `Bearer ${accessToken.trim()}`,
        Accept: 'application/json',
        'User-Agent': OPENAI_WHAM_USER_AGENT,
        Originator: OPENAI_WHAM_ORIGINATOR,
        'chatgpt-account-id': workspaceId.trim(),
      },
      timeoutMs: OPENAI_WHAM_HTTP_TIMEOUT_MS,
      followRedirects: false,
      responseMode: 'base64',
      ...(proxy ? { proxy } : {}),
    });
  } catch (err) {
    throw new WhamTransportError(`查询额度失败: ${err instanceof Error ? err.message : String(err)}`);
  }

  const rawBytes = resp.bodyBase64 ? base64ToBytes(resp.bodyBase64) : new Uint8Array(0);
  if (rawBytes.length > OPENAI_WHAM_MAX_BODY_BYTES) {
    throw new Error('查询额度失败: 响应内容过大');
  }
  const bodyText = bytesToUtf8(rawBytes);
  if (resp.status < 200 || resp.status >= 300) {
    const preview = bodyText.trim().slice(0, 300);
    const msg = preview
      ? `查询额度失败: status=${resp.status} body=${preview}`
      : `查询额度失败: status=${resp.status}`;
    if (resp.status === 401) {
      throw new OpenAIInvalidAccessTokenError(msg);
    }
    throw new Error(msg);
  }
  return parseWhamUsageBody(bodyText);
}

export function handleInvalidAccessToken(rt: OpenAIRuntimeSession, cause: unknown): NodeOutcome {
  if (!markATReloginRequired(rt)) {
    return outcomeFailed(cause instanceof Error ? cause.message : String(cause));
  }
  try {
    setAccountPersonalAccessToken(rt, '');
  } catch (err) {
    return outcomeFailed(`清理已失效 Access Token 失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  setPersonalAccessTokenState(rt, '');
  clearChatGPTSession(rt);
  setWebSessionRestored(rt, false);
  rt.appendLog('warn', 'Access Token 已失效，已清理并重新登录。');
  return {
    status: 'complete',
    signal: OPENAI_SIGNAL_AT_INVALID,
    resultMessage: 'Access Token 已失效，准备重新登录。',
  };
}

export function persistFreeRefreshDays(rt: OpenAIRuntimeSession): void {
  const binding = rt.accountBinding();
  if (!binding) return;
  const current = String(binding.account.pluginData?.[TASK_TYPE_OPENAI]?.[ACCOUNT_FIELD_FREE_REFRESH_DAYS] ?? '').trim();
  if (freeRefreshDaysKnown(current)) return;

  let accessToken = getPersonalAccessTokenState(rt);
  let workspaceId = getPersonalWorkspaceId(rt);
  if (!accessToken || !workspaceId || !accessTokenMatchesWorkspace(accessToken, workspaceId)) {
    accessToken = accountPersonalAccessToken(binding.account);
    workspaceId = accountPersonalWorkspaceId(binding.account);
  }
  if (!accessToken || !workspaceId || !accessTokenMatchesWorkspace(accessToken, workspaceId)) {
    return;
  }

  let usage: WhamUsagePayload;
  try {
    usage = fetchWhamUsage(rt.proxyBinding(), accessToken, workspaceId);
  } catch (err) {
    if (err instanceof WhamTransportError) {
      applyActionProxySignals(rt, actionError(err));
    }
    return;
  }

  const refreshDays = freeRefreshDaysFromUsage(usage);
  if (!refreshDays || refreshDays === current) return;
  setAccountPluginData(rt, { [ACCOUNT_FIELD_FREE_REFRESH_DAYS]: refreshDays });
}

export function executeFreeRefreshDays(rt: OpenAIRuntimeSession): NodeOutcome {
  const binding = rt.accountBinding();
  if (!binding) {
    return outcomeFailed('账号绑定必填');
  }
  const current = String(binding.account.pluginData?.[TASK_TYPE_OPENAI]?.[ACCOUNT_FIELD_FREE_REFRESH_DAYS] ?? '').trim();
  if (freeRefreshDaysKnown(current)) {
    rt.appendLog('info', `Free刷新天数:${freeRefreshDaysLabel(current)}。`);
    return { status: 'complete' };
  }

  let accessToken: string;
  try {
    accessToken = requirePersonalAccessToken(rt);
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
  let workspaceId = '';
  try {
    const acc = runtimeAccount(rt);
    workspaceId = accountPersonalWorkspaceId(acc);
  } catch {
    workspaceId = '';
  }
  if (!workspaceId) {
    workspaceId = getPersonalWorkspaceId(rt);
  }
  if (!accessToken) {
    return outcomeFailed(openAIErrorWithCode(OPENAI_ERROR_CODE_MISSING_ACCESS_TOKEN, '个人 Access Token 必填').message);
  }

  let usage: WhamUsagePayload;
  try {
    usage = fetchWhamUsage(rt.proxyBinding(), accessToken, workspaceId);
  } catch (err) {
    if (openAIErrorIsInvalidAccessToken(err)) {
      return handleInvalidAccessToken(rt, err);
    }
    if (err instanceof WhamTransportError) {
      applyActionProxySignals(rt, actionError(err));
    }
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }

  const refreshDays = freeRefreshDaysFromUsage(usage);
  if (!refreshDays) {
    return outcomeFailed('额度响应未包含 Free 刷新周期');
  }
  if (refreshDays !== current) {
    setAccountPluginData(rt, { [ACCOUNT_FIELD_FREE_REFRESH_DAYS]: refreshDays });
  }
  rt.appendLog('info', `Free刷新天数:${freeRefreshDaysLabel(refreshDays)}。`);
  return { status: 'complete' };
}
