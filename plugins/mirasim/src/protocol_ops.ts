import {
  base64ToBytes,
  bytesToUtf8,
  runtimeLog,
  runtimeSleep,
} from '@am/compat';
import {
  getStoredProtocolSnapshot,
  getStoredProxy,
  httpProxyArgFromBinding,
  setStoredProtocolSnapshot,
} from './runtime.ts';

export const MIRASIM_AUTH_BASE_URL = 'https://auth.mirasim.ai';
export const MIRASIM_RELAY_BASE_URL = 'https://relay.mirasim.ai';
export const MIRASIM_SITE_BASE_URL = 'https://mira.pro';
export const MIRASIM_DESKTOP_USER_AGENT = 'mirasim-host/0.1.2 (Linux; x64)';
export const MIRASIM_DEFAULT_LOCALE = 'zh-CN';
export const MIRASIM_SIGNAL_AGENT = 'claude';

export const MIRASIM_REWARD_RETRIES = 6;
export const MIRASIM_REWARD_BACKOFF_MS = 2000;
export const MIRASIM_TOKEN_DAILY_CREDITS = 99999;
export const MIRASIM_CREDITS_WAIT_MS = 5000;
export const MIRASIM_BYO_TURN_MIN = 3;
export const MIRASIM_BYO_TURN_MAX = 5;
export const MIRASIM_BYO_TURN_HARD_MAX = 20;
const MIRASIM_HTTP_TIMEOUT_MS = 20_000;

const MIRASIM_PLAIN_INVITE_CODE_PATTERN = /^[A-Za-z0-9]{4,64}$/;
const MIRASIM_INVITE_PATH_PATTERN = /\/r\/a-([A-Za-z0-9]+)/;
const MIRASIM_DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const MIRASIM_DEVICE_HASH_B64URL_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const MIRASIM_BACKFILL_ERROR_CODES = new Set<MirasimBackfillErrorCode>([
  'already_bound',
  'too_late',
  'own_code',
  'same_device',
  'not_found',
  'before_launch',
  'rate_limited',
]);

export interface MirasimDeviceProfile {
  deviceId: string;
  deviceFp: string;
  hw: string;
}

export interface MirasimDesktopAPIResponse {
  status: number;
  headers: Record<string, string[]>;
  body: string;
}

export interface MirasimErrorDetail {
  status: number;
  code: string;
  message: string;
  retryAfter: number | null;
  rawJson: Record<string, unknown> | null;
}

export interface MirasimVerifyEmailResult {
  accessToken: string;
  refreshToken: string;
}

export interface MirasimInviteConfig {
  enabled: boolean;
  maxCredits: number | null;
}

export interface MirasimRewardItem {
  id?: string;
  kind?: string;
  tierAt?: number | null;
  state?: string;
  credits?: number;
  releaseAt?: string | null;
  issuedAt?: string | null;
  expiresAt?: string | null;
}

export interface MirasimInviteRewardStatus {
  enabled?: boolean;
  eligible?: boolean;
  need?: {
    turns?: number;
  };
  link?: string | null;
  code?: string | null;
  friendsTotal?: number;
  invitedBy?: { alias?: string | null } | string | null;
  rewards?: MirasimRewardItem[];
  newcomer?: {
    applies?: boolean | null;
    onboard?: {
      credits?: number;
      done?: boolean;
      reward?: MirasimRewardItem | null;
    };
    byo?: {
      credits?: number;
      turns?: number;
      needTurns?: number;
      done?: boolean;
      reward?: MirasimRewardItem | null;
      needsInviter?: boolean;
    };
    canBackfill?: boolean;
    backfillUntil?: string | null;
    until?: string | null;
  };
}

export type MirasimBackfillErrorCode =
  | 'already_bound'
  | 'too_late'
  | 'own_code'
  | 'same_device'
  | 'not_found'
  | 'before_launch'
  | 'rate_limited';

export type MirasimBackfillResult =
  | { ok: true }
  | {
      ok: false;
      error: MirasimBackfillErrorCode;
      same?: boolean;
      inviterAlias?: string;
    };

export interface MirasimCreditsActivitySummary {
  remaining: number | null;
  onboardLotCredits: number;
  byoLotCredits: number;
}

export interface MirasimInviteSignalEvent {
  kind: string;
  agent?: string;
  source?: string;
  mode?: string;
  turn?: string;
  ok?: boolean;
  at?: string;
  day?: string;
  utcOffsetMin?: number;
  turns?: number;
}

export interface ProtocolCookie {
  name: string;
  value: string;
  domain?: string;
  hostOnly?: boolean;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string;
  session?: boolean;
}

export interface ProtocolResponse {
  url: string;
  statusCode: number;
  headers: Record<string, string | string[]>;
  body: string;
}

function normalizeOrigin(rawURL: string): string {
  try {
    return new URL(rawURL).origin;
  } catch {
    return String(rawURL ?? '').trim();
  }
}

