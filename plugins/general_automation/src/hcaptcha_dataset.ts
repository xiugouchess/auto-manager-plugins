import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  base64ToBytes,
  browserEvalMainWorld,
  browserExecuteAction,
  browserFramesClick,
  browserFramesFetch,
  browserFramesInspect,
  browserFramesQuery,
  browserFramesScreenshot,
  browserNetworkCaptureList,
  browserNetworkCaptureReadChunk,
  browserNetworkCaptureRelease,
  browserNetworkCaptureStart,
  browserOpenURL,
  bytesToBase64,
  runtimeNow,
  runtimeSleep,
  waitUntil,
  type ControlNode,
} from '@am/compat';
import {
  HCAPTCHA_DATASET_DEFAULT_LOOPS,
  HCAPTCHA_DATASET_DEFAULT_RUNNING_TIME_SECONDS,
  MODULE_SETTING_HCAPTCHA_DATASET_LOOPS,
  MODULE_SETTING_HCAPTCHA_DATASET_PAGE_URL,
  MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES,
  MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS,
  MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR,
  MODULE_SETTING_HCAPTCHA_DATASET_SITE_KEY,
} from './contract.ts';
import { appendLog, asTaskObj, failedOutcome, getStoredBrowserNode, initializeBrowserRuntime } from './runtime.ts';

export const HCAPTCHA_DATASET_CHUNK_BYTES = 32 * 1024;
export const HCAPTCHA_DATASET_TYPES = ['image_drag_drop', 'image_label_area_select', 'image_label_binary'] as const;

type FrameInfo = {
  readable?: boolean;
  text?: string;
  url?: string;
  matchedSelectors?: string[];
  targetFound?: boolean;
  targetSelector?: string;
  targetId?: string;
  viewportWidth?: number;
  viewportHeight?: number;
};
type FrameInspection = { result?: { frames?: FrameInfo[] }; frames?: FrameInfo[] };
type FrameClickResult = {
  clicked?: boolean;
  targetFound?: boolean;
  targetSelector?: string;
  frameUrl?: string;
  frameWidth?: number;
  frameHeight?: number;
};
type FrameQueryResult = {
  targetId: string;
  found: boolean;
  url: string;
  baseUri: string;
  rect?: { x: number; y: number; width: number; height: number };
  text: string;
  selectorCounts: Record<string, number>;
  selectorTexts: Record<string, string>;
  media: Array<{ role: string; selector?: string; uri: string }>;
  resourceUrls?: string[];
};
type FrameShotResult = { targetId: string; format: string; data: string; width: number; height: number; bytes: number };
type CaptureResource = {
  resourceId: string;
  requestId: string;
  contextId: string;
  url: string;
  method: string;
  status: number;
  completed: boolean;
  mimeType: string;
  bytes: number;
};
type CaptureList = { captureId: string; active: boolean; error?: string; resources: CaptureResource[]; failedUrls?: string[] };
type Chunk = { captureId: string; resourceId: string; offset: number; nextOffset: number; totalBytes: number; done: boolean; data: string };

type PayloadTask = {
  datapoint_uri?: string;
  task_key?: string;
  entities?: Array<{ entity_id?: string; entity_uri?: string; coords?: number[]; size?: number[] }>;
};
type Payload = {
  request_type?: string;
  requester_question?: Record<string, unknown>;
  requester_question_example?: null | string | string[];
  tasklist?: PayloadTask[];
  [key: string]: unknown;
};

const HCAPTCHA_FRAME_WAIT_MS = 15_000;
const HCAPTCHA_CAPTURE_POLL_MS = 250;
const HCAPTCHA_FRAME_CLICK_ATTEMPTS = 12;
const HCAPTCHA_FRAME_QUERY = {
  hostname: 'hcaptcha.com',
  includeSubdomains: true,
  selectors: ['#checkbox', '.challenge-view', '.prompt-text', '.task-image', 'canvas', '.refresh.button'],
  maxTextLength: 8000,
};

const HCAPTCHA_CAPTURE_RULES = [
  { pathContains: '/getcaptcha/' },
  { pathSuffixes: ['/hsw.js'] },
  { hostContains: 'imgs' },
];

