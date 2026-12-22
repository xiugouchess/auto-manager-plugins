import { AmError } from '@am/sdk';
import { httpRequest, runtimeSleep } from '@am/compat';
import {
  generateOAuthState,
  generatePKCEPair,
  isTransientHTTPStatus,
} from '../antigravity/oauth.ts';

export const COLAB_OAUTH_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/auth';
export const COLAB_OAUTH_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const COLAB_OAUTH_USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';
export const COLAB_OAUTH_CLIENT_ID = '764086051850-6qr4p6gpi6hn506pt8ejuq83di341hur.apps.googleusercontent.com';
export const COLAB_OAUTH_CLIENT_SECRET = 'd-FL95Q19q7MQmFpd7hHD0Ty';
export const COLAB_OAUTH_REDIRECT_URI = 'https://sdk.cloud.google.com/applicationdefaultauthcode.html';
export const COLAB_OAUTH_REQUIRED_SCOPE = 'https://www.googleapis.com/auth/colaboratory';
export const COLAB_OAUTH_SCOPES =
  'openid https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/drive.file';

const COLAB_HTTP_TIMEOUT_MS = 30_000;
const OAUTH_REFRESH_MAX_ATTEMPTS = 2;
const OAUTH_REFRESH_RETRY_BACKOFF_MS = 500;

export const ERR_COLAB_INVALID_REFRESH_TOKEN = 'Colab refresh token 已失效';

export interface ColabResult {
  refreshToken: string;
  accessToken: string;
  email: string;
  scope: string;
}

export interface ColabOptions {
  proxy?: string;
  tokenEndpoint?: string;
  userInfoEndpoint?: string;
}

export function buildColabAuthURL(state: string, codeChallenge: string): string {
  const q = new URLSearchParams();
  q.set('access_type', 'offline');
  q.set('client_id', COLAB_OAUTH_CLIENT_ID);
  q.set('code_challenge', codeChallenge);
  q.set('code_challenge_method', 'S256');
  q.set('prompt', 'consent');
  q.set('redirect_uri', COLAB_OAUTH_REDIRECT_URI);
  q.set('response_type', 'code');
  q.set('scope', COLAB_OAUTH_SCOPES);
  q.set('state', state);
  q.set('token_usage', 'remote');
  return `${COLAB_OAUTH_AUTH_ENDPOINT}?${q.toString()}`;
}

export function hasColabScope(scopeList: string, required = COLAB_OAUTH_REQUIRED_SCOPE): boolean {
  return scopeList
    .trim()
    .split(/\s+/)
    .some((field) => field === required);
}

