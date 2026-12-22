import type { NodeOutcome } from '@am/sdk';
import {
  browserExportWebSession,
  type ControlNode,
  type ProtocolClientHandle,
  type ProtocolResponse,
} from '@am/compat';
import {
  STATE_PROTOCOL_SNAPSHOT,
  borrowBrowserForProtocol,
  clearBrowserAssistForProtocol,
  errorMessage,
  failedOutcome,
  getBrowserNode,
  getStateString,
  requireProtocolClient,
  setStateJSON,
  setStateString,
  syncBrowserSessionToProtocolIfNeeded,
  syncBrowserSessionToProtocolKeepAssist,
  syncProtocolSnapshot,
} from '../runtime.ts';

export const GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL = 'https://myaccount.google.com';
export const GOOGLE_PROTOCOL_ONE_BASE_URL = 'https://one.google.com';
export const GOOGLE_PROTOCOL_PLAY_BASE_URL = 'https://play.google.com';
export const GOOGLE_PROTOCOL_POLICIES_BASE_URL = 'https://policies.google.com';
export const GOOGLE_PROTOCOL_MAIL_BASE_URL = 'https://mail.google.com';
export const GOOGLE_PROTOCOL_PAYMENTS_BASE_URL = 'https://payments.google.com';
export const GOOGLE_PROTOCOL_CLOUD_SHELL_BASE_URL = 'https://shell.cloud.google.com';
export const GOOGLE_PROTOCOL_CLOUDFLARE_TRACE_URL = 'https://www.cloudflare.com/cdn-cgi/trace';

export const ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED = new Error(
  'google protocol authentication or reauthentication required',
);

export function isGoogleProtocolAuthRequiredError(err: unknown): boolean {
  return (
    err === ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED ||
    errorMessage(err).includes('google protocol authentication or reauthentication required')
  );
}

const GOOGLE_WIZ_SNLM0E_RE = /"SNlM0e"\s*:\s*"([^"]+)"/;
const GOOGLE_WIZ_FDRFJE_RE = /"FdrFJe"\s*:\s*"([^"]+)"/;
const GOOGLE_WIZ_CFB2H_RE = /"cfb2h"\s*:\s*"([^"]+)"/;
const GOOGLE_WIZ_THYKHD_RE = /"thykhd"\s*:\s*"([^"]+)"/;
const GOOGLE_WIZ_EPTZE_RE = /"eptZe"\s*:\s*"([^"]+)"/;
const GOOGLE_WIZ_IM6CMF_RE = /"Im6cmf"\s*:\s*"([^"]+)"/;
const GOOGLE_WIZ_EMAIL_RE = /"oPEP7c"\s*:\s*"([^"]+@[^"]+)"/;
const GOOGLE_ARIA_EMAIL_RE = /aria-label="[^"]*\b([a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,})\b[^"]*"/i;
export const GOOGLE_FAMILY_EMAIL_TEXT_RE = /[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}/gi;

const STATE_PROTOCOL_REQ_COUNTER = 'google.protocol.req_counter';

export function nextGoogleProtocolReqId(): string {
  const prev = parseInt(getStateString(STATE_PROTOCOL_REQ_COUNTER) || '0', 10) || 0;
  const next = prev + 1;
  setStateString(STATE_PROTOCOL_REQ_COUNTER, String(next));
  return String(100000 + ((next * 1000) % 899000));
}

export interface GoogleWizPageContext {
  at: string;
  fSid: string;
  bl: string;
  thykhd: string;
  eptZe: string;
}

function firstRegexSubmatch(re: RegExp, raw: string): string {
  const m = re.exec(raw);
  return m && m[1] ? m[1].trim() : '';
}

export function extractGoogleWizPageContext(rawHTML: string): GoogleWizPageContext {
  const ctx: GoogleWizPageContext = {
    at: firstRegexSubmatch(GOOGLE_WIZ_SNLM0E_RE, rawHTML),
    fSid: firstRegexSubmatch(GOOGLE_WIZ_FDRFJE_RE, rawHTML),
    bl: firstRegexSubmatch(GOOGLE_WIZ_CFB2H_RE, rawHTML),
    thykhd: firstRegexSubmatch(GOOGLE_WIZ_THYKHD_RE, rawHTML),
    eptZe: firstRegexSubmatch(GOOGLE_WIZ_EPTZE_RE, rawHTML),
  };
  if (!ctx.eptZe) {
    ctx.eptZe = firstRegexSubmatch(GOOGLE_WIZ_IM6CMF_RE, rawHTML);
  }
  if (!ctx.eptZe) {
    ctx.eptZe = '/_/AccountSettingsUi/';
  }
  return ctx;
}

export function isWizValidForWrite(wiz: GoogleWizPageContext): boolean {
  return wiz.at.trim() !== '';
}

export function googleProtocolFamilyAPIHeader(): unknown[] {
  return [null, null, ['v2', 18, null, ['googleaccount']]];
}

export function googleProtocolIsAuthRedirect(rawURL: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawURL.trim());
  } catch {
    return false;
  }
  const host = parsed.hostname.trim().toLowerCase();
  const path = parsed.pathname.trim().toLowerCase();
  if (host === 'accounts.google.com') {
    return true;
  }
  if (host === 'myaccount.google.com' && (path === '/intro' || path.startsWith('/intro/'))) {
    return true;
  }
  if (
    (host === 'www.google.com' || host === 'google.com') &&
    (path.startsWith('/account/about') || path.includes('/account/about'))
  ) {
    return true;
  }
  return false;
}