function moduleSettings(req: NodeRequest): Record<string, unknown> {
  return (asTaskObj(req).config?.module ?? {}) as Record<string, unknown>;
}
function text(value: unknown): string { return String(value ?? '').trim(); }
function commandResult<T>(value: unknown): T {
  if (!value || typeof value !== 'object' || !('result' in value)) throw new Error('browser command result envelope missing');
  return (value as { result: T }).result;
}
function intSetting(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(text(value));
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
export function normalizeRequesterExamples(value: Payload['requester_question_example']): string[] {
  if (value == null) return [];
  if (typeof value === 'string') return value.trim() ? [value] : [];
  if (Array.isArray(value)) return value.map(String);
  throw new Error('requester_question_example must be null, scalar, or list');
}
export function normalizeHcaptchaPrompt(payload: Payload): string {
  const value = payload.requester_question?.en;
  return typeof value === 'string' && value.trim() ? value.trim() : 'unknown';
}
function urlKey(value: string): string {
  try { const parsed = new URL(value); parsed.hash = ''; return parsed.toString(); } catch { return value; }
}
function hash(bytes: Uint8Array): string {
  return am.crypto.hash({ algorithm: 'sha256', dataBase64: bytesToBase64(bytes), outputEncoding: 'hex' }).digest;
}
function jsonBytes(value: unknown): Uint8Array { return new TextEncoder().encode(JSON.stringify(value, null, 2)); }
function extension(mime: string): string {
  const m = text(mime).toLowerCase().split(';')[0];
  if (m.includes('png')) return '.png';
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg';
  if (m.includes('webp')) return '.webp';
  if (m.includes('webm')) return '.webm';
  if (m.includes('mp4')) return '.mp4';
  return '.bin';
}
function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 24 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}
function save(path: string, bytes: Uint8Array): void {
  am.fs.writeFile({ path, dataBase64: bytesToBase64(bytes), createParents: true, atomic: true });
}
const HOMOGLYPH_FOLD: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ѕ: 's', ј: 'j', ԁ: 'd', ɡ: 'g',
  А: 'A', Е: 'E', О: 'O', Р: 'P', С: 'C', У: 'Y', Х: 'X', І: 'I', Ѕ: 'S', Ј: 'J',
  ο: 'o', α: 'a', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ρ: 'p', τ: 't', υ: 'u', χ: 'x', γ: 'y',
  Ο: 'O', Α: 'A', Ε: 'E', Ι: 'I', Κ: 'K', Ν: 'N', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X',
  һ: 'h', Н: 'H', М: 'M', В: 'B', К: 'K', Т: 'T',
};
function foldHomoglyphs(value: string): string {
  let out = '';
  for (const ch of value.normalize('NFKC')) {
    out += HOMOGLYPH_FOLD[ch] ?? ch;
  }
  return out;
}
function safePathSegment(value: string): string {
  const cleaned = value
    .replace(/[\\/]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120)
    .replace(/[.\s]+$/g, '');
  return cleaned || 'unknown';
}
export function normalizeHcaptchaPromptDir(value: string): string {
  return safePathSegment(normalizePromptText(value));
}

// ---- frame helpers (existing, kept) ----
function inspectFrames(node: ControlNode): FrameInfo[] {
  const response = browserFramesInspect(HCAPTCHA_FRAME_QUERY, node) as FrameInspection | null;
  const frames = response?.result?.frames ?? response?.frames;
  return Array.isArray(frames) ? frames : [];
}
function frameHas(frame: FrameInfo, selector: string): boolean {
  return Array.isArray(frame.matchedSelectors) && frame.matchedSelectors.includes(selector);
}
function clickableFrame(frame: FrameInfo, selector: string): boolean {
  return frame.readable === true && frame.targetFound === true && frame.targetSelector === selector && frameHas(frame, selector);
}
function promptFrame(frames: FrameInfo[]): FrameInfo | undefined {
  return frames.find((frame) => frame.readable === true && frameHas(frame, '.challenge-view') && frameHas(frame, '.prompt-text'));
}
function promptFromFrame(frame: FrameInfo): string {
  const raw = text(frame.text);
  const cut = raw.search(/Please try again\.|Skip\s+EN/i);
  return text(cut >= 0 ? raw.slice(0, cut) : raw);
}
function waitForFrame(node: ControlNode, predicate: (frames: FrameInfo[]) => FrameInfo | undefined, timeoutMs: number, description: string): FrameInfo {
  return waitUntil(timeoutMs, HCAPTCHA_CAPTURE_POLL_MS, () => predicate(inspectFrames(node)), { errorMessage: description });
}
function clickFrame(node: ControlNode, selector: string, targetId: string, method: 'native' | 'human'): FrameClickResult | null {
  const response = browserFramesClick({ hostname: 'hcaptcha.com', includeSubdomains: true, selectors: [selector], method, targetIds: [targetId] }, node) as { result?: FrameClickResult } | null;
  const result = response?.result ?? (response as FrameClickResult | null);
  return result ?? null;
}
function clickConfirmed(result: FrameClickResult | null, selector: string, frame: FrameInfo): boolean {
  return result?.clicked === true && result.targetFound === true && result.targetSelector === selector &&
    result.frameWidth === frame.viewportWidth && result.frameHeight === frame.viewportHeight;
}
function promptFrameForTarget(frames: FrameInfo[], targetId: string): FrameInfo | undefined {
  return frames.find((frame) => frame.readable === true && frame.targetId === targetId && frameHas(frame, '.challenge-view') && frameHas(frame, '.prompt-text'));
}
function refreshButtonFrame(frames: FrameInfo[], targetId: string): FrameInfo | undefined {
  return frames.find((frame) => frame.readable === true && frame.targetId === targetId && frameHas(frame, '.refresh.button'));
}
function clickFrameWhenReady(node: ControlNode, selector: string, timeoutMs: number): void {
  for (let attempt = 0; attempt < HCAPTCHA_FRAME_CLICK_ATTEMPTS; attempt += 1) {
    const frame = waitForFrame(node, (frames) => frames.find((candidate) => clickableFrame(candidate, selector)), timeoutMs, '等待 iframe 目标可点击超时: ' + selector);
    if (frame.targetId && clickConfirmed(clickFrame(node, selector, frame.targetId, 'native'), selector, frame)) return;
    const clickedAt = runtimeNow().unixMs;
    waitUntil(500, 100, () => runtimeNow().unixMs - clickedAt >= 500);
  }
  throw new Error('iframe 点击未生效: ' + selector);
}
function refreshForNewPrompt(node: ControlNode, previousPrompt: string, challengeTargetId: string, timeoutMs: number): void {
  for (let attempt = 0; attempt < HCAPTCHA_FRAME_CLICK_ATTEMPTS; attempt += 1) {
    const challenge = waitForFrame(node, (frames) => refreshButtonFrame(frames, challengeTargetId), timeoutMs, '等待 challenge iframe 的刷新按钮可点击超时');
    const clicked = clickFrame(node, '.refresh.button', challengeTargetId, 'native');
    const clickedAt = runtimeNow().unixMs;
    if (!clickConfirmed(clicked, '.refresh.button', challenge)) {
      waitUntil(500, 100, () => runtimeNow().unixMs - clickedAt >= 500);
      continue;
    }
    try {
      const transition = waitUntil(Math.min(timeoutMs, 8000), HCAPTCHA_CAPTURE_POLL_MS, () => {
        const current = promptFrameForTarget(inspectFrames(node), challengeTargetId);
        const prompt = current ? promptFromFrame(current) : '';
        if (!prompt) return runtimeNow().unixMs - clickedAt >= 1500 ? 'prompt_cleared' : undefined;
        return prompt !== previousPrompt ? 'prompt_changed' : undefined;
      }, { errorMessage: '点击 iframe 刷新后未读取到新题目' });
      if (transition === 'prompt_changed') return;
      const next = waitUntil(timeoutMs, HCAPTCHA_CAPTURE_POLL_MS, () => {
        const current = promptFrameForTarget(inspectFrames(node), challengeTargetId);
        return current ? promptFromFrame(current) || undefined : undefined;
      }, { errorMessage: '点击 iframe 刷新后未读取到新题目' });
      if (next) return;
    } catch (err) {
      if (attempt + 1 >= HCAPTCHA_FRAME_CLICK_ATTEMPTS) throw err;
    }
  }
  throw new Error('iframe 刷新点击未生效');
}

