import {
  buildProxyRequest,
  proxyListCandidates,
  proxyResolveBrowser,
  proxySwitchWorker,
  runtimeLog,
  type TaskConfig,
} from '@am/compat';
import {
  OPENAI_AT_LINK_PROXY_MODE_FIXED,
  OPENAI_AT_LINK_PROXY_MODE_ROTATE,
  OPENAI_AT_LINK_PROXY_SCOPE,
  OPENAI_AT_LINK_STATE_ACTIVE_PROXY,
  OPENAI_AT_LINK_STATE_PROXY_POOL,
} from './contract.ts';
import type { OpenAIProtocolClient } from './protocol_client.ts';

export type ProxyBinding = Record<string, unknown> & {
  enabled?: boolean;
  source?: string;
  identity?: string;
  label?: string;
  host?: string;
  port?: number;
  scheme?: string;
  username?: string;
  password?: string;
  countryCode?: string;
  ipAddress?: string;
};

export interface LinkProxyStateAccessor {
  getStateValue(key: string): string;
  setStateValue(key: string, value: string): void;
  setProxy(binding: ProxyBinding): void;
  getProtocolClient(role?: string): OpenAIProtocolClient | undefined;
}

export interface LinkProxyCandidate {
  id: string;
  address?: string;
  scheme?: string;
  host?: string;
  port?: number;
  country?: string;
}

function linkProxyEnabled(task: TaskConfig): boolean {
  const linkProxy = task.linkProxy as Record<string, unknown> | undefined;
  return Boolean(linkProxy?.enabled);
}

function linkProxyMode(task: TaskConfig): string {
  const mode = String(task.module?.[OPENAI_AT_LINK_PROXY_SCOPE] ?? '')
    .trim()
    .toLowerCase();
  const settingMode = String(task.module?.proxyMode ?? '')
    .trim()
    .toLowerCase();
  if (settingMode === OPENAI_AT_LINK_PROXY_MODE_ROTATE || mode === OPENAI_AT_LINK_PROXY_MODE_ROTATE) {
    return OPENAI_AT_LINK_PROXY_MODE_ROTATE;
  }
  return OPENAI_AT_LINK_PROXY_MODE_FIXED;
}

function parseProxyPool(raw: string): LinkProxyCandidate[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? (parsed as LinkProxyCandidate[]) : [];
  } catch {
    return [];
  }
}

export function clearLinkProxyState(state: LinkProxyStateAccessor): void {
  state.setStateValue(OPENAI_AT_LINK_STATE_ACTIVE_PROXY, '');
}

export function prepareLinkProxy(
  task: TaskConfig,
  state: LinkProxyStateAccessor,
  attempt: number,
): void {
  if (!linkProxyEnabled(task)) {
    return;
  }
  const mode = linkProxyMode(task);
  let pool = parseProxyPool(state.getStateValue(OPENAI_AT_LINK_STATE_PROXY_POOL));
  const linkProxyCfg = (task.linkProxy ?? {}) as Record<string, unknown>;
  const taskId = String(task.id ?? '').trim();
  const baseProxyReq = buildProxyRequest({
    taskId,
    parentTaskId: taskId,
    workerId: taskId,
    allocationScope: OPENAI_AT_LINK_PROXY_SCOPE,
    proxyConfig: linkProxyCfg,
  });
  if (pool.length === 0) {
    const rawList = proxyListCandidates({
      source: baseProxyReq.source,
      manualTimezone: baseProxyReq.manualTimezone,
      manualMode: baseProxyReq.manualMode,
      manualProxy: baseProxyReq.manualProxy,
      manualProxies: baseProxyReq.manualProxies,
      resinCountryCode: baseProxyReq.resinCountryCode,
      resinRegionPlaceId: baseProxyReq.resinRegionPlaceId,
      resinCityPlaceId: baseProxyReq.resinCityPlaceId,
      resinSubscriptionIds: baseProxyReq.resinSubscriptionIds,
      resinResidentialOnly: baseProxyReq.resinResidentialOnly,
      resinSelectedIp: baseProxyReq.resinSelectedIp,
      nexCountryCode: baseProxyReq.nexCountryCode,
    }) as { candidates?: LinkProxyCandidate[] } | LinkProxyCandidate[];
    const list = Array.isArray(rawList) ? rawList : rawList?.candidates ?? [];
    if (list.length === 0) {
      throw new Error('未获取到可用提链代理候选');
    }
    pool = list;
    state.setStateValue(OPENAI_AT_LINK_STATE_PROXY_POOL, JSON.stringify(pool));
  }

  const index = mode === OPENAI_AT_LINK_PROXY_MODE_ROTATE ? Math.max(0, attempt) % pool.length : 0;
  const candidate = pool[index];
  if (!candidate) {
    throw new Error('提链代理候选索引越界');
  }
  const activeKey = state.getStateValue(OPENAI_AT_LINK_STATE_ACTIVE_PROXY);
  const nextKey = `${candidate.id}|${candidate.host ?? ''}:${candidate.port ?? 0}`;
  if (attempt > 0 && mode === OPENAI_AT_LINK_PROXY_MODE_FIXED && activeKey === nextKey) {
    return;
  }

  const switched = proxySwitchWorker({
    taskId,
    parentTaskId: taskId,
    workerId: taskId,
    candidate,
    manualTimezone: baseProxyReq.manualTimezone,
    manualMode: baseProxyReq.manualMode,
    manualProxy: baseProxyReq.manualProxy,
    manualProxies: baseProxyReq.manualProxies,
    resinCountryCode: baseProxyReq.resinCountryCode,
    resinRegionPlaceId: baseProxyReq.resinRegionPlaceId,
    resinCityPlaceId: baseProxyReq.resinCityPlaceId,
    resinSubscriptionIds: baseProxyReq.resinSubscriptionIds,
    resinResidentialOnly: baseProxyReq.resinResidentialOnly,
    resinSelectedIp: baseProxyReq.resinSelectedIp,
    nexCountryCode: baseProxyReq.nexCountryCode,
  }) as { proxy?: ProxyBinding } & ProxyBinding;
  let resolvedBinding: ProxyBinding = switched?.proxy ?? switched;
  if (!resolvedBinding?.host && candidate.id) {
    const resolved = proxyResolveBrowser({
      ...baseProxyReq,
      ...(candidate.host ? { resinSelectedIp: candidate.host } : {}),
    }) as { proxy?: ProxyBinding } & ProxyBinding;
    resolvedBinding = resolved?.proxy ?? resolved;
  }
  if (!resolvedBinding || !resolvedBinding.enabled) {
    throw new Error('切换提链代理失败');
  }
  state.setProxy(resolvedBinding);
  state.setStateValue(OPENAI_AT_LINK_STATE_ACTIVE_PROXY, nextKey);
  const chatGPT = state.getProtocolClient('chatgpt');
  if (chatGPT) {
    chatGPT.setProxy(resolvedBinding);
  }
  runtimeLog('info', `已切换提链代理: ${resolvedBinding.host}:${resolvedBinding.port}。`);
}
