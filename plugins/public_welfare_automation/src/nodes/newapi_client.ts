import { runtimeLog, runtimeNow } from '@am/compat';
import { type ControlNodeRef } from '../runtime.ts';
import {
  browserNodeFetchJSON,
  originOfURL,
  quotaCurrency,
} from './browser_helpers.ts';

export const NEW_API_DEFAULT_QUOTA_PER_UNIT = '500000';
const NEW_API_REQUEST_TIMEOUT_MS = 45_000;

export class NewAPIError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(
      statusCode > 0 && statusCode !== 200
        ? `HTTP ${statusCode}: ${message}`
        : message,
    );
    this.statusCode = statusCode;
    this.name = 'NewAPIError';
  }
}

export class NewAPIRefreshSessionError extends Error {
  readonly statusCode: number;
  readonly reason: string;
  readonly rejected: boolean;

  constructor(statusCode: number, reason: string, rejected = statusCode === 401) {
    super(
      statusCode > 0
        ? `New API refresh HTTP ${statusCode}: ${reason}`
        : `New API refresh: ${reason}`,
    );
    this.statusCode = statusCode;
    this.reason = reason;
    this.rejected = rejected;
    this.name = 'NewAPIRefreshSessionError';
  }
}

export function isNewAPIRefreshSessionRejected(err: unknown): boolean {
  return err instanceof NewAPIRefreshSessionError && (err.statusCode === 401 || err.rejected);
}

export interface NewAPILoginData {
  id: number;
  require_2fa?: boolean;
  restricted_session?: boolean;
}

export interface NewAPIAuthSession {
  accessToken: string;
  accessExpiresAt: number;
  userId: number;
  sessionId: string;
}

interface NewAPIRefreshBundle {
  access_token?: string;
  token_type?: string;
  access_expires_at?: number;
  user?: {
    id?: number;
    username?: string | null;
    role?: number | null;
  };
  session?: {
    sid?: string;
    current?: boolean | null;
    login_method?: string | null;
    ip?: string | null;
    user_agent?: string | null;
    created_at?: number | null;
    last_active_at?: number | null;
    expires_at?: number | null;
  };
}

export interface NewAPICheckInStatus {
  enabled: boolean;
  captcha_enabled?: boolean;
  stats?: {
    checked_in_today?: boolean;
  };
}

export interface NewAPISiteStatus {
  quota_per_unit: string | number;
}

export interface NewAPIUserSelf {
  id: number;
  quota: string | number;
  used_quota: string | number;
}

export interface NewAPISite {
  name: string;
  loginEndpoint: string;
  checkInEndpoint?: string;
  statusEndpoint?: string;
  selfEndpoint: string;
}

function redactSecret(message: string, secret: string): string {
  if (!secret) return message;
  return message.split(secret).join('<redacted>');
}

function truncateAPIText(value: string, limit: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, limit)}...`;
}

function safeLogURL(endpoint: string): string {
  try {
    const parsed = new URL(endpoint.trim());
    const params = parsed.searchParams;
    for (const key of Array.from(params.keys())) {
      const lower = key.toLowerCase();
      if (
        lower.includes('token') ||
        lower.includes('captcha') ||
        lower.includes('turnstile') ||
        lower.includes('password') ||
        lower.includes('secret') ||
        lower.includes('key')
      ) {
        params.set(key, '<redacted>');
      }
    }
    return parsed.toString();
  } catch {
    return '<invalid-url>';
  }
}

export function yearMonthString(unixMs: number, offsetMinutes?: number): string {
  const shifted = unixMs + (offsetMinutes ?? 0) * 60_000;
  const d = new Date(shifted);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function newAPIRequestWithAuth<T>(
  node: ControlNodeRef,
  method: string,
  endpoint: string,
  userID: string,
  storageHeaders: Record<string, { storageKey: string; jsonField?: string }> | undefined,
  input: unknown,
  accessToken: string,
): T {
  const startedAt = runtimeNow().unixMs;
  const logRequest = (status: number, message: string) => {
    const durationMS = Math.max(0, runtimeNow().unixMs - startedAt);
    const trimmed = message.trim();
    if (trimmed === '') {
      runtimeLog('info', `New API 请求：${method} ${safeLogURL(endpoint)}，状态:${status}，耗时:${durationMS}ms。`);
    } else {
      // keep noisy debug logs concise
      void durationMS;
    }
  };

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (userID.trim() !== '') {
    headers['New-Api-User'] = userID.trim();
  }
  if (accessToken !== '') {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  let body = '';
  if (input !== undefined && input !== null) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(input);
  }

  let result;
  try {
    result = browserNodeFetchJSON(node, {
      url: endpoint,
      method,
      headers,
      storageHeaders,
      body,
      authStorageOrigin: originOfURL(endpoint),
      requireSameOrigin: accessToken !== '',
      timeoutMs: NEW_API_REQUEST_TIMEOUT_MS,
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const redacted = redactSecret(rawMsg, accessToken);
    logRequest(0, `传输错误: ${redacted}`);
    if (redacted !== rawMsg) {
      throw new Error(redacted);
    }
    throw err;
  }

  if (result.statusCode < 200 || result.statusCode >= 300) {
    let message = truncateAPIText(redactSecret(result.text ?? '', accessToken), 240);
    if (message === '') {
      message = '上游未返回有效响应';
    }
    logRequest(result.statusCode, message);
    throw new NewAPIError(result.statusCode, message);
  }

  let rawText = String(result.text ?? '').trim();
  if (rawText === '' && result.body !== undefined && result.body !== null) {
    rawText = JSON.stringify(result.body);
  }
  let response: { success?: boolean; message?: string; data?: T };
  try {
    response = JSON.parse(rawText) as { success?: boolean; message?: string; data?: T };
  } catch (err) {
    if (rawText.startsWith('<')) {
      throw new NewAPIError(result.statusCode, '上游返回 HTML 挑战页面');
    }
    throw new Error(`decode response: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!response.success) {
    let message = redactSecret(String(response.message ?? ''), accessToken).trim();
    if (message === '') {
      message = '上游返回失败';
    }
    throw new NewAPIError(result.statusCode, message);
  }
  return response.data as T;
}