// ---- msgpack decode (payload after hsw) ----
function readMsgpack(bytes: Uint8Array): unknown {
  let pos = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const utf = new TextDecoder();
  function readStr(len: number): string {
    const s = utf.decode(bytes.subarray(pos, pos + len));
    pos += len;
    return s;
  }
  function readVal(): unknown {
    const b = bytes[pos++];
    if (b <= 0x7f) return b;
    if (b >= 0xe0) return b - 0x100;
    if (b >= 0x80 && b <= 0x8f) return readMap(b & 0x0f);
    if (b >= 0x90 && b <= 0x9f) return readArray(b & 0x0f);
    if (b >= 0xa0 && b <= 0xbf) return readStr(b & 0x1f);
    switch (b) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xc4: case 0xc5: case 0xc6: {
        const len = b === 0xc4 ? bytes[pos++] : b === 0xc5 ? (view.getUint16(pos), pos += 2, view.getUint16(pos - 2)) : (view.getUint32(pos), pos += 4, view.getUint32(pos - 4));
        const out = bytes.subarray(pos, pos + len); pos += len; return out;
      }
      case 0xca: { const v = view.getFloat32(pos); pos += 4; return v; }
      case 0xcb: { const v = view.getFloat64(pos); pos += 8; return v; }
      case 0xcc: return bytes[pos++];
      case 0xcd: { const v = view.getUint16(pos); pos += 2; return v; }
      case 0xce: { const v = view.getUint32(pos); pos += 4; return v; }
      case 0xcf: { const v = Number(view.getBigUint64(pos)); pos += 8; return v; }
      case 0xd0: { const v = view.getInt8(pos); pos += 1; return v; }
      case 0xd1: { const v = view.getInt16(pos); pos += 2; return v; }
      case 0xd2: { const v = view.getInt32(pos); pos += 4; return v; }
      case 0xd3: { const v = Number(view.getBigInt64(pos)); pos += 8; return v; }
      case 0xd9: { const len = bytes[pos++]; return readStr(len); }
      case 0xda: { const len = view.getUint16(pos); pos += 2; return readStr(len); }
      case 0xdb: { const len = view.getUint32(pos); pos += 4; return readStr(len); }
      case 0xdc: { const n = view.getUint16(pos); pos += 2; return readArray(n); }
      case 0xdd: { const n = view.getUint32(pos); pos += 4; return readArray(n); }
      case 0xde: { const n = view.getUint16(pos); pos += 2; return readMap(n); }
      case 0xdf: { const n = view.getUint32(pos); pos += 4; return readMap(n); }
      default: throw new Error('unsupported msgpack tag 0x' + b.toString(16));
    }
  }
  function readArray(n: number): unknown[] { const out: unknown[] = []; for (let i = 0; i < n; i++) out.push(readVal()); return out; }
  function readMap(n: number): Record<string, unknown> { const out: Record<string, unknown> = {}; for (let i = 0; i < n; i++) { const k = readVal(); const v = readVal(); out[String(k)] = v; } return out; }
  const root = readVal();
  void pos;
  return root;
}

