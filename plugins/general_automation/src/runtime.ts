import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  buildProxyRequest,
  controlNodesInitBrowser,
  controlNodesReleaseBrowser,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyResolveBrowser,
  runtimeLog,
  runtimeStateGet,
  runtimeStateSet,
  type ControlNode,
} from '@am/compat';

export const STATE_BROWSER_NODE = 'general_automation.runtime.browser_node';
export const STATE_PROXY_BINDING = 'general_automation.runtime.proxy_binding';

export interface ProxyBinding {
  enabled?: boolean;
  key?: string;
  identity?: string;
  source?: string;
  label?: string;
  scheme?: string;
  host?: string;
  port?: number;
  ipAddress?: string;
  messages?: string[];
  [key: string]: unknown;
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
  if (!res.exists || !res.value) return null;
  try {
    return JSON.parse(res.value) as T;
  } catch {
    return null;
  }
}

export function setStateJSON(key: string, value: unknown): void {
  runtimeStateSet(key, JSON.stringify(value));
}

export function getStateString(key: string): string {
  const res = runtimeStateGet(key);
  return res.exists ? res.value : '';
}

export function setStateString(key: string, value: string): void {
  runtimeStateSet(key, value);
}

export function clearRuntimeState(): void {
  setStateString(STATE_BROWSER_NODE, '');
  setStateString(STATE_PROXY_BINDING, '');
}

export function appendLog(level: 'info' | 'warn' | 'error', message: string): void {
  runtimeLog(level, message);
}

export interface ParsedTask {
  id?: string;
  executionId?: string;
  parentTaskId?: string;
  runIndex?: number;
  nodes?: Array<Record<string, unknown>>;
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

export function getStoredBrowserNode(): ControlNode {
  const node = getStateJSON<ControlNode>(STATE_BROWSER_NODE);
  if (!node || !node.id) {
    throw new Error('浏览器控制节点未初始化');
  }
  return node;
}

export function getOptionalBrowserNode(): ControlNode | null {
  const node = getStateJSON<ControlNode>(STATE_BROWSER_NODE);
  return node && node.id ? node : null;
}

export function setStoredBrowserNode(node: ControlNode | null): void {
  if (!node) {
    setStateString(STATE_BROWSER_NODE, '');
    return;
  }
  setStateJSON(STATE_BROWSER_NODE, node);
}

export function getStoredProxyBinding(): ProxyBinding | null {
  return getStateJSON<ProxyBinding>(STATE_PROXY_BINDING);
}

export function setStoredProxyBinding(binding: ProxyBinding | null): void {
  if (!binding) {
    setStateString(STATE_PROXY_BINDING, '');
    return;
  }
  setStateJSON(STATE_PROXY_BINDING, binding);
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

export function taskHasFailureBeforeNode(req: NodeRequest, currentNodeId: string): {
  failed: boolean;
  message: string;
} {
  const nodes = asTaskObj(req).nodes ?? [];
  let currentOrder = 0;
  for (const n of nodes) {
    if (String(n.id ?? '') === currentNodeId) {
      currentOrder = Number(n.order ?? 0);
      break;
    }
  }
  for (const n of nodes) {
    const order = Number(n.order ?? 0);
    if (currentOrder > 0 && order >= currentOrder) {
      continue;
    }
    const status = String(n.status ?? '');
    const resultCode = String(n.resultCode ?? '');
    if (status === 'failed' || resultCode === 'failure') {
      const msg = String(n.resultMessage ?? '').trim();
      const name = String(n.name ?? '').trim();
      const id = String(n.id ?? '').trim();
      return {
        failed: true,
        message: msg || (name ? `${name}失败` : `${id}失败`),
      };
    }
  }
  return { failed: false, message: '' };
}

export function proxyBindingLabel(binding: ProxyBinding | null): string {
  if (!binding || !binding.enabled) return '';
  if (typeof binding.label === 'string' && binding.label.trim()) {
    return binding.label.trim();
  }
  const host = typeof binding.host === 'string' ? binding.host.trim() : '';
  const port = Number(binding.port ?? 0);
  if (host && port > 0) {
    return `${host}:${port}`;
  }
  return typeof binding.source === 'string' ? binding.source.trim() : '';
}

export function resolveTaskProxy(req: NodeRequest): ProxyBinding {
  const task = asTaskObj(req);
  const proxyCfg = (task.config?.proxy ?? {}) as Record<string, unknown>;
  const source = String(proxyCfg.source ?? '').trim().toLowerCase();
  if (!source || source === 'none') {
    return { enabled: false };
  }
  const workerId = taskWorkerID(req);
  const pTaskId = parentTaskID(req) || workerId;
  return proxyResolveBrowser(
    buildProxyRequest({
      taskId: workerId,
      parentTaskId: pTaskId,
      workerId,
      runId: taskExecutionID(req),
      allocationScope: pTaskId,
      proxyConfig: proxyCfg,
    }),
  ) as ProxyBinding;
}

export function initializeBrowserRuntime(req: NodeRequest, blockResources: boolean): NodeOutcome {
  try {
    clearRuntimeState();
    const proxyBinding = resolveTaskProxy(req);
    if (proxyBinding.enabled) {
      setStoredProxyBinding(proxyBinding);
      if (Array.isArray(proxyBinding.messages)) {
        for (const m of proxyBinding.messages) {
          if (String(m).trim()) appendLog('info', String(m).trim());
        }
      }
      appendLog('info', `代理已准备:${proxyBindingLabel(proxyBinding)}。`);
    } else {
      appendLog('info', '代理未启用，跳过代理准备。');
    }

    const mode = String(asTaskObj(req).config?.webSession?.persistenceMode ?? 'temporary').trim() || 'temporary';
    const initRes = controlNodesInitBrowser({
      persistenceMode: mode,
      ...(proxyBinding.enabled ? { proxy: proxyBinding } : {}),
      blockResources,
    });
    setStoredBrowserNode(initRes.node);
    return { status: 'complete' };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeCompleteNode(req: NodeRequest): NodeOutcome {
  const prev = taskHasFailureBeforeNode(req, req.nodeId ?? '');
  const cleanupErrors: string[] = [];

  try {
    const node = getOptionalBrowserNode();
    if (node) {
      controlNodesReleaseBrowser(node);
      setStoredBrowserNode(null);
      appendLog('info', '控制节点已释放。');
    }
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  const proxyBinding = getStoredProxyBinding();
  if (proxyBinding?.enabled) {
    const workerId = taskWorkerID(req);
    const pTaskId = parentTaskID(req);
    try {
      proxyReleaseLease(workerId);
      appendLog('info', '代理租约已释放。');
      if (taskExecutionID(req) === pTaskId) {
        proxyReleaseTask(workerId);
        appendLog('info', '代理使用已结束。');
      }
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  clearRuntimeState();

  if (cleanupErrors.length > 0) {
    const cleanupMessage = cleanupErrors.join('; ');
    return failedOutcome(new Error(prev.failed ? `${prev.message}; ${cleanupMessage}` : cleanupMessage));
  }
  if (prev.failed) {
    return {
      status: 'complete',
      resultCode: 'failure',
      resultMessage: prev.message,
    };
  }
  return {
    status: 'complete',
    resultCode: 'success',
  };
}
