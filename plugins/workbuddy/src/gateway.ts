import { AmError } from '@am/sdk';
import { httpGet, httpPost } from '@am/compat';
import {
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_PLUGIN_ID,
  AUTHORIZATION_STATUS_AUTHORIZED,
  DEFAULT_REALM,
  DEFAULT_REGION,
  LOGIN_METHOD_GOOGLE,
} from './contract.ts';

export interface RegionOption {
  code: string;
  chineseName: string;
  englishName: string;
}

export const INTERNATIONAL_REGIONS: RegionOption[] = [
  { code: 'SG', chineseName: '新加坡', englishName: 'Singapore' },
  { code: 'HK', chineseName: '中国香港', englishName: 'Hong Kong, China' },
  { code: 'MO', chineseName: '中国澳门', englishName: 'Macao, China' },
  { code: 'TH', chineseName: '泰国', englishName: 'Thailand' },
  { code: 'PH', chineseName: '菲律宾', englishName: 'Philippines' },
  { code: 'MY', chineseName: '马来西亚', englishName: 'Malaysia' },
  { code: 'ID', chineseName: '印度尼西亚', englishName: 'Indonesia' },
];

export interface GatewayConfig {
  gatewayUrl: string;
  apiToken: string;
  realm: string;
  region: string;
}

export interface AuthStartSession {
  state: string;
  authUrl: string;
  realm: string;
  proxy?: string;
}

export interface AuthPollResult {
  status: string;
  uid: string;
  nickname: string;
  realm: string;
  region: string;
  updated?: boolean;
  file?: string;
  regionNote: string;
  detail?: string;
  expected?: string;
  got?: string;
}

const AUTH_START_PATH = '/api/auth/start';
const AUTH_POLL_PATH = '/api/auth/poll';
const DEFAULT_HTTP_TIMEOUT_MS = 30_000;
const DEFAULT_POLL_INTERVAL_MS = 2_000;
const DEFAULT_POLL_TIMEOUT_MS = 90_000;

export function lookupRegionOption(code: string): RegionOption | undefined {
  const upper = String(code ?? '').trim().toUpperCase();
  return INTERNATIONAL_REGIONS.find((item) => item.code === upper);
}

export function normalizeGatewayUrl(raw: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw new AmError('INVALID_GATEWAY_URL', 'WorkBuddy 授权需要填写 WorkBuddy 网关地址');
  }
  if (trimmed.includes('?') || trimmed.includes('#')) {
    throw new AmError('INVALID_GATEWAY_URL', `WorkBuddy 网关地址不能包含查询参数或锚点: ${trimmed}`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    throw new AmError('INVALID_GATEWAY_URL', `WorkBuddy 网关地址无效: ${err instanceof Error ? err.message : String(err)}`);
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') {
    throw new AmError('INVALID_GATEWAY_URL', `WorkBuddy 网关地址必须使用 http 或 https: ${trimmed}`);
  }
  if (!parsed.host || parsed.host.trim() === '') {
    throw new AmError('INVALID_GATEWAY_URL', `WorkBuddy 网关地址缺少主机名: ${trimmed}`);
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new AmError('INVALID_GATEWAY_URL', `WorkBuddy 网关地址不能包含查询参数或锚点: ${trimmed}`);
  }

  let cleanPath = parsed.pathname.trim().replace(/\/+$/, '');
  for (const suffix of ['/api/auth/start', '/api/auth/poll', '/api']) {
    if (cleanPath.endsWith(suffix)) {
      cleanPath = cleanPath.slice(0, -suffix.length).replace(/\/+$/, '');
    }
  }
  const base = `${scheme}://${parsed.host}${cleanPath}`;
  return base.replace(/\/+$/, '');
}

export function normalizeRegion(raw: string): string {
  const code = String(raw ?? '').trim().toUpperCase();
  if (!code) {
    return DEFAULT_REGION;
  }
  if (!lookupRegionOption(code)) {
    throw new AmError('UNSUPPORTED_REGION', `WorkBuddy 注册地区不受支持: ${code}`);
  }
  return code;
}

export function normalizeRegionForConfig(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : '';
  const code = text.trim().toUpperCase();
  return code || DEFAULT_REGION;
}

export function normalizeLoginMethod(raw: string): string {
  const method = String(raw ?? '').trim().toLowerCase();
  if (!method) {
    return LOGIN_METHOD_GOOGLE;
  }
  if (method === LOGIN_METHOD_GOOGLE) {
    return method;
  }
  throw new AmError('UNSUPPORTED_LOGIN_METHOD', `WorkBuddy 登录方式暂不支持: ${raw}`);
}

