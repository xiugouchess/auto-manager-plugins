import { base64ToBytes, bytesToUtf8 } from '@am/compat';

export type MirasimPlatformConfig = { url: string; adminKey: string };

function post(config: MirasimPlatformConfig, path: string, body: Record<string, string>): Record<string, unknown> {
  const rawURL = String(config.url ?? '').trim();
  const adminKey = String(config.adminKey ?? '').trim();
  if (!rawURL) throw new Error('Mirasim 平台地址为空');
  if (!adminKey) throw new Error('Mirasim 平台管理员密钥为空');
  let url: string;
  try {
    const parsed = new URL(rawURL);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.host) throw new Error('invalid URL');
    url = parsed.origin;
  } catch {
    throw new Error('platform address is invalid');
  }
  const response = am.http.request({ method: 'POST', url: `${url}${path}`, headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Api-Key': adminKey }, body: JSON.stringify(body), timeoutMs: 30000, responseMode: 'base64' }) as { status: number; bodyBase64?: string };
  const text = response.bodyBase64 ? bytesToUtf8(base64ToBytes(response.bodyBase64)) : '';
  if (response.status < 200 || response.status >= 300) throw new Error(`codex2api request failed: HTTP ${response.status} ${text.trim()}`);
  return JSON.parse(text) as Record<string, unknown>;
}

export function startMirasimLogin(config: MirasimPlatformConfig, proxy: string, email: string): { flowId: string; authorizeUrl: string; expiresAt: number } {
  const body: Record<string, string> = { provider: 'mirasim', lang: 'zh' };
  if (proxy.trim()) body.proxy = proxy.trim();
  if (email.trim()) body.email = email.trim();
  const payload = post(config, '/api/login/start', body);
  const flowId = String(payload.flow_id ?? '').trim();
  const authorizeUrl = String(payload.authorize_url ?? '').trim();
  if (!flowId || !authorizeUrl) throw new Error('mirasim login start did not return flow_id or authorize_url');
  return { flowId, authorizeUrl, expiresAt: Math.trunc(Number(payload.expires_at ?? 0)) };
}

export function finishMirasimLogin(config: MirasimPlatformConfig, flowId: string, callback: string): { status: string; accountId: string; email: string } {
  flowId = flowId.trim(); callback = callback.trim();
  if (!flowId) throw new Error('mirasim login flow ID is required');
  if (!callback) throw new Error('mirasim login callback URL is required');
  const payload = post(config, '/api/login/poll', { flow_id: flowId, callback });
  const status = String(payload.status ?? '').trim().toLowerCase();
  const accountId = String(payload.account_id ?? '').trim();
  if (status !== 'ready') throw new Error(`mirasim login did not complete: status=${status}`);
  if (!accountId) throw new Error('mirasim login did not return an account ID');
  return { status, accountId, email: String(payload.email ?? '').trim().toLowerCase() };
}
