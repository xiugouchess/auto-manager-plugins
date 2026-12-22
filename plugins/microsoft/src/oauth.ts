import { httpRequest, listOutlookAccounts, updateOutlookToken } from '@am/compat';

/**
 * Consumers endpoint is required for personal Microsoft/Outlook accounts:
 * `login.live.com` drops OAuth2 parameters and rejects nativeclient with `/common/wrongplace`.
 */
export const MICROSOFT_AUTHORIZE_ENDPOINT =
  'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize';
export const MICROSOFT_TOKEN_ENDPOINT =
  'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';
export const MICROSOFT_REAUTHORIZATION_REDIRECT_URI =
  'https://login.microsoftonline.com/common/oauth2/nativeclient';
export const MICROSOFT_REAUTHORIZATION_SCOPES =
  'offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/User.Read';

export interface MicrosoftAuthorizationURLOptions {
  clientId: string;
  redirectUri?: string;
  scopes?: string;
  loginHint?: string;
  prompt?: string;
}

export interface OutlookOAuthAccountInfo {
  id: string;
  pool: string;
  email: string;
  clientId: string;
  recoveryEmail: string;
  aliasCount: number;
  lastAliasGeneratedAt: number;
  token: string;
  tokenRefreshedAt: number;
  status: string;
  pluginData?: Record<string, Record<string, string>>;
}

function asNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

/**
 * List Outlook accounts from `am.accountPool.listOutlookAccounts` and normalize key metadata fields.
 */
export function loadOutlookAccounts(): OutlookOAuthAccountInfo[] {
  const records = listOutlookAccounts();
  return records.map((rec) => {
    const raw = rec as unknown as Record<string, unknown>;
    return {
      id: String(raw.id ?? '').trim(),
      pool: String(raw.pool ?? 'outlook').trim() || 'outlook',
      email: String(raw.email ?? '').trim(),
      clientId: String(raw.clientId ?? raw.client_id ?? '').trim(),
      recoveryEmail: String(raw.recoveryEmail ?? raw.recovery_email ?? '').trim(),
      aliasCount: asNumber(raw.aliasCount ?? raw.alias_count),
      lastAliasGeneratedAt: asNumber(raw.lastAliasGeneratedAt ?? raw.last_alias_generated_at),
      token: String(raw.token ?? ''),
      tokenRefreshedAt: asNumber(raw.tokenRefreshedAt ?? raw.token_refreshed_at),
      status: String(raw.status ?? '').trim(),
      pluginData: (raw.pluginData as Record<string, Record<string, string>> | undefined) ?? undefined,
    };
  });
}

/**
 * Look up a specific Outlook account's `clientId` and metadata by account ID (or email fallback).
 */
export function findOutlookAccountInfo(accountId: string, email = ''): OutlookOAuthAccountInfo | null {
  const targetId = accountId.trim();
  const targetEmail = email.trim().toLowerCase();
  const accounts = loadOutlookAccounts();
  for (const acc of accounts) {
    if (targetId && acc.id === targetId) {
      return acc;
    }
  }
  if (targetEmail) {
    for (const acc of accounts) {
      if (acc.email.toLowerCase() === targetEmail) {
        return acc;
      }
    }
  }
  return null;
}

/**
 * Build the Microsoft OAuth2 authorization URL matching legacy mail capability behavior.
 */
export function buildMicrosoftAuthorizationURL(options: MicrosoftAuthorizationURLOptions): string {
  const clientId = options.clientId.trim();
  if (!clientId) {
    throw new Error('Outlook 账号缺少 client_id');
  }
  const params = new URLSearchParams();
  params.set('client_id', clientId);
  params.set('response_type', 'code');
  params.set('redirect_uri', options.redirectUri ?? MICROSOFT_REAUTHORIZATION_REDIRECT_URI);
  params.set('scope', options.scopes ?? MICROSOFT_REAUTHORIZATION_SCOPES);
  params.set('response_mode', 'query');
  if (options.loginHint && options.loginHint.trim()) {
    params.set('login_hint', options.loginHint.trim());
  }
  if (options.prompt && options.prompt.trim()) {
    params.set('prompt', options.prompt.trim());
  }
  return `${MICROSOFT_AUTHORIZE_ENDPOINT}?${params.toString()}`;
}

/**
 * Resolve an Outlook account's `client_id` from account pool and construct its OAuth2 authorize URL.
 */
export function microsoftAuthorizationURLForAccount(accountId: string, email = ''): {
  authorizeUrl: string;
  clientId: string;
} {
  const info = findOutlookAccountInfo(accountId, email);
  const clientId = info?.clientId.trim() ?? '';
  if (!clientId) {
    throw new Error(`Outlook 账号缺少 client_id: ${email || accountId}`);
  }
  return {
    authorizeUrl: buildMicrosoftAuthorizationURL({ clientId }),
    clientId,
  };
}

/**
 * Check whether `rawURL` targets the Microsoft OAuth nativeclient callback host and path.
 */
export function isMicrosoftCallbackURL(rawURL: string): boolean {
  let expected: URL;
  let actual: URL;
  try {
    expected = new URL(MICROSOFT_REAUTHORIZATION_REDIRECT_URI);
    actual = new URL(rawURL.trim());
  } catch {
    return false;
  }
  const stripTrailingSlash = (p: string): string => p.replace(/\/+$/, '').toLowerCase();
  return (
    actual.host.toLowerCase() === expected.host.toLowerCase() &&
    stripTrailingSlash(actual.pathname) === stripTrailingSlash(expected.pathname)
  );
}