export function newAPIRequest<T>(
  node: ControlNodeRef,
  method: string,
  endpoint: string,
  userID: string,
  input?: unknown,
): T {
  return newAPIRequestWithAuth<T>(node, method, endpoint, userID, undefined, input, '');
}

export function newAPISessionRequest<T>(
  node: ControlNodeRef,
  method: string,
  endpoint: string,
  input?: unknown,
): T {
  return newAPIRequestWithAuth<T>(
    node,
    method,
    endpoint,
    '',
    { 'New-Api-User': { storageKey: 'user', jsonField: 'id' } },
    input,
    '',
  );
}

export function newAPIAuthenticatedSessionRequest<T>(
  node: ControlNodeRef,
  session: NewAPIAuthSession,
  method: string,
  endpoint: string,
  input?: unknown,
): T {
  return newAPIRequestWithAuth<T>(
    node,
    method,
    endpoint,
    String(session.userId),
    undefined,
    input,
    session.accessToken,
  );
}

function validateNewAPIRefreshBundle(bundle: NewAPIRefreshBundle): void {
  if (
    String(bundle.access_token ?? '').trim() === '' ||
    String(bundle.token_type ?? '').trim() === '' ||
    typeof bundle.access_expires_at !== 'number' ||
    !Number.isFinite(bundle.access_expires_at) ||
    bundle.access_expires_at <= 0
  ) {
    throw new Error('access token bundle is invalid');
  }
  const user = bundle.user;
  if (
    !user ||
    typeof user.id !== 'number' ||
    user.id <= 0 ||
    user.username === undefined ||
    user.username === null ||
    user.role === undefined ||
    user.role === null ||
    !Number.isFinite(user.role)
  ) {
    throw new Error('access token user is invalid');
  }
  const session = bundle.session;
  if (
    !session ||
    String(session.sid ?? '').trim() === '' ||
    session.current === undefined ||
    session.current === null ||
    session.login_method === undefined ||
    session.login_method === null ||
    session.ip === undefined ||
    session.ip === null ||
    session.user_agent === undefined ||
    session.user_agent === null ||
    session.created_at === undefined ||
    session.created_at === null ||
    session.last_active_at === undefined ||
    session.last_active_at === null ||
    session.expires_at === undefined ||
    session.expires_at === null
  ) {
    throw new Error('access token session is invalid');
  }
}