export function parseGatewayConfig(gatewayUrl: string, apiToken: string, region: string): GatewayConfig {
  const normalizedUrl = normalizeGatewayUrl(gatewayUrl);
  const token = String(apiToken ?? '').trim();
  if (!token) {
    throw new AmError('MISSING_API_TOKEN', 'WorkBuddy 授权需要填写访问令牌（wbt_...）');
  }
  const normalizedRegion = normalizeRegion(region);
  return {
    gatewayUrl: normalizedUrl,
    apiToken: token,
    realm: DEFAULT_REALM,
    region: normalizedRegion,
  };
}

export function isAccountAuthorized(pluginData: Record<string, Record<string, string>> | null | undefined): boolean {
  if (!pluginData) {
    return false;
  }
  const wb = pluginData[ACCOUNT_PLUGIN_ID];
  if (!wb) {
    return false;
  }
  return String(wb[ACCOUNT_FIELD_AUTHORIZATION_STATUS] ?? '').trim().toLowerCase() === AUTHORIZATION_STATUS_AUTHORIZED;
}

function extractGatewayDetail(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as { detail?: unknown; error?: unknown; message?: unknown };
    if (parsed && typeof parsed === 'object') {
      for (const candidate of [parsed.detail, parsed.error, parsed.message]) {
        if (typeof candidate === 'string' && candidate.trim() !== '') {
          return candidate.trim();
        }
      }
    }
  } catch {
    // Non-JSON error body
  }
  return bodyText.trim();
}

export function startAuth(cfg: GatewayConfig): AuthStartSession {
  const realm = cfg.realm.trim().toLowerCase() || DEFAULT_REALM;
  const region = normalizeRegion(cfg.region);
  const endpoint = `${cfg.gatewayUrl.trim().replace(/\/+$/, '')}${AUTH_START_PATH}`;

  let resp;
  try {
    resp = httpPost(endpoint, {
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${cfg.apiToken.trim()}`,
      },
      json: { realm, region },
      timeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
    });
  } catch (err) {
    throw new AmError(
      'GATEWAY_REQUEST_FAILED',
      `请求 WorkBuddy 网关获取授权地址失败: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }

  const bodyText = resp.text();
  if (resp.status === 401 || resp.status === 403) {
    throw new AmError(
      'GATEWAY_AUTH_FAILED',
      `WorkBuddy 网关鉴权失败（HTTP ${resp.status}，请检查访问令牌是否有效且具备 admin 权限）: ${extractGatewayDetail(bodyText)}`,
    );
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new AmError(
      'GATEWAY_HTTP_ERROR',
      `WorkBuddy 网关获取授权地址失败（HTTP ${resp.status}）: ${extractGatewayDetail(bodyText)}`,
    );
  }

  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(bodyText) as Record<string, unknown>;
  } catch (err) {
    throw new AmError(
      'GATEWAY_PARSE_ERROR',
      `解析 WorkBuddy 授权启动响应失败: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }

  const state = String(raw.state ?? '').trim();
  const authUrl = String(raw.authUrl ?? '').trim();
  const respRealm = String(raw.realm ?? '').trim();
  const proxy = typeof raw.proxy === 'string' ? raw.proxy.trim() : undefined;
  if (!state || !authUrl) {
    throw new AmError('GATEWAY_INVALID_RESPONSE', 'WorkBuddy 网关未返回有效的 state 或 authUrl');
  }

  return { state, authUrl, realm: respRealm, proxy };
}

export function pollAuthOnce(cfg: GatewayConfig, state: string): AuthPollResult {
  const cleanState = String(state ?? '').trim();
  if (!cleanState) {
    throw new AmError('INVALID_STATE', 'WorkBuddy 授权 state 为空');
  }
  const realm = cfg.realm.trim().toLowerCase() || DEFAULT_REALM;
  const region = normalizeRegion(cfg.region);
  const query = new URLSearchParams({
    state: cleanState,
    realm,
    region,
  });
  const endpoint = `${cfg.gatewayUrl.trim().replace(/\/+$/, '')}${AUTH_POLL_PATH}?${query.toString()}`;

  let resp;
  try {
    resp = httpGet(endpoint, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${cfg.apiToken.trim()}`,
      },
      timeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
    });
  } catch (err) {
    throw new AmError(
      'GATEWAY_POLL_FAILED',
      `请求 WorkBuddy 网关轮询授权状态失败: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }

  const bodyText = resp.text();
  if (resp.status === 401 || resp.status === 403) {
    throw new AmError(
      'GATEWAY_AUTH_FAILED',
      `WorkBuddy 网关轮询鉴权失败（HTTP ${resp.status}）: ${extractGatewayDetail(bodyText)}`,
    );
  }
  if (resp.status < 200 || resp.status >= 300) {
    const retryable = resp.status === 408 || resp.status === 429 || resp.status >= 500;
    throw new AmError(
      retryable ? 'GATEWAY_HTTP_RETRYABLE' : 'GATEWAY_HTTP_ERROR',
      `WorkBuddy 网关轮询授权失败（HTTP ${resp.status}）: ${extractGatewayDetail(bodyText)}`,
    );
  }

  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(bodyText) as Record<string, unknown>;
  } catch (err) {
    throw new AmError(
      'GATEWAY_PARSE_ERROR',
      `解析 WorkBuddy 授权轮询响应失败: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }

  return {
    status: String(raw.status ?? '').trim().toLowerCase(),
    uid: String(raw.uid ?? '').trim(),
    nickname: String(raw.nickname ?? '').trim(),
    realm: String(raw.realm ?? '').trim(),
    region: String(raw.region ?? '').trim() || region,
    updated: typeof raw.updated === 'boolean' ? raw.updated : undefined,
    file: typeof raw.file === 'string' ? raw.file : undefined,
    regionNote: String(raw.region_note ?? raw.regionNote ?? '').trim(),
    detail: typeof raw.detail === 'string' ? raw.detail : undefined,
    expected: typeof raw.expected === 'string' ? raw.expected : undefined,
    got: typeof raw.got === 'string' ? raw.got : undefined,
  };
}

