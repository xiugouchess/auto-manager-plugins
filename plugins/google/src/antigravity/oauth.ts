import { AmError } from '@am/sdk';
import { base64UrlEncode, httpRequest, runtimeSleep } from '@am/compat';

export const ANTIGRAVITY_OAUTH_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const ANTIGRAVITY_OAUTH_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const ANTIGRAVITY_OAUTH_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v2/userinfo';
export const ANTIGRAVITY_OAUTH_CLIENT_ID = '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com';
export const ANTIGRAVITY_OAUTH_CLIENT_SECRET = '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';
export const ANTIGRAVITY_OAUTH_REDIRECT_URI = 'https://antigravity.google/oauth-callback';
export const ANTIGRAVITY_OAUTH_SCOPES =
  'openid https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/cclog https://www.googleapis.com/auth/experimentsandconfigs https://www.googleapis.com/auth/aicode';
export const ANTIGRAVITY_NATIVE_OAUTH_USER_AGENT = 'vscode/1.X.X (Antigravity/4.3.0)';

const ANTIGRAVITY_HTTP_TIMEOUT_MS = 30_000;
const OAUTH_REFRESH_MAX_ATTEMPTS = 2;
const OAUTH_REFRESH_RETRY_BACKOFF_MS = 500;

export const ERR_INVALID_REFRESH_TOKEN = 'antigravity refresh token invalid or expired';

export interface OAuthTokenResult {
  accessToken: string;
  refreshToken: string;
  email: string;
  scope: string;
}

