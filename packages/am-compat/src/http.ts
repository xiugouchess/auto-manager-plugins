import { AmError } from '@am/sdk';
import { base64ToBytes, bytesToBase64, bytesToUtf8 } from './encoding.ts';

export interface HttpRequestOptions {
  method?: string;
  url: string;
  headers?: Record<string, string | string[]>;
  body?: string;
  bodyBytes?: Uint8Array;
  bodyBase64?: string;
  json?: unknown;
  timeoutMs?: number;
  followRedirects?: boolean;
  proxy?: string;
  responseMode?: 'base64' | 'blob';
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Record<string, string[]>;
  readonly finalUrl: string;
  readonly bodyBytes: Uint8Array;
  readonly blobId?: string;
  readonly size?: number;
  readonly sha256?: string;
  text(): string;
  json<T = unknown>(): T;
  header(name: string): string;
  headerValues(name: string): string[];
}

function hasHeaderIgnoreCase(headers: Record<string, string | string[]>, target: string): boolean {
  const lower = target.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower);
}

export function getHeaderValues(
  headers: Record<string, string | string[]> | undefined | null,
  name: string,
): string[] {
  if (!headers) {
    return [];
  }
  const lower = name.toLowerCase();
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      if (Array.isArray(val)) {
        return val.map((v) => String(v));
      }
      return val === undefined || val === null ? [] : [String(val)];
    }
  }
  return [];
}

export function getHeader(
  headers: Record<string, string | string[]> | undefined | null,
  name: string,
): string {
  const values = getHeaderValues(headers, name);
  return values.length > 0 ? values[0] : '';
}

function normalizeHeadersMap(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const out: Record<string, string[]> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(val)) {
      out[key] = val.map((item) => String(item));
    } else if (val !== undefined && val !== null) {
      out[key] = [String(val)];
    }
  }
  return out;
}

