import { AmError } from '@am/sdk';
import { bytesToHex, httpRequest } from '@am/compat';

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const DEFAULT_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const DEFAULT_PROFILE_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/profile';

/**
 * RedirectURI is fixed to loopback. Installed-app OAuth clients accept localhost without pre-registration.
 */
export const REDIRECT_URI = 'http://localhost:8080';

/**
 * Scope requests read-only Gmail access for fetching verification mail.
 */
export const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

const REQUEST_TIMEOUT_MS = 30_000;

export interface OAuthCredentials {
  refreshToken: string;
  accessToken: string;
}

export interface OAuthCallback {
  code: string;
  state: string;
  bareCode: boolean;
}

export interface OAuthClientOptions {
  tokenEndpoint?: string;
  profileEndpoint?: string;
  proxy?: string;
}

function base64ToBytesSimple(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Generate a 16-byte hex OAuth state token.
 */
export function newState(): string {
  const rnd = am.crypto.randomBytes({ size: 16, encoding: 'base64' });
  return bytesToHex(base64ToBytesSimple(rnd.data));
}

export const newOAuthState = newState;

/**
 * Build the Google OAuth consent URL for obtaining an offline refresh token.
 */
export function authURL(clientID: string, state: string): string {
  const query = new URLSearchParams();
  query.set('client_id', clientID.trim());
  query.set('redirect_uri', REDIRECT_URI);
  query.set('response_type', 'code');
  query.set('scope', SCOPE);
  query.set('state', state.trim());
  query.set('access_type', 'offline');
  query.set('prompt', 'consent');
  return `${AUTH_ENDPOINT}?${query.toString()}`;
}

/**
 * Parse a pasted OAuth callback URL or bare authorization code.
 */
export function parseCallback(rawInput: string): OAuthCallback {
  const input = rawInput.trim();
  if (!input) {
    throw new AmError('INVALID_ARGUMENT', '回调内容为空');
  }
  let parsed: URL | null = null;
  try {
    parsed = new URL(input);
  } catch {
    parsed = null;
  }
  if (!parsed || !parsed.protocol || !parsed.host) {
    return { code: input, state: '', bareCode: true };
  }
  const query = parsed.searchParams;
  const reason = (query.get('error') ?? '').trim();
  if (reason) {
    throw new AmError('OAUTH_DENIED', `Google 拒绝了这次授权: ${reason}`);
  }
  const code = (query.get('code') ?? '').trim();
  if (!code) {
    throw new AmError('INVALID_ARGUMENT', '回调 URL 里没有 code 参数');
  }
  return {
    code,
    state: (query.get('state') ?? '').trim(),
    bareCode: false,
  };
}

function firstNonEmpty(...values: Array<string | undefined | null>): string {
  for (const v of values) {
    const t = String(v ?? '').trim();
    if (t) return t;
  }
  return '';
}

interface GmailErrorBody {
  error?: {
    message?: string;
    status?: string;
    errors?: Array<{ reason?: string }>;
    details?: Array<{ reason?: string }>;
  };
}

function gmailServiceDisabled(payload: GmailErrorBody): boolean {
  for (const item of payload.error?.errors ?? []) {
    if ((item.reason ?? '').trim().toLowerCase() === 'accessnotconfigured') {
      return true;
    }
  }
  for (const item of payload.error?.details ?? []) {
    if ((item.reason ?? '').trim().toUpperCase() === 'SERVICE_DISABLED') {
      return true;
    }
  }
  return false;
}

function profileError(statusCode: number, bodyText: string): Error {
  let payload: GmailErrorBody = {};
  try {
    payload = JSON.parse(bodyText) as GmailErrorBody;
  } catch {
    // non-JSON gateway response
  }
  const message = (payload.error?.message ?? '').trim();
  if (gmailServiceDisabled(payload)) {
    return new AmError(
      'GMAIL_API_DISABLED',
      `这个 client_id 所在的 GCP 项目没有启用 Gmail API,去控制台启用后重新跑一遍(启用后要等几分钟生效): ${message}`,
    );
  }
  return new AmError(
    'GMAIL_PROFILE_ERROR',
    `读取 Gmail 账号信息失败 HTTP ${statusCode}: ${firstNonEmpty(message, bodyText)}`,
  );
}

/**
 * Pure-HTTP Google OAuth client for authorization code exchange and Gmail profile lookup.
 */
export class OAuthClient {
  private readonly tokenEndpoint: string;
  private readonly profileEndpoint: string;
  private readonly proxy?: string;

  constructor(options?: OAuthClientOptions) {
    this.tokenEndpoint = (options?.tokenEndpoint ?? '').trim() || DEFAULT_TOKEN_ENDPOINT;
    this.profileEndpoint = (options?.profileEndpoint ?? '').trim() || DEFAULT_PROFILE_ENDPOINT;
    this.proxy = options?.proxy;
  }

  /**
   * Exchange an authorization code for OAuth refresh and access tokens.
   */
  exchangeCode(clientID: string, clientSecret: string, code: string): OAuthCredentials {
    const form = new URLSearchParams();
    form.set('client_id', clientID.trim());
    form.set('client_secret', clientSecret.trim());
    form.set('code', code.trim());
    form.set('grant_type', 'authorization_code');
    form.set('redirect_uri', REDIRECT_URI);

    const resp = httpRequest({
      method: 'POST',
      url: this.tokenEndpoint,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
      timeoutMs: REQUEST_TIMEOUT_MS,
      proxy: this.proxy,
    });
    const bodyText = resp.text();
    let payload: {
      access_token?: string;
      refresh_token?: string;
      error?: string;
      error_description?: string;
    } = {};
    try {
      payload = JSON.parse(bodyText);
    } catch {
      // handled below
    }

    if (resp.status < 200 || resp.status >= 300) {
      const detail = firstNonEmpty(payload.error_description, payload.error, bodyText);
      const errCode = (payload.error ?? '').trim().toLowerCase();
      if (errCode === 'invalid_grant') {
        throw new AmError(
          'INVALID_GRANT',
          `授权码已失效(用过一次或超过 10 分钟),需要重新打开授权地址: ${detail}`,
        );
      }
      if (errCode === 'redirect_uri_mismatch') {
        throw new AmError(
          'REDIRECT_URI_MISMATCH',
          `OAuth 客户端不接受 ${REDIRECT_URI}。把客户端建成「桌面应用」类型即可免登记;若是「Web 应用」类型,需把这个地址加进已获授权的重定向 URI: ${detail}`,
        );
      }
      throw new AmError('OAUTH_EXCHANGE_FAILED', `Google 授权码换取失败 HTTP ${resp.status}: ${detail}`);
    }

    return {
      refreshToken: (payload.refresh_token ?? '').trim(),
      accessToken: (payload.access_token ?? '').trim(),
    };
  }

  /**
   * Fetch the authenticated account email address from the Gmail profile endpoint.
   */
  profile(accessToken: string): string {
    const resp = httpRequest({
      method: 'GET',
      url: this.profileEndpoint,
      headers: {
        Authorization: `Bearer ${accessToken.trim()}`,
        Accept: 'application/json',
      },
      timeoutMs: REQUEST_TIMEOUT_MS,
      proxy: this.proxy,
    });
    const bodyText = resp.text();
    if (resp.status < 200 || resp.status >= 300) {
      throw profileError(resp.status, bodyText);
    }
    let payload: { emailAddress?: string };
    try {
      payload = JSON.parse(bodyText) as { emailAddress?: string };
    } catch (err) {
      throw new AmError('PARSE_ERROR', `解析 Gmail 账号信息失败: ${String(err)}`);
    }
    const email = (payload.emailAddress ?? '').trim();
    if (!email) {
      throw new AmError('MISSING_EMAIL', 'Gmail 账号信息里没有 emailAddress');
    }
    return email;
  }
}
