import { bytesToBase64, type ProtocolClientHandle } from '@am/compat';
import {
  ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED,
  GOOGLE_PROTOCOL_CLOUD_SHELL_BASE_URL,
  googleDeviceJSONInt,
  protocolIsAuthRedirect,
  protocolNavigate,
} from './protocol_client.ts';
import { isGoogleProxySwitchableError } from './open_login_page.ts';
import { errorMessage, firstNonEmptyString } from '../runtime.ts';

const GOOGLE_CLOUD_SHELL_SETUP_ERROR_CODE_ACCESS_LEVEL_UPLEVEL = 12;
const GOOGLE_CLOUD_SHELL_SETUP_ERROR_CODE_UPLEVEL_NAME = 'ACCESS_LEVEL_UPLEVEL_REQUIRED';

export interface GoogleGCPProtocolProbeResult {
  needsVerify: boolean;
  uplevelUri: string;
  debugReason: string;
}

export class GoogleCloudShellSetupSessionHTTPError extends Error {
  readonly statusCode: number;
  readonly bodySnippet: string;

  constructor(statusCode: number, bodySnippet: string) {
    const trimmed = String(bodySnippet ?? '').trim();
    super(
      trimmed
        ? `Cloud Shell setupsession 返回 HTTP ${statusCode}（${trimmed}）`
        : `Cloud Shell setupsession 返回 HTTP ${statusCode}`,
    );
    this.name = 'GoogleCloudShellSetupSessionHTTPError';
    this.statusCode = statusCode;
    this.bodySnippet = bodySnippet;
  }
}

// --- Pure BigInt NIST P-256 ephemeral SSH public key generator (ES2020-safe) ---

const P256_P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const P256_GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n;
const P256_GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n;

function modP(a: bigint): bigint {
  const r = a % P256_P;
  return r >= 0n ? r : r + P256_P;
}

function modInvP(a: bigint): bigint {
  let t = 0n;
  let newT = 1n;
  let r = P256_P;
  let newR = modP(a);
  while (newR !== 0n) {
    const q = r / newR;
    [t, newT] = [newT, t - q * newT];
    [r, newR] = [newR, r - q * newR];
  }
  return t >= 0n ? t : t + P256_P;
}

interface JacobianPoint {
  x: bigint;
  y: bigint;
  z: bigint;
}

function p256Double(pt: JacobianPoint): JacobianPoint {
  if (pt.z === 0n || pt.y === 0n) return { x: 0n, y: 1n, z: 0n };
  const s = modP(4n * pt.x * pt.y * pt.y);
  const z2 = modP(pt.z * pt.z);
  const z4 = modP(z2 * z2);
  // a = -3 mod p -> 3 * (X - Z^2) * (X + Z^2)
  const m = modP(3n * modP(pt.x - z2) * modP(pt.x + z2));
  const x3 = modP(m * m - 2n * s);
  const y2 = modP(pt.y * pt.y);
  const y3 = modP(m * modP(s - x3) - 8n * modP(y2 * y2));
  const z3 = modP(2n * pt.y * pt.z);
  void z4;
  return { x: x3, y: y3, z: z3 };
}

function p256Add(p1: JacobianPoint, p2: JacobianPoint): JacobianPoint {
  if (p1.z === 0n) return p2;
  if (p2.z === 0n) return p1;
  const z1z1 = modP(p1.z * p1.z);
  const z2z2 = modP(p2.z * p2.z);
  const u1 = modP(p1.x * z2z2);
  const u2 = modP(p2.x * z1z1);
  const s1 = modP(p1.y * p2.z * z2z2);
  const s2 = modP(p2.y * p1.z * z1z1);
  if (u1 === u2) {
    if (s1 === s2) return p256Double(p1);
    return { x: 0n, y: 1n, z: 0n };
  }
  const h = modP(u2 - u1);
  const i = modP(4n * h * h);
  const j = modP(h * i);
  const r = modP(2n * modP(s2 - s1));
  const v = modP(u1 * i);
  const x3 = modP(r * r - j - 2n * v);
  const y3 = modP(r * modP(v - x3) - 2n * s1 * j);
  const z3 = modP((modP(p1.z + p2.z) * modP(p1.z + p2.z) - z1z1 - z2z2) * h);
  return { x: x3, y: y3, z: z3 };
}