// ---- network capture helpers ----
function readCaptureBytes(node: ControlNode, captureId: string, resourceId: string): Uint8Array {
  const parts: Uint8Array[] = [];
  let offset = 0;
  let total = -1;
  for (;;) {
    const chunk = browserNetworkCaptureReadChunk({ captureId, resourceId, offset }, node) as Chunk;
    const bytes = base64ToBytes(String(chunk.data ?? ''));
    if (chunk.captureId !== captureId || chunk.resourceId !== resourceId || chunk.offset !== offset ||
      chunk.nextOffset !== offset + bytes.length || chunk.nextOffset > chunk.totalBytes || bytes.length > HCAPTCHA_DATASET_CHUNK_BYTES ||
      (total >= 0 && total !== chunk.totalBytes)) throw new Error('invalid network capture chunk envelope');
    total = chunk.totalBytes;
    parts.push(bytes);
    offset = chunk.nextOffset;
    if (chunk.done) {
      if (offset !== total) throw new Error('network capture chunk done before total');
      const result = new Uint8Array(offset);
      let cursor = 0;
      for (const part of parts) { result.set(part, cursor); cursor += part.length; }
      return result;
    }
    if (!bytes.length) throw new Error('network capture chunk made no progress');
  }
}
function listCapture(node: ControlNode, captureId: string, stop = false): CaptureList {
  return browserNetworkCaptureList({ captureId, stop }, node) as CaptureList;
}
function waitForCaptureResource(node: ControlNode, captureId: string, predicate: (resource: CaptureResource) => boolean, timeoutMs: number, description: string): CaptureResource {
  return waitUntil(timeoutMs, HCAPTCHA_CAPTURE_POLL_MS, () => {
    const listed = listCapture(node, captureId);
    if (listed.error) throw new Error('network capture error: ' + listed.error);
    return listed.resources.find(predicate);
  }, { errorMessage: description });
}
function waitForCaptureResourceByUrl(node: ControlNode, captureId: string, url: string, timeoutMs: number): CaptureResource {
  const key = urlKey(url);
  return waitForCaptureResource(node, captureId, (r) => captureUrlMatches(r.url, key) && r.completed, timeoutMs, '等待网络捕获资源超时: ' + url.slice(0, 120));
}

function captureUrlMatches(rawUrl: string, key: string): boolean {
  const ru = urlKey(rawUrl);
  return ru === key || ru.startsWith(key + '.') || ru.startsWith(key + '?');
}

type LoadedResourceResult = { status?: string; data?: string; mimeType?: string; source?: string; url?: string };
function tryLoadedResource(node: ControlNode, url: string): MediaEntry | undefined {
  try {
    const res = commandResult<LoadedResourceResult>(browserExecuteAction('get_loaded_resource', { url }, 60_000, node));
    if (res && res.data && (res.status === undefined || res.status === 'ready')) {
      return { bytes: base64ToBytes(res.data), mimeType: res.mimeType || '' };
    }
  } catch (err) {
    appendLog('warn', 'get_loaded_resource 未取到 ' + url.slice(0, 120) + ': ' + (err instanceof Error ? err.message : String(err)));
  }
  return undefined;
}

function captureListAll(node: ControlNode, captureId: string): CaptureResource[] {
  const listed = listCapture(node, captureId);
  if (listed.error) throw new Error('network capture error: ' + listed.error);
  return listed.resources;
}

function captureUrlPath(raw: string): string {
  try { return new URL(raw).pathname.toLowerCase(); } catch { return raw.toLowerCase(); }
}
function captureKind(resource: CaptureResource): 'payload' | 'hsw' | 'media' | 'other' {
  const path = captureUrlPath(resource.url);
  if (path.includes('/getcaptcha/')) return 'payload';
  if (path.endsWith('/hsw.js')) return 'hsw';
  if (resource.url.includes('imgs') && path.includes('/tip/')) return 'media';
  return 'other';
}

function normalizePromptText(value: string): string {
  return foldHomoglyphs(value).replace(/\s+/g, ' ').trim().toLowerCase();
}

type PayloadCandidate = { resource: CaptureResource; bytes: Uint8Array; payload: Payload };

