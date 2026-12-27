import { AmError } from '@am/sdk';
import { httpRequest, runtimeNow, utf8ToBytes } from '@am/compat';
import type { ProxyBinding } from './runtime.ts';

export interface OciCredentials {
  user: string;
  fingerprint: string;
  tenancy: string;
  region: string;
  privateKeyPem: string;
  compartmentId: string;
}

export interface OciApiResponse<T = unknown> {
  status: number;
  headers: Record<string, string[]>;
  rawText: string;
  data: T | null;
  errorCode: string;
  errorMessage: string;
}

export class OciApiError extends AmError {
  readonly status: number;
  readonly ociCode: string;
  readonly ociMessage: string;

  constructor(status: number, ociCode: string, message: string, ociMessage = '') {
    super(ociCode || `OCI_HTTP_${status}`, message);
    this.status = status;
    this.ociCode = ociCode;
    this.ociMessage = ociMessage;
  }
}

const RFC1123_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const RFC1123_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Format Unix milliseconds as RFC 1123 GMT date string (`Fri, 25 Dec 2026 18:00:00 GMT`).
 */
export function formatRfc1123Utc(unixMs: number): string {
  const d = new Date(unixMs);
  return (
    `${RFC1123_DAYS[d.getUTCDay()]}, ${pad2(d.getUTCDate())} ${RFC1123_MONTHS[d.getUTCMonth()]} ` +
    `${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())} GMT`
  );
}

/**
 * Normalize an RSA/PKCS#8 PEM private key (restoring standard 64-char line breaks if collapsed).
 */
export function normalizePrivateKeyPem(raw: string): string {
  const trimmed = String(raw ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!trimmed) {
    throw new AmError('MISSING_PRIVATE_KEY', '请填写 Oracle API 私钥');
  }
  if (/ENCRYPTED/i.test(trimmed)) {
    throw new AmError(
      'ENCRYPTED_PRIVATE_KEY_UNSUPPORTED',
      '暂不支持带密码加密的 PEM 私钥，请提供无密码保护的 OCI API 私钥',
    );
  }
  const match = /-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----([\s\S]+?)-----END \1-----/.exec(trimmed);
  if (!match) {
    throw new AmError(
      'INVALID_PRIVATE_KEY',
      'Oracle API 私钥格式无效，需包含完整的 -----BEGIN PRIVATE KEY----- 或 -----BEGIN RSA PRIVATE KEY----- PEM 内容',
    );
  }
  const label = match[1];
  const body = match[2].replace(/\s+/g, '');
  if (!body || !/^[A-Za-z0-9+/=]+$/.test(body)) {
    throw new AmError('INVALID_PRIVATE_KEY', 'Oracle API 私钥 Base64 内容无效');
  }
  const lines: string[] = [];
  for (let i = 0; i < body.length; i += 64) {
    lines.push(body.slice(i, i + 64));
  }
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

export function httpProxyArgFromBinding(binding: ProxyBinding | null | undefined): string {
  if (!binding?.enabled) return '';
  const key = String(binding.key ?? '').trim();
  if (key.startsWith('am-proxy-ref:')) {
    return key;
  }
  const host = String(binding.host ?? '').trim();
  const port = Number(binding.port ?? 0);
  if (!host || !Number.isFinite(port) || port <= 0) {
    return '';
  }
  const scheme = String(binding.scheme ?? '').trim() || 'http';
  const username = String(binding.username ?? '').trim();
  const password = String(binding.password ?? '').trim();
  const auth = username
    ? `${encodeURIComponent(username)}${password ? `:${encodeURIComponent(password)}` : ''}@`
    : '';
  return `${scheme}://${auth}${host}:${port}`;
}

export function buildOciSignedHeaders(params: {
  credentials: OciCredentials;
  method: string;
  url: string;
  body?: string;
  nowMs?: number;
}): Record<string, string> {
  const method = params.method.toUpperCase();
  const parsedUrl = new URL(params.url);
  const requestTarget = `${method.toLowerCase()} ${parsedUrl.pathname}${parsedUrl.search}`;
  const host = parsedUrl.host;
  const dateHeader = formatRfc1123Utc(params.nowMs ?? runtimeNow().unixMs);

  const signingParts: string[] = [
    `(request-target): ${requestTarget}`,
    `date: ${dateHeader}`,
    `host: ${host}`,
  ];
  const signedHeaderNames: string[] = ['(request-target)', 'date', 'host'];
  const headers: Record<string, string> = {
    Accept: 'application/json',
    date: dateHeader,
  };

  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    const bodyStr = params.body ?? '';
    const contentLength = String(utf8ToBytes(bodyStr).length);
    const contentType = 'application/json';
    const contentSha256 = am.crypto.hash({
      algorithm: 'sha256',
      data: bodyStr,
      outputEncoding: 'base64',
    }).digest;
    headers['content-type'] = contentType;
    headers['content-length'] = contentLength;
    headers['x-content-sha256'] = contentSha256;
    signingParts.push(
      `content-length: ${contentLength}`,
      `content-type: ${contentType}`,
      `x-content-sha256: ${contentSha256}`,
    );
    signedHeaderNames.push('content-length', 'content-type', 'x-content-sha256');
  }

  const signingString = signingParts.join('\n');
  const signature = am.crypto.sign({
    algorithm: 'rsa-sha256',
    privateKeyPem: params.credentials.privateKeyPem,
    data: signingString,
    outputEncoding: 'base64',
  }).signature;

  const keyId = `${params.credentials.tenancy}/${params.credentials.user}/${params.credentials.fingerprint}`;
  headers.authorization =
    `Signature version="1",keyId="${keyId}",algorithm="rsa-sha256",` +
    `headers="${signedHeaderNames.join(' ')}",signature="${signature}"`;
  return headers;
}