function base64ToBytesSimple(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function rawUrlEncodeBase64(base64: string): string {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function rawUrlDecodeToUtf8(segment: string): string {
  const norm = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = norm.length % 4 === 0 ? norm : norm + '='.repeat(4 - (norm.length % 4));
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Generate a PKCE S256 verifier/challenge pair using host crypto.
 */
export function generatePKCEPair(): { verifier: string; challenge: string } {
  const rnd = am.crypto.randomBytes({ size: 32, encoding: 'base64' });
  const verifier = base64UrlEncode(base64ToBytesSimple(rnd.data));
  const digest = am.crypto.hash({
    algorithm: 'sha256',
    data: verifier,
    inputEncoding: 'utf8',
    outputEncoding: 'base64',
  });
  return { verifier, challenge: rawUrlEncodeBase64(digest.digest) };
}

/**
 * Generate an OAuth state token.
 */
export function generateOAuthState(): string {
  const rnd = am.crypto.randomBytes({ size: 32, encoding: 'base64' });
  return base64UrlEncode(base64ToBytesSimple(rnd.data));
}

/**
 * Build the Antigravity OAuth authorization URL.
 */
export function buildAntigravityAuthURL(state: string, codeChallenge: string): string {
  const q = new URLSearchParams();
  q.set('access_type', 'offline');
  q.set('client_id', ANTIGRAVITY_OAUTH_CLIENT_ID);
  q.set('code_challenge', codeChallenge);
  q.set('code_challenge_method', 'S256');
  q.set('include_granted_scopes', 'true');
  q.set('prompt', 'consent');
  q.set('redirect_uri', ANTIGRAVITY_OAUTH_REDIRECT_URI);
  q.set('response_type', 'code');
  q.set('scope', ANTIGRAVITY_OAUTH_SCOPES);
  q.set('state', state);
  return `${ANTIGRAVITY_OAUTH_AUTH_ENDPOINT}?${q.toString()}`;
}

export function isInvalidRefreshTokenError(message: string): boolean {
  const low = message.toLowerCase();
  return (
    low.includes('invalid_grant') ||
    low.includes('token has been expired or revoked') ||
    low.includes('not logged into antigravity') ||
    low.includes('error getting token source') ||
    low.includes('unauthenticated') ||
    low.includes(ERR_INVALID_REFRESH_TOKEN)
  );
}

export function isVerificationRequiredError(message: string): boolean {
  const low = message.toLowerCase();
  return (
    low.includes('validation_required') ||
    low.includes('verify your account') ||
    low.includes('verification required') ||
    low.includes('verification_required') ||
    low.includes('需要账号验证')
  );
}

export function isBannedError(message: string): boolean {
  const low = message.toLowerCase();
  return (
    low.includes('banned') ||
    low.includes('suspended') ||
    low.includes('disabled') ||
    low.includes('terms of service') ||
    low.includes('tos_violation') ||
    low.includes('violation')
  );
}

export function isTransientHTTPStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function formatOAuthError(errCode: string, errDesc: string, bodyText: string): string {
  let detail = errCode.trim();
  const desc = errDesc.trim();
  if (desc) {
    detail = detail ? `${detail}: ${desc}` : desc;
  }
  if (!detail) {
    detail = bodyText.trim();
  }
  return detail;
}

export function extractEmailFromIDToken(idToken: string): string {
  const parts = idToken.trim().split('.');
  if (parts.length < 2) {
    return '';
  }
  try {
    const decoded = rawUrlDecodeToUtf8(parts[1]);
    const claims = JSON.parse(decoded) as { email?: string };
    return (claims.email ?? '').trim();
  } catch {
    return '';
  }
}

export function exchangeOAuthCode(
  tokenEndpoint: string,
  code: string,
  codeVerifier: string,
  proxy?: string,
): OAuthTokenResult {
  const trimmedCode = code.trim();
  if (!trimmedCode) {
    throw new AmError('INVALID_ARGUMENT', 'Google OAuth 授权码不能为空');
  }
  const form = new URLSearchParams();
  form.set('client_id', ANTIGRAVITY_OAUTH_CLIENT_ID);
  form.set('client_secret', ANTIGRAVITY_OAUTH_CLIENT_SECRET);
  form.set('code', trimmedCode);
  if (codeVerifier.trim()) {
    form.set('code_verifier', codeVerifier.trim());
  }
  form.set('grant_type', 'authorization_code');
  form.set('redirect_uri', ANTIGRAVITY_OAUTH_REDIRECT_URI);

  const resp = httpRequest({
    method: 'POST',
    url: tokenEndpoint,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': ANTIGRAVITY_NATIVE_OAUTH_USER_AGENT,
    },
    body: form.toString(),
    timeoutMs: ANTIGRAVITY_HTTP_TIMEOUT_MS,
    proxy,
  });
  const bodyText = resp.text();
  let payload: {
    access_token?: string;
    refresh_token?: string;
    id_token?: string;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  try {
    payload = JSON.parse(bodyText);
  } catch (err) {
    throw new AmError('PARSE_ERROR', `解析 Google OAuth token 响应失败 (HTTP ${resp.status}): ${String(err)}`);
  }
  if (resp.status < 200 || resp.status >= 300 || (payload.error ?? '').trim() !== '') {
    throw new AmError(
      'OAUTH_EXCHANGE_FAILED',
      `Google OAuth 换取 RT 失败 (HTTP ${resp.status}): ${formatOAuthError(payload.error ?? '', payload.error_description ?? '', bodyText)}`,
    );
  }
  const rt = (payload.refresh_token ?? '').trim();
  if (!rt) {
    throw new AmError('MISSING_REFRESH_TOKEN', 'Google OAuth 响应未包含 refresh_token');
  }
  return {
    accessToken: (payload.access_token ?? '').trim(),
    refreshToken: rt,
    email: extractEmailFromIDToken(payload.id_token ?? ''),
    scope: (payload.scope ?? '').trim(),
  };
}

export function refreshOAuthAccessToken(
  tokenEndpoint: string,
  refreshToken: string,
  proxy?: string,
): OAuthTokenResult {
  const trimmedRT = refreshToken.trim();
  if (!trimmedRT) {
    throw new AmError('INVALID_REFRESH_TOKEN', `${ERR_INVALID_REFRESH_TOKEN}: refresh_token is empty`);
  }
  let lastErr: Error = new AmError('OAUTH_REFRESH_FAILED', '刷新 Google OAuth access_token 失败');
  for (let attempt = 1; attempt <= OAUTH_REFRESH_MAX_ATTEMPTS; attempt++) {
    const form = new URLSearchParams();
    form.set('client_id', ANTIGRAVITY_OAUTH_CLIENT_ID);
    form.set('client_secret', ANTIGRAVITY_OAUTH_CLIENT_SECRET);
    form.set('refresh_token', trimmedRT);
    form.set('grant_type', 'refresh_token');

    let resp;
    try {
      resp = httpRequest({
        method: 'POST',
        url: tokenEndpoint,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': ANTIGRAVITY_NATIVE_OAUTH_USER_AGENT,
        },
        body: form.toString(),
        timeoutMs: ANTIGRAVITY_HTTP_TIMEOUT_MS,
        proxy,
      });
    } catch (err) {
      lastErr = new AmError('NETWORK_ERROR', `刷新 Google OAuth access_token 失败: ${String(err)}`);
      if (attempt < OAUTH_REFRESH_MAX_ATTEMPTS) {
        runtimeSleep(OAUTH_REFRESH_RETRY_BACKOFF_MS);
        continue;
      }
      throw lastErr;
    }

    const bodyText = resp.text();
    let payload: {
      access_token?: string;
      refresh_token?: string;
      id_token?: string;
      scope?: string;
      error?: string;
      error_description?: string;
    } = {};
    try {
      payload = JSON.parse(bodyText);
    } catch {
      // handled below
    }

    if (resp.status >= 200 && resp.status < 300 && (payload.error ?? '').trim() === '') {
      const accessToken = (payload.access_token ?? '').trim();
      if (!accessToken) {
        throw new AmError('MISSING_ACCESS_TOKEN', 'Google OAuth 刷新响应未包含 access_token');
      }
      const rt = (payload.refresh_token ?? '').trim() || trimmedRT;
      return {
        accessToken,
        refreshToken: rt,
        email: extractEmailFromIDToken(payload.id_token ?? ''),
        scope: (payload.scope ?? '').trim(),
      };
    }

    const detail = formatOAuthError(payload.error ?? '', payload.error_description ?? '', bodyText);
    const errCode = (payload.error ?? '').trim().toLowerCase();
    if (
      resp.status === 401 ||
      errCode === 'invalid_grant' ||
      errCode === 'invalid_token' ||
      errCode === 'access_denied' ||
      isInvalidRefreshTokenError(detail)
    ) {
      throw new AmError(
        'INVALID_REFRESH_TOKEN',
        `${ERR_INVALID_REFRESH_TOKEN}: HTTP ${resp.status} (${detail})`,
      );
    }

    lastErr = new AmError(
      'OAUTH_REFRESH_FAILED',
      `刷新 Google OAuth access_token 失败 (HTTP ${resp.status}): ${detail}`,
    );
    if (isTransientHTTPStatus(resp.status) && attempt < OAUTH_REFRESH_MAX_ATTEMPTS) {
      runtimeSleep(OAUTH_REFRESH_RETRY_BACKOFF_MS);
      continue;
    }
    throw lastErr;
  }
  throw lastErr;
}

export function fetchOAuthUserInfoEmail(
  userInfoEndpoint: string,
  accessToken: string,
  proxy?: string,
): string {
  const resp = httpRequest({
    method: 'GET',
    url: userInfoEndpoint,
    headers: {
      Authorization: `Bearer ${accessToken.trim()}`,
      Accept: 'application/json',
    },
    timeoutMs: ANTIGRAVITY_HTTP_TIMEOUT_MS,
    proxy,
  });
  const bodyText = resp.text();
  if (resp.status === 401) {
    throw new AmError('INVALID_REFRESH_TOKEN', `${ERR_INVALID_REFRESH_TOKEN}: userinfo returned HTTP 401`);
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new AmError(
      'USERINFO_ERROR',
      `获取 Google OAuth userinfo 失败 (HTTP ${resp.status}): ${bodyText.trim()}`,
    );
  }
  let payload: { email?: string };
  try {
    payload = JSON.parse(bodyText) as { email?: string };
  } catch (err) {
    throw new AmError('PARSE_ERROR', `解析 Google OAuth userinfo 失败: ${String(err)}`);
  }
  return (payload.email ?? '').trim();
}
