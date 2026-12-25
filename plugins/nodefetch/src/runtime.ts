import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  buildProxyRequest,
  controlNodesReleaseBrowser,
  proxyResolveBrowser,
  runtimeLog,
  runtimeLogEvent,
  runtimeReportIssue,
  runtimeStateGet,
  runtimeStateSet,
  type AccountPoolBinding,
  type ControlNode,
} from '@am/compat';

export const STATE_ACCOUNT_BINDING = 'node_fetch.runtime.account_binding';
export const STATE_PROXY_BINDING = 'node_fetch.runtime.proxy_binding';
export const STATE_BROWSER_NODE = 'node_fetch.runtime.browser_node';

export interface ProxyBinding {
  enabled?: boolean;
  key?: string;
  identity?: string;
  source?: string;
  label?: string;
  scheme?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  ipAddress?: string;
  country?: string;
  messages?: string[];
  [key: string]: unknown;
}

export function successOutcome(): NodeOutcome {
  return { status: 'complete' };
}

export function failedOutcome(err: unknown): NodeOutcome {
  return {
    status: 'failed',
    signal: 'failed',
    resultCode: 'failure',
    resultMessage: err instanceof Error ? err.message : String(err ?? ''),
  };
}

export function getStateJSON<T>(key: string): T | null {
  const res = runtimeStateGet(key);
  if (!res.exists || !res.value) {
    return null;
  }
  try {
    return JSON.parse(res.value) as T;
  } catch {
    return null;
  }
}

export function setStateJSON(key: string, value: unknown): void {
  runtimeStateSet(key, JSON.stringify(value));
}

export function clearStateKey(key: string): void {
  runtimeStateSet(key, '');
}

export function appendLog(level: 'info' | 'warn' | 'error', message: string): void {
  runtimeLog(level, message);
}

export function appendProgressLog(slot: string, level: 'info' | 'warn' | 'error', message: string): void {
  runtimeLogEvent({
    level,
    message,
    slot,
  });
}

export function reportIssueSafe(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err ?? '');
  try {
    runtimeReportIssue({ message });
  } catch {
    // ignore issue reporting errors
  }
}

export function getStoredAccountBinding(): AccountPoolBinding {
  const binding = getStateJSON<AccountPoolBinding>(STATE_ACCOUNT_BINDING);
  if (!binding || !binding.account || !binding.account.id) {
    throw new Error('获取节点账号未初始化');
  }
  return binding;
}

export function setStoredAccountBinding(binding: AccountPoolBinding | null): void {
  if (!binding) {
    clearStateKey(STATE_ACCOUNT_BINDING);
    return;
  }
  setStateJSON(STATE_ACCOUNT_BINDING, binding);
}

export function getStoredProxyBinding(): ProxyBinding | null {
  return getStateJSON<ProxyBinding>(STATE_PROXY_BINDING);
}

export function setStoredProxyBinding(binding: ProxyBinding | null): void {
  if (!binding) {
    clearStateKey(STATE_PROXY_BINDING);
    return;
  }
  setStateJSON(STATE_PROXY_BINDING, binding);
}

export function getStoredBrowserNode(): ControlNode | null {
  const node = getStateJSON<ControlNode>(STATE_BROWSER_NODE);
  return node && node.id ? node : null;
}

export function setStoredBrowserNode(node: ControlNode | null): void {
  if (!node) {
    clearStateKey(STATE_BROWSER_NODE);
    return;
  }
  setStateJSON(STATE_BROWSER_NODE, node);
}

export function releaseStoredBrowserNode(): boolean {
  const node = getStoredBrowserNode();
  if (!node) {
    return false;
  }
  controlNodesReleaseBrowser(node);
  setStoredBrowserNode(null);
  return true;
}

