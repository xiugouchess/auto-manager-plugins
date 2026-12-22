import {
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  getHeader,
  getHeaderValues,
  runtimeStateGet,
  runtimeStateSet,
  utf8ToBytes,
} from '@am/compat';
import { DEFAULT_BROWSER_RUNTIME_PROFILE, randomUUID } from './identity.ts';

export interface ProtocolCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  maxAge?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
}

export interface ProtocolSnapshot {
  currentUrl?: string;
  cookies?: unknown;
  identity?: unknown;
  environment?: unknown;
  runtime?: unknown;
  [key: string]: unknown;
}

export type ProtocolRole = 'auth' | 'chatgpt' | 'paypal' | string;

export interface OpenAIProtocolRuntimeProfile {
  browserMajorVersion?: string;
  browserFullVersion?: string;
  tlsClientProfile?: string;
  randomTlsExtensionOrder?: boolean;
  userAgent: string;
  navigatorPlatform: string;
  architecture?: string;
  bitness?: string;
  platformVersion?: string;
}

export interface OpenAIProtocolEnvironment {
  locale: string;
  acceptLanguage: string;
  timezone: string;
}

export interface OpenAIProtocolIdentity {
  deviceId: string;
  hardwareConcurrency: number;
  screen: {
    width: number;
    height: number;
    colorDepth?: number;
    pixelDepth?: number;
  };
}

export interface OpenAIProtocolOpenOptions {
  role?: ProtocolRole;
  stateKey?: string;
  proxy?: unknown;
  persistToState?: boolean;
  runtime?: Partial<OpenAIProtocolRuntimeProfile>;
  identity?: Partial<OpenAIProtocolIdentity>;
  environment?: Partial<OpenAIProtocolEnvironment>;
  snapshot?: ProtocolSnapshot;
}

export interface OpenAIProtocolTraceStep {
  method?: string;
  url?: string;
  statusCode?: number;
  location?: string;
}

interface PersistedProtocolState {
  snapshot?: ProtocolSnapshot;
  currentUrl?: string;
  lastDocumentHtml?: string;
  lastDocumentReferrer?: string;
  lastTrace?: OpenAIProtocolTraceStep[];
  identity?: OpenAIProtocolIdentity;
  environment?: OpenAIProtocolEnvironment;
  runtime?: OpenAIProtocolRuntimeProfile;
}

export class OpenAIProtocolResponse {
  readonly statusCode: number;
  readonly headers: Record<string, string[]>;
  readonly bodyBase64: string;
  readonly bodyBytes: Uint8Array;
  readonly finalUrl: string;
  readonly trace: OpenAIProtocolTraceStep[];
  readonly cookies: ProtocolCookie[];

  constructor(raw: {
    status?: number;
    headers?: Record<string, string[]>;
    bodyBase64?: string;
    body?: string;
    finalUrl?: string;
    trace?: OpenAIProtocolTraceStep[];
    cookies?: ProtocolCookie[];
  }) {
    this.statusCode = typeof raw.status === 'number' ? raw.status : 0;
    this.headers = normalizeHeadersRecord(raw.headers);
    if (typeof raw.bodyBase64 === 'string' && raw.bodyBase64.length > 0) {
      this.bodyBase64 = raw.bodyBase64;
      this.bodyBytes = base64ToBytes(raw.bodyBase64);
    } else if (typeof raw.body === 'string' && raw.body.length > 0) {
      this.bodyBytes = utf8ToBytes(raw.body);
      this.bodyBase64 = bytesToBase64(this.bodyBytes);
    } else {
      this.bodyBase64 = '';
      this.bodyBytes = new Uint8Array(0);
    }
    this.finalUrl = String(raw.finalUrl ?? '').trim();
    this.trace = Array.isArray(raw.trace) ? raw.trace : [];
    this.cookies = Array.isArray(raw.cookies) ? raw.cookies : [];
  }

  text(): string {
    return bytesToUtf8(this.bodyBytes);
  }

