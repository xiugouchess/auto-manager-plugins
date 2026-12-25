import {
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  runtimeLog,
  runtimeNow,
  runtimeSleep,
} from '@am/compat';
import {
  getStoredProtocolSnapshot,
  getStoredProxy,
  setStoredProtocolSnapshot,
  strField,
} from './runtime.ts';

export const MIRASIM_AUTH_BASE_URL = 'https://auth.mirasim.ai';
export const MIRASIM_RELAY_BASE_URL = 'https://relay.mirasim.ai';
export const MIRASIM_WEB_BASE_URL = 'https://mirasim.ai';
export const MIRASIM_SITE_BASE_URL = 'https://mirasim.ai';

export const MIRASIM_REWARD_RETRIES = 6;
export const MIRASIM_REWARD_BACKOFF_MS = 2000;
export const MIRASIM_TOKEN_DAILY_CREDITS = 99999;
export const MIRASIM_CREDITS_WAIT_MS = 5000;
export const MIRASIM_BYO_TURN_MIN = 3;
export const MIRASIM_BYO_TURN_MAX = 5;

const MIRASIM_PLAIN_INVITE_CODE_PATTERN = /^[A-Za-z0-9]{4,64}$/;
const MIRASIM_INVITE_PATH_PATTERN = /\/r\/a-([A-Za-z0-9]+)/;

export interface MirasimRewardItem {
  kind?: string;
  state?: string;
  credits?: number;
}

export interface MirasimInviteRewardStatus {
  code?: string;
  friendsTotal?: number;
  invitedBy?: unknown;
  rewards?: MirasimRewardItem[];
  newcomer?: {
    canBackfill?: boolean;
  };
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

  xhrHeaders(
    _rawURL: string,
    referer: string,
    contentType: string,
    accept: string,
  ): Record<string, string> {
    const h: Record<string, string> = {};
    if (accept) h.Accept = accept;
    if (contentType) h['Content-Type'] = contentType;
    if (referer) {
      h.Referer = referer;
      const origin = normalizeOrigin(referer);
      if (origin) h.Origin = origin;
    }
    return h;
  }

  navigate(rawURL: string): ProtocolResponse {
    return this.api('GET', rawURL, { Accept: 'text/html,application/xhtml+xml,*/*' });
  }