function toBase64Url(stdBase64: string): string {
  return String(stdBase64 ?? '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function sha256Base64Url(text: string): string {
  const { digest } = am.crypto.hash({
    algorithm: 'sha256',
    data: text,
    outputEncoding: 'base64',
  });
  return toBase64Url(digest);
}

function randomUUIDV4Bytes(): Uint8Array {
  const { data } = am.crypto.randomBytes({ size: 16, encoding: 'hex' });
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    bytes[i] = Number.parseInt(data.slice(i * 2, i * 2 + 2), 16);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function formatUUIDv4Upper(): string {
  const hex = bytesToHex(randomUUIDV4Bytes()).toUpperCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function randomHex(byteLength: number): string {
  return am.crypto.randomBytes({ size: byteLength, encoding: 'hex' }).data.toLowerCase();
}

export function mirasimGenerateDeviceProfile(): MirasimDeviceProfile {
  try {
    const { publicKeyPem } = am.crypto.generateKeyPair({ algorithm: 'ed25519' });
    const spkiBase64 = String(publicKeyPem ?? '')
      .replace(/-----BEGIN PUBLIC KEY-----/g, '')
      .replace(/-----END PUBLIC KEY-----/g, '')
      .replace(/\s+/g, '');
    if (!spkiBase64) {
      throw new Error('Ed25519 公钥 PEM 为空');
    }
    const deviceId = sha256Base64Url(spkiBase64).slice(0, 22);
    const machine = `linux:${formatUUIDv4Upper()}|${randomHex(16)}`;
    const user = `1000:u${randomHex(4)}`;
    const deviceFp = sha256Base64Url(`mirasim-device-v1\n${machine}\n${user}`);
    const hw = sha256Base64Url(`mirasim-hw-v1\n${machine}`);
    return { deviceId, deviceFp, hw };
  } catch (err) {
    throw new Error(
      `生成 Mirasim 设备身份失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function mirasimParseDeviceProfile(raw: string | undefined): MirasimDeviceProfile | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const rec = parsed as Record<string, unknown>;
  const deviceId = typeof rec.deviceId === 'string' ? rec.deviceId.trim() : '';
  const deviceFp = typeof rec.deviceFp === 'string' ? rec.deviceFp.trim() : '';
  const hw = typeof rec.hw === 'string' ? rec.hw.trim() : '';
  if (
    !MIRASIM_DEVICE_ID_PATTERN.test(deviceId) ||
    !MIRASIM_DEVICE_HASH_B64URL_PATTERN.test(deviceFp) ||
    !MIRASIM_DEVICE_HASH_B64URL_PATTERN.test(hw)
  ) {
    return null;
  }
  return { deviceId, deviceFp, hw };
}

export function mirasimDeviceHashFromId(deviceId: string): string {
  const trimmed = String(deviceId ?? '').trim();
  if (!trimmed) {
    throw new Error('Mirasim 设备标识 deviceId 为空');
  }
  try {
    const { digest } = am.crypto.hash({
      algorithm: 'sha256',
      data: trimmed,
      outputEncoding: 'hex',
    });
    return digest;
  } catch (err) {
    throw new Error(
      `计算 Mirasim 设备哈希失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function mirasimParseErrorDetail(
  status: number,
  body: string,
  headers?: Record<string, string[] | string>,
): MirasimErrorDetail {
  let rawJson: Record<string, unknown> | null = null;
  let code = '';
  let message = '';
  const trimmed = String(body ?? '').trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        rawJson = parsed as Record<string, unknown>;
        const detailObj =
          typeof rawJson.detail === 'object' && rawJson.detail !== null && !Array.isArray(rawJson.detail)
            ? (rawJson.detail as Record<string, unknown>)
            : null;
        const msgCandidates = [rawJson.detail, detailObj?.message, rawJson.message, rawJson.error];
        for (const item of msgCandidates) {
          if (typeof item === 'string' && item.trim()) {
            message = item.trim();
            break;
          }
        }
        const codeCandidates = [detailObj?.code, rawJson.code];
        for (const item of codeCandidates) {
          if (typeof item === 'string' && item.trim()) {
            code = item.trim();
            break;
          }
        }
      }
    } catch {
      // Non-JSON error body
    }
  }
  let retryAfter: number | null = null;
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() !== 'retry-after') continue;
      const first = Array.isArray(v) ? String(v[0] ?? '').trim() : String(v ?? '').trim();
      if (/^\d+$/.test(first)) {
        const parsedSec = Number.parseInt(first, 10);
        if (Number.isFinite(parsedSec) && parsedSec > 0) {
          retryAfter = parsedSec;
        }
      }
      break;
    }
  }
  return { status, code, message, retryAfter, rawJson };
}

function formatMirasimHTTPError(prefix: string, detail: MirasimErrorDetail): string {
  const parts = [`${prefix}: HTTP ${detail.status}`];
  if (detail.code) parts.push(`[${detail.code}]`);
  if (detail.message) parts.push(detail.message);
  if (detail.retryAfter !== null) parts.push(`(Retry-After: ${detail.retryAfter}s)`);
  return parts.join(' ');
}

export function mirasimDesktopAPIRequest(
  method: string,
  url: string,
  options?: {
    headers?: Record<string, string>;
    body?: unknown;
    proxyBinding?: Record<string, unknown> | null;
    timeoutMs?: number;
  },
): MirasimDesktopAPIResponse {
  const headers: Record<string, string> = {
    'User-Agent': MIRASIM_DESKTOP_USER_AGENT,
    ...(options?.headers ?? {}),
  };
  let bodyText: string | undefined;
  if (options?.body !== undefined && options?.body !== null) {
    bodyText = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
  }
  const proxy = httpProxyArgFromBinding(options?.proxyBinding ?? null);
  const resp = am.http.request({
    method,
    url,
    headers,
    ...(bodyText !== undefined ? { body: bodyText } : {}),
    timeoutMs: options?.timeoutMs ?? MIRASIM_HTTP_TIMEOUT_MS,
    ...(proxy ? { proxy } : {}),
    responseMode: 'base64',
  }) as {
    status?: number;
    headers?: Record<string, string[] | string>;
    bodyBase64?: string;
    body?: string;
  };
  const status = Number(resp?.status ?? 0);
  const rawHeaders = resp?.headers ?? {};
  const normalizedHeaders: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    normalizedHeaders[k.toLowerCase()] = Array.isArray(v) ? v : [String(v)];
  }
  let body = '';
  if (typeof resp?.bodyBase64 === 'string' && resp.bodyBase64.length > 0) {
    body = bytesToUtf8(base64ToBytes(resp.bodyBase64));
  } else if (typeof resp?.body === 'string') {
    body = resp.body;
  }
  return { status, headers: normalizedHeaders, body };
}