  json<T = unknown>(): T {
    return JSON.parse(this.text()) as T;
  }

  jsonObject(): Record<string, unknown> {
    const parsed = this.json<unknown>();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('响应 JSON 不是对象');
    }
    return parsed as Record<string, unknown>;
  }

  header(name: string): string {
    return getHeader(this.headers, name).trim();
  }

  headerValues(name: string): string[] {
    return getHeaderValues(this.headers, name);
  }

  preview(limit = 240): string {
    const cleaned = this.text().replace(/\s+/g, ' ').trim();
    if (cleaned.length <= limit) return cleaned;
    return `${cleaned.slice(0, limit)}...`;
  }

  requireOk(operation: string): void {
    if (this.statusCode >= 200 && this.statusCode < 300) {
      return;
    }
    const op = String(operation ?? '').trim() || '协议请求';
    const preview = this.preview(200);
    const suffix = preview ? `: ${preview}` : '';
    throw new Error(`${op}失败 (${this.statusCode})${suffix}`);
  }
}

function normalizeHeadersRecord(headers?: Record<string, string[] | string>): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  if (!headers) return result;
  for (const [key, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      result[key] = value.map((v) => String(v));
    } else if (value !== undefined && value !== null) {
      result[key] = [String(value)];
    }
  }
  return result;
}

export function protocolOrigin(rawUrl: string): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (!parsed.protocol || !parsed.host) return '';
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }
}

export function primaryAcceptLanguage(acceptLanguage: string): string {
  const raw = String(acceptLanguage ?? '').trim();
  if (!raw) return 'en-US';
  const first = raw.split(',')[0] ?? '';
  const semi = first.indexOf(';');
  return (semi >= 0 ? first.slice(0, semi) : first).trim() || 'en-US';
}

export function parseLanguagesList(acceptLanguage: string, fallbackLocale = 'en-US'): string[] {
  const raw = String(acceptLanguage ?? '').trim();
  if (!raw) return [fallbackLocale || 'en-US', 'en'];
  const items: string[] = [];
  for (const part of raw.split(',')) {
    const code = part.split(';')[0]?.trim();
    if (code && !items.includes(code)) {
      items.push(code);
    }
  }
  return items.length > 0 ? items : [fallbackLocale || 'en-US', 'en'];
}

export function normalizeProtocolStateKey(role: ProtocolRole): string {
  const cleaned = String(role ?? 'default').trim().toLowerCase() || 'default';
  return `openai.protocol.${cleaned}`;
}

export function formatTraceSuffix(trace: OpenAIProtocolTraceStep[]): string {
  if (!trace || trace.length === 0) return '';
  const parts = trace
    .map((step) => {
      const code = step.statusCode ?? 0;
      const loc = step.location || step.url || '';
      return loc ? `${code} ${loc}` : String(code);
    })
    .filter(Boolean);
  return parts.length > 0 ? ` [${parts.join(' -> ')}]` : '';
}

export class OpenAIProtocolClient {
  private readonly role: ProtocolRole;
  private readonly stateKey: string;
  private readonly persistEnabled: boolean;
  private proxyConfig: unknown;
  private runtimeProfile: OpenAIProtocolRuntimeProfile;
  private environmentProfile: OpenAIProtocolEnvironment;
  private identityProfile: OpenAIProtocolIdentity;
  private handle: string | null = null;
  private currentUrlValue = '';
  private lastDocumentHtmlValue = '';
  private lastDocumentReferrerValue = '';
  private lastTraceValue: OpenAIProtocolTraceStep[] = [];
  private cachedSnapshot: ProtocolSnapshot | null = null;