export function isRetryablePollError(err: unknown): boolean {
  if (!(err instanceof AmError)) {
    return false;
  }
  return err.code === 'GATEWAY_POLL_FAILED' || err.code === 'GATEWAY_HTTP_RETRYABLE';
}

export function waitForAuthCompletion(
  cfg: GatewayConfig,
  state: string,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  timeoutMs = DEFAULT_POLL_TIMEOUT_MS,
): AuthPollResult {
  const interval = pollIntervalMs > 0 ? pollIntervalMs : DEFAULT_POLL_INTERVAL_MS;
  const timeout = timeoutMs > 0 ? timeoutMs : DEFAULT_POLL_TIMEOUT_MS;
  const deadline = am.runtime.now().unixMs + timeout;
  let lastErr: Error | undefined;

  while (true) {
    let result: AuthPollResult | undefined;
    try {
      result = pollAuthOnce(cfg, state);
      lastErr = undefined;
    } catch (err) {
      if (!isRetryablePollError(err)) {
        throw err;
      }
      lastErr = err instanceof Error ? err : new Error(String(err));
    }

    if (result) {
      switch (result.status) {
        case 'success':
          return result;
        case 'waiting':
        case '':
          break;
        case 'expired':
          throw new AmError('AUTH_EXPIRED', `WorkBuddy 授权会话已过期（state=${state}）`);
        case 'invalid':
          throw new AmError('AUTH_INVALID', `WorkBuddy 授权会话无效（state=${state}）`);
        case 'realm_mismatch':
          throw new AmError(
            'REALM_MISMATCH',
            `WorkBuddy 授权版本不匹配（期望 ${result.expected ?? ''}，实际 ${result.got ?? ''}）`,
          );
        default: {
          const detail = String(result.detail ?? '').trim();
          if (detail) {
            throw new AmError('AUTH_POLL_ERROR', `WorkBuddy 授权轮询返回异常状态 ${result.status}: ${detail}`);
          }
          throw new AmError('AUTH_POLL_ERROR', `WorkBuddy 授权轮询返回异常状态: ${result.status}`);
        }
      }
    }

    const remaining = deadline - am.runtime.now().unixMs;
    if (remaining <= 0) {
      const detail = lastErr ? `，最后错误: ${lastErr.message}` : '';
      throw new AmError('AUTH_TIMEOUT', `等待 WorkBuddy 网关确认授权完成超时（state=${state}）${detail}`);
    }
    am.runtime.sleep({ ms: Math.min(interval, remaining) });
  }
}
