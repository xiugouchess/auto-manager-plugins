import {
  outcomeComplete,
  outcomeFailed,
  outcomeSignal,
  type NodeOutcome,
  type NodeRequest,
} from '@am/sdk';
import {
  browserGetState,
  buildProxyRequest,
  controlNodesInitBrowser,
  controlNodesInitProtocol,
  controlNodesReleaseBrowser,
  NODE_RESULT,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyReportResult,
  proxyResolveBrowser,
  runtimeLog,
  runtimeLogEvent,
  runtimeReportIssue,
  runtimeSetLastProxy,
  runtimeSetRunProxy,
  runtimeStateGet,
  runtimeStateSet,
  runtimeWaitSignal,
  type AccountPoolBinding,
  type ControlNode,
  type TaskConfig,
} from '@am/compat';
import { isPlainRecord } from './config.ts';

export type ControlNodeRef = ControlNode;

export interface ProxyBinding {
  enabled: boolean;
  url?: string;
  key?: string;
  name?: string;
  source?: string;
  exitIp?: string;
  messages?: string[];
  [key: string]: unknown;
}

export interface ExecuteNodeRequest extends Omit<NodeRequest, 'task' | 'batchAccount'> {
  handler: string;
  batchAccount?: {
    email?: string;
    id?: string;
    pool?: string;
    [key: string]: unknown;
  };
  task?: {
    id?: string;
    executionId?: string;
    workerId?: string;
    moduleId?: string;
    status?: string;
    config?: TaskConfig;
    runtime?: Record<string, unknown>;
    [key: string]: unknown;
  };
}

export function cryptoRandInt(limit: number): number {
  if (limit <= 1) return 0;
  const maxUint32 = 0x1_0000_0000;
  const threshold = maxUint32 - (maxUint32 % limit);
  while (true) {
    const hex = am.crypto.randomBytes({ size: 4, encoding: 'hex' }).data;
    const val = Number.parseInt(hex, 16) >>> 0;
    if (val < threshold) {
      return val % limit;
    }
  }
}

export function proxyUrlForBinding(binding?: ProxyBinding): string | undefined {
  if (!binding?.enabled) return undefined;
  const url = String(binding.url ?? '').trim();
  return url === '' ? undefined : url;
}

const RUNTIME_RESOURCE_STATE_KEY = '__pwa_runtime_resources';

export const RUNTIME_STATE_ANY_KEEPALIVE_OUTCOME =
  'public_welfare_automation.any_keepalive.outcome';
export const RUNTIME_STATE_CHATFLOWS_OUTCOME =
  'public_welfare_automation.chatflows.outcome';
export const RUNTIME_STATE_TELEAGENT_OUTCOME =
  'public_welfare_automation.teleagent.outcome';
export const RUNTIME_STATE_BORING_CLOUD_OUTCOME =
  'public_welfare_automation.boring_cloud_check.outcome';

export interface PersistedResources {
  account?: AccountPoolBinding;
  proxy?: ProxyBinding;
  node?: ControlNodeRef;
  protocolSessionId?: string;
  protocolAccountId?: string;
  protocolPersistenceMode?: string;
  state: Record<string, string>;
}

export class RuntimeResourceStore {
  data: PersistedResources;

  constructor(initial?: Partial<PersistedResources>) {
    this.data = {
      account: initial?.account,
      proxy: initial?.proxy,
      node: initial?.node,
      protocolSessionId: initial?.protocolSessionId,
      protocolAccountId: initial?.protocolAccountId,
      protocolPersistenceMode: initial?.protocolPersistenceMode,
      state: initial?.state ? { ...initial.state } : {},
    };
  }

  static load(): RuntimeResourceStore {
    const res = runtimeStateGet(RUNTIME_RESOURCE_STATE_KEY);
    if (res?.exists && res.value) {
      try {
        const parsed = JSON.parse(res.value) as Partial<PersistedResources>;
        return new RuntimeResourceStore(parsed);
      } catch {
        // ignore corrupted transient state
      }
    }
    return new RuntimeResourceStore();
  }

