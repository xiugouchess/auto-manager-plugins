import { base64ToBytes, bytesToUtf8 } from '@am/compat';

export type Sub2APIConfig = { url: string; adminKey: string };
export type Sub2APIProxy = { id: number; name: string; protocol: string; host: string; port: number; status: string };

export function listSub2APIProxies(config: Sub2APIConfig): Sub2APIProxy[] {
  const rawURL = String(config.url ?? '').trim();
  const adminKey = String(config.adminKey ?? '').trim();
  if (!rawURL) throw new Error('Sub2API 平台地址为空');
  if (!adminKey) throw new Error('Sub2API 管理员密钥为空');
  let url: string;
  try {
    const parsed = new URL(rawURL);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.host) throw new Error('invalid URL');
    url = parsed.origin;
  } catch {
    throw new Error('platform address is invalid');
  }
  const response = am.http.request({ method: 'GET', url: `${url}/api/v1/admin/proxies/all`, headers: { Accept: 'application/json', 'x-api-key': adminKey }, timeoutMs: 30000, responseMode: 'base64' }) as { status: number; bodyBase64?: string };
  const text = response.bodyBase64 ? bytesToUtf8(base64ToBytes(response.bodyBase64)) : '';
  if (response.status < 200 || response.status >= 300) throw new Error(`sub2api request failed: HTTP ${response.status} ${text.trim()}`);
  const payload = JSON.parse(text) as { code?: number; message?: string; data?: unknown };
  if (Number(payload.code) !== 0) {
    const message = String(payload.message ?? '').trim() || `code=${String(payload.code)}`;
    throw new Error(`sub2api response error: ${message}`);
  }
  if (!Array.isArray(payload.data)) throw new Error('Sub2API proxy response data must be an array');
  return (payload.data as Record<string, unknown>[]).map((item) => ({ id: Number(item.id), name: String(item.name ?? '').trim(), protocol: String(item.protocol ?? '').trim().toLowerCase(), host: String(item.host ?? '').trim(), port: Number(item.port ?? 0), status: String(item.status ?? '').trim().toLowerCase() })).sort((a, b) => a.id - b.id || a.name.localeCompare(b.name));
}