function parseSimpleEmail(raw: string): string {
  const trimmed = raw.trim();
  const m = trimmed.match(/<([^<>\s]+@[^<>\s]+)>/) ?? trimmed.match(/\b([a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,})\b/i);
  return m && m[1] ? m[1].trim().toLowerCase() : '';
}

export function googleProtocolExtractSignedInEmail(rawHTML: string): string {
  const wizEmail = firstRegexSubmatch(GOOGLE_WIZ_EMAIL_RE, rawHTML);
  if (wizEmail) {
    const addr = parseSimpleEmail(wizEmail);
    if (addr) return addr;
  }
  const ariaEmail = firstRegexSubmatch(GOOGLE_ARIA_EMAIL_RE, rawHTML);
  if (ariaEmail) {
    const addr = parseSimpleEmail(ariaEmail);
    if (addr) return addr;
  }
  const matches = rawHTML.match(GOOGLE_FAMILY_EMAIL_TEXT_RE) ?? [];
  if (matches.length > 0) {
    const seen = new Set<string>();
    for (const candidate of matches.slice(0, 20)) {
      const lower = candidate.trim().toLowerCase();
      if (!lower || lower.endsWith('@example.com') || lower.includes('noreply@')) continue;
      seen.add(lower);
    }
    if (seen.size === 1) {
      return [...seen][0];
    }
  }
  return '';
}

export function protocolNavigate(client: ProtocolClientHandle, url: string): ProtocolResponse {
  return client.request({ kind: 'navigate', method: 'GET', url });
}

export function protocolXHR(
  client: ProtocolClientHandle,
  method: string,
  url: string,
  headers: Record<string, string> = {},
  body = '',
): ProtocolResponse {
  return client.request({ kind: 'xhr', method, url, headers, body });
}

export function protocolIsAuthRedirect(rawURL: string): boolean {
  return googleProtocolIsAuthRedirect(rawURL);
}

export function googleProtocolCheckSignedInEmail(client: ProtocolClientHandle): {
  signedIn: boolean;
  email: string;
  wiz: GoogleWizPageContext;
} {
  let resp: ProtocolResponse;
  try {
    resp = protocolNavigate(client, `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL}/`);
  } catch (err) {
    throw new Error(`协议检查 Google 登录态失败: ${errorMessage(err)}`);
  }
  const respURL = String(resp.finalUrl ?? '');
  const status = Number(resp.status ?? 0);
  if (googleProtocolIsAuthRedirect(respURL) || status === 401 || status === 403) {
    return { signedIn: false, email: '', wiz: extractGoogleWizPageContext('') };
  }
  if (status < 200 || status >= 300) {
    throw new Error(`协议检查 Google 登录态返回异常状态: HTTP ${status} (${respURL})`);
  }
  const body = resp.text();
  const wiz = extractGoogleWizPageContext(body);
  const email = googleProtocolExtractSignedInEmail(body);
  if (!isWizValidForWrite(wiz) && !email) {
    return { signedIn: false, email: '', wiz: extractGoogleWizPageContext('') };
  }
  return { signedIn: true, email, wiz };
}

export class GoogleBatchExecuteError extends Error {
  readonly rpcId: string;
  readonly statusCode: number;
  readonly detail: string;

  constructor(rpcId: string, statusCode: number, detail: string) {
    super(
      statusCode !== 0
        ? `Google batchexecute(${rpcId}) 返回错误码 ${statusCode}: ${detail}`
        : `Google batchexecute(${rpcId}) 失败: ${detail}`,
    );
    this.rpcId = rpcId;
    this.statusCode = statusCode;
    this.detail = detail;
  }
}