  constructor(options: OpenAIProtocolOpenOptions = {}) {
    this.role = options.role ?? 'default';
    this.stateKey = options.stateKey ?? normalizeProtocolStateKey(this.role);
    this.persistEnabled = options.persistToState !== false;
    this.proxyConfig = options.proxy;
    this.runtimeProfile = {
      ...DEFAULT_BROWSER_RUNTIME_PROFILE,
      ...(options.runtime ?? {}),
    };
    this.environmentProfile = {
      locale: 'en-US',
      acceptLanguage: 'en-US,en;q=0.9',
      timezone: 'America/Los_Angeles',
      ...(options.environment ?? {}),
    };
    this.identityProfile = {
      deviceId: randomUUID(),
      hardwareConcurrency: 8,
      screen: { width: 1920, height: 1080, colorDepth: 24, pixelDepth: 24 },
      ...(options.identity ?? {}),
    };
    if (options.snapshot) {
      this.applySnapshotMetadata(options.snapshot);
      this.cachedSnapshot = options.snapshot;
    } else if (this.persistEnabled) {
      this.loadPersistedState();
    }
  }

  private loadPersistedState(): void {
    const res = runtimeStateGet(this.stateKey);
    if (!res.exists || !res.value) return;
    let raw: PersistedProtocolState;
    try {
      raw = JSON.parse(res.value) as PersistedProtocolState;
    } catch {
      return;
    }
    if (!raw || typeof raw !== 'object') return;
    if (raw.runtime) {
      this.runtimeProfile = { ...this.runtimeProfile, ...raw.runtime };
    }
    if (raw.environment) {
      this.environmentProfile = { ...this.environmentProfile, ...raw.environment };
    }
    if (raw.identity) {
      this.identityProfile = { ...this.identityProfile, ...raw.identity };
    }
    if (raw.snapshot) {
      this.cachedSnapshot = raw.snapshot;
      this.applySnapshotMetadata(raw.snapshot);
    }
    if (typeof raw.currentUrl === 'string' && raw.currentUrl) {
      this.currentUrlValue = raw.currentUrl;
    }
    if (typeof raw.lastDocumentHtml === 'string') {
      this.lastDocumentHtmlValue = raw.lastDocumentHtml;
    }
    if (typeof raw.lastDocumentReferrer === 'string') {
      this.lastDocumentReferrerValue = raw.lastDocumentReferrer;
    }
    if (Array.isArray(raw.lastTrace)) {
      this.lastTraceValue = raw.lastTrace;
    }
  }

  private applySnapshotMetadata(snapshot: ProtocolSnapshot): void {
    if (typeof snapshot.currentUrl === 'string' && snapshot.currentUrl) {
      this.currentUrlValue = snapshot.currentUrl;
    }
    if (snapshot.identity && typeof snapshot.identity === 'object') {
      const id = snapshot.identity as Record<string, unknown>;
      const hardware = (id.hardware && typeof id.hardware === 'object' ? id.hardware : {}) as Record<string, unknown>;
      const screen = (hardware.screen && typeof hardware.screen === 'object' ? hardware.screen : id.screen) as
        | Record<string, unknown>
        | undefined;
      if (typeof id.deviceId === 'string' && id.deviceId.trim()) {
        this.identityProfile.deviceId = id.deviceId.trim();
      }
      if (typeof hardware.concurrency === 'number' && hardware.concurrency > 0) {
        this.identityProfile.hardwareConcurrency = hardware.concurrency;
      } else if (typeof id.hardwareConcurrency === 'number' && id.hardwareConcurrency > 0) {
        this.identityProfile.hardwareConcurrency = id.hardwareConcurrency;
      }
      if (screen && typeof screen === 'object') {
        const w = Number(screen.width ?? this.identityProfile.screen.width);
        const h = Number(screen.height ?? this.identityProfile.screen.height);
        if (w > 0 && h > 0) {
          this.identityProfile.screen = { width: w, height: h, colorDepth: 24, pixelDepth: 24 };
        }
      }
    }
    if (snapshot.environment && typeof snapshot.environment === 'object') {
      const env = snapshot.environment as Record<string, unknown>;
      if (typeof env.locale === 'string' && env.locale.trim()) {
        this.environmentProfile.locale = env.locale.trim();
      }
      if (typeof env.acceptLanguage === 'string' && env.acceptLanguage.trim()) {
        this.environmentProfile.acceptLanguage = env.acceptLanguage.trim();
      }
      if (typeof env.timezone === 'string' && env.timezone.trim()) {
        this.environmentProfile.timezone = env.timezone.trim();
      }
    }
  }