  flush(): void {
    runtimeStateSet(RUNTIME_RESOURCE_STATE_KEY, JSON.stringify(this.data));
  }

  clear(): void {
    this.data = { state: {} };
  }

  stateValue(key: string): { value: string; exists: boolean } {
    const exists = Object.prototype.hasOwnProperty.call(this.data.state, key);
    return { value: exists ? this.data.state[key] : '', exists };
  }

  setStateValue(key: string, value: string): void {
    this.data.state[key] = value;
  }
}

export function taskWorkerId(req: ExecuteNodeRequest): string {
  const workerId = typeof req.workerId === 'string' ? req.workerId.trim() : '';
  if (workerId === '') throw new Error('missing required task identity: workerId');
  return workerId;
}

export function taskExecutionId(req: ExecuteNodeRequest): string {
  const executionId = typeof req.executionId === 'string' ? req.executionId.trim() : '';
  if (executionId === '') throw new Error('missing required task identity: executionId');
  return executionId;
}

export function parentTaskId(req: ExecuteNodeRequest): string {
  const id = typeof req.parentTaskId === 'string' ? req.parentTaskId.trim() : '';
  if (id === '') throw new Error('missing required task identity: parentTaskId');
  return id;
}

export function taskLeaseId(req: ExecuteNodeRequest): string {
  // Browser and proxy leases are isolated per concurrent worker.
  return taskWorkerId(req);
}

export function taskModuleConfig(req: ExecuteNodeRequest): Record<string, unknown> {
  const mod = req.task?.config?.module;
  return isPlainRecord(mod) ? mod : {};
}

export function taskProxyConfig(req: ExecuteNodeRequest): Record<string, unknown> {
  const prx = (req.task?.config as Record<string, unknown> | undefined)?.proxy;
  return isPlainRecord(prx) ? prx : {};
}

export function taskWebSessionPersistenceMode(req: ExecuteNodeRequest, fallback = 'task'): string {
  const ws = (req.task?.config as Record<string, unknown> | undefined)?.webSession;
  if (isPlainRecord(ws) && typeof ws.persistenceMode === 'string' && ws.persistenceMode.trim() !== '') {
    return ws.persistenceMode.trim();
  }
  return fallback;
}

export function resolveProxyForTask(
  req: ExecuteNodeRequest,
  lastProxy?: { source?: string; identity?: string },
): ProxyBinding {
  const cfg = taskProxyConfig(req);
  const src = String(cfg.source ?? '').trim().toLowerCase();
  const enabled = src !== '' && src !== 'none';
  if (!enabled) {
    return { enabled: false };
  }
  const workerId = taskWorkerId(req);
  const pId = parentTaskId(req);
  const request = buildProxyRequest({
    taskId: workerId,
    parentTaskId: pId,
    workerId,
    allocationScope: pId,
    proxyConfig: cfg,
    preferredProxySource: lastProxy?.source,
    preferredProxyIdentity: lastProxy?.identity,
  });
  return proxyResolveBrowser(request) as unknown as ProxyBinding;
}

export function initializeBrowserNode(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
  proxyBinding: ProxyBinding,
  accountRef?: { pool: string; id: string },
): ControlNodeRef {
  const persistenceMode = taskWebSessionPersistenceMode(req, 'task');
  const res = controlNodesInitBrowser({
    taskId: taskWorkerId(req),
    moduleId: req.task?.moduleId,
    persistenceMode,
    accountRef,
    proxy: proxyBinding,
  });
  resources.data.node = res.node;
  return res.node;
}

export function initializeProtocolRuntime(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
  proxyBinding: ProxyBinding,
  accountRef?: { pool: string; id: string },
): string {
  const persistenceMode = taskWebSessionPersistenceMode(req, 'task');
  const res = controlNodesInitProtocol({
    taskId: taskWorkerId(req),
    moduleId: req.task?.moduleId,
    persistenceMode,
    accountRef,
    proxy: proxyBinding,
  });
  const key = String(res.webSessionKey ?? '');
  resources.data.protocolSessionId = key;
  resources.data.protocolAccountId = accountRef?.id ?? '';
  resources.data.protocolPersistenceMode = persistenceMode;
  return key;
}