export function googleDeviceJSONInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  return 0;
}

function extractGoogleBatchExecuteFrameError(raw: unknown): { code: number; detail: string } {
  let detail = '';
  try {
    detail = JSON.stringify(raw) ?? '';
  } catch {
    detail = String(raw ?? '');
  }
  let code = 0;
  if (Array.isArray(raw)) {
    for (const elem of raw) {
      const n = googleDeviceJSONInt(elem);
      if (n !== 0) {
        code = n;
        break;
      }
    }
  } else {
    code = googleDeviceJSONInt(raw);
  }
  return { code, detail };
}

function isGoogleBatchExecuteAuthError(code: number, detail: string): boolean {
  if (code === 16 || code === 401 || code === 403) {
    return true;
  }
  const lower = detail.toLowerCase();
  return [
    'reauth',
    'rapt',
    'unauthenticated',
    'accounts.google.com',
    'auth_required',
    'login_required',
    'credential',
    'permission_denied',
    'xsrf',
  ].some((needle) => lower.includes(needle));
}

export function parseGoogleBatchExecuteResponse(rpcId: string, raw: string): string {
  let trimmed = raw.trim();
  if (trimmed.startsWith(")]}'")) {
    trimmed = trimmed.slice(4).trim();
  }
  if (!trimmed) {
    throw new Error(`Google batchexecute(${rpcId}) 返回空响应`);
  }
  const lines = trimmed.replace(/\r\n/g, '\n').split('\n');
  let lastErr: GoogleBatchExecuteError | null = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('[')) continue;
    let outer: unknown;
    try {
      outer = JSON.parse(line);
    } catch {
      continue;
    }
    if (!Array.isArray(outer)) continue;
    for (const item of outer) {
      if (!Array.isArray(item) || item.length < 2) continue;
      const kind = typeof item[0] === 'string' ? item[0] : '';
      if (kind === 'wrb.fr') {
        const frameRPC = typeof item[1] === 'string' ? item[1] : '';
        if (frameRPC && frameRPC !== rpcId) continue;
        if (item.length >= 6 && item[5] != null) {
          const { code, detail } = extractGoogleBatchExecuteFrameError(item[5]);
          if (isGoogleBatchExecuteAuthError(code, detail)) {
            throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
          }
          lastErr = new GoogleBatchExecuteError(rpcId, code, detail);
          continue;
        }
        if (item.length >= 3) {
          if (typeof item[2] === 'string') return item[2];
          if (item[2] == null) return '[]';
        }
      } else if (kind === 'er') {
        const { code, detail } = extractGoogleBatchExecuteFrameError(item);
        if (isGoogleBatchExecuteAuthError(code, detail)) {
          throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
        }
        lastErr = new GoogleBatchExecuteError(rpcId, code, detail);
      }
    }
  }
  if (lastErr) throw lastErr;
  throw new Error(`Google batchexecute(${rpcId}) 响应中未找到有效 wrb.fr 数据帧`);
}