  api(
    method: string,
    rawURL: string,
    headers?: Record<string, string>,
    body?: string,
  ): ProtocolResponse {
    const params: Record<string, unknown> = {
      handle: this.handle,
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
  refreshToken: string,
): ProtocolCookie[] {
  const parsed = new URL(MIRASIM_SITE_BASE_URL);
  const domain = parsed.hostname;
  const secure = parsed.protocol === 'https:';
  return [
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
    {
      name: 'msim_rt',
      value: refreshToken,
      domain,
      hostOnly: true,
      path: '/',
      secure,
      httpOnly: true,
      sameSite: 'lax',
      session: true,
    },
  ];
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

export function mirasimProtocolJSON<T>(
  client: MirasimProtocolClient,
  method: string,
  rawURL: string,
  request: unknown,
): { status: number; data: T | null } {
  const body = request !== undefined && request !== null ? JSON.stringify(request) : '';
  const headers = client.xhrHeaders(rawURL, `${MIRASIM_AUTH_BASE_URL}/`, 'application/json', 'application/json');
  const res = client.api(method, rawURL, headers, body);
  if (res.statusCode < 200 || res.statusCode >= 300) {
    return { status: res.statusCode, data: null };
  }
  return decodeMirasimJSON<T>(res.statusCode, res.body);
}

function mirasimProtocolAuthorizedJSON<T>(
  client: MirasimProtocolClient,
  method: string,
  rawURL: string,
  accessToken: string,
  request: unknown,
): { status: number; data: T | null } {
  const body = request !== undefined && request !== null ? JSON.stringify(request) : '';
  const headers = client.xhrHeaders(rawURL, `${MIRASIM_RELAY_BASE_URL}/`, 'application/json', 'application/json');
  headers.Authorization = `Bearer ${String(accessToken ?? '').trim()}`;
  const res = client.api(method, rawURL, headers, body);
  if (res.statusCode < 200 || res.statusCode >= 300) {
    return { status: res.statusCode, data: null };
  }
  return decodeMirasimJSON<T>(res.statusCode, res.body);
}

function mirasimAuthorizedJSONWithRetry<T>(
  client: MirasimProtocolClient,
  method: string,
  rawURL: string,
  accessToken: string,
  request: unknown,
): { status: number; data: T | null } {
  let lastStatus = 0;
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= MIRASIM_REWARD_RETRIES; attempt++) {
    try {
      const res = mirasimProtocolAuthorizedJSON<T>(client, method, rawURL, accessToken, request);
      lastStatus = res.status;
      lastErr = null;
      if (lastStatus >= 200 && lastStatus < 300) {
        return res;
      }
      if (lastStatus >= 400 && lastStatus !== 429) {
        return res;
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
  return { status: lastStatus, data: null };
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
  client: MirasimProtocolClient,
  refreshToken: string,
): { accessToken: string; refreshToken: string } {
  const trimmed = String(refreshToken ?? '').trim();
  if (!trimmed) {
    throw new Error('Mirasim refresh token 为空');
  }
  let res: { status: number; data: { access_token?: string; refresh_token?: string } | null };
  try {
    res = mirasimProtocolJSON<{ access_token?: string; refresh_token?: string }>(
      client,
      'POST',
      `${MIRASIM_AUTH_BASE_URL}/auth/refresh`,
      { refresh_token: trimmed },
    );
  } catch (err) {
    throw new Error(
      `刷新 Mirasim access token 失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const accessToken = String(res.data?.access_token ?? '').trim();
  const rotatedRefresh = String(res.data?.refresh_token ?? '').trim();
  if (res.status !== 200 || !accessToken) {
    throw new Error(`刷新 Mirasim access token 失败: HTTP ${res.status}`);
  }
  return { accessToken, refreshToken: rotatedRefresh };
}

export function mirasimReadInviteStatus(
  client: MirasimProtocolClient,
  accessToken: string,
): MirasimInviteRewardStatus {
  let res: { status: number; data: MirasimInviteRewardStatus | null };
  try {
    res = mirasimAuthorizedJSONWithRetry<MirasimInviteRewardStatus>(
      client,
      'GET',
      `${MIRASIM_RELAY_BASE_URL}/api/invite/me`,
      accessToken,
      null,
    );
  } catch (err) {
    throw new Error(
      `读取 Mirasim 邀请状态失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status !== 200) {
    throw new Error(`读取 Mirasim 邀请状态失败: HTTP ${res.status}`);
  }
  return res.data ?? {};
}

export function mirasimBackfillInvite(
  client: MirasimProtocolClient,
  accessToken: string,
  inviteCode: string,
): void {
  let res: { status: number; data: { ok?: boolean } | null };
  try {
    res = mirasimAuthorizedJSONWithRetry<{ ok?: boolean }>(
      client,
      'POST',
      `${MIRASIM_RELAY_BASE_URL}/api/invite/backfill`,
      accessToken,
      { code: inviteCode },
    );
  } catch (err) {
    throw new Error(
      `绑定 Mirasim 邀请码失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status !== 200 || !res.data?.ok) {
    throw new Error(`绑定 Mirasim 邀请码失败: HTTP ${res.status}`);
  }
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

export function mirasimRewardDeviceHash(): string {
  try {
    const raw = randomUUIDV4Bytes();
    const { digest } = am.crypto.hash({
      algorithm: 'sha256',
      dataBase64: bytesToBase64(raw),
      outputEncoding: 'hex',
    });
    return digest;
  } catch (err) {
    throw new Error(
      `生成 Mirasim 新人礼设备标识失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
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
  client: MirasimProtocolClient,
  accessToken: string,
  device: string,
  events: MirasimInviteSignalEvent[],
): void {
  if (!String(device ?? '').trim()) {
    throw new Error('Mirasim 新人礼设备标识为空');
  }
  let res: { status: number; data: { accepted?: number; skipped?: number } | null };
  try {
    res = mirasimAuthorizedJSONWithRetry<{ accepted?: number; skipped?: number }>(
      client,
      'POST',
      `${MIRASIM_RELAY_BASE_URL}/api/invite/signals`,
      accessToken,
      { device, events },
    );
  } catch (err) {
    throw new Error(
      `上报 Mirasim 新人礼信号失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status !== 200) {
    throw new Error(`上报 Mirasim 新人礼信号失败: HTTP ${res.status}`);
  }
}

export function mirasimSendOnboardingSignals(
  client: MirasimProtocolClient,
  accessToken: string,
  device: string,
  nowUnixMs: number,
): void {
  const at = mirasimSignalTime(nowUnixMs);
  const events: MirasimInviteSignalEvent[] = [
    { kind: 'agent_installed', agent: 'claude-code', at },
    { kind: 'onboarded', agent: 'claude-code', source: 'own', mode: 'chats', at },
  ];
  mirasimSendRewardSignals(client, accessToken, device, events);
}

export function mirasimSendBYOSignals(
  client: MirasimProtocolClient,
  accessToken: string,
  device: string,
  nowInfo: { unixMs: number; offsetMinutes?: number },
  turnCount: number,
): void {
  if (turnCount < MIRASIM_BYO_TURN_MIN || turnCount > MIRASIM_BYO_TURN_MAX) {
    throw new Error(
      `Mirasim BYO turn 数量必须在 ${MIRASIM_BYO_TURN_MIN} 到 ${MIRASIM_BYO_TURN_MAX} 之间`,
    );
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
      agent: 'claude-code',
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
  mirasimSendRewardSignals(client, accessToken, device, events);
}

export function mirasimRewardCredits(status: MirasimInviteRewardStatus): {
  onboard: number;
  byo: number;
} {
  let onboard = 0;
  let byo = 0;
  for (const reward of status.rewards ?? []) {
    const state = String(reward.state ?? '').trim().toLowerCase();
    if (state !== 'frozen' && state !== 'issued') {
      continue;
    }
    const credits = Number(reward.credits ?? 0);
    const kind = String(reward.kind ?? '').trim();
    if (kind === 'newcomer_onboard' && credits > onboard) {
      onboard = credits;
    } else if (kind === 'newcomer_byo' && credits > byo) {
      byo = credits;
    }
  }
  return { onboard, byo };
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
  const rawURL = `${MIRASIM_WEB_BASE_URL}/api/publish/tokens`;
  const headers = client.xhrHeaders(
    rawURL,
    `${MIRASIM_WEB_BASE_URL}/account`,
    'application/json',
    'application/json',
  );
  headers.Cookie = `msim_at=${String(accessToken ?? '').trim()}`;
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
  return { challenge, state, loopback: callback.toString() };
}

export function mirasimAppSigninCode(
  client: MirasimProtocolClient,
  challenge: string,
): { code: string; requestId: string } {
  const trimmed = String(challenge ?? '').trim();
  if (!trimmed) {
    throw new Error('Mirasim 授权地址缺少 challenge');
  }
  let res: ProtocolResponse;
  try {
    res = client.api(
      'POST',
      `${MIRASIM_SITE_BASE_URL}/api/app-signin/code`,
      { Accept: 'application/json', 'Content-Type': 'application/json' },
      JSON.stringify({ challenge: trimmed, client: 'cli' }),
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