function tryDecodePayload(node: ControlNode, captureId: string, targetId: string, resource: CaptureResource): Payload | undefined {
  const bytes = readCaptureBytes(node, captureId, resource.resourceId);
  const mime = text(resource.mimeType).toLowerCase().split(';')[0];
  try {
    if (mime === 'application/json' || mime === 'text/plain') {
      const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Payload & { pass?: boolean };
      if (parsed.pass === true) return undefined;
      return parsed.request_config !== undefined ? parsed : undefined;
    }
    // encrypted payload: preload captured hsw.js into the challenge frame main world, call hsw(0, bytes), decode msgpack
    const hswResource = waitForCaptureResource(node, captureId, (r) =>
      captureKind(r) === 'hsw' && r.completed && r.status >= 200 && r.status < 300,
    15_000, '等待 hsw.js 网络捕获超时');
    const evalResult = browserEvalMainWorld({
      targetId: hswResource.contextId || targetId,
      script: [
        'const raw = atob(args.b64);',
        'const input = new Uint8Array(raw.length);',
        'for (let i = 0; i < raw.length; i++) input[i] = raw.charCodeAt(i);',
        'if (typeof globalThis.hsw !== "function") throw new Error("hsw is not available");',
        'const output = await globalThis.hsw(0, input);',
        'const bytes = output instanceof Uint8Array ? output : Uint8Array.from(output);',
        'let binary = ""; for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));',
        'return btoa(binary);',
      ].join('\n'),
      args: { b64: bytesToBase64(bytes) },
      preloadCapture: { captureId, resourceId: hswResource.resourceId },
    }, node) as { value?: unknown };
    const decodedB64 = typeof evalResult?.value === 'string' ? evalResult.value : '';
    if (!decodedB64) return undefined;
    const payload = readMsgpack(base64ToBytes(decodedB64)) as Payload;
    return payload.request_config !== undefined ? payload : undefined;
  } catch (err) {
    appendLog('warn', 'hcaptcha payload 解码失败，跳过候选: ' + (err instanceof Error ? err.message : String(err)));
    return undefined;
  }
}

function waitForPayloadCandidate(node: ControlNode, captureId: string, targetId: string, used: Set<string>, timeoutMs: number, expectedPrompt: string): PayloadCandidate {
  const started = runtimeNow().unixMs;
  let fallback: PayloadCandidate | undefined;
  for (;;) {
    const listed = listCapture(node, captureId);
    if (listed.error) throw new Error('network capture error: ' + listed.error);
    for (const resource of listed.resources) {
      if (captureKind(resource) !== 'payload') continue;
      if (!resource.completed || resource.status < 200 || resource.status >= 300 || used.has(resource.resourceId)) continue;
      used.add(resource.resourceId);
      const payload = tryDecodePayload(node, captureId, targetId, resource);
      if (!payload) continue;
      const candidate: PayloadCandidate = { resource, bytes: readCaptureBytes(node, captureId, resource.resourceId), payload };
      const candidatePrompt = normalizePromptText(normalizeHcaptchaPrompt(payload));
      const wanted = normalizePromptText(expectedPrompt);
      if (!wanted || candidatePrompt === wanted || wanted.includes(candidatePrompt) || candidatePrompt.includes(wanted)) return candidate;
      // a payload for another challenge prompt: keep it as fallback, but keep waiting for the matching one
      if (!fallback) fallback = candidate;
    }
    if (runtimeNow().unixMs - started >= timeoutMs) {
      if (fallback) return fallback;
      throw new Error('等待 challenge iframe 的 /getcaptcha/ 载荷超时');
    }
    runtimeSleep(HCAPTCHA_CAPTURE_POLL_MS);
  }
}

function payloadUriRefs(payload: Payload): Array<{ uri: string; example: boolean; entityIndex?: number }> {
  const refs: Array<{ uri: string; example: boolean; entityIndex?: number }> = [];
  for (const task of payload.tasklist ?? []) {
    if (text(task.datapoint_uri)) refs.push({ uri: text(task.datapoint_uri), example: false });
    (task.entities ?? []).forEach((entity, idx) => {
      if (text(entity.entity_uri)) refs.push({ uri: text(entity.entity_uri), example: false, entityIndex: idx });
    });
  }
  for (const uri of normalizeRequesterExamples(payload.requester_question_example)) {
    if (uri) refs.push({ uri, example: true });
  }
  return refs;
}

function resolveRefUri(baseUri: string, ref: string): string {
  try { return new URL(ref, baseUri).toString(); } catch { return ref; }
}

type SampleTaskFile = { relPath: string; bytes: Uint8Array };
type MediaEntry = { bytes: Uint8Array; mimeType: string };