export function buildGoogleBatchExecuteRequest(
  baseURL: string,
  wiz: GoogleWizPageContext,
  sourcePath: string,
  rpcId: string,
  payload: unknown,
  rapt = '',
): { endpoint: string; encodedForm: string } {
  if (!isWizValidForWrite(wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  const payloadStr = JSON.stringify(payload);
  const envelope = [[[rpcId, payloadStr, null, 'generic']]];
  const freqStr = JSON.stringify(envelope);

  let eptZe = wiz.eptZe.trim() || '/_/AccountSettingsUi/';
  if (!eptZe.startsWith('/')) eptZe = `/${eptZe}`;
  if (!eptZe.endsWith('/')) eptZe = `${eptZe}/`;

  const query = new URLSearchParams();
  query.set('rpcids', rpcId);
  if (sourcePath.trim()) query.set('source-path', sourcePath);
  if (wiz.fSid.trim()) query.set('f.sid', wiz.fSid);
  if (wiz.bl.trim()) query.set('bl', wiz.bl);
  query.set('hl', 'en');
  query.set('_reqid', nextGoogleProtocolReqId());
  query.set('rt', 'c');
  if (rapt.trim()) query.set('rapt', rapt.trim());

  const trimmedBase = baseURL.trim().replace(/\/+$/, '');
  const endpoint = `${trimmedBase}${eptZe}data/batchexecute?${query.toString()}`;
  const form = new URLSearchParams();
  form.set('f.req', freqStr);
  form.set('at', wiz.at);
  return { endpoint, encodedForm: form.toString() };
}

export function googleProtocolBatchExecuteAt(
  client: ProtocolClientHandle,
  baseURL: string,
  wiz: GoogleWizPageContext,
  sourcePath: string,
  rpcId: string,
  payload: unknown,
  rapt = '',
): string {
  const { endpoint, encodedForm } = buildGoogleBatchExecuteRequest(
    baseURL,
    wiz,
    sourcePath,
    rpcId,
    payload,
    rapt,
  );
  const trimmedBase = baseURL.trim().replace(/\/+$/, '');
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
    'X-Same-Domain': '1',
    Origin: trimmedBase,
  };
  if (sourcePath.trim()) {
    headers.Referer = `${trimmedBase}${sourcePath}`;
  }
  let resp: ProtocolResponse;
  try {
    resp = protocolXHR(client, 'POST', endpoint, headers, encodedForm);
  } catch (err) {
    throw new Error(`请求 Google batchexecute(${rpcId}) 失败: ${errorMessage(err)}`);
  }
  const respURL = String(resp.finalUrl ?? '');
  const status = Number(resp.status ?? 0);
  if (googleProtocolIsAuthRedirect(respURL) || status === 401 || status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (status < 200 || status >= 300) {
    throw new Error(`Google batchexecute(${rpcId}) 返回异常 HTTP ${status}`);
  }
  syncProtocolSnapshot();
  return parseGoogleBatchExecuteResponse(rpcId, resp.text());
}

export function googleProtocolBatchExecute(
  client: ProtocolClientHandle,
  wiz: GoogleWizPageContext,
  sourcePath: string,
  rpcId: string,
  payload: unknown,
  rapt = '',
): string {
  return googleProtocolBatchExecuteAt(
    client,
    GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
    wiz,
    sourcePath,
    rpcId,
    payload,
    rapt,
  );
}

export function googleProtocolHasBrowser(): boolean {
  return Boolean(getBrowserNode()?.id);
}

export function googleProtocolSyncedClient(): ProtocolClientHandle | null {
  try {
    syncBrowserSessionToProtocolIfNeeded();
    return requireProtocolClient();
  } catch {
    return null;
  }
}

export function googleProtocolSyncedClientKeepBrowser(): ProtocolClientHandle | null {
  try {
    syncBrowserSessionToProtocolKeepAssist();
    return requireProtocolClient();
  } catch {
    return null;
  }
}

export function googleProtocolWrapBrowserNode(handler: () => NodeOutcome): NodeOutcome {
  let node: ControlNode;
  try {
    node = borrowBrowserForProtocol();
  } catch (err) {
    return failedOutcome(err);
  }
  // Ensure existing protocol session snapshot is available in browser if needed via borrowBrowserForProtocol.
  void node;
  try {
    return handler();
  } finally {
    try {
      syncBrowserSessionToProtocolIfNeeded();
    } catch {
      clearBrowserAssistForProtocol();
    }
  }
}

export function withBorrowedBrowserForProtocol<T>(fn: (node: ControlNode) => T): T {
  const node = borrowBrowserForProtocol();
  try {
    return fn(node);
  } finally {
    try {
      syncBrowserSessionToProtocolIfNeeded();
    } catch {
      clearBrowserAssistForProtocol();
    }
  }
}

export function extractGoogleInitDataArray(rawHTML: string, key: string): string {
  const markers = [
    `AF_initDataCallback({key: '${key}'`,
    `AF_initDataCallback({key: "${key}"`,
    `AF_initDataCallback({key:'${key}'`,
  ];
  let startIdx = -1;
  for (const marker of markers) {
    const idx = rawHTML.indexOf(marker);
    if (idx !== -1) {
      startIdx = idx + marker.length;
      break;
    }
  }
  if (startIdx === -1) {
    throw new Error(`未找到 ${key} 初始化数据块`);
  }
  let rest = rawHTML.slice(startIdx);
  const dataIdx = rest.indexOf('data:');
  if (dataIdx === -1) {
    throw new Error(`初始化数据块 ${key} 缺少 data 字段`);
  }
  rest = rest.slice(dataIdx + 'data:'.length);
  const bracketStart = rest.indexOf('[');
  if (bracketStart === -1) {
    throw new Error(`初始化数据块 ${key} 缺少数组起始符`);
  }
  rest = rest.slice(bracketStart);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) {
        return rest.slice(0, i + 1);
      }
    }
  }
  throw new Error(`初始化数据块 ${key} 数组未正常闭合`);
}

export function stripSimpleHTMLTags(raw: string): string {
  return raw.replace(/<[^>]+>/g, ' ');
}

export function decodeSimpleHTMLEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}
