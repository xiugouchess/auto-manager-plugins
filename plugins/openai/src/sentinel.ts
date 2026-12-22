import { base64ToBytes, base64UrlEncode, bytesToBase64, utf8ToBytes } from '@am/compat';
import { randomUUID } from './identity.ts';
import { sentinelDocumentContextFromHtml } from './nodes/protocol_html.ts';
import {
  OpenAIProtocolClient,
  OpenAIProtocolResponse,
  primaryAcceptLanguage,
  protocolOrigin,
} from './protocol_client.ts';

export const CHATGPT_BASE_URL = 'https://chatgpt.com';
export const SENTINEL_REQ_PATH = '/backend-api/sentinel/req';
export const SENTINEL_CHAT_REQUIREMENTS_PATH = '/backend-api/sentinel/chat-requirements';
export const SENTINEL_CHAT_REQUIREMENTS_PREPARE_PATH = '/backend-api/sentinel/chat-requirements/prepare';
export const SENTINEL_CHAT_REQUIREMENTS_FINALIZE_PATH = '/backend-api/sentinel/chat-requirements/finalize';
export const SENTINEL_PING_PATH = '/backend-api/sentinel/ping';
export const SENTINEL_FRAME_PATH = '/backend-api/sentinel/frame.html';
export const SENTINEL_SDK_PATH = '/backend-api/sentinel/sdk.js';
export const SENTINEL_DEVICE_COOKIE_NAME = 'oai-did';
export const SENTINEL_INTEGRITY_COOKIE_NAME = 'oai-is';
export const SENTINEL_INTEGRITY_COOKIE_MAX_AGE = 31536000;
export const SENTINEL_PROOF_MAX_ATTEMPTS = 500_000;
export const SENTINEL_PROOF_PREFIX = 'gAAAAAB';
export const SENTINEL_PROOF_ERROR_PREFIX = 'gAAAAABwQ8Lk5FbGGa';
export const SENTINEL_TELEMETRY_DEFAULT = 'eyJ0bCI6eyJlIjoiMCJ9fQ==';