function exchangeColabOAuthCode(
  tokenEndpoint: string,
  code: string,
  codeVerifier: string,
  proxy?: string,
): { accessToken: string; refreshToken: string; scope: string } {
  const trimmedCode = code.trim();
  if (!trimmedCode) {
    throw new AmError('INVALID_ARGUMENT', 'Google Colab OAuth 授权码不能为空');
  }
  const form = new URLSearchParams();
  form.set('client_id', COLAB_OAUTH_CLIENT_ID);
  form.set('client_secret', COLAB_OAUTH_CLIENT_SECRET);
  form.set('code', trimmedCode);
  if (codeVerifier.trim()) {
    form.set('code_verifier', codeVerifier.trim());
  }
  form.set('grant_type', 'authorization_code');
  form.set('redirect_uri', COLAB_OAUTH_REDIRECT_URI);

  let resp;
  try {
    resp = httpRequest({
      method: 'POST',
      url: tokenEndpoint,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
      timeoutMs: COLAB_HTTP_TIMEOUT_MS,
      proxy,
    });
  } catch (err) {
    throw new AmError('NETWORK_ERROR', `请求 Google OAuth token 端点失败: ${String(err)}`);
  }

  let payload: {
    access_token?: string;
    refresh_token?: string;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  try {
    payload = JSON.parse(resp.text());
  } catch (err) {
    throw new AmError('PARSE_ERROR', `解析 Google OAuth token 响应失败 (HTTP ${resp.status}): ${String(err)}`);
  }
  if (resp.status < 200 || resp.status >= 300 || (payload.error ?? '') !== '') {
    const detail =
      (payload.error_description ?? '').trim() ||
      (payload.error ?? '').trim() ||
      `HTTP ${resp.status}`;
    throw new AmError('OAUTH_EXCHANGE_FAILED', `换取 Google Colab OAuth 令牌失败: ${detail}`);
  }
  const accessToken = (payload.access_token ?? '').trim();
  if (!accessToken) {
    throw new AmError('MISSING_ACCESS_TOKEN', 'Google Colab OAuth 未返回 access_token');
  }
  const refreshToken = (payload.refresh_token ?? '').trim();
  if (!refreshToken) {
    throw new AmError('MISSING_REFRESH_TOKEN', 'Google Colab OAuth 未返回 refresh_token');
  }
  return {
    accessToken,
    refreshToken,
    scope: (payload.scope ?? '').trim(),
  };
}

function refreshColabAccessToken(
  tokenEndpoint: string,
  refreshToken: string,
  proxy?: string,
): { accessToken: string; refreshToken: string; scope: string } {
  let lastErr: Error = new AmError('OAUTH_REFRESH_FAILED', '刷新 Colab OAuth 令牌失败');
  for (let attempt = 0; attempt < OAUTH_REFRESH_MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      runtimeSleep(OAUTH_REFRESH_RETRY_BACKOFF_MS);
    }
    const form = new URLSearchParams();
    form.set('client_id', COLAB_OAUTH_CLIENT_ID);
    form.set('client_secret', COLAB_OAUTH_CLIENT_SECRET);
    form.set('refresh_token', refreshToken);
    form.set('grant_type', 'refresh_token');

    let resp;
    try {
      resp = httpRequest({
        method: 'POST',
        url: tokenEndpoint,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
        timeoutMs: COLAB_HTTP_TIMEOUT_MS,
        proxy,
      });
    } catch (err) {
      lastErr = new AmError('NETWORK_ERROR', `刷新 Colab OAuth 令牌失败: ${String(err)}`);
      continue;
    }

    let payload: {
      access_token?: string;
      refresh_token?: string;
      scope?: string;
      error?: string;
      error_description?: string;
    };
    try {
      payload = JSON.parse(resp.text());
    } catch (err) {
      lastErr = new AmError('PARSE_ERROR', `解析 Colab OAuth 刷新响应失败 (HTTP ${resp.status}): ${String(err)}`);
      continue;
    }

    if ((payload.error ?? '').trim().toLowerCase() === 'invalid_grant') {
      const detail = (payload.error_description ?? '').trim();
      throw new AmError(
        'INVALID_REFRESH_TOKEN',
        detail ? `${ERR_COLAB_INVALID_REFRESH_TOKEN}: ${detail}` : ERR_COLAB_INVALID_REFRESH_TOKEN,
      );
    }
    if (resp.status < 200 || resp.status >= 300 || (payload.error ?? '') !== '') {
      const detail =
        (payload.error_description ?? '').trim() ||
        (payload.error ?? '').trim() ||
        `HTTP ${resp.status}`;
      lastErr = new AmError('OAUTH_REFRESH_FAILED', `刷新 Colab OAuth 令牌失败: ${detail}`);
      if (isTransientHTTPStatus(resp.status) || resp.status === 429) {
        continue;
      }
      throw lastErr;
    }
    const accessToken = (payload.access_token ?? '').trim();
    if (!accessToken) {
      throw new AmError('MISSING_ACCESS_TOKEN', '刷新 Colab OAuth 令牌未返回 access_token');
    }
    return {
      accessToken,
      refreshToken: (payload.refresh_token ?? '').trim(),
      scope: (payload.scope ?? '').trim(),
    };
  }
  throw lastErr;
}