function buildSampleFiles(
  payload: Payload,
  payloadBytes: Uint8Array,
  questionPng: Uint8Array,
  mediaByUri: Map<string, MediaEntry>,
  captureMetadata: Record<string, unknown>,
): {
  files: SampleTaskFile[];
  meta: Record<string, unknown>;
  prompt: string;
  promptRaw: string;
  promptDir: string;
  requestType: string;
  sampleId: string;
  sampleRelDir: string;
} {
  const requestType = text(payload.request_type) || 'unknown';
  const promptRaw = normalizeHcaptchaPrompt(payload);
  const prompt = normalizePromptText(promptRaw) || 'unknown';
  const promptDir = normalizeHcaptchaPromptDir(promptRaw);
  const payloadHash = hash(payloadBytes);
  const sampleId = payloadHash.slice(0, 16);
  const sampleRelDir = `${requestType}/${promptDir}/${sampleId}`;
  const datasetPath = (relPath: string): string => `${sampleRelDir}/${relPath}`;

  const files: SampleTaskFile[] = [];
  files.push({ relPath: 'captcha.json', bytes: payloadBytes });
  files.push({ relPath: 'question.png', bytes: questionPng });

  const resources: Array<Record<string, unknown>> = [];
  const examples: Array<Record<string, unknown>> = [];
  const tasklist = payload.tasklist ?? [];
  let tileCount = 0;
  let entityCount = 0;
  let backgroundCount = 0;
  let videoCount = 0;

  const addMedia = (
    bytes: Uint8Array,
    mimeType: string,
    relPath: string,
    role: string,
    extra: Record<string, unknown> = {},
  ): void => {
    files.push({ relPath, bytes });
    const size = pngSize(bytes);
    resources.push({
      role,
      sha256: hash(bytes),
      path: datasetPath(relPath),
      ...(size ? { image_size: [size.width, size.height] } : {}),
      ...extra,
    });
  };

  tasklist.forEach((task, taskIndex) => {
    const dp = text(task.datapoint_uri);
    const dpHit = dp ? mediaByUri.get(urlKey(dp)) : undefined;
    if (dpHit) {
      const ext = extension(dpHit.mimeType);
      if (requestType === 'image_label_binary') {
        tileCount += 1;
        addMedia(
          dpHit.bytes,
          dpHit.mimeType,
          `tiles/${String(tileCount).padStart(2, '0')}${ext}`,
          'tile',
          { order: tileCount, source_task_index: taskIndex },
        );
      } else if (requestType === 'image_drag_drop') {
        backgroundCount += 1;
        const rel = backgroundCount === 1 ? `background${ext}` : `background_${String(backgroundCount).padStart(2, '0')}${ext}`;
        addMedia(dpHit.bytes, dpHit.mimeType, rel, 'background', { source_task_index: taskIndex });
      } else {
        const videoMime = dpHit.mimeType.toLowerCase().includes('video') || ext === '.webm' || ext === '.mp4';
        if (videoMime) {
          videoCount += 1;
          const rel = videoCount === 1 ? `video${ext}` : `video_${String(videoCount).padStart(2, '0')}${ext}`;
          addMedia(dpHit.bytes, dpHit.mimeType, rel, 'video', { source_task_index: taskIndex });
        } else {
          backgroundCount += 1;
          const rel = backgroundCount === 1 ? `background${ext}` : `background_${String(backgroundCount).padStart(2, '0')}${ext}`;
          addMedia(dpHit.bytes, dpHit.mimeType, rel, 'background', { source_task_index: taskIndex });
        }
      }
    }
    for (const entity of task.entities ?? []) {
      const eu = text(entity.entity_uri);
      const eHit = eu ? mediaByUri.get(urlKey(eu)) : undefined;
      if (!eHit) continue;
      entityCount += 1;
      addMedia(
        eHit.bytes,
        eHit.mimeType,
        `entities/${String(entityCount - 1).padStart(2, '0')}${extension(eHit.mimeType)}`,
        'entity',
        { entity_index: entityCount - 1 },
      );
    }
  });
  normalizeRequesterExamples(payload.requester_question_example).forEach((uri, idx) => {
    const hit = mediaByUri.get(urlKey(uri));
    if (!hit) return;
    const rel = `example${idx === 0 ? '' : String(idx + 1)}${extension(hit.mimeType)}`;
    files.push({ relPath: rel, bytes: hit.bytes });
    examples.push({ path: datasetPath(rel), sha256: hash(hit.bytes) });
  });

  const qSize = pngSize(questionPng);
  const meta: Record<string, unknown> = {
    schema_version: 2,
    sample_id: sampleId,
    kind: requestType,
    prompt,
    prompt_raw: promptRaw,
    layout: requestType === 'image_label_binary' ? 'grid_3x3' : 'unclassified',
    original_task_count: tasklist.length,
    question: {
      path: datasetPath('question.png'),
      sha256: hash(questionPng),
      ...(qSize ? { image_size: [qSize.width, qSize.height] } : {}),
    },
    captcha: {
      path: datasetPath('captcha.json'),
      sha256: payloadHash,
    },
    resources,
    example: examples.length ? examples[0] : null,
    ...(examples.length > 1 ? { examples } : {}),
    capture: captureMetadata,
  };
  files.push({ relPath: 'meta.json', bytes: jsonBytes(meta) });
  return { files, meta, prompt, promptRaw, promptDir, requestType, sampleId, sampleRelDir };
}