function mirasimDesktopAuthorizedWithRetry(
  method: string,
  url: string,
  accessToken: string,
  options?: {
    body?: unknown;
    proxyBinding?: Record<string, unknown> | null;
    timeoutMs?: number;
  },
): MirasimDesktopAPIResponse {
  const token = String(accessToken ?? '').trim();
  let lastResp: MirasimDesktopAPIResponse | null = null;
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= MIRASIM_REWARD_RETRIES; attempt++) {
    try {
      const resp = mirasimDesktopAPIRequest(method, url, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: options?.body,
        proxyBinding: options?.proxyBinding ?? null,
        timeoutMs: options?.timeoutMs,
      });
      lastResp = resp;
      lastErr = null;
      if (resp.status >= 200 && resp.status < 300) {
        return resp;
      }
      if (resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429) {
        return resp;
      }
    } catch (err) {
      lastErr = err;
    }
    if (attempt === MIRASIM_REWARD_RETRIES) {
      break;
    }
    runtimeSleep(MIRASIM_REWARD_BACKOFF_MS);
  }
  if (lastErr) {
    throw lastErr;
  }
  return lastResp ?? { status: 0, headers: {}, body: '' };
}

export class MirasimProtocolClient {
  private handle: string;
  private currentSnapshot: Record<string, unknown>;
  private closed = false;

  constructor(handle: string, initialSnapshot?: Record<string, unknown>) {
    this.handle = handle;
    this.currentSnapshot = initialSnapshot ? JSON.parse(JSON.stringify(initialSnapshot)) : {};
  }

  static openWithSnapshot(
    proxyBinding: Record<string, unknown> | null,
    snapshot: Record<string, unknown>,
  ): MirasimProtocolClient {
    const config: Record<string, unknown> = {};
    if (proxyBinding && Object.keys(proxyBinding).length > 0) {
      config.proxy = proxyBinding;
    }
    const hasSnapshot = snapshot && Object.keys(snapshot).length > 0;
    const opened = am.protocol.open(
      hasSnapshot ? { config, snapshot } : { config },
    ) as { handle?: string; id?: string };
    const handle = String(opened?.handle || opened?.id || '').trim();
    if (!handle) {
      throw new Error('初始化 Mirasim 协议客户端失败: 缺少协议句柄');
    }
    return new MirasimProtocolClient(handle, snapshot);
  }

  setCookies(rawURL: string, cookies: ProtocolCookie[]): void {
    const origin = normalizeOrigin(rawURL);
    if (!this.currentSnapshot.cookies || typeof this.currentSnapshot.cookies !== 'object') {
      this.currentSnapshot.cookies = {};
    }
    const cookiesMap = this.currentSnapshot.cookies as Record<string, ProtocolCookie[]>;
    const existing = Array.isArray(cookiesMap[origin]) ? [...cookiesMap[origin]] : [];
    const parsed = new URL(origin);
    for (const nc of cookies) {
      const normalized: ProtocolCookie = {
        ...nc,
        domain: nc.domain || parsed.hostname,
        path: nc.path || '/',
        session: nc.session ?? true,
      };
      const idx = existing.findIndex((c) => c.name === normalized.name);
      if (idx >= 0) {
        existing[idx] = normalized;
      } else {
        existing.push(normalized);
      }
    }
    cookiesMap[origin] = existing;
    am.protocol.replaceWebSession({ handle: this.handle, snapshot: this.currentSnapshot });
  }

  cookieValue(rawURL: string, name: string): string {
    const snap = am.protocol.snapshot({ handle: this.handle }) as Record<string, unknown>;
    this.currentSnapshot = snap;
    const origin = normalizeOrigin(rawURL);
    const cookiesMap = (this.currentSnapshot.cookies ?? {}) as Record<string, ProtocolCookie[]>;
    const list = Array.isArray(cookiesMap[origin]) ? cookiesMap[origin] : [];
    const hit = list.find((c) => c.name === name);
    return hit ? hit.value : '';
  }

  snapshot(): Record<string, unknown> {
    if (!this.closed) {
      try {
        const snap = am.protocol.snapshot({ handle: this.handle }) as Record<string, unknown>;
        if (snap && typeof snap === 'object') {
          this.currentSnapshot = snap;
        }
      } catch {
        // Keep currentSnapshot
      }
    }
    return this.currentSnapshot;
  }

  close(): void {
    if (this.closed) return;
    this.snapshot();
    this.closed = true;
    try {
      am.protocol.close({ handle: this.handle });
    } catch {
      // Best-effort close
    }
  }

  navigate(rawURL: string): ProtocolResponse {
    return this.api('GET', rawURL, { Accept: 'text/html,application/xhtml+xml,*/*' }, undefined, 'document');
  }