  setProxy(proxy: unknown): void {
    this.proxyConfig = proxy;
    if (this.handle) {
      // Host binds proxy at open(); force reopen with latest snapshot on next request.
      this.syncAndClose();
    }
  }

  ensureOpen(): string {
    if (this.handle) {
      return this.handle;
    }
    const opened = am.protocol.open({
      config: {
        ...(this.proxyConfig ? { proxy: this.proxyConfig } : {}),
        runtime: this.runtimeProfile,
        identity: {
          deviceId: this.identityProfile.deviceId,
          hardware: {
            concurrency: this.identityProfile.hardwareConcurrency,
            screen: this.identityProfile.screen,
          },
        },
        environment: this.environmentProfile,
      },
    }) as { handle?: string | null };
    const handle = String(opened?.handle ?? '').trim();
    if (!handle) {
      throw new Error('am.protocol.open 未返回有效 handle');
    }
    this.handle = handle;
    if (this.cachedSnapshot) {
      try {
        am.protocol.replaceWebSession({
          handle,
          snapshot: this.cachedSnapshot,
        });
      } catch {
        // Ignore if cached snapshot cannot be restored on fresh handle
      }
    }
    return handle;
  }

  persistState(): void {
    if (!this.persistEnabled) return;
    let snap = this.cachedSnapshot;
    if (this.handle) {
      snap = am.protocol.snapshot({ handle: this.handle }) as ProtocolSnapshot;
      this.cachedSnapshot = snap;
      this.applySnapshotMetadata(snap);
    }
    const state: PersistedProtocolState = {
      ...(snap ? { snapshot: snap } : {}),
      currentUrl: this.currentUrlValue,
      lastDocumentHtml: this.lastDocumentHtmlValue,
      lastDocumentReferrer: this.lastDocumentReferrerValue,
      lastTrace: this.lastTraceValue,
      identity: this.identityProfile,
      environment: this.environmentProfile,
      runtime: this.runtimeProfile,
    };
    runtimeStateSet(this.stateKey, JSON.stringify(state));
  }

  syncAndClose(): void {
    this.persistState();
    if (this.handle) {
      try {
        am.protocol.close({ handle: this.handle });
      } finally {
        this.handle = null;
      }
    }
  }

  snapshot(): ProtocolSnapshot {
    if (this.handle) {
      const snap = am.protocol.snapshot({ handle: this.handle }) as ProtocolSnapshot;
      this.cachedSnapshot = snap;
      this.applySnapshotMetadata(snap);
      return snap;
    }
    if (this.cachedSnapshot) {
      return this.cachedSnapshot;
    }
    const h = this.ensureOpen();
    const snap = am.protocol.snapshot({ handle: h }) as ProtocolSnapshot;
    this.cachedSnapshot = snap;
    return snap;
  }

  replaceWebSession(snapshot: ProtocolSnapshot): void {
    this.cachedSnapshot = snapshot;
    this.applySnapshotMetadata(snapshot);
    const h = this.ensureOpen();
    am.protocol.replaceWebSession({ handle: h, snapshot });
    this.persistState();
  }

  runtime(): OpenAIProtocolRuntimeProfile {
    return this.runtimeProfile;
  }

  identity(): OpenAIProtocolIdentity {
    return this.identityProfile;
  }

  environment(): OpenAIProtocolEnvironment & { languages: string[] } {
    return {
      ...this.environmentProfile,
      languages: parseLanguagesList(this.environmentProfile.acceptLanguage, this.environmentProfile.locale),
    };
  }

  deviceId(): string {
    if (!this.identityProfile.deviceId || !this.identityProfile.deviceId.trim()) {
      this.identityProfile.deviceId = randomUUID();
    }
    return this.identityProfile.deviceId.trim();
  }