function p256ScalarBaseMult(k: bigint): { x: bigint; y: bigint } {
  let acc: JacobianPoint = { x: 0n, y: 1n, z: 0n };
  let cur: JacobianPoint = { x: P256_GX, y: P256_GY, z: 1n };
  let s = k;
  while (s > 0n) {
    if ((s & 1n) === 1n) {
      acc = p256Add(acc, cur);
    }
    cur = p256Double(cur);
    s >>= 1n;
  }
  const zInv = modInvP(acc.z);
  const zInv2 = modP(zInv * zInv);
  const zInv3 = modP(zInv2 * zInv);
  return {
    x: modP(acc.x * zInv2),
    y: modP(acc.y * zInv3),
  };
}

function randomP256Scalar(): bigint {
  let k = 0n;
  for (let i = 0; i < 8; i++) {
    k = (k << 32n) | BigInt(Math.floor(Math.random() * 0x100000000));
  }
  try {
    const entropy = am.crypto.hash({
      algorithm: 'sha256',
      data: `${Date.now()}:${Math.random()}:${k.toString(16)}`,
      outputEncoding: 'hex',
    }) as { digest?: string };
    if (entropy && typeof entropy.digest === 'string' && /^[0-9a-f]{64}$/i.test(entropy.digest)) {
      k ^= BigInt(`0x${entropy.digest}`);
    }
  } catch {
    // fallback to Math.random bits only
  }
  const scalar = (k % (P256_N - 1n)) + 1n;
  return scalar;
}

function bigIntTo32Bytes(n: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let cur = n;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(cur & 0xffn);
    cur >>= 8n;
  }
  return out;
}

function appendSSHString(chunks: Uint8Array[], data: Uint8Array): void {
  const header = new Uint8Array(4);
  const view = new DataView(header.buffer);
  view.setUint32(0, data.length, false);
  chunks.push(header, data);
}

export function generateEphemeralCloudShellSSHPubKeyBase64(): string {
  const pub = p256ScalarBaseMult(randomP256Scalar());
  const pubBytes = new Uint8Array(65);
  pubBytes[0] = 0x04;
  pubBytes.set(bigIntTo32Bytes(pub.x), 1);
  pubBytes.set(bigIntTo32Bytes(pub.y), 33);

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  appendSSHString(chunks, enc.encode('ecdsa-sha2-nistp256'));
  appendSSHString(chunks, enc.encode('nistp256'));
  appendSSHString(chunks, pubBytes);

  let total = 0;
  for (const c of chunks) total += c.length;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return bytesToBase64(merged);
}

export function stripGoogleXSSIPrefix(raw: string): string {
  let trimmed = String(raw ?? '').trim();
  if (trimmed.startsWith(")]}'")) {
    trimmed = trimmed.slice(4).replace(/^[,\r\n ]+/, '');
  }
  return trimmed;
}

export function summarizeGoogleProtocolBodySnippet(raw: string, maxRunes = 180): string {
  const cleaned = stripGoogleXSSIPrefix(raw);
  if (!cleaned) return '';
  const collapsed = cleaned.trim().split(/\s+/).join(' ');
  const runes = Array.from(collapsed);
  if (maxRunes > 0 && runes.length > maxRunes) {
    return `${runes.slice(0, maxRunes).join('')}...`;
  }
  return collapsed;
}