export function cleanupRuntimeResources(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
  failed: boolean,
): string[] {
  const errors: string[] = [];
  if (resources.data.node) {
    try {
      controlNodesReleaseBrowser(resources.data.node);
      runtimeLog('info', '控制节点已释放。');
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
    resources.data.node = undefined;
  }
  const proxyBinding = resources.data.proxy;
  if (!failed && proxyBinding?.enabled) {
    try {
      runtimeSetLastProxy(proxyBinding as unknown as Record<string, unknown>);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (proxyBinding?.enabled) {
    const workerId = taskWorkerId(req);
    const parentId = parentTaskId(req);
    try {
      proxyReportResult({
        taskId: workerId,
        parentTaskId: parentId,
        workerId,
        key: proxyBinding.key,
        success: !failed,
      });
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
    try {
      proxyReleaseLease(workerId);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
    if (taskExecutionId(req) === parentId) {
      try {
        proxyReleaseTask(workerId);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }
  return errors;
}

export function applyRunProxy(resources: RuntimeResourceStore, proxyBinding: ProxyBinding): void {
  if (proxyBinding.enabled) {
    resources.data.proxy = proxyBinding;
    runtimeSetRunProxy(proxyBinding as unknown as Record<string, unknown>);
  }
}

export function proxyBindingLabel(binding: ProxyBinding | undefined): string {
  if (!binding || !binding.enabled) {
    return '';
  }
  const parts: string[] = [];
  if (typeof binding.name === 'string' && binding.name.trim() !== '') {
    parts.push(binding.name.trim());
  } else if (typeof binding.source === 'string' && binding.source.trim() !== '') {
    parts.push(binding.source.trim());
  }
  if (typeof binding.exitIp === 'string' && binding.exitIp.trim() !== '') {
    parts.push(binding.exitIp.trim());
  }
  return parts.join(' ');
}

export function proxyBindingURL(binding: ProxyBinding | undefined): string {
  if (!binding || !binding.enabled) {
    return '';
  }
  return String(binding.url ?? '').trim();
}

export function reportRuntimeIssue(err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg.trim() !== '') {
    runtimeReportIssue({ code: 'PWA_ISSUE', message: msg });
  }
}

export function appendLog(level: 'info' | 'warn' | 'error', message: string): void {
  runtimeLog(level, message);
}

export function appendProgressLog(slot: string, level: string, message: string): void {
  runtimeLogEvent({
    level,
    message,
    kind: 'progress',
    slot,
    overviewMessage: message,
  });
}

export function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function successOutcome(): NodeOutcome {
  return outcomeComplete(undefined, { resultCode: NODE_RESULT.SUCCESS });
}

export function failedOutcome(err: unknown): NodeOutcome {
  const msg = formatError(err);
  return outcomeFailed(msg);
}

export function signalOutcome(signal: string): NodeOutcome {
  return outcomeSignal(signal);
}

export function checkInExceptionOutcome(err: unknown): NodeOutcome {
  return {
    status: 'complete',
    signal: 'site_exception',
    resultCode: NODE_RESULT.EXCEPTION,
    resultMessage: formatError(err),
  };
}

export function isPlanModeEnabled(req: ExecuteNodeRequest): boolean {
  const mod = taskModuleConfig(req);
  const raw = mod.checkinPlanMode;
  if (raw === undefined) {
    return true;
  }
  if (typeof raw === 'boolean') {
    return raw;
  }
  if (typeof raw === 'string') {
    return raw.trim().toLowerCase() === 'true' || raw.trim() === '1';
  }
  return Boolean(raw);
}

export function handleSiteError(req: ExecuteNodeRequest, err: unknown): NodeOutcome {
  const msg = formatError(err);
  if (isPlanModeEnabled(req)) {
    runtimeLog('warn', `计划模式已捕获站点异常，继续执行后续站点: ${msg}`);
    return checkInExceptionOutcome(msg);
  }
  return failedOutcome(msg);
}

export function errorSummaryOutcome(
  stateKey: string,
  resources: RuntimeResourceStore,
): { failed: boolean; message: string } {
  const { value, exists } = resources.stateValue(stateKey);
  if (!exists || value.trim() === '') {
    return { failed: false, message: '' };
  }
  try {
    const parsed = JSON.parse(value) as { failed?: boolean; message?: string };
    return {
      failed: Boolean(parsed.failed),
      message: String(parsed.message ?? ''),
    };
  } catch {
    return { failed: false, message: '' };
  }
}

export function saveTaskOutcome(
  resources: RuntimeResourceStore,
  stateKey: string,
  failed: boolean,
  message: string,
): void {
  resources.setStateValue(stateKey, JSON.stringify({ failed, message }));
}

export function waitSignalForContinue(): string {
  const raw = runtimeWaitSignal() as unknown;
  if (isPlainRecord(raw) && typeof raw.signal === 'string' && raw.signal.trim() !== '') {
    return raw.signal;
  }
  throw new Error('runtime.waitSignal returned invalid signal payload');
}

export function checkBrowserState(node: ControlNodeRef) {
  return browserGetState(node);
}

type TaskRuntimeNodeSnapshot = {
  id?: string;
  order?: number;
  status?: string;
  resultCode?: string;
  resultMessage?: string;
};

function runtimeNodesList(req: ExecuteNodeRequest): TaskRuntimeNodeSnapshot[] {
  const taskObj = req.task as { runtime?: { nodes?: unknown } } | undefined;
  const rawNodes = taskObj?.runtime?.nodes;
  return Array.isArray(rawNodes) ? (rawNodes as TaskRuntimeNodeSnapshot[]) : [];
}

function runtimeNodeOrder(nodes: TaskRuntimeNodeSnapshot[], nodeID?: string): number {
  const target = String(nodeID ?? '');
  const found = nodes.find((n) => n?.id === target);
  return typeof found?.order === 'number' ? found.order : Number.MAX_SAFE_INTEGER;
}

export function taskHasFailureBeforeNode(req: ExecuteNodeRequest, nodeID?: string): boolean {
  const nodes = runtimeNodesList(req);
  const currentOrder = runtimeNodeOrder(nodes, nodeID);
  return nodes.some(
    (node) =>
      typeof node?.order === 'number' &&
      node.order < currentOrder &&
      (node.status === 'failed' || node.resultCode === NODE_RESULT.FAILURE),
  );
}

export function firstFailedNodeMessage(req: ExecuteNodeRequest, nodeID?: string): string {
  const nodes = runtimeNodesList(req);
  const currentOrder = runtimeNodeOrder(nodes, nodeID);
  for (const node of nodes) {
    if (
      typeof node?.order === 'number' &&
      node.order < currentOrder &&
      (node.status === 'failed' || node.resultCode === NODE_RESULT.FAILURE)
    ) {
      const msg = String(node.resultMessage ?? '').trim();
      if (msg !== '') return msg;
    }
  }
  return '';
}

export function taskHasExceptionBeforeNode(req: ExecuteNodeRequest, nodeID?: string): boolean {
  const nodes = runtimeNodesList(req);
  const currentOrder = runtimeNodeOrder(nodes, nodeID);
  return nodes.some(
    (node) =>
      typeof node?.order === 'number' &&
      node.order < currentOrder &&
      node.resultCode === NODE_RESULT.EXCEPTION,
  );
}

export function firstExceptionNodeMessage(req: ExecuteNodeRequest, nodeID?: string): string {
  const nodes = runtimeNodesList(req);
  const currentOrder = runtimeNodeOrder(nodes, nodeID);
  for (const node of nodes) {
    if (
      typeof node?.order === 'number' &&
      node.order < currentOrder &&
      node.resultCode === NODE_RESULT.EXCEPTION
    ) {
      const msg = String(node.resultMessage ?? '').trim();
      if (msg !== '') return msg;
    }
  }
  return '';
}