export function ociRequest<T = unknown>(params: {
  credentials: OciCredentials;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  service: 'identity' | 'iaas';
  path: string;
  body?: unknown;
  proxy?: ProxyBinding | null;
  timeoutMs?: number;
  retryToken?: string;
}): OciApiResponse<T> {
  const baseUrl = `https://${params.service}.${params.credentials.region}.oraclecloud.com`;
  const url = `${baseUrl}${params.path}`;
  const bodyStr = params.body !== undefined ? JSON.stringify(params.body) : undefined;
  const headers = buildOciSignedHeaders({
    credentials: params.credentials,
    method: params.method,
    url,
    body: bodyStr,
  });
  const retryToken = String(params.retryToken ?? '').trim();
  if (retryToken) {
    headers['opc-retry-token'] = retryToken;
  }
  const proxyArg = httpProxyArgFromBinding(params.proxy);
  const resp = httpRequest({
    method: params.method,
    url,
    headers,
    ...(bodyStr !== undefined ? { body: bodyStr } : {}),
    timeoutMs: params.timeoutMs ?? 30_000,
    ...(proxyArg ? { proxy: proxyArg } : {}),
  });

  const rawText = resp.text();
  let parsed: unknown = null;
  if (rawText.trim() !== '') {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }
  const errObj =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  const errorCode = errObj && typeof errObj.code === 'string' ? errObj.code.trim() : '';
  const rawErrorMessage = errObj && typeof errObj.message === 'string' ? errObj.message : '';
  const errorMessage = rawErrorMessage.trim();

  if (resp.status < 200 || resp.status >= 300) {
    const detail = errorMessage || rawText.slice(0, 300) || `HTTP ${resp.status}`;
    const codeTag = errorCode ? ` (${errorCode})` : '';
    throw new OciApiError(resp.status, errorCode, `OCI API 请求失败 [${resp.status}]${codeTag}: ${detail}`, rawErrorMessage);
  }

  return {
    status: resp.status,
    headers: resp.headers,
    rawText,
    data: parsed as T | null,
    errorCode,
    errorMessage,
  };
}