function fetchColabUserInfoEmail(
  endpoint: string,
  accessToken: string,
  proxy?: string,
): string {
  let resp;
  try {
    resp = httpRequest({
      method: 'GET',
      url: endpoint,
      headers: {
        Authorization: `Bearer ${accessToken.trim()}`,
        Accept: 'application/json',
      },
      timeoutMs: COLAB_HTTP_TIMEOUT_MS,
      proxy,
    });
  } catch (err) {
    throw new AmError('NETWORK_ERROR', `查询 Colab OAuth 用户信息失败: ${String(err)}`);
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new AmError('USERINFO_ERROR', `查询 Colab OAuth 用户信息失败 (HTTP ${resp.status})`);
  }
  let payload: { email?: string };
  try {
    payload = JSON.parse(resp.text()) as { email?: string };
  } catch (err) {
    throw new AmError('PARSE_ERROR', `解析 Colab OAuth 用户信息失败: ${String(err)}`);
  }
  return (payload.email ?? '').trim().toLowerCase();
}

export class ColabOAuthSession {
  readonly authURL: string;
  private readonly codeVerifier: string;
  private readonly tokenEndpoint: string;
  private readonly userInfoEndpoint: string;
  private readonly proxy?: string;

  constructor(authURL: string, codeVerifier: string, options?: ColabOptions) {
    this.authURL = authURL;
    this.codeVerifier = codeVerifier;
    this.tokenEndpoint = (options?.tokenEndpoint ?? '').trim() || COLAB_OAUTH_TOKEN_ENDPOINT;
    this.userInfoEndpoint = (options?.userInfoEndpoint ?? '').trim() || COLAB_OAUTH_USERINFO_ENDPOINT;
    this.proxy = options?.proxy;
  }

  completeOAuth(code: string): ColabResult {
    const tok = exchangeColabOAuthCode(this.tokenEndpoint, code, this.codeVerifier, this.proxy);
    if (!hasColabScope(tok.scope, COLAB_OAUTH_REQUIRED_SCOPE)) {
      throw new AmError('MISSING_COLAB_SCOPE', `Colab 授权未授予 colaboratory 权限（scope=${tok.scope}）`);
    }
    const email = fetchColabUserInfoEmail(this.userInfoEndpoint, tok.accessToken, this.proxy);
    return {
      refreshToken: tok.refreshToken,
      accessToken: tok.accessToken,
      email,
      scope: tok.scope,
    };
  }
}

export function beginColabOAuth(options?: ColabOptions): ColabOAuthSession {
  const { verifier, challenge } = generatePKCEPair();
  const state = generateOAuthState();
  return new ColabOAuthSession(buildColabAuthURL(state, challenge), verifier, options);
}

export function verifyColabRefreshToken(refreshToken: string, options?: ColabOptions): ColabResult {
  const rt = refreshToken.trim();
  if (!rt) {
    throw new AmError('INVALID_REFRESH_TOKEN', ERR_COLAB_INVALID_REFRESH_TOKEN);
  }
  const tokenEndpoint = (options?.tokenEndpoint ?? '').trim() || COLAB_OAUTH_TOKEN_ENDPOINT;
  const userInfoEndpoint = (options?.userInfoEndpoint ?? '').trim() || COLAB_OAUTH_USERINFO_ENDPOINT;
  const tok = refreshColabAccessToken(tokenEndpoint, rt, options?.proxy);
  if (tok.scope && !hasColabScope(tok.scope, COLAB_OAUTH_REQUIRED_SCOPE)) {
    throw new AmError('MISSING_COLAB_SCOPE', `${ERR_COLAB_INVALID_REFRESH_TOKEN}: 缺少 colaboratory 权限`);
  }
  const email = fetchColabUserInfoEmail(userInfoEndpoint, tok.accessToken, options?.proxy);
  return {
    refreshToken: tok.refreshToken.trim() || rt,
    accessToken: tok.accessToken,
    email,
    scope: tok.scope,
  };
}
