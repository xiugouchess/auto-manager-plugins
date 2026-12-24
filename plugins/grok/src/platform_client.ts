import { base64ToBytes, bytesToUtf8 } from '@am/compat';

export type GrokPlatformConfig = { platform: string; url: string; adminKey: string };

function request(config: GrokPlatformConfig, path: string, body: unknown, header: string): Record<string, unknown> {
  const rawURL = String(config.url ?? '').trim();
  const adminKey = String(config.adminKey ?? '').trim();
  const platform = String(config.platform ?? '').trim().toLowerCase();
  if (!rawURL) throw new Error('auth platform URL is required');
  if (!adminKey) throw new Error('auth platform admin key is required');
  if (platform !== 'codex2api' && platform !== 'sub2api') throw new Error(`unsupported auth platform: ${platform}`);
  let url: string;
  try {
    const parsed = new URL(rawURL);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.host) throw new Error('invalid URL');
    url = parsed.origin;
  } catch {
    throw new Error('platform address is invalid');
  }
  const response = am.http.request({
    method: 'POST',
    url: `${url}${path}`,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', [header]: adminKey },
    body: JSON.stringify(body),
    timeoutMs: 180000,
    responseMode: 'base64',
  }) as { status: number; bodyBase64?: string };
  const text = response.bodyBase64 ? bytesToUtf8(base64ToBytes(response.bodyBase64)) : '';
  if (response.status < 200 || response.status >= 300) throw new Error(`${platform} request failed: HTTP ${response.status} ${text.trim()}`);
  const parsed = JSON.parse(text) as Record<string, unknown>;
  return parsed;
}

export function authorizeGrokSSO(config: GrokPlatformConfig, requestBody: { sso: string }): { accountId: number; email: string } {
  const sso = String(requestBody.sso ?? '').trim();
  if (!sso) throw new Error('Grok SSO is required');
  if (String(config.platform ?? '').trim().toLowerCase() === 'codex2api') {
    const payload = request(config, '/api/admin/accounts/grok/sso/import', { tokens: sso }, 'X-Admin-Key');
    const items = Array.isArray(payload.items) ? payload.items as Record<string, unknown>[] : [];
    if (payload.total !== 1 || items.length !== 1) throw new Error(`Codex2API Grok SSO response is invalid: total=${String(payload.total)} items=${items.length}`);
    const item = items[0];
    if (item.ok !== true || payload.imported !== 1 || payload.failed !== 0) {
      const error = String(item.error ?? '').trim() || `imported=${String(payload.imported)} failed=${String(payload.failed)}`;
      throw new Error(`Codex2API Grok SSO authorization failed: ${error}`);
    }
    const accountId = Number(item.id);
    if (!Number.isFinite(accountId) || accountId <= 0) throw new Error('Codex2API Grok SSO response is missing account ID');
    return { accountId, email: String(item.email ?? '').trim().toLowerCase() };
  }
  const payload = request(config, '/api/v1/admin/grok/sso-to-oauth', { sso_tokens: [sso] }, 'x-api-key');
  if (Number(payload.code) !== 0) {
    const message = String(payload.message ?? '').trim() || `code=${String(payload.code)}`;
    throw new Error(`sub2api response error: ${message}`);
  }
  const data = payload.data && typeof payload.data === 'object' ? payload.data as Record<string, unknown> : {};
  const created = Array.isArray(data.created) ? data.created as Record<string, unknown>[] : [];
  const failed = Array.isArray(data.failed) ? data.failed as Record<string, unknown>[] : [];
  if (created.length !== 1 || failed.length !== 0) {
    const error = String(failed[0]?.error ?? '').trim() || `created=${created.length} failed=${failed.length}`;
    throw new Error(`Sub2API Grok SSO authorization failed: ${error}`);
  }
  const item = created[0];
  const account = item.account && typeof item.account === 'object' ? item.account as Record<string, unknown> : {};
  const accountId = Number(account.id);
  if (!Number.isFinite(accountId) || accountId <= 0) throw new Error('Sub2API Grok SSO response is missing account ID');
  return { accountId, email: String(item.email ?? '').trim().toLowerCase() };
}