export interface ParsedTask {
  id?: string;
  executionId?: string;
  parentTaskId?: string;
  runIndex?: number;
  config?: {
    runtime?: Record<string, unknown>;
    module?: Record<string, unknown>;
    account?: Record<string, unknown>;
    proxy?: Record<string, unknown>;
    webSession?: { persistenceMode?: string };
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

export function asTaskObj(req: NodeRequest): ParsedTask {
  return (req.task && typeof req.task === 'object' ? req.task : {}) as ParsedTask;
}

export function taskExecutionID(req: NodeRequest): string {
  const exec = typeof req.executionId === 'string' ? req.executionId.trim() : '';
  if (!exec) throw new Error('missing required task identity: executionId');
  return exec;
}

export function parentTaskID(req: NodeRequest): string {
  const p = typeof req.parentTaskId === 'string' ? req.parentTaskId.trim() : '';
  if (!p) throw new Error('missing required task identity: parentTaskId');
  return p;
}

export function taskWorkerID(req: NodeRequest): string {
  const w = typeof req.workerId === 'string' ? req.workerId.trim() : '';
  if (!w) throw new Error('missing required task identity: workerId');
  return w;
}

export function taskLeaseID(req: NodeRequest): string {
  // Browser and proxy leases are isolated by task execution.
  return taskExecutionID(req);
}

export function moduleString(mod: Record<string, unknown> | undefined, key: string): string {
  if (!mod || mod[key] === undefined || mod[key] === null) {
    return '';
  }
  return String(mod[key]).trim();
}

export function moduleInt(mod: Record<string, unknown> | undefined, key: string): number {
  if (!mod || mod[key] === undefined || mod[key] === null) {
    throw new Error(`${key} 必须是整数`);
  }
  const val = mod[key];
  if (typeof val === 'number' && Number.isInteger(val)) {
    return val;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const parsed = Number.parseInt(trimmed, 10);
    if (trimmed !== '' && String(parsed) === trimmed) {
      return parsed;
    }
  }
  throw new Error(`${key} 必须是整数`);
}

export function moduleBool(mod: Record<string, unknown> | undefined, key: string): boolean {
  if (!mod || mod[key] === undefined || mod[key] === null) {
    return false;
  }
  const val = mod[key];
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    return lower === 'true' || lower === '1';
  }
  return false;
}

export function resolveTaskProxyBinding(req: NodeRequest, requireIfEnabled = false): ProxyBinding {
  const proxyCfg = (asTaskObj(req).config?.proxy ?? {}) as Record<string, unknown>;
  const source = String(proxyCfg.source ?? '').trim().toLowerCase();
  if (!source || source === 'none') {
    return { enabled: false };
  }
  const workerId = taskWorkerID(req);
  const pTaskId = parentTaskID(req) || workerId;
  const request = buildProxyRequest({
    taskId: workerId,
    parentTaskId: pTaskId,
    workerId,
    runId: taskExecutionID(req),
    allocationScope: 'node_fetch',
    proxyConfig: proxyCfg,
  });
  const binding = proxyResolveBrowser(request) as ProxyBinding;
  if (requireIfEnabled && !binding.enabled) {
    throw new Error('代理调度器未返回可用代理');
  }
  return binding;
}

export function proxyBindingURL(binding: ProxyBinding | null, labelPrefix = 'ProxyScrape'): string {
  if (!binding || !binding.enabled) {
    return '';
  }
  const scheme = String(binding.scheme ?? '').trim().toLowerCase();
  if (!scheme) {
    throw new Error(`${labelPrefix} 代理协议为空`);
  }
  if (!['http', 'https', 'socks5', 'socks5h'].includes(scheme)) {
    throw new Error(`${labelPrefix} 不支持代理协议: ${scheme}`);
  }
  const host = String(binding.host ?? '').trim().replace(/^\[|\]$/g, '');
  const port = Number(binding.port ?? 0);
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`${labelPrefix} 代理地址无效`);
  }
  const formattedHost = host.includes(':') ? `[${host}]` : host;
  const user = typeof binding.username === 'string' ? binding.username : '';
  const pass = typeof binding.password === 'string' ? binding.password : '';
  const auth = user || pass ? `${encodeURIComponent(user)}:${encodeURIComponent(pass)}@` : '';
  return `${scheme}://${auth}${formattedHost}:${port}`;
}

export function proxyBindingLabel(binding: ProxyBinding | null): string {
  if (!binding || !binding.enabled) {
    return '';
  }
  const label = String(binding.label ?? '').trim();
  if (label) return label;
  const ip = String(binding.ipAddress ?? '').trim();
  if (ip) return ip;
  const host = String(binding.host ?? '').trim();
  const port = Number(binding.port ?? 0);
  if (host && port > 0) return `${host}:${port}`;
  return host;
}

export function accountPluginProxyValues(binding: ProxyBinding | null): Record<string, string> {
  if (!binding || !binding.enabled) {
    return {};
  }
  const out: Record<string, string> = {};
  if (binding.identity) out.lastProxyIdentity = String(binding.identity);
  if (binding.source) out.lastProxySource = String(binding.source);
  if (binding.ipAddress) out.lastProxyIp = String(binding.ipAddress);
  return out;
}

export function accountDisplayName(binding: AccountPoolBinding): string {
  const email = binding.account?.email?.trim();
  if (email) return email;
  const id = binding.account?.id?.trim();
  return id || 'unknown';
}