export function executeHcaptchaDatasetInitialize(req: NodeRequest): NodeOutcome {
  return initializeBrowserRuntime(req, false);
}

export function executeHcaptchaDatasetCollection(req: NodeRequest): NodeOutcome {
  try {
    const config = moduleSettings(req);
    const pageUrl = text(config[MODULE_SETTING_HCAPTCHA_DATASET_PAGE_URL]);
    const sitekey = text(config[MODULE_SETTING_HCAPTCHA_DATASET_SITE_KEY]);
    const saveDir = text(config[MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]);
    if (!/^https?:\/\/[^\s/]+/i.test(pageUrl) || !sitekey || !saveDir) throw new Error('hcaptcha 数据集采集设置无效');
    const loops = intSetting(config[MODULE_SETTING_HCAPTCHA_DATASET_LOOPS], HCAPTCHA_DATASET_DEFAULT_LOOPS);
    const deadline = runtimeNow().unixMs + intSetting(config[MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS], HCAPTCHA_DATASET_DEFAULT_RUNNING_TIME_SECONDS) * 1000;
    const selected = Array.isArray(config[MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]) ? (config[MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES] as unknown[]).map(String) : [];
    const accepted = selected.length ? selected : [...HCAPTCHA_DATASET_TYPES];
    const node = getStoredBrowserNode();
    const remaining = () => Math.max(1, deadline - runtimeNow().unixMs);

    // 1) open the page exactly once
    browserOpenURL(pageUrl, node);

    // 2) start generic network capture BEFORE clicking the checkbox
    const capture = browserNetworkCaptureStart({ rules: HCAPTCHA_CAPTURE_RULES, maxResources: 4096, maxTotalBytes: 256 << 20 }, node) as { captureId?: string };
    const captureId = text(capture?.captureId);
    if (!captureId) throw new Error('networkCapture.start 未返回 captureId');

    try {
      // 3) click the hcaptcha checkbox to reveal the challenge iframe (existing frame path)
      clickFrameWhenReady(node, '#checkbox', Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()));

      let written = 0;
      let previousPrompt = '';
      const usedPayloads = new Set<string>();
      while (written < loops && runtimeNow().unixMs < deadline) {
        const challenge = waitForFrame(node, (frames) => {
          const current = promptFrame(frames);
          if (!current) return undefined;
          const prompt = promptFromFrame(current);
          return prompt ? { ...current, text: prompt } : undefined;
        }, Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()), '等待 challenge iframe 的题目加载超时');
        const targetId = text(challenge.targetId);
        if (!targetId) throw new Error('challenge frame 缺少 targetId');
        const prompt = promptFromFrame(challenge);

        const query = browserFramesQuery({
          targetId,
          rootSelector: '.challenge-view',
          selectors: ['.prompt-text', '.task-image', 'canvas'],
          mediaSelectors: ['.task-image'],
          includeResources: true,
        }, node) as FrameQueryResult;
        if (!query?.found) throw new Error('browser.frames.query 未找到 challenge-view');
        let domPrompt = text(query.selectorTexts?.['.prompt-text']) || text(query.text) || prompt;

        // find an unconsumed /getcaptcha/ payload belonging to this challenge frame (plain JSON or hsw-encrypted msgpack)
        const candidate = waitForPayloadCandidate(node, captureId, targetId, usedPayloads, Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()), domPrompt);
        const payload = candidate.payload;
        // the decoded payload object is the raw captcha payload stored as captcha.json
        const payloadBytes = jsonBytes(payload);

        const requestType = text(payload.request_type);
        if (!HCAPTCHA_DATASET_TYPES.includes(requestType as (typeof HCAPTCHA_DATASET_TYPES)[number])) throw new Error('unsupported hcaptcha request_type: ' + requestType);
        if (!accepted.includes(requestType)) {
          appendLog('info', 'hcaptcha 题型不在采集范围，跳过: ' + requestType);
          if (written >= loops) break;
          previousPrompt = domPrompt;
          refreshForNewPrompt(node, previousPrompt, targetId, Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()));
          continue;
        }
        const payloadPrompt = normalizeHcaptchaPrompt(payload);
        const promptMatches = (candidate: string): boolean => {
          const a = normalizePromptText(payloadPrompt);
          const b = normalizePromptText(candidate);
          return a === b || b.includes(a);
        };
        if (!promptMatches(domPrompt)) {
          // the frame text can lag behind the payload during a refresh; wait for it to settle on the payload prompt
          domPrompt = waitUntil(5000, 250, () => {
            const q = browserFramesQuery({
              targetId,
              rootSelector: '.challenge-view',
              selectors: ['.prompt-text'],
              mediaSelectors: [],
              includeResources: false,
            }, node) as FrameQueryResult;
            const t = text(q?.selectorTexts?.['.prompt-text']) || text(q?.text);
            return t && promptMatches(t) ? t : undefined;
          }, { errorMessage: 'payload prompt 与 challenge iframe 不一致: ' + payloadPrompt + ' vs ' + domPrompt });
        }
        appendLog('info', 'hcaptcha payload: ' + requestType + ' | ' + payloadPrompt.slice(0, 80) + ' | tasks=' + (payload.tasklist?.length ?? 0) + ' | uris=' + payloadUriRefs(payload).length + ' | example=' + (payload.requester_question_example == null ? 'null' : 'set'));

        // collect media referenced by the payload: from capture, or fetch inside the frame to trigger a capture
        const mediaByUri = new Map<string, MediaEntry>();
        const baseUri = text(query.baseUri) || text(query.url);
        const pendingMedia = new Map<string, string>();
        for (const ref of payloadUriRefs(payload)) {
          const resolved = resolveRefUri(baseUri, ref.uri);
          const key = urlKey(resolved);
          if (!mediaByUri.has(key) && !pendingMedia.has(key)) pendingMedia.set(key, resolved);
        }
        // the challenge's media responses arrive over the next few seconds; wait for the whole batch together
        const mediaDeadline = runtimeNow().unixMs + Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining());
        while (pendingMedia.size > 0 && runtimeNow().unixMs < mediaDeadline) {
          const listed = captureListAll(node, captureId);
          for (const [key, resolved] of [...pendingMedia]) {
            void resolved;
            const hit = listed.find((r) => {
              const ru = urlKey(r.url);
              return (ru === key || ru.startsWith(key + '.') || ru.startsWith(key + '?')) && r.completed && r.status >= 200 && r.status < 300;
            });
            if (!hit) continue;
            mediaByUri.set(key, { bytes: readCaptureBytes(node, captureId, hit.resourceId), mimeType: hit.mimeType || '' });
            pendingMedia.delete(key);
          }
          if (pendingMedia.size > 0) runtimeSleep(HCAPTCHA_CAPTURE_POLL_MS);
        }
        for (const [key, resolved] of [...pendingMedia]) {
          // may already be loaded in the page (e.g. CSS background example image); read its original bytes
          const loaded = tryLoadedResource(node, resolved);
          if (loaded) {
            mediaByUri.set(key, loaded);
            pendingMedia.delete(key);
          }
        }
        if (pendingMedia.size > 0) {
          appendLog('warn', '尚未在捕获中见到的媒体: ' + [...pendingMedia.values()].map((u) => u.slice(-70)).join(' | '));
        }
        for (const [key, resolved] of [...pendingMedia]) {
          // not requested by the page: fetch inside the challenge frame so the capture session sees it
          try {
            browserFramesFetch({ targetId, url: resolved, credentials: 'include' }, node);
            const captured = waitForCaptureResourceByUrl(node, captureId, resolved, Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()));
            mediaByUri.set(key, { bytes: readCaptureBytes(node, captureId, captured.resourceId), mimeType: captured.mimeType || '' });
            pendingMedia.delete(key);
          } catch (err) {
            appendLog('warn', '资源未取到，跳过 ' + resolved.slice(-80) + ': ' + (err instanceof Error ? err.message : String(err)));
          }
        }

        // screenshot the challenge view via the frame primitive (not a full-page screenshot)
        const shot = browserFramesScreenshot({ targetId, selector: '.challenge-view' }, node) as FrameShotResult;
        if (!shot?.data) throw new Error('browser.frames.screenshot 未返回题图');
        const questionPng = base64ToBytes(shot.data);

        const captureMetadata = {
          challenge_url: text(challenge.url),
          frame_target_id: targetId,
          captured_at: runtimeNow().unixMs,
          task_keys: (payload.tasklist ?? []).map((t) => t.task_key ?? '').filter(Boolean),
          datapoint_uris: (payload.tasklist ?? []).map((t) => t.datapoint_uri ?? '').filter(Boolean),
          ...(pendingMedia.size > 0 ? { unresolved_media: [...pendingMedia.values()] } : {}),
        };
        const built = buildSampleFiles(payload, payloadBytes, questionPng, mediaByUri, captureMetadata);
        const rootDir = saveDir.replace(/[\\/]+$/, '');
        const prefix = rootDir + '/' + built.sampleRelDir;
        for (const file of built.files) save(prefix + '/' + file.relPath, file.bytes);
        appendLog('info', 'hcaptcha 数据集样本已保存: ' + built.sampleId + ' ' + built.requestType + ' ' + built.prompt.slice(0, 120));
        written += 1;
        if (written >= loops) break;
        previousPrompt = payloadPrompt || domPrompt;
        refreshForNewPrompt(node, previousPrompt, targetId, Math.min(HCAPTCHA_FRAME_WAIT_MS, remaining()));
      }
      if (written < loops) return failedOutcome(new Error('已保存 ' + written + ' 条样本，未达到目标 ' + loops + ' 条'));
      return { status: 'complete', resultCode: 'success', resultMessage: '已写入 ' + written + ' 个 hcaptcha 数据集样本。' };
    } finally {
      browserNetworkCaptureRelease(captureId, node);
    }
  } catch (err) {
    return failedOutcome(err);
  }
}