/**
 * Parse authorization code or OAuth error from a Microsoft callback URL.
 * Returns `{ code: '', found: false }` for non-callback URLs or URLs without `code`/`error`.
 */
export function microsoftAuthorizationCodeFromURL(rawURL: string): {
  code: string;
  found: boolean;
} {
  if (!isMicrosoftCallbackURL(rawURL)) {
    return { code: '', found: false };
  }
  const parsed = new URL(rawURL.trim());
  const errCode = parsed.searchParams.get('error')?.trim() ?? '';
  if (errCode) {
    const desc = parsed.searchParams.get('error_description')?.trim() ?? '';
    throw new Error(
      desc ? `Microsoft 授权失败 (${errCode}): ${desc}` : `Microsoft 授权失败 (${errCode})`,
    );
  }
  const code = parsed.searchParams.get('code')?.trim() ?? '';
  if (!code) {
    return { code: '', found: false };
  }
  return { code, found: true };
}

export interface ExchangeAuthorizationCodeParams {
  clientId: string;
  code: string;
  tokenEndpoint?: string;
  redirectUri?: string;
  scopes?: string;
  proxy?: string;
}

export interface ExchangeAuthorizationCodeResult {
  refreshToken: string;
  accessToken: string;
}

/**
 * Exchange a Microsoft OAuth2 authorization code for a refresh token using `am.http.request`.
 */
export function exchangeMicrosoftAuthorizationCode(
  params: ExchangeAuthorizationCodeParams,
): ExchangeAuthorizationCodeResult {
  const clientId = params.clientId.trim();
  const code = params.code.trim();
  if (!clientId) {
    throw new Error('Outlook 账号缺少 client_id');
  }
  if (!code) {
    throw new Error('Microsoft 授权码不能为空');
  }

  const form = new URLSearchParams();
  form.set('client_id', clientId);
  form.set('grant_type', 'authorization_code');
  form.set('code', code);
  form.set('redirect_uri', params.redirectUri ?? MICROSOFT_REAUTHORIZATION_REDIRECT_URI);
  form.set('scope', params.scopes ?? MICROSOFT_REAUTHORIZATION_SCOPES);

  const resp = httpRequest({
    method: 'POST',
    url: params.tokenEndpoint ?? MICROSOFT_TOKEN_ENDPOINT,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
    timeoutMs: 30_000,
    ...(params.proxy ? { proxy: params.proxy } : {}),
  });

  const rawBody = resp.text().trim();
  let payload: Record<string, unknown> = {};
  if (rawBody) {
    try {
      const parsed = JSON.parse(rawBody);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        payload = parsed as Record<string, unknown>;
      }
    } catch (err) {
      if (resp.status >= 400) {
        throw new Error(`Microsoft token 接口返回 HTTP ${resp.status}: ${rawBody}`);
      }
      throw new Error(
        `解析 Microsoft token 响应失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const oauthErr = typeof payload.error === 'string' ? payload.error.trim() : '';
  const oauthErrDesc =
    typeof payload.error_description === 'string' ? payload.error_description.trim() : '';
  if (resp.status >= 400 || oauthErr) {
    const codeLabel = oauthErr || `HTTP ${resp.status}`;
    throw new Error(
      oauthErrDesc
        ? `Microsoft 授权码换取刷新令牌失败 (${codeLabel}): ${oauthErrDesc}`
        : `Microsoft 授权码换取刷新令牌失败 (${codeLabel}): ${rawBody || `HTTP ${resp.status}`}`,
    );
  }

  const refreshToken =
    typeof payload.refresh_token === 'string' ? payload.refresh_token.trim() : '';
  const accessToken =
    typeof payload.access_token === 'string' ? payload.access_token.trim() : '';
  if (!refreshToken) {
    throw new Error('Microsoft 授权响应缺少 refresh_token（请确认已授予 offline_access 权限）');
  }

  return { refreshToken, accessToken };
}

/**
 * Exchange authorization code for a refresh token and persist it (restoring parent + alias group to normal).
 */
export function reauthorizeOutlookAccountWithCode(params: {
  account: { pool?: string; id: string; email?: string };
  authorizationCode: string;
  clientId?: string;
  tokenEndpoint?: string;
  proxy?: string;
}): { updated: boolean; refreshToken: string; clientId: string } {
  const accountId = params.account.id.trim();
  const pool = (params.account.pool ?? 'outlook').trim() || 'outlook';
  if (!accountId) {
    throw new Error('Outlook 账号 ID 不能为空');
  }

  let clientId = (params.clientId ?? '').trim();
  if (!clientId) {
    const info = findOutlookAccountInfo(accountId, params.account.email ?? '');
    clientId = info?.clientId.trim() ?? '';
  }
  if (!clientId) {
    throw new Error(`Outlook 账号缺少 client_id: ${params.account.email || accountId}`);
  }

  const exchanged = exchangeMicrosoftAuthorizationCode({
    clientId,
    code: params.authorizationCode,
    tokenEndpoint: params.tokenEndpoint,
    proxy: params.proxy,
  });

  const persisted = updateOutlookToken({ pool, id: accountId }, exchanged.refreshToken);
  return {
    updated: Boolean(persisted?.updated),
    refreshToken: exchanged.refreshToken,
    clientId,
  };
}
