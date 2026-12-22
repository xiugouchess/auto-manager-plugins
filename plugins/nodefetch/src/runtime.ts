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
  const t = asTaskObj(req);
  const exec = typeof req.executionId === 'string' ? req.executionId.trim() : '';
  if (exec) return exec;
  const tExec = typeof t.executionId === 'string' ? t.executionId.trim() : '';
  if (tExec) return tExec;
  return String(t.id ?? '').trim();
}

export function parentTaskID(req: NodeRequest): string {
  const t = asTaskObj(req);
  const p = typeof t.parentTaskId === 'string' ? t.parentTaskId.trim() : '';
  if (p) return p;
  return String(t.id ?? '').trim();
}

export function taskWorkerID(req: NodeRequest): string {
  const w = typeof req.workerId === 'string' ? req.workerId.trim() : '';
  if (w) return w;
  return taskExecutionID(req);
}

export function taskLeaseID(req: NodeRequest): string {
  return taskExecutionID(req) || parentTaskID(req);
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

// Pure ES2020 SHA-256 hex digest (zero Node built-ins or host capability needed).
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + K256[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += h[i].toString(16).padStart(8, '0');
  }
  return out;
}