  languageHeader(): string {
    return this.environmentProfile.acceptLanguage || 'en-US,en;q=0.9';
  }

  currentUrl(): string {
    return this.currentUrlValue;
  }

  setCurrentUrl(url: string): void {
    this.currentUrlValue = String(url ?? '').trim();
  }

  lastDocumentHtml(): string {
    return this.lastDocumentHtmlValue;
  }

  lastDocumentReferrer(): string {
    return this.lastDocumentReferrerValue;
  }

  setLastDocument(html: string, referrer = '', currentUrl = ''): void {
    this.lastDocumentHtmlValue = String(html ?? '');
    if (referrer) {
      this.lastDocumentReferrerValue = referrer;
    }
    if (currentUrl) {
      this.currentUrlValue = currentUrl;
    }
  }

  lastTrace(): OpenAIProtocolTraceStep[] {
    return this.lastTraceValue;
  }

  effectiveTLDPlusOne(rawUrlOrHost: string): string {
    const trimmed = String(rawUrlOrHost ?? '').trim();
    if (!trimmed) return '';
    try {
      const res = am.domain.effectiveTLDPlusOne(
        trimmed.includes('://') ? { url: trimmed } : { host: trimmed },
      );
      return String(res.effectiveTLDPlusOne ?? '').trim();
    } catch {
      return '';
    }
  }