const SENTINEL_SDK_URL_PATTERN = /https:\/\/[^\s"'`]+sentinel[^\s"'`]*\.js/i;
const INTEGRITY_STATE_PATTERN = /^v1\.[a-z0-9_-]+\.[a-z0-9_-]+(?:\.[a-z0-9_-]+)?$/i;
const INTEGRITY_NONCE_PATTERN = /^[a-z0-9_-]+$/i;
const INTEGRITY_ACK_PATTERN = /^(?:v1\.)?([0-9a-f]+)$/i;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLIENT_VERSION_PATTERN = /\bprod-[a-f0-9]{12,64}\b/i;
const CLIENT_VERSION_BARE_PATTERN = /^[a-f0-9]{12,64}$/i;
const CLIENT_DATA_BUILD_PATTERN = /\bdata-build=["'](prod-[^"']+|[^"']+)["']/i;
const CLIENT_DATA_SEQ_PATTERN = /\bdata-seq=["']([0-9]+)["']/i;
const CLIENT_VERSION_HASH_PATTERN = /"clientVersion"\s*:\s*"([a-f0-9]{12,64})"/i;
const CLIENT_BUILD_NUMBER_PATTERN = /"clientBuildNumber"\s*:\s*"([0-9]+)"/i;
const CLIENT_JS_VERSION_HASH_PATTERN = /clientVersion["']?\s*[:=]\s*["']([a-f0-9]{12,64})["']/i;
const CLIENT_JS_BUILD_NUMBER_PATTERN = /clientBuildNumber["']?\s*[:=]\s*["']([0-9]+)["']/i;
const BUILD_FROM_SCRIPT_PATH_PATTERN = /prod-[a-f0-9]{12,64}/i;

const TIMEZONE_DISPLAY_NAMES: Record<string, { standard: string; daylight?: string }> = {
  UTC: { standard: 'Coordinated Universal Time' },
  'Etc/UTC': { standard: 'Coordinated Universal Time' },
  'America/Los_Angeles': { standard: 'Pacific Standard Time', daylight: 'Pacific Daylight Time' },
  'America/New_York': { standard: 'Eastern Standard Time', daylight: 'Eastern Daylight Time' },
  'America/Chicago': { standard: 'Central Standard Time', daylight: 'Central Daylight Time' },
  'America/Denver': { standard: 'Mountain Standard Time', daylight: 'Mountain Daylight Time' },
  'America/Phoenix': { standard: 'Mountain Standard Time' },
  'Europe/London': { standard: 'Greenwich Mean Time', daylight: 'British Summer Time' },
  'Europe/Berlin': { standard: 'Central European Standard Time', daylight: 'Central European Summer Time' },
  'Europe/Paris': { standard: 'Central European Standard Time', daylight: 'Central European Summer Time' },
  'Asia/Tokyo': { standard: 'Japan Standard Time' },
  'Asia/Seoul': { standard: 'Korean Standard Time' },
  'Asia/Shanghai': { standard: 'China Standard Time' },
  'Asia/Hong_Kong': { standard: 'Hong Kong Standard Time' },
  'Asia/Singapore': { standard: 'Singapore Standard Time' },
  'Australia/Sydney': { standard: 'Australian Eastern Standard Time', daylight: 'Australian Eastern Daylight Time' },
};

const NAVIGATOR_NATIVE_FUNCTIONS = new Set([
  'vibrate', 'getGamepads', 'javaEnabled', 'sendBeacon', 'registerProtocolHandler',
  'requestMediaKeySystemAccess', 'getBattery', 'requestMIDIAccess', 'getInstalledRelatedApps',
  'canShare', 'share', 'setAppBadge', 'clearAppBadge',
]);

const NAVIGATOR_OBJECT_TAGS: Record<string, string> = {
  permissions: 'Permissions',
  mimeTypes: 'MimeTypeArray',
  plugins: 'PluginArray',
  clipboard: 'Clipboard',
  credentials: 'CredentialsContainer',
  geolocation: 'Geolocation',
  mediaDevices: 'MediaDevices',
  mediaSession: 'MediaSession',
  serviceWorker: 'ServiceWorkerContainer',
  storage: 'StorageManager',
  userActivation: 'UserActivation',
  wakeLock: 'WakeLock',
  webdriver: 'Boolean',
  locks: 'LockManager',
  connection: 'NetworkInformation',
  keyboard: 'Keyboard',
  gpu: 'GPU',
};

const NAVIGATOR_PROTOTYPE_KEYS = [
  'vendorSub', 'productSub', 'vendor', 'maxTouchPoints', 'pdfViewerEnabled',
  'hardwareConcurrency', 'cookieEnabled', 'appCodeName', 'appName', 'appVersion',
  'platform', 'product', 'userAgent', 'language', 'languages', 'onLine', 'webdriver',
  'permissions', 'mimeTypes', 'plugins', 'clipboard', 'credentials', 'geolocation',
  'mediaDevices', 'serviceWorker', 'storage', 'vibrate', 'getGamepads', 'javaEnabled',
  'sendBeacon',
];

const WINDOW_KEYS = ['0', 'window', 'self', 'document', 'name', 'location', 'navigator', 'localStorage'];

export interface SentinelTimezoneContext {
  offsetMinutes: number;
  timezoneName: string;
  unixMs: number;
}

export function sentinelTimezoneContext(timezone: string): SentinelTimezoneContext {
  const tz = timezone.trim() || 'America/Los_Angeles';
  const now = am.runtime.now({ timezone: tz });
  const offsetMinutes = typeof now.offsetMinutes === 'number' ? now.offsetMinutes : 0;
  const unixMs = typeof now.unixMs === 'number' ? now.unixMs : Date.now();
  const mapped = TIMEZONE_DISPLAY_NAMES[tz];
  let timezoneName = mapped?.standard ?? '';
  if (mapped?.daylight && now.zoneName) {
    const z = now.zoneName.toUpperCase();
    if (z.endsWith('DT') || z === 'BST' || z === 'CEST' || z === 'AEDT') {
      timezoneName = mapped.daylight;
    }
  }
  if (!timezoneName) {
    timezoneName = String(now.zoneName ?? '').trim() || 'Coordinated Universal Time';
  }
  return { offsetMinutes, timezoneName, unixMs };
}

export function formatJavaScriptDateString(timezone: string, unixMs?: number): string {
  const ctx = sentinelTimezoneContext(timezone);
  const effectiveMs = typeof unixMs === 'number' && unixMs > 0 ? unixMs : ctx.unixMs;
  const shifted = new Date(effectiveMs + ctx.offsetMinutes * 60_000);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const day = days[shifted.getUTCDay()] ?? 'Mon';
  const mon = months[shifted.getUTCMonth()] ?? 'Jan';
  const dd = pad2(shifted.getUTCDate());
  const yyyy = shifted.getUTCFullYear();
  const hh = pad2(shifted.getUTCHours());
  const mm = pad2(shifted.getUTCMinutes());
  const ss = pad2(shifted.getUTCSeconds());
  const sign = ctx.offsetMinutes < 0 ? '-' : '+';
  const absOffset = Math.abs(ctx.offsetMinutes);
  const offH = pad2(Math.floor(absOffset / 60));
  const offM = pad2(absOffset % 60);
  return `${day} ${mon} ${dd} ${yyyy} ${hh}:${mm}:${ss} GMT${sign}${offH}${offM} (${ctx.timezoneName})`;
}

export class SentinelTokens {
  readonly flow: string;
  readonly token: string;

  constructor(flow: string, token: string) {
    this.flow = flow;
    this.token = token;
  }

  applyHeaders(headers: Record<string, string>): void {
    if (this.token.trim()) {
      headers['OpenAI-Sentinel-Token'] = this.token.trim();
    }
  }
}

export function ensureProtocolDeviceId(client: OpenAIProtocolClient): string {
  const url = `${CHATGPT_BASE_URL}/`;
  const existingCookie = client.cookieValue(url, SENTINEL_DEVICE_COOKIE_NAME);
  if (existingCookie) {
    return existingCookie;
  }
  const deviceId = client.deviceId();
  client.setCookies(url, [{ name: SENTINEL_DEVICE_COOKIE_NAME, value: deviceId, path: '/', domain: '.chatgpt.com', secure: true }]);
  return deviceId;
}

export function fnv32aHash(source: string): string {
  let value = 0x811c9dc5;
  for (let i = 0; i < source.length; i += 1) {
    value ^= source.charCodeAt(i);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  value ^= value >>> 16;
  value = Math.imul(value, 0x85ebca6b) >>> 0;
  value ^= value >>> 13;
  value = Math.imul(value, 0xc2b2ae35) >>> 0;
  value ^= value >>> 16;
  return value.toString(16).padStart(8, '0');
}

function randomUnitFloat(): number {
  const hex = am.crypto.randomBytes({ size: 8, encoding: 'hex' }).data;
  const hi = Number.parseInt(hex.slice(0, 13), 16);
  return hi / Math.pow(2, 52);
}

export interface ProofOfWorkRequirement {
  required: boolean;
  seed: string;
  difficulty: string;
}

export interface ChatRequirementsState {
  token: string;
  prepareToken: string;
  persona: string;
  forceLogin: boolean;
  proofOfWork: ProofOfWorkRequirement;
  proofToken: string;
  turnstileToken: string;
  soToken: string;
  soRequired: boolean;
  soSnapshotDx: string;
  soCollectorDx: string;
  requirementsToken: string;
  raw?: Record<string, unknown>;
}

export class SentinelState {
  requirements: ChatRequirementsState = {
    token: '',
    prepareToken: '',
    persona: '',
    forceLogin: false,
    proofOfWork: { required: false, seed: '', difficulty: '' },
    proofToken: '',
    turnstileToken: '',
    soToken: '',
    soRequired: false,
    soSnapshotDx: '',
    soCollectorDx: '',
    requirementsToken: '',
  };
  proofSid = randomUUID();
  pingSequence = 0;
  clientThreadId = '';
  serverThreadId = '';
  lastMessageId = '';

  mergeRequirements(next: Partial<ChatRequirementsState>): void {
    if (next.token) this.requirements.token = next.token;
    if (next.prepareToken) this.requirements.prepareToken = next.prepareToken;
    if (next.persona) this.requirements.persona = next.persona;
    if (next.forceLogin) this.requirements.forceLogin = true;
    if (next.proofOfWork && (next.proofOfWork.required || next.proofOfWork.seed || next.proofOfWork.difficulty)) {
      this.requirements.proofOfWork = next.proofOfWork;
    }
    if (next.proofToken) this.requirements.proofToken = next.proofToken;
    if (next.turnstileToken) this.requirements.turnstileToken = next.turnstileToken;
    if (next.soToken) this.requirements.soToken = next.soToken;
    if (next.soRequired) this.requirements.soRequired = true;
    if (next.soSnapshotDx) this.requirements.soSnapshotDx = next.soSnapshotDx;
    if (next.soCollectorDx) this.requirements.soCollectorDx = next.soCollectorDx;
    if (next.requirementsToken) this.requirements.requirementsToken = next.requirementsToken;
    if (next.raw) this.requirements.raw = next.raw;
  }

  nextPingExtraData(pingSource: string, soTokenPresentOverride?: boolean): string {
    const src = pingSource.trim() || 'session_observer_background_submit';
    const soPresent = soTokenPresentOverride ?? Boolean(this.requirements.soToken);
    const payload = {
      v: 1,
      sequence_number: this.pingSequence++,
      signals: {
        ping_source: src,
        so_token_present: soPresent ? '1' : '0',
        turnstile_token_present: this.requirements.turnstileToken ? '1' : '0',
        proof_token_present: this.requirements.proofToken ? '1' : '0',
        prepare_token_present: this.requirements.prepareToken ? '1' : '0',
        chat_requirements_token_present: this.requirements.token ? '1' : '0',
      },
      ...(this.clientThreadId ? { conversation_id: this.clientThreadId } : {}),
      ...(this.lastMessageId ? { last_message_id: this.lastMessageId } : {}),
    };
    return base64UrlEncode(utf8ToBytes(JSON.stringify(payload)));
  }
}

export interface ClientInfo {
  buildNumber: string;
  version: string;
}

export function clientInfoComplete(info: ClientInfo): boolean {
  return Boolean(info.buildNumber && info.version);
}

export function parseClientInfoFromHtml(htmlText: string): { info: ClientInfo; ok: boolean } {
  let info: ClientInfo = { buildNumber: '', version: '' };
  const bootstrapMatch = /<script[^>]*id=["']client-bootstrap["'][^>]*>([\s\S]*?)<\/script>/i.exec(htmlText);
  if (bootstrapMatch?.[1]) {
    try {
      const payload = JSON.parse(bootstrapMatch[1].trim()) as Record<string, unknown>;
      const ver = firstString(
        payload.clientVersion,
        nestedStr(payload, 'client', 'version'),
        payload.appVersion,
        nestedStr(payload, 'statsigMetadata', 'appVersion'),
      );
      const bld = firstString(
        payload.clientBuildNumber,
        nestedStr(payload, 'client', 'buildNumber'),
        payload.buildNumber,
      );
      info = { version: ver, buildNumber: bld };
    } catch {
      // ignore invalid JSON
    }
  }
  if (!info.version) {
    info.version = CLIENT_VERSION_PATTERN.exec(htmlText)?.[0] ?? '';
  }
  if (!info.version) {
    info.version = CLIENT_DATA_BUILD_PATTERN.exec(htmlText)?.[1] ?? '';
  }
  if (info.version && !info.version.startsWith('prod-') && CLIENT_VERSION_BARE_PATTERN.test(info.version)) {
    info.version = `prod-${info.version}`;
  }
  if (!info.version) {
    const m = CLIENT_VERSION_HASH_PATTERN.exec(htmlText);
    if (m?.[1]) info.version = `prod-${m[1]}`;
  }
  if (!info.buildNumber) {
    info.buildNumber = CLIENT_DATA_SEQ_PATTERN.exec(htmlText)?.[1] ?? '';
  }
  if (!info.buildNumber) {
    info.buildNumber = CLIENT_BUILD_NUMBER_PATTERN.exec(htmlText)?.[1] ?? '';
  }
  return { info, ok: Boolean(info.buildNumber || info.version) };
}

export function parseClientInfoFromJavaScript(source: string): { info: ClientInfo; ok: boolean } {
  const info: ClientInfo = { buildNumber: '', version: '' };
  info.version = CLIENT_VERSION_PATTERN.exec(source)?.[0] ?? '';
  if (!info.version) {
    const m = CLIENT_JS_VERSION_HASH_PATTERN.exec(source);
    if (m?.[1]) info.version = `prod-${m[1]}`;
  }
  const b = CLIENT_JS_BUILD_NUMBER_PATTERN.exec(source);
  if (b?.[1]) info.buildNumber = b[1];
  return { info, ok: Boolean(info.buildNumber || info.version) };
}

export function resolveClientInfo(client: OpenAIProtocolClient): ClientInfo {
  const resolved: ClientInfo = { buildNumber: '', version: '' };
  const fromHtml = parseClientInfoFromHtml(client.lastDocumentHtml());
  if (fromHtml.ok) {
    if (fromHtml.info.buildNumber) resolved.buildNumber = fromHtml.info.buildNumber;
    if (fromHtml.info.version) resolved.version = fromHtml.info.version;
    if (clientInfoComplete(resolved)) return resolved;
  }
  const docCtx = sentinelDocumentContextFromHtml(`${CHATGPT_BASE_URL}/`, client.lastDocumentHtml());
  for (const script of docCtx.scripts) {
    if (!script.src.trim()) continue;
    const resp = client.script(script.src, `${CHATGPT_BASE_URL}/`);
    if (resp.statusCode < 200 || resp.statusCode >= 300) continue;
    const parsed = parseClientInfoFromJavaScript(resp.text());
    if (parsed.ok) {
      if (parsed.info.buildNumber && !resolved.buildNumber) resolved.buildNumber = parsed.info.buildNumber;
      if (parsed.info.version && !resolved.version) resolved.version = parsed.info.version;
      if (clientInfoComplete(resolved)) return resolved;
    }
  }
  throw new Error('无法从 ChatGPT 页面或脚本解析客户端版本信息');
}

export function sessionIdFromHtml(htmlText: string): string {
  const match = /<script[^>]*id=["']client-bootstrap["'][^>]*>([\s\S]*?)<\/script>/i.exec(htmlText);
  if (!match?.[1]) return '';
  try {
    const payload = JSON.parse(match[1].trim()) as Record<string, unknown>;
    const candidate = firstString(
      payload.sessionId,
      payload.session_id,
      nestedStr(payload, 'client', 'sessionId'),
      nestedStr(payload, 'client', 'session_id'),
    ).toLowerCase();
    return UUID_PATTERN.test(candidate) ? candidate : '';
  } catch {
    return '';
  }
}

export class IntegrityStateManager {
  private pending: string[] = [];

  prepare(
    client: OpenAIProtocolClient,
    headers: Record<string, string>,
    targetUrl: string,
    requestSource = 'r',
  ): { expectedState: string; expectedStateOk: boolean; active: boolean } {
    if (!integrityObservationAllowed(targetUrl)) {
      return { expectedState: '', expectedStateOk: false, active: false };
    }
    const rawCookie = client.cookieValue(`${CHATGPT_BASE_URL}/`, SENTINEL_INTEGRITY_COOKIE_NAME);
    const readStatus = !rawCookie ? 'missing' : validIntegrityState(rawCookie) ? 'present' : 'invalid';
    const src = requestSource === 's' ? 's' : 'r';
    let observation = `v1.${src}.m`;
    if (readStatus === 'present') {
      const nonce = integrityStateNonce(rawCookie);
      observation = nonce ? `v1.${src}.p.${nonce}` : `v1.${src}.i`;
    } else if (readStatus === 'invalid') {
      observation = `v1.${src}.i`;
    }
    headers['X-OAI-IS-Observation'] = observation;
    if (readStatus === 'present') {
      headers['X-OAI-IS-State'] = rawCookie;
      const digest = am.crypto.hash({ algorithm: 'sha256', data: rawCookie, outputEncoding: 'base64' }).digest;
      const sumBytes = base64ToBytes(digest).slice(0, 16);
      headers['X-OAI-IS-State-ID'] = base64UrlEncode(sumBytes);
    }
    headers['X-OAI-IS-Pending-Updates'] = pendingUpdatesHeader(this.pending, 1024);
    return { expectedState: readStatus === 'present' ? rawCookie : '', expectedStateOk: true, active: true };
  }

  complete(
    client: OpenAIProtocolClient,
    response: OpenAIProtocolResponse,
    req: { expectedState: string; expectedStateOk: boolean; active: boolean },
  ): void {
    const ack = response.header('X-OAI-IS-Pending-Updates-Ack');
    if (ack) {
      this.ackPendingUpdates(ack);
    }
    const update = response.header('X-OAI-IS-Update');
    if (!validIntegrityState(update)) return;
    const current = client.cookieValue(`${CHATGPT_BASE_URL}/`, SENTINEL_INTEGRITY_COOKIE_NAME);
    const curValid = validIntegrityState(current) ? current : '';
    const expValid = validIntegrityState(req.expectedState) ? req.expectedState : '';
    if (req.expectedStateOk && curValid === expValid) {
      client.setCookies(`${CHATGPT_BASE_URL}/`, [
        {
          name: SENTINEL_INTEGRITY_COOKIE_NAME,
          value: update,
          path: '/',
          domain: '.chatgpt.com',
          secure: true,
          sameSite: 'Lax',
        },
      ]);
      return;
    }
    if (!req.active) return;
    const receipt = response.header('X-OAI-IS-Receipt');
    if (validIntegrityState(receipt)) {
      this.queuePendingUpdate(receipt);
    } else {
      this.queuePendingUpdate(update);
    }
  }

  private queuePendingUpdate(state: string): void {
    if (!validIntegrityState(state) || this.pending.includes(state)) return;
    this.pending.push(state);
    if (this.pending.length > 8) {
      this.pending = this.pending.slice(-8);
    }
  }

  private ackPendingUpdates(ack: string): void {
    const match = INTEGRITY_ACK_PATTERN.exec(ack.trim());
    if (!match?.[1]) return;
    const mask = BigInt(`0x${match[1]}`);
    this.pending = this.pending.filter((_, idx) => (mask & (1n << BigInt(idx))) === 0n);
  }
}

function validIntegrityState(state: string): boolean {
  const s = state.trim();
  return s.length > 0 && s.length <= 2048 && INTEGRITY_STATE_PATTERN.test(s);
}

function integrityStateNonce(state: string): string {
  const parts = state.split('.', 4);
  if (parts.length < 3 || !INTEGRITY_NONCE_PATTERN.test(parts[2] ?? '')) return '';
  return parts[2] ?? '';
}

function integrityObservationAllowed(targetUrl: string): boolean {
  try {
    const path = new URL(targetUrl).pathname;
    return path.startsWith('/backend-api/') || path.startsWith('/ces/');
  } catch {
    return false;
  }
}

function pendingUpdatesHeader(states: string[], limit: number): string {
  const updates: string[] = [];
  let headerValue = '';
  for (const s of states) {
    if (updates.length >= 8 || updates.includes(s) || !validIntegrityState(s)) continue;
    const next = [...updates, s];
    const payload = JSON.stringify({ v: 1, updates: next });
    if (limit > 0 && payload.length > limit) break;
    updates.push(s);
    headerValue = payload;
  }
  return headerValue || '{"v":1,"updates":[]}';
}

export function generateProofToken(
  client: OpenAIProtocolClient,
  sentinelState: SentinelState,
  loadedAtMs: number,
  req: ChatRequirementsState,
): string {
  if (req.proofToken) return req.proofToken;
  if (!req.proofOfWork.required) return '';
  const seed = req.proofOfWork.seed.trim();
  const difficulty = req.proofOfWork.difficulty.trim();
  if (!seed || !difficulty) return '';

  const rt = client.runtime();
  const env = client.environment();
  const id = client.identity();
  const docCtx = sentinelDocumentContextFromHtml(`${CHATGPT_BASE_URL}/`, client.lastDocumentHtml());
  const scriptSrcs = docCtx.scripts.map((s) => s.src.trim()).filter(Boolean);
  const randomScript = scriptSrcs.length > 0 ? scriptSrcs[Math.floor(randomUnitFloat() * scriptSrcs.length)] : null;
  let build: string | null = null;
  for (const s of docCtx.scripts) {
    const m = BUILD_FROM_SCRIPT_PATH_PATTERN.exec(s.src);
    if (m?.[0]) {
      build = m[0];
      break;
    }
  }
  if (!build) build = docCtx.documentBuild || null;

  const navKey = NAVIGATOR_PROTOTYPE_KEYS[Math.floor(randomUnitFloat() * NAVIGATOR_PROTOTYPE_KEYS.length)] ?? 'userAgent';
  let navVal = navKey;
  if (NAVIGATOR_NATIVE_FUNCTIONS.has(navKey)) {
    navVal = `${navKey}−function ${navKey}() { [native code] }`;
  } else if (NAVIGATOR_OBJECT_TAGS[navKey]) {
    navVal = `${navKey}−[object ${NAVIGATOR_OBJECT_TAGS[navKey]}]`;
  } else {
    const propMap: Record<string, string> = {
      vendorSub: '',
      productSub: '20100101',
      vendor: '',
      maxTouchPoints: '0',
      pdfViewerEnabled: 'true',
      hardwareConcurrency: String(id.hardwareConcurrency),
      cookieEnabled: 'true',
      appCodeName: 'Mozilla',
      appName: 'Netscape',
      appVersion: rt.userAgent.replace(/^Mozilla\//, ''),
      platform: rt.navigatorPlatform,
      product: 'Gecko',
      userAgent: rt.userAgent,
      language: env.locale,
      languages: env.languages.join(','),
      onLine: 'true',
      webdriver: 'false',
    };
    if (navKey in propMap) navVal = `${navKey}−${propMap[navKey]}`;
  }

  let searchKeys = '';
  try {
    const rawQuery = new URL(client.currentUrl()).search.replace(/^\?/, '');
    if (rawQuery) {
      searchKeys = rawQuery
        .split('&')
        .filter(Boolean)
        .map((p) => {
          const idx = p.indexOf('=');
          return decodeURIComponent(idx >= 0 ? p.slice(0, idx) : p);
        })
        .join(',');
    }
  } catch {
    searchKeys = '';
  }

  const startedAtMs = am.runtime.now().unixMs;
  const config: unknown[] = [
    id.screen.width + id.screen.height,
    formatJavaScriptDateString(env.timezone, startedAtMs),
    4294705152,
    randomUnitFloat(),
    rt.userAgent,
    randomScript,
    build,
    env.locale,
    env.languages.join(','),
    randomUnitFloat(),
    navVal,
    'location',
    WINDOW_KEYS[Math.floor(randomUnitFloat() * WINDOW_KEYS.length)] ?? 'window',
    loadedAtMs > 0 ? Math.max(0, startedAtMs - loadedAtMs) : 0,
    sentinelState.proofSid || randomUUID(),
    searchKeys,
    id.hardwareConcurrency,
    loadedAtMs,
    0, 0, 0, 0, 0, 0, 0,
  ];

  for (let attempt = 0; attempt < SENTINEL_PROOF_MAX_ATTEMPTS; attempt += 1) {
    config[3] = attempt;
    config[9] = Math.round(Math.max(0, am.runtime.now().unixMs - startedAtMs));
    const answer = bytesToBase64(utf8ToBytes(JSON.stringify(config)));
    const hash = fnv32aHash(seed + answer);
    const cmpLen = Math.min(difficulty.length, hash.length);
    if (hash.slice(0, cmpLen) <= difficulty) {
      return `${SENTINEL_PROOF_PREFIX}${answer}~S`;
    }
  }
  const errB64 = bytesToBase64(utf8ToBytes('"e"'));
  return `${SENTINEL_PROOF_ERROR_PREFIX}${errB64}`;
}

export function buildSentinelSandboxPrelude(input: {
  pageUrl: string;
  frameUrl: string;
  userAgent: string;
  platform: string;
  locale: string;
  languages: string[];
  timezone: string;
  offsetMinutes: number;
  timezoneName: string;
  hardwareConcurrency: number;
  screenWidth: number;
  screenHeight: number;
  documentCookie: string;
  documentReferrer: string;
  documentBuild: string;
  documentScripts: Array<{ src: string; text?: string }>;
}): string {
  const cfg = JSON.stringify(input);
  return `
(function() {
  var cfg = ${cfg};
  var g = globalThis;
  g.self = g;
  g.window = g;
  g.top = g;
  g.parent = g;
  g.frames = g;

  var origDate = Date;
  var pad2 = function(n) { return (n < 10 ? '0' : '') + n; };
  var days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  var mons = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  origDate.prototype.getTimezoneOffset = function() {
    return -cfg.offsetMinutes;
  };
  origDate.prototype.toString = function() {
    var ms = this.getTime();
    if (isNaN(ms)) return 'Invalid Date';
    var d = new origDate(ms + cfg.offsetMinutes * 60000);
    var sign = cfg.offsetMinutes < 0 ? '-' : '+';
    var absOff = Math.abs(cfg.offsetMinutes);
    return days[d.getUTCDay()] + ' ' + mons[d.getUTCMonth()] + ' ' + pad2(d.getUTCDate()) + ' ' +
      d.getUTCFullYear() + ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ':' +
      pad2(d.getUTCSeconds()) + ' GMT' + sign + pad2(Math.floor(absOff / 60)) + pad2(absOff % 60) +
      ' (' + cfg.timezoneName + ')';
  };

  if (typeof g.btoa !== 'function') {
    var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    g.btoa = function(str) {
      var out = '';
      for (var i = 0; i < str.length; i += 3) {
        var b0 = str.charCodeAt(i) & 0xff;
        var has1 = i + 1 < str.length;
        var b1 = has1 ? (str.charCodeAt(i + 1) & 0xff) : 0;
        var has2 = i + 2 < str.length;
        var b2 = has2 ? (str.charCodeAt(i + 2) & 0xff) : 0;
        var n = (b0 << 16) | (b1 << 8) | b2;
        out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] +
          (has1 ? B64[(n >> 6) & 63] : '=') + (has2 ? B64[n & 63] : '=');
      }
      return out;
    };
  }
  if (typeof g.atob !== 'function') {
    var B64MAP = {};
    var B64A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    for (var bi = 0; bi < B64A.length; bi++) B64MAP[B64A[bi]] = bi;
    g.atob = function(str) {
      var clean = String(str).replace(/\\s+/g, '').replace(/=+$/, '');
      var out = '';
      for (var i = 0; i < clean.length; i += 4) {
        var n = ((B64MAP[clean[i]] || 0) << 18) |
          ((B64MAP[clean[i + 1]] || 0) << 12) |
          ((B64MAP[clean[i + 2]] || 0) << 6) |
          (B64MAP[clean[i + 3]] || 0);
        out += String.fromCharCode((n >> 16) & 0xff);
        if (clean[i + 2] !== undefined) out += String.fromCharCode((n >> 8) & 0xff);
        if (clean[i + 3] !== undefined) out += String.fromCharCode(n & 0xff);
      }
      return out;
    };
  }

  function bytesToBin(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i] & 0xff);
    return out;
  }
  function binToBytes(bin) {
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i) & 0xff;
    return arr;
  }

  g.crypto = {
    getRandomValues: function(typedArray) {
      var raw = g.atob(g.__sandboxRandomBase64(typedArray.byteLength));
      var view = new Uint8Array(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
      for (var i = 0; i < raw.length; i++) view[i] = raw.charCodeAt(i) & 0xff;
      return typedArray;
    },
    randomUUID: function() {
      var b = new Uint8Array(16);
      g.crypto.getRandomValues(b);
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      var h = '';
      for (var i = 0; i < 16; i++) h += pad2(b[i].toString(16));
      return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20,32);
    },
    subtle: {
      digest: function(alg, data) {
        var bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        var b64 = g.btoa(bytesToBin(bytes));
        var digestB64 = g.__sandboxSHA256Base64(b64, 'base64');
        var raw = binToBytes(g.atob(digestB64));
        return Promise.resolve(raw.buffer);
      }
    }
  };

  if (typeof g.TextEncoder !== 'function') {
    g.TextEncoder = function() {};
    g.TextEncoder.prototype.encode = function(str) {
      var utf8 = unescape(encodeURIComponent(String(str)));
      return binToBytes(utf8);
    };
  }
  if (typeof g.TextDecoder !== 'function') {
    g.TextDecoder = function() {};
    g.TextDecoder.prototype.decode = function(buf) {
      var arr = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      return decodeURIComponent(escape(bytesToBin(arr)));
    };
  }

  g.Intl = g.Intl || {};
  g.Intl.DateTimeFormat = function() {
    return {
      resolvedOptions: function() { return { timeZone: cfg.timezone, locale: cfg.locale }; },
      format: function(d) { return new origDate(d).toISOString(); }
    };
  };

  var parsedUrl = new URL(cfg.frameUrl || cfg.pageUrl || 'https://chatgpt.com/');
  g.location = {
    href: parsedUrl.href,
    protocol: parsedUrl.protocol,
    host: parsedUrl.host,
    hostname: parsedUrl.hostname,
    port: parsedUrl.port,
    pathname: parsedUrl.pathname,
    search: parsedUrl.search,
    hash: parsedUrl.hash,
    origin: parsedUrl.origin,
    toString: function() { return parsedUrl.href; }
  };

  var startMs = origDate.now();
  g.performance = g.performance || {
    now: function() { return origDate.now() - startMs + 12.345; },
    timeOrigin: startMs
  };
  g.screen = {
    width: cfg.screenWidth,
    height: cfg.screenHeight,
    availWidth: cfg.screenWidth,
    availHeight: cfg.screenHeight - 40,
    colorDepth: 24,
    pixelDepth: 24
  };
  g.innerWidth = cfg.screenWidth;
  g.innerHeight = cfg.screenHeight - 100;
  g.outerWidth = cfg.screenWidth;
  g.outerHeight = cfg.screenHeight;
  g.devicePixelRatio = 1;
  g.navigator = {
    userAgent: cfg.userAgent,
    platform: cfg.platform,
    language: cfg.locale,
    languages: cfg.languages,
    hardwareConcurrency: cfg.hardwareConcurrency,
    cookieEnabled: true,
    onLine: true,
    webdriver: false,
    product: 'Gecko',
    appName: 'Netscape',
    appCodeName: 'Mozilla',
    vendor: '',
    maxTouchPoints: 0,
    pdfViewerEnabled: true
  };

  function makeStorage() {
    var store = {};
    return {
      getItem: function(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function(k, v) { store[k] = String(v); },
      removeItem: function(k) { delete store[k]; },
      clear: function() { store = {}; },
      key: function(i) { return Object.keys(store)[i] || null; },
      get length() { return Object.keys(store).length; }
    };
  }
  g.localStorage = makeStorage();
  g.sessionStorage = makeStorage();

  var scriptElements = (cfg.documentScripts || []).map(function(s) {
    return {
      tagName: 'SCRIPT',
      src: s.src || '',
      textContent: s.text || '',
      getAttribute: function(n) { return n === 'src' ? (s.src || '') : null; }
    };
  });
  var htmlAttr = cfg.documentBuild ? { 'data-build': cfg.documentBuild } : {};
  g.document = {
    URL: cfg.pageUrl,
    documentURI: cfg.pageUrl,
    cookie: cfg.documentCookie || '',
    referrer: cfg.documentReferrer || '',
    readyState: 'complete',
    visibilityState: 'visible',
    hidden: false,
    scripts: scriptElements,
    documentElement: {
      tagName: 'HTML',
      getAttribute: function(n) { return htmlAttr[n] || null; }
    },
    head: { appendChild: function(el) { return el; } },
    body: { appendChild: function(el) { return el; } },
    createElement: function(tag) {
      return {
        tagName: String(tag).toUpperCase(),
        style: {},
        setAttribute: function() {},
        getAttribute: function() { return null; },
        appendChild: function(c) { return c; },
        addEventListener: function() {},
        remove: function() {}
      };
    },
    querySelectorAll: function(sel) {
      if (String(sel).indexOf('script') >= 0) return scriptElements;
      return [];
    },
    querySelector: function(sel) {
      var list = g.document.querySelectorAll(sel);
      return list.length > 0 ? list[0] : null;
    },
    getElementById: function() { return null; },
    addEventListener: function() {},
    removeEventListener: function() {}
  };
  g.addEventListener = function() {};
  g.removeEventListener = function() {};
  g.postMessage = function() {};
  g.setTimeout = g.setTimeout || function(fn) { try { fn(); } catch (_) {} return 1; };
  g.clearTimeout = g.clearTimeout || function() {};
  g.setInterval = g.setInterval || function() { return 1; };
  g.clearInterval = g.clearInterval || function() {};
})();
`;
}

export interface RunSentinelSandboxParams {
  mode: 'token' | 'proof';
  sdkSource: string;
  flow: string;
  client: OpenAIProtocolClient;
  pageUrl: string;
  frameUrl: string;
  documentCookie: string;
}

export function runSentinelSDKInSandbox(params: RunSentinelSandboxParams): string {
  const { client } = params;
  const rt = client.runtime();
  const env = client.environment();
  const id = client.identity();
  const tz = sentinelTimezoneContext(env.timezone);
  const docCtx = sentinelDocumentContextFromHtml(params.pageUrl, client.lastDocumentHtml());

  const prelude = buildSentinelSandboxPrelude({
    pageUrl: params.pageUrl,
    frameUrl: params.frameUrl,
    userAgent: rt.userAgent,
    platform: rt.navigatorPlatform,
    locale: env.locale,
    languages: env.languages,
    timezone: env.timezone,
    offsetMinutes: tz.offsetMinutes,
    timezoneName: tz.timezoneName,
    hardwareConcurrency: id.hardwareConcurrency,
    screenWidth: id.screen.width,
    screenHeight: id.screen.height,
    documentCookie: params.documentCookie,
    documentReferrer: client.lastDocumentReferrer(),
    documentBuild: docCtx.documentBuild,
    documentScripts: docCtx.scripts,
  });

  const runner =
    params.mode === 'proof'
      ? `
(async function() {
  var sdk = globalThis.SentinelSDK || globalThis.__sentinelSDK;
  if (sdk && typeof sdk.init === 'function') {
    await sdk.init({ flow: ${JSON.stringify(params.flow)} });
  }
  if (sdk && typeof sdk.getEnforcementToken === 'function') {
    return await sdk.getEnforcementToken(${JSON.stringify(params.flow)}, { force: true });
  }
  if (sdk && typeof sdk.token === 'function') {
    return await sdk.token(${JSON.stringify(params.flow)});
  }
  if (typeof globalThis.getSentinelToken === 'function') {
    return await globalThis.getSentinelToken(${JSON.stringify(params.flow)});
  }
  throw new Error('SentinelSDK method not found in sandbox');
})();
`
      : `
(async function() {
  var sdk = globalThis.SentinelSDK || globalThis.__sentinelSDK;
  if (sdk && typeof sdk.init === 'function') {
    await sdk.init();
  }
  if (sdk && typeof sdk.token === 'function') {
    return await sdk.token(${JSON.stringify(params.flow)});
  }
  if (typeof globalThis.getSentinelToken === 'function') {
    return await globalThis.getSentinelToken(${JSON.stringify(params.flow)});
  }
  throw new Error('SentinelSDK.token method not found in sandbox');
})();
`;

  const evalRes = am.sandbox.eval({
    scripts: [prelude, params.sdkSource, runner],
    timeoutMs: 15000,
  });
  const token = String(evalRes.result ?? '').trim();
  if (!token) {
    throw new Error('Sentinel SDK 未返回有效令牌');
  }
  return token;
}

export function runSessionObserverInSandbox(params: {
  client: OpenAIProtocolClient;
  requirements: ChatRequirementsState;
}): string {
  const { client, requirements } = params;
  const dx = requirements.soSnapshotDx.trim();
  if (!dx) return requirements.soToken;
  const rt = client.runtime();
  const env = client.environment();
  const id = client.identity();
  const tz = sentinelTimezoneContext(env.timezone);
  const pageUrl = client.currentUrl() || `${CHATGPT_BASE_URL}/`;
  const docCtx = sentinelDocumentContextFromHtml(pageUrl, client.lastDocumentHtml());
  const prelude = buildSentinelSandboxPrelude({
    pageUrl,
    frameUrl: `${CHATGPT_BASE_URL}${SENTINEL_FRAME_PATH}`,
    userAgent: rt.userAgent,
    platform: rt.navigatorPlatform,
    locale: env.locale,
    languages: env.languages,
    timezone: env.timezone,
    offsetMinutes: tz.offsetMinutes,
    timezoneName: tz.timezoneName,
    hardwareConcurrency: id.hardwareConcurrency,
    screenWidth: id.screen.width,
    screenHeight: id.screen.height,
    documentCookie: client.cookieHeader(`${CHATGPT_BASE_URL}/`),
    documentReferrer: client.lastDocumentReferrer(),
    documentBuild: docCtx.documentBuild,
    documentScripts: docCtx.scripts,
  });
  const soScripts = [prelude, dx];
  if (requirements.soCollectorDx.trim()) {
    soScripts.push(requirements.soCollectorDx.trim());
  }
  const soRunner = `
(async function() {
  var reqPayload = ${JSON.stringify(requirements.raw ?? {})};
  var fn = globalThis.__collectSO || globalThis.collectSessionObserver || globalThis.sessionObserver;
  if (typeof fn === 'function') {
    return await fn(reqPayload);
  }
  return String(globalThis.__soToken || '');
})();
`;
  soScripts.push(soRunner);
  const evalRes = am.sandbox.eval({
    scripts: soScripts,
    timeoutMs: 15000,
  });
  return String(evalRes.result ?? '').trim() || requirements.soToken;
}

export function fetchAuthSentinelTokensForPurpose(client: OpenAIProtocolClient, purpose: string): SentinelTokens {
  const flow = purpose.trim();
  if (!flow) throw new Error('sentinel purpose is empty');
  const authBase = 'https://auth.openai.com';
  const pageUrl = client.currentUrl() || `${authBase}/log-in-or-create-account`;
  const reqUrl = `${authBase}/backend-api/sentinel/req`;
  const did = ensureProtocolDeviceId(client);
  const sentinelOrigin = 'https://sentinel.auth.openai.com';
  const sdkUrl = `${sentinelOrigin}/backend-api/sentinel/sdk.js`;
  let sdkSource = '';
  try {
    const sdkResp = client.script(sdkUrl, pageUrl);
    if (sdkResp.statusCode >= 200 && sdkResp.statusCode < 300) {
      sdkSource = sdkResp.text();
    }
  } catch {
    sdkSource = '';
  }

  let proof = '';
  if (sdkSource) {
    try {
      proof = runSentinelSDKInSandbox({
        mode: 'proof',
        sdkSource,
        flow,
        client,
        pageUrl,
        frameUrl: `${sentinelOrigin}/backend-api/sentinel/frame.html`,
        documentCookie: client.cookieHeader(pageUrl),
      });
    } catch {
      proof = '';
    }
  }

  if (proof) {
    const reqHeaders = client.xhrHeaders(reqUrl, pageUrl, 'text/plain;charset=UTF-8', '*/*');
    const resp = client.xhr('POST', reqUrl, reqHeaders, JSON.stringify({ p: proof, id: did, flow }));
    resp.requireOk('请求 auth sentinel req');
    const body = resp.jsonObject();
    const token = String(body.token ?? '').trim();
    if (token) return new SentinelTokens(flow, token);
  }

  // Fallback directly via Sentinel token request
  const headers = client.xhrHeaders(reqUrl, pageUrl, 'application/json', 'application/json');
  const resp = client.xhr('POST', reqUrl, headers, JSON.stringify({ p: proof, id: did, flow }));
  resp.requireOk('获取 auth sentinel 令牌');
  const payload = resp.jsonObject();
  const token = String(payload.token ?? '').trim();
  if (!token) {
    throw new Error('auth sentinel 响应缺少 token');
  }
  return new SentinelTokens(flow, token);
}

export function postChatGPTSentinelReq(client: OpenAIProtocolClient, flow: string): void {
  const f = flow.trim();
  if (!f) throw new Error('sentinel flow is empty');
  const pageUrl = client.currentUrl() || `${CHATGPT_BASE_URL}/`;
  const bootstrapUrl = `${CHATGPT_BASE_URL}${SENTINEL_SDK_PATH}`;
  const bootResp = client.script(bootstrapUrl, pageUrl);
  bootResp.requireOk('获取 ChatGPT Sentinel SDK 引导脚本');
  const sdkMatch = SENTINEL_SDK_URL_PATTERN.exec(bootResp.text());
  if (!sdkMatch?.[0]) {
    throw new Error('ChatGPT Sentinel SDK URL not found');
  }
  const sdkUrl = sdkMatch[0];
  const sdkResp = client.script(sdkUrl, pageUrl);
  sdkResp.requireOk('下载 ChatGPT Sentinel SDK');

  const svMatch = /[/?](sv=[^&]+)/i.exec(sdkUrl);
  const frameUrl = `${CHATGPT_BASE_URL}${SENTINEL_FRAME_PATH}${svMatch ? `?${svMatch[1]}` : ''}`;
  const frameResp = client.frame(frameUrl, pageUrl);
  frameResp.requireOk('load ChatGPT Sentinel frame');

  const deviceId = ensureProtocolDeviceId(client);
  const proof = runSentinelSDKInSandbox({
    mode: 'proof',
    sdkSource: sdkResp.text(),
    flow: f,
    client,
    pageUrl,
    frameUrl,
    documentCookie: client.cookieHeader(pageUrl),
  });

  const targetUrl = `${CHATGPT_BASE_URL}${SENTINEL_REQ_PATH}`;
  const headers = client.xhrHeaders(targetUrl, frameUrl, 'text/plain;charset=UTF-8', '*/*');
  const origin = protocolOrigin(`${CHATGPT_BASE_URL}/`);
  if (origin) headers.Origin = origin;
  const resp = client.xhr('POST', targetUrl, headers, JSON.stringify({ p: proof, id: deviceId, flow: f }));
  resp.requireOk('initialize ChatGPT Sentinel');
}

export function parseChatRequirementsPayload(payload: Record<string, unknown>): ChatRequirementsState {
  const powRaw =
    (asRecord(payload.proofofwork) ?? asRecord(payload.proof_of_work)) ?? {};
  const soRaw = asRecord(payload.so) ?? {};
  const turnstileToken =
    typeof payload.turnstile === 'string'
      ? payload.turnstile.trim()
      : firstString(
          asRecord(payload.turnstile)?.token,
          asRecord(payload.turnstile)?.value,
          payload.turnstile_token,
          payload.turnstileToken,
        );
  const soToken =
    typeof payload.so === 'string'
      ? payload.so.trim()
      : firstString(
          soRaw.token,
          soRaw.value,
          soRaw.response,
          soRaw.session_observer_token,
          payload.so_token,
          payload.soToken,
          payload.session_observer_token,
          payload.sessionObserverToken,
        );
  return {
    token: firstString(payload.token, payload.chat_requirements_token, payload.chatRequirementsToken),
    prepareToken: firstString(payload.prepare_token, payload.prepareToken),
    persona: firstString(payload.persona),
    forceLogin: boolVal(payload.force_login) || boolVal(payload.forceLogin),
    proofOfWork: {
      required: boolVal(powRaw.required),
      seed: firstString(powRaw.seed),
      difficulty: firstString(powRaw.difficulty),
    },
    proofToken: '',
    turnstileToken,
    soToken,
    soRequired: boolVal(soRaw.required),
    soSnapshotDx: firstString(soRaw.snapshot_dx, soRaw.snapshotDx),
    soCollectorDx: firstString(soRaw.collector_dx, soRaw.collectorDx),
    requirementsToken: '',
    raw: payload,
  };
}

export function applyChatRequirementHeaders(
  headers: Record<string, string>,
  state: SentinelState | undefined,
  includeTelemetry: boolean,
): void {
  if (!state) return;
  const req = state.requirements;
  if (req.token) {
    headers['OpenAI-Sentinel-Chat-Requirements-Token'] = req.token;
  } else if (req.prepareToken) {
    headers['OpenAI-Sentinel-Chat-Requirements-Prepare-Token'] = req.prepareToken;
  }
  if (req.turnstileToken) {
    headers['OpenAI-Sentinel-Turnstile-Token'] = req.turnstileToken;
  }
  if (req.proofToken) {
    headers['OpenAI-Sentinel-Proof-Token'] = req.proofToken;
  }
  if (req.soToken) {
    headers['OpenAI-Sentinel-SO-Token'] = req.soToken;
  }
  if (includeTelemetry) {
    headers['OAI-Telemetry'] = SENTINEL_TELEMETRY_DEFAULT;
  }
}

export function conversationReferer(conversationId: string): string {
  const id = conversationId.trim();
  return id ? `${CHATGPT_BASE_URL}/c/${id}` : '';
}

export function applyClientLanguageHeaders(
  headers: Record<string, string>,
  client: OpenAIProtocolClient,
): void {
  const did = ensureProtocolDeviceId(client);
  if (did) headers['OAI-Device-ID'] = did;
  headers['OAI-Language'] = primaryAcceptLanguage(client.languageHeader());
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function nestedStr(obj: Record<string, unknown>, ...path: string[]): string {
  let cur: unknown = obj;
  for (const k of path) {
    const rec = asRecord(cur);
    if (!rec) return '';
    cur = rec[k];
  }
  return typeof cur === 'string' ? cur.trim() : '';
}

function firstString(...values: unknown[]): string {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

function boolVal(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    return s === 'true' || s === '1';
  }
  return false;
}