export function parseGoogleCloudShellXSRFToken(raw: string): string {
  const cleaned = stripGoogleXSSIPrefix(raw);
  let arr: unknown;
  try {
    arr = JSON.parse(cleaned);
  } catch (err) {
    throw new Error(`解析 Cloud Shell /newtoken 响应失败: ${errorMessage(err)}`);
  }
  if (!Array.isArray(arr)) {
    throw new Error('解析 Cloud Shell /newtoken 响应失败: 响应不是 JSON 数组');
  }
  if (arr.length >= 2 && typeof arr[1] === 'string' && arr[1].trim()) {
    return arr[1].trim();
  }
  if (arr.length === 1 && typeof arr[0] === 'string' && arr[0].trim() && arr[0] !== 'ssh.nxt') {
    return arr[0].trim();
  }
  throw new Error('Cloud Shell /newtoken 响应中缺少有效 XSRF Token');
}

function isCloudShellUplevelErrorCode(v: unknown): boolean {
  if (typeof v === 'number' && Number.isFinite(v)) {
    return Math.trunc(v) === GOOGLE_CLOUD_SHELL_SETUP_ERROR_CODE_ACCESS_LEVEL_UPLEVEL;
  }
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (trimmed.toUpperCase() === GOOGLE_CLOUD_SHELL_SETUP_ERROR_CODE_UPLEVEL_NAME) {
      return true;
    }
    const n = Number.parseInt(trimmed, 10);
    if (Number.isFinite(n) && String(n) === trimmed && n === GOOGLE_CLOUD_SHELL_SETUP_ERROR_CODE_ACCESS_LEVEL_UPLEVEL) {
      return true;
    }
  }
  return false;
}

function isValidGoogleUplevelURI(raw: string): boolean {
  try {
    const parsed = new URL(String(raw ?? '').trim());
    if (parsed.protocol.toLowerCase() !== 'https:') return false;
    const host = parsed.hostname.trim().toLowerCase();
    return host === 'accounts.google.com' || host.endsWith('.google.com');
  } catch {
    return false;
  }
}

function matchCloudShellUplevelObject(
  obj: Record<string, unknown>,
): { uri: string; reason: string; matched: boolean } {
  let codeMatched = false;
  for (const key of ['errorCode', 'error_code']) {
    if (key in obj && isCloudShellUplevelErrorCode(obj[key])) {
      codeMatched = true;
      break;
    }
  }
  let rawURI = '';
  for (const key of ['uplevelUri', 'uplevel_uri', 'accessLevelUplevelUri']) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      rawURI = val.trim();
      break;
    }
  }
  if (!codeMatched || !isValidGoogleUplevelURI(rawURI)) {
    return { uri: '', reason: '', matched: false };
  }
  let reason = '';
  for (const key of ['debugMessage', 'debug_message', 'message']) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      reason = val.trim();
      break;
    }
  }
  return { uri: rawURI, reason, matched: true };
}

function matchCloudShellUplevelArray(
  arr: unknown[],
): { uri: string; reason: string; matched: boolean } {
  for (let i = 0; i + 1 < arr.length; i++) {
    if (!isCloudShellUplevelErrorCode(arr[i])) continue;
    const rawURI = arr[i + 1];
    if (typeof rawURI !== 'string' || !isValidGoogleUplevelURI(rawURI)) continue;
    let reason = '';
    if (i > 0 && typeof arr[i - 1] === 'string') {
      reason = arr[i - 1] as string;
      reason = reason.trim();
    }
    return { uri: rawURI.trim(), reason, matched: true };
  }
  return { uri: '', reason: '', matched: false };
}

function findCloudShellUplevelError(v: unknown): { uri: string; reason: string; matched: boolean } {
  if (Array.isArray(v)) {
    const direct = matchCloudShellUplevelArray(v);
    if (direct.matched) return direct;
    for (const child of v) {
      const hit = findCloudShellUplevelError(child);
      if (hit.matched) return hit;
    }
  } else if (v && typeof v === 'object') {
    const rec = v as Record<string, unknown>;
    const direct = matchCloudShellUplevelObject(rec);
    if (direct.matched) return direct;
    for (const child of Object.values(rec)) {
      const hit = findCloudShellUplevelError(child);
      if (hit.matched) return hit;
    }
  }
  return { uri: '', reason: '', matched: false };
}