  cookiesForUrl(rawUrl: string): ProtocolCookie[] {
    const snap = this.snapshot();
    const byOrigin = (snap.cookies ?? {}) as Record<string, ProtocolCookie[]>;
    const origin = protocolOrigin(rawUrl);
    if (!origin) return [];
    let targetHost = '';
    try {
      targetHost = new URL(rawUrl).hostname.toLowerCase();
    } catch {
      targetHost = '';
    }
    const result: ProtocolCookie[] = [];
    const seen = new Set<string>();
    const addList = (list: ProtocolCookie[] | undefined) => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (!item || !item.name) continue;
        const key = `${item.name}\u0000${item.domain ?? ''}\u0000${item.path ?? '/'}`;
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(item);
      }
    };
    addList(byOrigin[origin]);
    if (targetHost) {
      for (const [keyOrigin, list] of Object.entries(byOrigin)) {
        if (keyOrigin === origin) continue;
        try {
          const host = new URL(keyOrigin).hostname.toLowerCase();
          if (host === targetHost || targetHost.endsWith(`.${host}`) || host.endsWith(`.${targetHost}`)) {
            addList(list);
          }
        } catch {
          // Ignore malformed key
        }
      }
    }
    return result;
  }

  cookieValue(rawUrl: string, name: string): string {
    const target = String(name ?? '').trim();
    if (!target) return '';
    const list = this.cookiesForUrl(rawUrl);
    for (const item of list) {
      if (item.name === target && String(item.value ?? '').trim()) {
        return String(item.value).trim();
      }
    }
    return '';
  }

  cookieHeader(rawUrl: string): string {
    const list = this.cookiesForUrl(rawUrl);
    const pairs: string[] = [];
    for (const item of list) {
      if (item.name) {
        pairs.push(`${item.name}=${item.value ?? ''}`);
      }
    }
    return pairs.join('; ');
  }

  setCookies(rawUrl: string, cookies: Array<Partial<ProtocolCookie> & { name: string; value: string }>): void {
    const origin = protocolOrigin(rawUrl);
    if (!origin || cookies.length === 0) return;
    const snap = this.snapshot();
    const map = { ...(snap.cookies ?? {}) } as Record<string, ProtocolCookie[]>;
    const existing = Array.isArray(map[origin]) ? [...map[origin]] : [];
    for (const cookie of cookies) {
      const idx = existing.findIndex((c) => c.name === cookie.name && (cookie.path ? c.path === cookie.path : true));
      const fullCookie: ProtocolCookie = {
        name: cookie.name,
        value: cookie.value,
        path: cookie.path ?? '/',
        ...(cookie.domain ? { domain: cookie.domain } : {}),
        ...(typeof cookie.expires === 'number' ? { expires: cookie.expires } : {}),
        ...(typeof cookie.httpOnly === 'boolean' ? { httpOnly: cookie.httpOnly } : {}),
        ...(typeof cookie.secure === 'boolean' ? { secure: cookie.secure } : {}),
        ...(cookie.sameSite ? { sameSite: cookie.sameSite } : {}),
      };
      if (idx >= 0) {
        existing[idx] = fullCookie;
      } else {
        existing.push(fullCookie);
      }
    }
    map[origin] = existing;
    const nextSnap: ProtocolSnapshot = { ...snap, cookies: map };
    this.replaceWebSession(nextSnap);
  }

  browserHeaders(referer: string, contentType: string, accept: string): Record<string, string> {
    const headers: Record<string, string> = {
      'User-Agent': this.runtimeProfile.userAgent,
      'Accept-Language': this.environmentProfile.acceptLanguage || 'en-US,en;q=0.9',
      Accept: accept || 'application/json, text/plain, */*',
    };
    if (referer) {
      headers.Referer = referer;
      const origin = protocolOrigin(referer);
      if (origin) {
        headers.Origin = origin;
      }
    }
    if (contentType) {
      headers['Content-Type'] = contentType;
    }
    return headers;
  }

  navigationHeaders(targetUrl: string, referer = ''): Record<string, string> {
    const headers: Record<string, string> = {
      'User-Agent': this.runtimeProfile.userAgent,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': this.environmentProfile.acceptLanguage || 'en-US,en;q=0.9',
      'Upgrade-Insecure-Requests': '1',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-User': '?1',
    };
    if (referer) {
      headers.Referer = referer;
      headers['Sec-Fetch-Site'] =
        protocolOrigin(referer) === protocolOrigin(targetUrl) ? 'same-origin' : 'cross-site';
    } else {
      headers['Sec-Fetch-Site'] = 'none';
    }
    return headers;
  }

  formHeaders(targetUrl: string, referer = '', origin = ''): Record<string, string> {
    const headers = this.navigationHeaders(targetUrl, referer);
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const resolvedOrigin = origin || protocolOrigin(referer) || protocolOrigin(targetUrl);
    if (resolvedOrigin) {
      headers.Origin = resolvedOrigin;
    }
    return headers;
  }

  xhrHeaders(targetUrl: string, referer = '', contentType = '', accept = ''): Record<string, string> {
    const headers: Record<string, string> = {
      'User-Agent': this.runtimeProfile.userAgent,
      Accept: accept || 'application/json, text/plain, */*',
      'Accept-Language': this.environmentProfile.acceptLanguage || 'en-US,en;q=0.9',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site':
        referer && protocolOrigin(referer) === protocolOrigin(targetUrl) ? 'same-origin' : 'same-site',
    };
    if (referer) {
      headers.Referer = referer;
    }
    const origin = protocolOrigin(referer) || protocolOrigin(targetUrl);
    if (origin) {
      headers.Origin = origin;
    }
    if (contentType) {
      headers['Content-Type'] = contentType;
    }
    return headers;
  }

  apiHeaders(targetUrl: string, referer = '', contentType = '', accept = ''): Record<string, string> {
    return this.xhrHeaders(targetUrl, referer, contentType, accept);
  }

  scriptHeaders(targetUrl: string, referer = ''): Record<string, string> {
    const headers: Record<string, string> = {
      'User-Agent': this.runtimeProfile.userAgent,
      Accept: '*/*',
      'Accept-Language': this.environmentProfile.acceptLanguage || 'en-US,en;q=0.9',
      'Sec-Fetch-Dest': 'script',
      'Sec-Fetch-Mode': 'no-cors',
      'Sec-Fetch-Site':
        referer && protocolOrigin(referer) === protocolOrigin(targetUrl) ? 'same-origin' : 'cross-site',
    };
    if (referer) {
      headers.Referer = referer;
    }
    return headers;
  }

  frameHeaders(targetUrl: string, referer = ''): Record<string, string> {
    const headers = this.navigationHeaders(targetUrl, referer);
    headers['Sec-Fetch-Dest'] = 'iframe';
    delete headers['Sec-Fetch-User'];
    return headers;
  }

  request(req: {
    kind: 'document' | 'xhr' | 'api' | 'script' | 'frame';
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: string | Uint8Array | null;
    followRedirects?: boolean;
  }): OpenAIProtocolResponse {
    const h = this.ensureOpen();
    let bodyBase64: string | undefined;
    if (req.body instanceof Uint8Array) {
      bodyBase64 = bytesToBase64(req.body);
    } else if (typeof req.body === 'string' && req.body.length > 0) {
      bodyBase64 = bytesToBase64(utf8ToBytes(req.body));
    }
    const raw = am.protocol.request({
      handle: h,
      kind: req.kind,
      method: req.method,
      url: req.url,
      ...(req.headers ? { headers: req.headers } : {}),
      ...(bodyBase64 ? { bodyBase64 } : {}),
      ...(typeof req.followRedirects === 'boolean' ? { followRedirects: req.followRedirects } : {}),
    }) as {
      status?: number;
      headers?: Record<string, string[]>;
      bodyBase64?: string;
      body?: string;
      finalUrl?: string;
      trace?: OpenAIProtocolTraceStep[];
      cookies?: ProtocolCookie[];
    };
    const resp = new OpenAIProtocolResponse(raw);
    const effectiveUrl = resp.finalUrl || req.url;
    if (req.kind === 'document') {
      const prevUrl = this.currentUrlValue;
      this.currentUrlValue = effectiveUrl;
      this.lastDocumentHtmlValue = resp.text();
      if (prevUrl) {
        this.lastDocumentReferrerValue = prevUrl;
      }
    }
    this.lastTraceValue = resp.trace;
    return resp;
  }

  document(url: string, headers?: Record<string, string>, referer?: string): OpenAIProtocolResponse {
    return this.request({
      kind: 'document',
      method: 'GET',
      url,
      headers: headers ?? this.navigationHeaders(url, referer ?? this.currentUrlValue),
    });
  }

  postForm(
    url: string,
    form: Record<string, string> | URLSearchParams,
    referer?: string,
    extraHeaders?: Record<string, string>,
  ): OpenAIProtocolResponse {
    const params = form instanceof URLSearchParams ? form : new URLSearchParams(form);
    const headers = {
      ...this.formHeaders(url, referer ?? this.currentUrlValue),
      ...(extraHeaders ?? {}),
    };
    return this.request({
      kind: 'document',
      method: 'POST',
      url,
      headers,
      body: params.toString(),
    });
  }

  xhr(
    method: string,
    url: string,
    headers?: Record<string, string>,
    body?: string | Uint8Array | null,
  ): OpenAIProtocolResponse {
    return this.request({
      kind: 'xhr',
      method,
      url,
      headers: headers ?? this.xhrHeaders(url, this.currentUrlValue),
      body,
    });
  }

  api(
    method: string,
    url: string,
    headers?: Record<string, string>,
    body?: string | Uint8Array | null,
  ): OpenAIProtocolResponse {
    return this.request({
      kind: 'api',
      method,
      url,
      headers: headers ?? this.apiHeaders(url, this.currentUrlValue),
      body,
    });
  }

  script(url: string, referer?: string, headers?: Record<string, string>): OpenAIProtocolResponse {
    return this.request({
      kind: 'script',
      method: 'GET',
      url,
      headers: headers ?? this.scriptHeaders(url, referer ?? this.currentUrlValue),
    });
  }

  frame(url: string, referer?: string, headers?: Record<string, string>): OpenAIProtocolResponse {
    return this.request({
      kind: 'frame',
      method: 'GET',
      url,
      headers: headers ?? this.frameHeaders(url, referer ?? this.currentUrlValue),
    });
  }
}
