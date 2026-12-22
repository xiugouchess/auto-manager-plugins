import type { NodeRequest } from '@am/sdk';
import { httpRequest } from '@am/compat';
import {
  MODULE_SETTING_RESIN_PLATFORM_TOKEN,
  MODULE_SETTING_RESIN_PLATFORM_URL,
} from './contract.ts';
import { asTaskObj, moduleString } from './runtime.ts';

export interface ResinPlatformConfig {
  baseUrl: string;
  token: string;
}

export interface ResinSubscription {
  id: string;
  name: string;
  nodeCount: number;
}

export function normalizeResinProxyLine(line: string): string {
  const clean = line.trim();
  if (!clean) {
    return '';
  }
  if (clean.includes('://')) {
    return clean;
  }
  if (clean.includes('@')) {
    return `http://${clean}`;
  }
  return clean;
}

export function resinSubscriptionContent(proxies: string[]): string {
  const lines: string[] = [];
  for (const rawLine of proxies) {
    const line = normalizeResinProxyLine(rawLine);
    if (line) {
      lines.push(line);
    }
  }
  if (lines.length === 0) {
    throw new Error('ProxyScrape 节点为空');
  }
  return lines.join('\n');
}

export function resinPlatformConfigForTask(req: NodeRequest): ResinPlatformConfig {
  const mod = asTaskObj(req).config?.module;
  const baseUrl = moduleString(mod, MODULE_SETTING_RESIN_PLATFORM_URL).replace(/\/+$/, '');
  if (!baseUrl) {
    throw new Error('Resin 平台地址不能为空');
  }
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error('Resin 平台地址无效');
  }
  if (!parsed.protocol || !parsed.host) {
    throw new Error('Resin 平台地址无效');
  }
  const token = moduleString(mod, MODULE_SETTING_RESIN_PLATFORM_TOKEN);
  if (!token) {
    throw new Error('Resin 平台Token不能为空');
  }
  return { baseUrl, token };
}

export function createResinLocalSubscription(
  config: ResinPlatformConfig,
  request: { name: string; content: string },
): ResinSubscription {
  const resp = httpRequest({
    method: 'POST',
    url: `${config.baseUrl.replace(/\/+$/, '')}/api/v1/subscriptions`,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${config.token}`,
    },
    json: {
      name: request.name.trim(),
      source_type: 'local',
      content: request.content,
      enabled: true,
    },
    timeoutMs: 30_000,
  });

  const text = resp.text().trim();
  if (resp.status < 200 || resp.status >= 300) {
    if (text) {
      try {
        const payload = JSON.parse(text) as { error?: string; message?: string; code?: string };
        const msg = (payload.error || payload.message || '').trim();
        const code = (payload.code || '').trim();
        if (msg && code) {
          throw new Error(`HTTP ${resp.status} ${code}: ${msg}`);
        }
        if (msg) {
          throw new Error(`HTTP ${resp.status}: ${msg}`);
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('HTTP ')) {
          throw err;
        }
      }
      throw new Error(`HTTP ${resp.status}: ${text}`);
    }
    throw new Error(`HTTP ${resp.status}`);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `解析 Resin 本地订阅响应失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const id = String(parsed.id ?? '').trim();
  if (!id) {
    throw new Error('Resin 本地订阅响应缺少 ID');
  }
  return {
    id,
    name: String(parsed.name ?? ''),
    nodeCount: Number(parsed.node_count ?? 0),
  };
}