  api(
    method: string,
    rawURL: string,
    headers?: Record<string, string>,
    body?: string,
    kind: 'api' | 'document' = 'api',
  ): ProtocolResponse {
    const params: Record<string, unknown> = {
      handle: this.handle,
      kind,
      method,
      url: rawURL,
    };
    if (headers && Object.keys(headers).length > 0) {
      params.headers = headers;
    }
    if (body && body.length > 0) {
      params.body = body;
    }
    const resp = am.protocol.request(params) as Record<string, unknown>;
    const status = Number(resp?.status ?? resp?.statusCode ?? 0);
    const finalUrl = String(resp?.finalUrl ?? resp?.url ?? rawURL);
    const respHeaders = (resp?.headers ?? {}) as Record<string, string | string[]>;
    let respBody = '';
    if (typeof resp?.bodyBase64 === 'string' && resp.bodyBase64.length > 0) {
      respBody = bytesToUtf8(base64ToBytes(resp.bodyBase64));
    } else if (typeof resp?.body === 'string') {
      respBody = resp.body;
    }
    return {
      url: finalUrl,
      statusCode: status,
      headers: respHeaders,
      body: respBody,
    };
  }
}

export function withNodeProtocolClient<T>(
  initialSnapshotOverride: Record<string, unknown> | undefined,
  fn: (client: MirasimProtocolClient) => T,
): T {
  const snapshot = initialSnapshotOverride ?? getStoredProtocolSnapshot();
  const proxyBinding = getStoredProxy();
  const client = MirasimProtocolClient.openWithSnapshot(proxyBinding, snapshot);
  try {
    return fn(client);
  } finally {
    const latest = client.snapshot();
    setStoredProtocolSnapshot(latest);
    client.close();
  }
}

export function mirasimSiteSessionCookies(
  accessToken: string,
  refreshToken?: string,
): ProtocolCookie[] {
  const parsed = new URL(MIRASIM_SITE_BASE_URL);
  const domain = parsed.hostname;
  const secure = parsed.protocol === 'https:';
  const cookies: ProtocolCookie[] = [
    {
      name: 'msim_at',
      value: accessToken,
      domain,
      hostOnly: true,
      path: '/',
      secure,
      httpOnly: true,
      sameSite: 'lax',
      session: true,
    },
  ];
  const trimmedRefresh = String(refreshToken ?? '').trim();
  if (trimmedRefresh) {
    cookies.push({
      name: 'msim_rt',
      value: trimmedRefresh,
      domain,
      hostOnly: true,
      path: '/',
      secure,
      httpOnly: true,
      sameSite: 'lax',
      session: true,
    });
  }
  return cookies;
}

export interface MirasimMeResult {
  status: number;
  email: string;
}

export function mirasimSiteMe(client: MirasimProtocolClient): MirasimMeResult {
  const resp = client.api('GET', `${MIRASIM_SITE_BASE_URL}/api/auth/me`, {
    Accept: 'application/json',
  });
  let email = '';
  if (resp.statusCode === 200) {
    try {
      const parsed = JSON.parse(String(resp.body ?? '').trim()) as {
        email?: unknown;
        user?: { email?: unknown };
      };
      email = String(parsed?.email ?? parsed?.user?.email ?? '').trim();
    } catch {
      email = '';
    }
  }
  return { status: resp.statusCode, email };
}

export function assertMirasimMeMatches(me: MirasimMeResult, expectedEmail: string): void {
  if (me.status !== 200) {
    throw new Error(`Mirasim 登录态无效: HTTP ${me.status}`);
  }
  const actual = String(me.email ?? '').trim().toLowerCase();
  const expected = String(expectedEmail ?? '').trim().toLowerCase();
  if (!actual || !expected || actual !== expected) {
    throw new Error(
      `Mirasim 登录态邮箱与当前账号不一致: actual=${actual || '<empty>'}, expected=${expected || '<empty>'}`,
    );
  }
}

export function decodeMirasimJSON<T>(status: number, body: string): { status: number; data: T | null } {
  const trimmed = String(body ?? '').trim();
  if (!trimmed) {
    return { status, data: null };
  }
  try {
    const parsed = JSON.parse(trimmed) as T;
    return { status, data: parsed };
  } catch (err) {
    throw new Error(`Mirasim 响应格式无效: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function mirasimSendEmailCode(
  email: string,
  locale = MIRASIM_DEFAULT_LOCALE,
  proxyBinding: Record<string, unknown> | null = null,
): void {
  const normalizedLocale = String(locale ?? '').trim() || MIRASIM_DEFAULT_LOCALE;
  let res: MirasimDesktopAPIResponse;
  try {
    res = mirasimDesktopAPIRequest('POST', `${MIRASIM_AUTH_BASE_URL}/auth/code`, {
      headers: {
        'Accept-Language': normalizedLocale,
      },
      body: {
        email: String(email ?? '').trim(),
        locale: normalizedLocale,
      },
      proxyBinding,
    });
  } catch (err) {
    throw new Error(
      `发送 Mirasim 邮箱验证码失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status < 200 || res.status >= 300) {
    const detail = mirasimParseErrorDetail(res.status, res.body, res.headers);
    throw new Error(formatMirasimHTTPError('发送 Mirasim 邮箱验证码失败', detail));
  }
  const parsed = decodeMirasimJSON<{ sent?: boolean }>(res.status, res.body);
  if (parsed.data && parsed.data.sent === false) {
    throw new Error('发送 Mirasim 邮箱验证码失败: 服务端返回 sent=false');
  }
}

function readPositiveIntField(obj: Record<string, unknown> | null, key: string, fallback: number): number {
  if (!obj) return fallback;
  const val = obj[key];
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.trunc(val);
  }
  return fallback;
}