export function parseGoogleCloudShellSetupSessionUplevelError(raw: string): {
  uplevelUri: string;
  debugReason: string;
  matched: boolean;
} {
  const cleaned = stripGoogleXSSIPrefix(raw);
  if (!cleaned) {
    return { uplevelUri: '', debugReason: '', matched: false };
  }
  let root: unknown;
  try {
    root = JSON.parse(cleaned);
  } catch {
    return { uplevelUri: '', debugReason: '', matched: false };
  }
  const hit = findCloudShellUplevelError(root);
  return { uplevelUri: hit.uri, debugReason: hit.reason, matched: hit.matched };
}

export function isGoogleGCPProtocolProxyRetryableError(err: unknown): boolean {
  if (!err) return false;
  if (isGoogleProxySwitchableError(err)) return true;
  return (
    err instanceof GoogleCloudShellSetupSessionHTTPError &&
    (err.statusCode === 403 || err.statusCode >= 500)
  );
}

export function protocolProbeGCPCloudShell(
  client: ProtocolClientHandle,
): GoogleGCPProtocolProbeResult {
  const baseURL = GOOGLE_PROTOCOL_CLOUD_SHELL_BASE_URL.replace(/\/+$/, '');
  const entryURL = `${baseURL}/?hl=en&show=terminal`;

  let initResp;
  try {
    initResp = protocolNavigate(client, entryURL);
  } catch (err) {
    throw new Error(`访问 Cloud Shell 入口失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(initResp.finalUrl)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (initResp.status !== 200) {
    throw new Error(`Cloud Shell 入口返回 HTTP ${initResp.status}`);
  }
  if (!initResp.text().includes('CSH_SERVER_VARS')) {
    throw new Error('Cloud Shell 入口未返回已登录会话配置');
  }

  let tokResp;
  try {
    tokResp = client.request({
      method: 'GET',
      url: `${baseURL}/newtoken?authuser=0`,
      headers: {
        Referer: entryURL,
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
  } catch (err) {
    throw new Error(`获取 Cloud Shell XSRF Token 失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(tokResp.finalUrl)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (tokResp.status !== 200) {
    throw new Error(`Cloud Shell /newtoken 返回 HTTP ${tokResp.status}`);
  }
  const xsrfToken = parseGoogleCloudShellXSRFToken(tokResp.text());

  const pubKeyB64 = generateEphemeralCloudShellSSHPubKeyBase64();
  const setupPayload = JSON.stringify([null, [false], [2, pubKeyB64]]);

  let setupResp;
  try {
    setupResp = client.request({
      method: 'POST',
      url: `${baseURL}/cloudshell/setupsession?authuser=0&token=${encodeURIComponent(xsrfToken)}`,
      headers: {
        'Content-Type': 'application/json',
        Origin: baseURL,
        Referer: entryURL,
      },
      body: setupPayload,
    });
  } catch (err) {
    throw new Error(`请求 Cloud Shell setupsession 失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(setupResp.finalUrl)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (setupResp.status === 200) {
    return { needsVerify: false, uplevelUri: '', debugReason: '' };
  }

  const parsed = parseGoogleCloudShellSetupSessionUplevelError(setupResp.text());
  if (parsed.matched) {
    return {
      needsVerify: true,
      uplevelUri: parsed.uplevelUri,
      debugReason: parsed.debugReason,
    };
  }
  throw new GoogleCloudShellSetupSessionHTTPError(
    setupResp.status,
    summarizeGoogleProtocolBodySnippet(setupResp.text(), 180),
  );
}

// Re-export googleDeviceJSONInt dependency anchor
export { googleDeviceJSONInt, firstNonEmptyString };