export function newAPIRefreshSession(
  node: ControlNodeRef,
  endpoint: string,
  expectedSessionID = '',
): NewAPIAuthSession {
  const failure = (status: number, reason: string, rejected = status === 401): never => {
    throw new NewAPIRefreshSessionError(status, reason, rejected);
  };
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (expectedSessionID !== '') {
    headers['X-Auth-Session'] = expectedSessionID;
  }
  let result;
  try {
    result = browserNodeFetchJSON(node, {
      url: endpoint,
      method: 'POST',
      headers,
      authStorageOrigin: originOfURL(endpoint),
      requireSameOrigin: true,
      timeoutMs: NEW_API_REQUEST_TIMEOUT_MS,
    });
  } catch (err) {
    return failure(
      0,
      `request failed: ${redactSecret(err instanceof Error ? err.message : String(err), expectedSessionID)}`,
    );
  }
  const status = result.statusCode;
  if (status === 401) {
    return failure(status, 'refresh session rejected');
  }
  if (status < 200 || status >= 300) {
    return failure(status, result.statusText || `HTTP ${status}`);
  }
  let rawText = String(result.text ?? '').trim();
  if (rawText === '' && result.body !== undefined && result.body !== null) {
    rawText = JSON.stringify(result.body);
  }
  let response: { success?: boolean; message?: string; data?: NewAPIRefreshBundle };
  try {
    response = JSON.parse(rawText) as {
      success?: boolean;
      message?: string;
      data?: NewAPIRefreshBundle;
    };
  } catch {
    return failure(status, 'invalid refresh response JSON', false);
  }
  if (!response.success) {
    const msg = typeof response.message === 'string' ? response.message.trim() : '';
    const reason = msg || 'refresh response reported failure';
    return failure(status, reason, status === 200);
  }
  try {
    validateNewAPIRefreshBundle(response.data ?? {});
  } catch (err) {
    return failure(status, err instanceof Error ? err.message : String(err));
  }
  return {
    accessToken: response.data!.access_token!,
    accessExpiresAt: response.data!.access_expires_at!,
    userId: response.data!.user!.id!,
    sessionId: response.data!.session!.sid!,
  };
}

export function newAPIPasswordLogin(
  node: ControlNodeRef,
  site: NewAPISite,
  username: string,
  password: string,
): NewAPILoginData {
  return newAPIRequest<NewAPILoginData>(node, 'POST', site.loginEndpoint, '', {
    username,
    password,
  });
}

export function newAPISessionCheckIn(
  node: ControlNodeRef,
  site: NewAPISite,
): { checkedIn: boolean; balance: string } {
  const now = runtimeNow();
  const ym = yearMonthString(now.unixMs, now.offsetMinutes);
  const endpoint = `${(site.checkInEndpoint ?? '').replace(/\/+$/, '')}?month=${encodeURIComponent(ym)}`;
  const status = newAPISessionRequest<NewAPICheckInStatus>(node, 'GET', endpoint);
  if (!status.enabled) {
    throw new Error('签到功能未启用');
  }
  const checkedIn = Boolean(status.stats?.checked_in_today);
  if (!checkedIn) {
    newAPISessionRequest<Record<string, unknown>>(node, 'POST', site.checkInEndpoint!);
  }
  const self = newAPISessionRequest<NewAPIUserSelf>(node, 'GET', site.selfEndpoint);
  const balance = quotaCurrency(self.quota, NEW_API_DEFAULT_QUOTA_PER_UNIT);
  return { checkedIn, balance };
}

export function newAPIBalanceForUser(
  node: ControlNodeRef,
  statusEndpoint: string,
  selfEndpoint: string,
  userID: string,
): string {
  const status = newAPIRequest<NewAPISiteStatus>(node, 'GET', statusEndpoint, userID);
  const self = newAPIRequest<NewAPIUserSelf>(node, 'GET', selfEndpoint, userID);
  return quotaCurrency(self.quota, status.quota_per_unit);
}

export function newAPIBalanceFromSession(
  node: ControlNodeRef,
  statusEndpoint: string,
  selfEndpoint: string,
): string {
  const status = newAPISessionRequest<NewAPISiteStatus>(node, 'GET', statusEndpoint);
  const self = newAPISessionRequest<NewAPIUserSelf>(node, 'GET', selfEndpoint);
  return quotaCurrency(self.quota, status.quota_per_unit);
}

export function isNewAPIUnauthorized(err: unknown): boolean {
  if (!(err instanceof NewAPIError)) {
    return false;
  }
  const message = err.message.trim().toLowerCase();
  for (const kw of [
    '用户名或密码错误',
    '账号或密码错误',
    '用户名或密码不正确',
    'invalid credentials',
    'incorrect password',
    'invalid username or password',
  ]) {
    if (message.includes(kw)) {
      return false;
    }
  }
  if (err.statusCode === 401) {
    return true;
  }
  for (const kw of [
    '未登录',
    '登录已过期',
    '请先登录',
    'unauthorized',
    'not logged in',
    'authentication required',
  ]) {
    if (message.includes(kw)) {
      return true;
    }
  }
  return false;
}

export function isNewAPIChallenge(err: unknown): boolean {
  if (!(err instanceof NewAPIError)) {
    return false;
  }
  const message = err.message.toLowerCase();
  for (const kw of ['turnstile', 'captcha', 'challenge', '挑战', '人机验证', '验证码']) {
    if (message.includes(kw)) {
      return true;
    }
  }
  return false;
}