function normalizeRequestBody(
  options: {
    body?: string;
    bodyBytes?: Uint8Array;
    bodyBase64?: string;
    json?: unknown;
  },
  headers: Record<string, string | string[]>,
): { body?: string; bodyBase64?: string } {
  const provided =
    (options.body !== undefined ? 1 : 0) +
    (options.bodyBytes !== undefined ? 1 : 0) +
    (options.bodyBase64 !== undefined ? 1 : 0) +
    (options.json !== undefined ? 1 : 0);
  if (provided > 1) {
    throw new AmError(
      'INVALID_ARGUMENT',
      'Specify at most one of body, bodyBytes, bodyBase64, or json',
    );
  }
  if (options.json !== undefined) {
    if (!hasHeaderIgnoreCase(headers, 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
    return { body: JSON.stringify(options.json) };
  }
  if (options.bodyBytes !== undefined) {
    return { bodyBase64: bytesToBase64(options.bodyBytes) };
  }
  return { body: options.body, bodyBase64: options.bodyBase64 };
}

/**
 * Perform an HTTP request via `am.http.request`, supporting JSON/bytes bodies and `base64`/`blob` response modes.
 */
export function httpRequest(options: HttpRequestOptions): HttpResponse {
  const headers: Record<string, string | string[]> = options.headers ? { ...options.headers } : {};
  const { body, bodyBase64 } = normalizeRequestBody(options, headers);

  const rawResp = am.http.request({
    method: options.method,
    url: options.url,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body,
    bodyBase64,
    timeoutMs: options.timeoutMs,
    followRedirects: options.followRedirects,
    proxy: options.proxy,
    responseMode: options.responseMode,
  });

  const respHeaders = normalizeHeadersMap(rawResp.headers);
  const bodyBytes =
    options.responseMode === 'blob'
      ? new Uint8Array(0)
      : rawResp.bodyBase64
        ? base64ToBytes(rawResp.bodyBase64)
        : new Uint8Array(0);

  return {
    status: rawResp.status,
    headers: respHeaders,
    finalUrl: rawResp.finalUrl ?? options.url,
    bodyBytes,
    blobId: rawResp.blobId,
    size: rawResp.size,
    sha256: rawResp.sha256,
    text(): string {
      return bytesToUtf8(bodyBytes);
    },
    json<T = unknown>(): T {
      return JSON.parse(bytesToUtf8(bodyBytes)) as T;
    },
    header(name: string): string {
      return getHeader(respHeaders, name);
    },
    headerValues(name: string): string[] {
      return getHeaderValues(respHeaders, name);
    },
  };
}

export function httpGet(
  url: string,
  options?: Omit<HttpRequestOptions, 'url' | 'method'>,
): HttpResponse {
  return httpRequest({ ...options, url, method: 'GET' });
}

export function httpPost(
  url: string,
  options?: Omit<HttpRequestOptions, 'url' | 'method'>,
): HttpResponse {
  return httpRequest({ ...options, url, method: 'POST' });
}

export interface ProtocolCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string;
  session?: boolean;
  expirationDate?: number;
  [key: string]: unknown;
}

export interface ProtocolClientConfig {
  baseUrl?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  proxy?: Record<string, unknown>;
  snapshot?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ProtocolRequestOptions {
  kind?: string;
  method?: string;
  url: string;
  headers?: Record<string, string | string[]>;
  body?: string;
  bodyBytes?: Uint8Array;
  bodyBase64?: string;
  json?: unknown;
  followRedirects?: boolean;
  cookieContext?: unknown;
  timeoutMs?: number;
}

export interface ProtocolResponse {
  readonly status: number;
  readonly headers: Record<string, string[]>;
  readonly bodyBytes: Uint8Array;
  readonly finalUrl: string;
  readonly cookies: ProtocolCookie[];
  text(): string;
  json<T = unknown>(): T;
  header(name: string): string;
  headerValues(name: string): string[];
}

export interface ProtocolClientHandle {
  readonly handle: string;
  request(options: ProtocolRequestOptions): ProtocolResponse;
  snapshot<T = Record<string, unknown>>(): T;
  replaceWebSession(snapshot: unknown): void;
  close(): void;
}

function normalizeCookieList(raw: unknown): ProtocolCookie[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is ProtocolCookie => Boolean(item && typeof item === 'object'));
}

/**
 * Find a cookie by name (case-sensitive, matching HTTP cookie semantics).
 */
export function findCookie(cookies: ProtocolCookie[], name: string): ProtocolCookie | undefined {
  return cookies.find((c) => c.name === name);
}

/**
 * Read a cookie value by name, returning `fallback` if absent.
 */
export function getCookieValue(
  cookies: ProtocolCookie[],
  name: string,
  fallback = '',
): string {
  return findCookie(cookies, name)?.value ?? fallback;
}

/**
 * Format cookies as a standard `Cookie` request header string (`name=value; ...`).
 */
export function buildCookieHeader(cookies: ProtocolCookie[]): string {
  return cookies
    .filter((c) => c.name !== '')
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

/**
 * Extract all cookies from a webSession snapshot (`cookies` map keyed by origin) into a flat array.
 */
export function extractSnapshotCookies(snapshot: unknown): ProtocolCookie[] {
  if (!snapshot || typeof snapshot !== 'object') {
    return [];
  }
  const cookiesMap = (snapshot as { cookies?: unknown }).cookies;
  if (Array.isArray(cookiesMap)) {
    return normalizeCookieList(cookiesMap);
  }
  if (!cookiesMap || typeof cookiesMap !== 'object') {
    return [];
  }
  const out: ProtocolCookie[] = [];
  for (const list of Object.values(cookiesMap as Record<string, unknown>)) {
    if (Array.isArray(list)) {
      out.push(...normalizeCookieList(list));
    }
  }
  return out;
}

/**
 * Open a protocol client handle via `am.protocol.open` and return an ergonomic wrapper.
 */
export function openProtocolClient(config: ProtocolClientConfig = {}): ProtocolClientHandle {
  const { snapshot, ...openConfig } = config;
  const hasSnapshot =
    snapshot !== undefined &&
    snapshot !== null &&
    typeof snapshot === 'object' &&
    Object.keys(snapshot).length > 0;
  const opened = am.protocol.open(
    hasSnapshot
      ? { config: openConfig as Record<string, unknown>, snapshot: snapshot as Record<string, unknown> }
      : { config: openConfig as Record<string, unknown> },
  ) as { handle?: string; id?: string } | null;
  const handle = String(opened?.handle ?? opened?.id ?? '').trim();
  if (!handle) {
    throw new AmError('PROTOCOL_OPEN_FAILED', 'am.protocol.open did not return a handle');
  }

  return {
    handle,
    request(options: ProtocolRequestOptions): ProtocolResponse {
      const headers: Record<string, string | string[]> = options.headers ? { ...options.headers } : {};
      const { body, bodyBase64 } = normalizeRequestBody(options, headers);

      const raw = am.protocol.request({
        handle,
        kind: options.kind,
        method: options.method ?? 'GET',
        url: options.url,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        body,
        bodyBase64,
        followRedirects: options.followRedirects,
        cookieContext: options.cookieContext as Record<string, unknown> | undefined,
        timeoutMs: options.timeoutMs,
      }) as {
        status?: number;
        statusCode?: number;
        headers?: unknown;
        bodyBase64?: string;
        body?: string;
        finalUrl?: string;
        url?: string;
        cookies?: unknown;
      };

      const respHeaders = normalizeHeadersMap(raw?.headers);
      let bodyBytes: Uint8Array;
      if (typeof raw?.bodyBase64 === 'string' && raw.bodyBase64.length > 0) {
        bodyBytes = base64ToBytes(raw.bodyBase64);
      } else if (typeof raw?.body === 'string' && raw.body.length > 0) {
        bodyBytes = new TextEncoder().encode(raw.body);
      } else {
        bodyBytes = new Uint8Array(0);
      }

      return {
        status: raw?.status ?? raw?.statusCode ?? 0,
        headers: respHeaders,
        bodyBytes,
        finalUrl: raw?.finalUrl ?? raw?.url ?? options.url,
        cookies: normalizeCookieList(raw?.cookies),
        text(): string {
          return bytesToUtf8(bodyBytes);
        },
        json<T = unknown>(): T {
          return JSON.parse(bytesToUtf8(bodyBytes)) as T;
        },
        header(name: string): string {
          return getHeader(respHeaders, name);
        },
        headerValues(name: string): string[] {
          return getHeaderValues(respHeaders, name);
        },
      };
    },
    snapshot<T = Record<string, unknown>>(): T {
      return am.protocol.snapshot({ handle }) as T;
    },
    replaceWebSession(snapshot: unknown): void {
      am.protocol.replaceWebSession({ handle, snapshot: snapshot as Record<string, unknown> });
    },
    close(): void {
      am.protocol.close({ handle });
    },
  };
}