export function mirasimVerifyEmailCode(
  email: string,
  code: string,
  profile: MirasimDeviceProfile,
  proxyBinding: Record<string, unknown> | null = null,
): MirasimVerifyEmailResult {
  let res: MirasimDesktopAPIResponse;
  try {
    res = mirasimDesktopAPIRequest('POST', `${MIRASIM_AUTH_BASE_URL}/auth/verify`, {
      body: {
        email: String(email ?? '').trim(),
        code: String(code ?? '').trim(),
        device_id: profile.deviceId,
        device_fp: profile.deviceFp,
        hw: profile.hw,
        client: 'desktop',
        device_confirm: true,
      },
      proxyBinding,
    });
  } catch (err) {
    throw new Error(
      `验证 Mirasim 邮箱验证码失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (res.status === 409) {
    const detail = mirasimParseErrorDetail(res.status, res.body, res.headers);
    const confirmObj =
      detail.rawJson && typeof detail.rawJson.confirm === 'object' && detail.rawJson.confirm !== null
        ? (detail.rawJson.confirm as Record<string, unknown>)
        : null;
    const ticket = typeof confirmObj?.ticket === 'string' ? confirmObj.ticket.trim() : '';
    if (detail.code === 'device_confirm_required' && ticket) {
      try {
        res = mirasimDesktopAPIRequest('POST', `${MIRASIM_AUTH_BASE_URL}/auth/device-confirm`, {
          body: { ticket, accept: true },
          proxyBinding,
        });
      } catch (err) {
        throw new Error(
          `确认 Mirasim 设备登录失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  const detail = mirasimParseErrorDetail(res.status, res.body, res.headers);
  if (res.status === 403 && detail.code === 'mfa_required') {
    throw new Error('Mirasim 账号触发二次验证 (mfa_required)');
  }
  if (detail.code === 'device_account_limit') {
    const nested =
      detail.rawJson && typeof detail.rawJson.detail === 'object' && detail.rawJson.detail !== null
        ? (detail.rawJson.detail as Record<string, unknown>)
        : null;
    const limit = readPositiveIntField(detail.rawJson, 'limit', readPositiveIntField(nested, 'limit', 3));
    const windowDays = readPositiveIntField(
      detail.rawJson,
      'window_days',
      readPositiveIntField(nested, 'window_days', 30),
    );
    throw new Error(
      `Mirasim 设备账号数量达到上限 (device_account_limit: limit=${limit}, window_days=${windowDays})`,
    );
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(formatMirasimHTTPError('验证 Mirasim 邮箱验证码失败', detail));
  }

  const parsed = decodeMirasimJSON<{ access_token?: string; refresh_token?: string }>(
    res.status,
    res.body,
  );
  const accessToken = String(parsed.data?.access_token ?? '').trim();
  const refreshToken = String(parsed.data?.refresh_token ?? '').trim();
  if (!accessToken) {
    throw new Error('验证 Mirasim 邮箱验证码失败: 响应缺少 access_token');
  }
  return { accessToken, refreshToken };
}

export function mirasimClientSignin(
  accessToken: string,
  profile: MirasimDeviceProfile,
  proxyBinding: Record<string, unknown> | null = null,
): void {
  const token = String(accessToken ?? '').trim();
  if (!token) {
    throw new Error('上报 Mirasim 客户端登录失败: access token 为空');
  }
  let res: MirasimDesktopAPIResponse;
  try {
    res = mirasimDesktopAPIRequest('POST', `${MIRASIM_AUTH_BASE_URL}/auth/client-signin`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: {
        device_id: profile.deviceId,
        device_fp: profile.deviceFp,
        hw: profile.hw,
        client: 'desktop',
      },
      proxyBinding,
    });
  } catch (err) {
    throw new Error(
      `上报 Mirasim 客户端登录失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status < 200 || res.status >= 300) {
    const detail = mirasimParseErrorDetail(res.status, res.body, res.headers);
    throw new Error(formatMirasimHTTPError('上报 Mirasim 客户端登录失败', detail));
  }
}

export function mirasimInviteCode(raw: string): string {
  const cleaned = String(raw ?? '').trim().replace(/^["' ]+|["' ]+$/g, '');
  if (MIRASIM_PLAIN_INVITE_CODE_PATTERN.test(cleaned)) {
    return cleaned;
  }
  try {
    const parsed = new URL(cleaned);
    const match = MIRASIM_INVITE_PATH_PATTERN.exec(parsed.pathname);
    if (match && match[1]) {
      return match[1];
    }
    const ref = (parsed.searchParams.get('ref') ?? '').trim();
    if (MIRASIM_PLAIN_INVITE_CODE_PATTERN.test(ref)) {
      return ref;
    }
  } catch {
    // Fall through
  }
  throw new Error('Mirasim 邀请码或邀请链接无效');
}

export function mirasimRefreshAccessToken(
  refreshToken: string,
  proxyBinding: Record<string, unknown> | null = null,
): { accessToken: string; refreshToken: string } {
  const trimmed = String(refreshToken ?? '').trim();
  if (!trimmed) {
    throw new Error('Mirasim refresh token 为空');
  }
  let res: MirasimDesktopAPIResponse;
  try {
    res = mirasimDesktopAPIRequest('POST', `${MIRASIM_AUTH_BASE_URL}/auth/refresh`, {
      body: { refresh_token: trimmed },
      proxyBinding,
    });
  } catch (err) {
    throw new Error(
      `刷新 Mirasim access token 失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status < 200 || res.status >= 300) {
    const detail = mirasimParseErrorDetail(res.status, res.body, res.headers);
    throw new Error(formatMirasimHTTPError('刷新 Mirasim access token 失败', detail));
  }
  const parsed = decodeMirasimJSON<{ access_token?: string; refresh_token?: string }>(
    res.status,
    res.body,
  );
  const accessToken = String(parsed.data?.access_token ?? '').trim();
  const rotatedRefresh = String(parsed.data?.refresh_token ?? '').trim();
  if (!accessToken) {
    throw new Error('刷新 Mirasim access token 失败: 响应缺少 access_token');
  }
  return { accessToken, refreshToken: rotatedRefresh || trimmed };
}

export function mirasimReadInviteConfig(
  accessToken: string,
  proxyBinding: Record<string, unknown> | null = null,
): MirasimInviteConfig {
  let res: MirasimDesktopAPIResponse;
  try {
    res = mirasimDesktopAuthorizedWithRetry(
      'GET',
      `${MIRASIM_RELAY_BASE_URL}/api/invite/config`,
      accessToken,
      { proxyBinding },
    );
  } catch (err) {
    throw new Error(
      `读取 Mirasim 邀请配置失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status === 404) {
    return { enabled: false, maxCredits: null };
  }
  if (res.status < 200 || res.status >= 300) {
    const detail = mirasimParseErrorDetail(res.status, res.body, res.headers);
    throw new Error(formatMirasimHTTPError('读取 Mirasim 邀请配置失败', detail));
  }
  const parsed = decodeMirasimJSON<{ enabled?: unknown; maxCredits?: unknown }>(res.status, res.body);
  const enabled = parsed.data?.enabled === true;
  const rawMax = parsed.data?.maxCredits;
  const maxCredits = typeof rawMax === 'number' && Number.isFinite(rawMax) ? rawMax : null;
  return { enabled, maxCredits };
}

export function mirasimReadInviteStatus(
  accessToken: string,
  proxyBinding: Record<string, unknown> | null = null,
): MirasimInviteRewardStatus {
  let res: MirasimDesktopAPIResponse;
  try {
    res = mirasimDesktopAuthorizedWithRetry(
      'GET',
      `${MIRASIM_RELAY_BASE_URL}/api/invite/me`,
      accessToken,
      { proxyBinding },
    );
  } catch (err) {
    throw new Error(
      `读取 Mirasim 邀请状态失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status < 200 || res.status >= 300) {
    const detail = mirasimParseErrorDetail(res.status, res.body, res.headers);
    throw new Error(formatMirasimHTTPError('读取 Mirasim 邀请状态失败', detail));
  }
  const parsed = decodeMirasimJSON<MirasimInviteRewardStatus>(res.status, res.body);
  return parsed.data ?? {};
}

export function mirasimExtractOwnInviteCode(status: MirasimInviteRewardStatus): string {
  const link = typeof status.link === 'string' ? status.link.trim() : '';
  if (link) {
    try {
      const code = mirasimInviteCode(link);
      if (code) return code;
    } catch {
      // Fallback to status.code
    }
  }
  return String(status.code ?? '').trim();
}

export function mirasimHasInviter(status: MirasimInviteRewardStatus): boolean {
  if (status.invitedBy === null || status.invitedBy === undefined) {
    return false;
  }
  if (typeof status.invitedBy === 'object') {
    return true;
  }
  return String(status.invitedBy).trim() !== '';
}

export function mirasimBackfillInvite(
  accessToken: string,
  inviteCode: string,
  proxyBinding: Record<string, unknown> | null = null,
): MirasimBackfillResult {
  const trimmedCode = String(inviteCode ?? '').trim().slice(0, 300);
  let res: MirasimDesktopAPIResponse;
  try {
    res = mirasimDesktopAuthorizedWithRetry(
      'POST',
      `${MIRASIM_RELAY_BASE_URL}/api/invite/backfill`,
      accessToken,
      {
        body: { code: trimmedCode },
        proxyBinding,
      },
    );
  } catch (err) {
    throw new Error(
      `绑定 Mirasim 邀请码失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status < 200 || res.status >= 300) {
    const detail = mirasimParseErrorDetail(res.status, res.body, res.headers);
    throw new Error(formatMirasimHTTPError('绑定 Mirasim 邀请码失败', detail));
  }
  const parsed = decodeMirasimJSON<{
    ok?: unknown;
    error?: unknown;
    same?: unknown;
    inviter?: { alias?: unknown } | null;
  }>(res.status, res.body);
  const data = parsed.data;
  if (data?.ok === true) {
    return { ok: true };
  }
  const errCode = typeof data?.error === 'string' ? data.error.trim() : '';
  if (MIRASIM_BACKFILL_ERROR_CODES.has(errCode as MirasimBackfillErrorCode)) {
    const same = typeof data?.same === 'boolean' ? data.same : undefined;
    const inviterAlias =
      typeof data?.inviter?.alias === 'string' && data.inviter.alias.trim()
        ? data.inviter.alias.trim()
        : undefined;
    return {
      ok: false,
      error: errCode as MirasimBackfillErrorCode,
      ...(same !== undefined ? { same } : {}),
      ...(inviterAlias !== undefined ? { inviterAlias } : {}),
    };
  }
  throw new Error(`绑定 Mirasim 邀请码失败: ${errCode || '未知错误'}`);
}

export function mirasimRandomBYOTurnCount(): number {
  const { data } = am.crypto.randomBytes({ size: 4, encoding: 'hex' });
  const raw = Number.parseInt(data, 16);
  const span = MIRASIM_BYO_TURN_MAX - MIRASIM_BYO_TURN_MIN + 1;
  return MIRASIM_BYO_TURN_MIN + (raw % span);
}

export function mirasimSignalTime(unixMs: number): string {
  return new Date(unixMs).toISOString();
}

function formatLocalDay(unixMs: number, offsetMinutes: number): string {
  const shifted = new Date(unixMs + offsetMinutes * 60_000);
  const yyyy = shifted.getUTCFullYear();
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function mirasimSendRewardSignals(
  accessToken: string,
  deviceHash: string,
  events: MirasimInviteSignalEvent[],
  proxyBinding: Record<string, unknown> | null = null,
): void {
  const trimmedDevice = String(deviceHash ?? '').trim();
  if (!trimmedDevice) {
    throw new Error('Mirasim 新人礼设备标识为空');
  }
  let res: MirasimDesktopAPIResponse;
  try {
    res = mirasimDesktopAuthorizedWithRetry(
      'POST',
      `${MIRASIM_RELAY_BASE_URL}/api/invite/signals`,
      accessToken,
      {
        body: { device: trimmedDevice, events },
        proxyBinding,
      },
    );
  } catch (err) {
    throw new Error(
      `上报 Mirasim 新人礼信号失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status < 200 || res.status >= 300) {
    const detail = mirasimParseErrorDetail(res.status, res.body, res.headers);
    throw new Error(formatMirasimHTTPError('上报 Mirasim 新人礼信号失败', detail));
  }
}

export function mirasimSendOnboardingSignals(
  accessToken: string,
  deviceHash: string,
  nowUnixMs: number,
  proxyBinding: Record<string, unknown> | null = null,
): void {
  const at = mirasimSignalTime(nowUnixMs);
  const events: MirasimInviteSignalEvent[] = [
    { kind: 'agent_installed', agent: MIRASIM_SIGNAL_AGENT, at },
    { kind: 'onboarded', agent: MIRASIM_SIGNAL_AGENT, source: 'own', mode: 'chats', at },
  ];
  mirasimSendRewardSignals(accessToken, deviceHash, events, proxyBinding);
}

export function mirasimSendBYOSignals(
  accessToken: string,
  deviceHash: string,
  nowInfo: { unixMs: number; offsetMinutes?: number },
  turnCount: number,
  proxyBinding: Record<string, unknown> | null = null,
): void {
  if (!Number.isInteger(turnCount) || turnCount < 1 || turnCount > MIRASIM_BYO_TURN_HARD_MAX) {
    throw new Error(`Mirasim BYO turn 数量必须在 1 到 ${MIRASIM_BYO_TURN_HARD_MAX} 之间`);
  }
  const offsetMin =
    typeof nowInfo.offsetMinutes === 'number'
      ? nowInfo.offsetMinutes
      : -new Date(nowInfo.unixMs).getTimezoneOffset();
  const at = mirasimSignalTime(nowInfo.unixMs);
  const events: MirasimInviteSignalEvent[] = [];
  for (let i = 0; i < turnCount; i++) {
    events.push({
      kind: 'byo_turn',
      agent: MIRASIM_SIGNAL_AGENT,
      turn: bytesToHex(randomUUIDV4Bytes()),
      ok: true,
      at,
    });
  }
  events.push({
    kind: 'turns_day',
    day: formatLocalDay(nowInfo.unixMs, offsetMin),
    utcOffsetMin: offsetMin,
    turns: turnCount,
  });
  mirasimSendRewardSignals(accessToken, deviceHash, events, proxyBinding);
}

export function mirasimRewardCredits(status: MirasimInviteRewardStatus): {
  onboard: number;
  byo: number;
} {
  let onboard = 0;
  let byo = 0;
  const applyReward = (reward: MirasimRewardItem | null | undefined, fallbackKind?: string) => {
    if (!reward) return;
    const state = String(reward.state ?? '').trim().toLowerCase();
    if (state !== 'frozen' && state !== 'issued') {
      return;
    }
    const credits = Number(reward.credits ?? 0);
    if (!Number.isFinite(credits) || credits <= 0) {
      return;
    }
    const kind = String(reward.kind ?? fallbackKind ?? '').trim();
    if (kind === 'newcomer_onboard' && credits > onboard) {
      onboard = credits;
    } else if (kind === 'newcomer_byo' && credits > byo) {
      byo = credits;
    }
  };

  for (const reward of status.rewards ?? []) {
    applyReward(reward);
  }
  applyReward(status.newcomer?.onboard?.reward, 'newcomer_onboard');
  applyReward(status.newcomer?.byo?.reward, 'newcomer_byo');

  return { onboard, byo };
}

export function mirasimReadCreditsActivity(
  accessToken: string,
  proxyBinding: Record<string, unknown> | null = null,
): MirasimCreditsActivitySummary | null {
  let res: MirasimDesktopAPIResponse;
  try {
    res = mirasimDesktopAuthorizedWithRetry(
      'GET',
      `${MIRASIM_RELAY_BASE_URL}/v1/credits/activity?limit=50`,
      accessToken,
      { proxyBinding },
    );
  } catch (err) {
    throw new Error(
      `读取 Mirasim 额度流水失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return null;
  }
  if (res.status < 200 || res.status >= 300) {
    const detail = mirasimParseErrorDetail(res.status, res.body, res.headers);
    throw new Error(formatMirasimHTTPError('读取 Mirasim 额度流水失败', detail));
  }
  const parsed = decodeMirasimJSON<{
    balance?: {
      remaining?: unknown;
      lots?: Array<{
        credits?: unknown;
        remaining?: unknown;
        reward?: { kind?: unknown } | null;
      }>;
    };
  }>(res.status, res.body);
  const balance = parsed.data?.balance;
  const rawRemaining = balance?.remaining;
  const remaining =
    typeof rawRemaining === 'number' && Number.isFinite(rawRemaining)
      ? Math.max(0, Math.round(rawRemaining))
      : null;
  let onboardLotCredits = 0;
  let byoLotCredits = 0;
  if (Array.isArray(balance?.lots)) {
    for (const lot of balance.lots) {
      const rewardKind = String(lot?.reward?.kind ?? '').trim();
      const rawCredits = Number(lot?.credits ?? 0);
      if (!Number.isFinite(rawCredits) || rawCredits <= 0) continue;
      const credits = Math.round(rawCredits);
      if (rewardKind === 'newcomer-onboard' || rewardKind === 'newcomer_onboard') {
        if (credits > onboardLotCredits) onboardLotCredits = credits;
      } else if (rewardKind === 'newcomer-byo' || rewardKind === 'newcomer_byo') {
        if (credits > byoLotCredits) byoLotCredits = credits;
      }
    }
  }
  return { remaining, onboardLotCredits, byoLotCredits };
}

export function waitMirasimCredits(): void {
  runtimeLog('info', '等待 5 秒后查询 Mirasim 新人礼额度。');
  runtimeSleep(MIRASIM_CREDITS_WAIT_MS);
}

export function mirasimCreatePermanentAccessToken(
  client: MirasimProtocolClient,
  accessToken: string,
  nowUnixMs: number,
): string {
  const dt = new Date(nowUnixMs);
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const hh = String(dt.getUTCHours()).padStart(2, '0');
  const mi = String(dt.getUTCMinutes()).padStart(2, '0');
  const ss = String(dt.getUTCSeconds()).padStart(2, '0');
  const name = `auto-${mm}${dd}-${hh}${mi}${ss}`;
  const body = JSON.stringify({
    name,
    spaces: ['*'],
    dailyCredits: MIRASIM_TOKEN_DAILY_CREDITS,
    ttlDays: null,
  });
  const rawURL = `${MIRASIM_SITE_BASE_URL}/api/publish/tokens`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Referer: `${MIRASIM_SITE_BASE_URL}/account`,
    Origin: MIRASIM_SITE_BASE_URL,
    Cookie: `msim_at=${String(accessToken ?? '').trim()}`,
  };
  let res: ProtocolResponse;
  try {
    res = client.api('POST', rawURL, headers, body);
  } catch (err) {
    throw new Error(
      `创建 Mirasim 永久访问令牌失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.statusCode !== 200 && res.statusCode !== 201) {
    throw new Error(`创建 Mirasim 永久访问令牌失败: HTTP ${res.statusCode}`);
  }
  let parsed: { data: { token?: string } | null };
  try {
    parsed = decodeMirasimJSON<{ token?: string }>(res.statusCode, res.body);
  } catch (err) {
    throw new Error(
      `创建 Mirasim 永久访问令牌失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const token = String(parsed.data?.token ?? '').trim();
  if (!token) {
    throw new Error('创建 Mirasim 永久访问令牌失败: 响应缺少 token');
  }
  return token;
}

export function mirasimAppSigninParameters(rawURL: string): {
  challenge: string;
  state: string;
  loopback: string;
  client: 'cli' | 'desktop';
} {
  let parsed: URL;
  try {
    parsed = new URL(String(rawURL ?? '').trim());
  } catch {
    throw new Error('Mirasim 授权地址无效');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.host) {
    throw new Error('Mirasim 授权地址无效');
  }
  const challenge = (parsed.searchParams.get('challenge') ?? '').trim();
  const state = (parsed.searchParams.get('state') ?? '').trim();
  const loopback = (parsed.searchParams.get('loopback') ?? '').trim();
  const rawClient = (parsed.searchParams.get('client') ?? '').trim().toLowerCase();
  const client: 'cli' | 'desktop' = rawClient === 'desktop' ? 'desktop' : 'cli';
  if (!challenge || !state || !loopback) {
    throw new Error('Mirasim 授权地址缺少 challenge、state 或 loopback');
  }
  let callback: URL;
  try {
    callback = new URL(loopback);
  } catch {
    throw new Error('Mirasim 授权地址的 loopback 无效');
  }
  if (
    callback.protocol !== 'http:' ||
    callback.hostname !== '127.0.0.1' ||
    !callback.port ||
    !callback.pathname.includes('/callback/')
  ) {
    throw new Error('Mirasim 授权地址的 loopback 无效');
  }
  return { challenge, state, loopback: callback.toString(), client };
}

export function mirasimAppSigninCode(
  client: MirasimProtocolClient,
  challenge: string,
  appClient: 'cli' | 'desktop' = 'cli',
): { code: string; requestId: string } {
  const trimmed = String(challenge ?? '').trim();
  if (!trimmed) {
    throw new Error('Mirasim 授权地址缺少 challenge');
  }
  const normalizedClient: 'cli' | 'desktop' = appClient === 'desktop' ? 'desktop' : 'cli';
  let res: ProtocolResponse;
  try {
    res = client.api(
      'POST',
      `${MIRASIM_SITE_BASE_URL}/api/app-signin/code`,
      { Accept: 'application/json', 'Content-Type': 'application/json' },
      JSON.stringify({ challenge: trimmed, client: normalizedClient }),
    );
  } catch (err) {
    throw new Error(
      `获取 Mirasim 应用授权码失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  let payload: { code?: string; request_id?: string };
  try {
    payload = JSON.parse(res.body) as { code?: string; request_id?: string };
  } catch (err) {
    throw new Error(
      `解析 Mirasim 应用授权码失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const code = String(payload.code ?? '').trim();
  if (res.statusCode !== 200 || !code) {
    throw new Error(`获取 Mirasim 应用授权码失败: HTTP ${res.statusCode}`);
  }
  return { code, requestId: String(payload.request_id ?? '').trim() };
}

export function mirasimAppSigninCallback(loopback: string, code: string, state: string): string {
  let parsed: URL;
  try {
    parsed = new URL(loopback);
  } catch {
    return loopback;
  }
  parsed.searchParams.set('code', code);
  parsed.searchParams.set('state', state);
  return parsed.toString();
}
