import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  type AccountPoolBinding,
  type ControlNode,
  type TaskConfig,
  base64ToBytes,
  buildProxyRequest,
  bytesToBase64,
  getString,
  proxyResolveBrowser,
  runtimeLog,
  runtimeLogEvent,
  runtimeNow,
  runtimeReportIssue,
  runtimeStateGet,
  runtimeStateSet,
} from '@am/compat';

export interface TaskNodeSnapshot {
  id: string;
  name?: string;
  order?: number;
  status?: string;
  resultCode?: string;
  resultMessage?: string;
}

export interface TaskDescriptor {
  id: string;
  parentTaskId?: string;
  moduleId?: string;
  executionId?: string;
  workerId?: string;
  runGeneration?: number;
  runIndex?: number;
  batchAccount?: unknown;
  nodes?: TaskNodeSnapshot[];
  config?: Partial<TaskConfig> & Record<string, unknown>;
}

export function taskOf(req: NodeRequest): TaskDescriptor {
  return {
    ...(req.task ?? {}),
    ...(req.parentTaskId !== undefined ? { parentTaskId: req.parentTaskId } : {}),
    ...(req.executionId !== undefined ? { executionId: req.executionId } : {}),
    ...(req.workerId !== undefined ? { workerId: req.workerId } : {}),
    ...(req.runGeneration !== undefined ? { runGeneration: req.runGeneration } : {}),
    ...(req.runIndex !== undefined ? { runIndex: req.runIndex } : {}),
    ...(req.batchAccount !== undefined ? { batchAccount: req.batchAccount } : {}),
  } as TaskDescriptor;
}
import {
  ACCOUNT_FIELD_PROXY_IDENTITY,
  ACCOUNT_FIELD_PROXY_SOURCE,
  MODULE_SETTING_VERIFICATION_TIMEOUT_SECONDS,
  PLATFORM_CODEX2API,
  PLATFORM_SUB2API,
  RUNTIME_STATE_ACCOUNT,
  RUNTIME_STATE_BROWSER_NODE,
  RUNTIME_STATE_BROWSER_SESSION,
  RUNTIME_STATE_HAS_PROTOCOL,
  RUNTIME_STATE_LAST_SNAPSHOT,
  RUNTIME_STATE_PROXY,
  RUNTIME_STATE_REGISTRATION,
  RUNTIME_STATE_WEB_SESSION,
  TASK_TYPE_GROK,
} from './contract.ts';
import { FIRST_NAMES, LAST_NAMES } from './identity.ts';

export const GROK_BASE_URL = 'https://accounts.x.ai';
export const GROK_SIGNUP_URL = `${GROK_BASE_URL}/sign-up?redirect=grok-com`;

export interface GrokRegistrationRuntimeState {
  emailCodeRequestedAtUnixMilli?: number;
  emailCode?: string;
  password?: string;
  givenName?: string;
  familyName?: string;
  sso?: string;
  platformAccountId?: number;
  registrationStatus?: string;
  registrationTime?: string;
  webSessionFinalized?: boolean;
  failed?: boolean;
  failureMessage?: string;
}

export function strField(obj: unknown, ...keys: string[]): string {
  if (!obj || typeof obj !== 'object') return '';
  const rec = obj as Record<string, unknown>;
  for (const k of keys) {
    const val = rec[k];
    if (typeof val === 'string') return val;
    if (typeof val === 'number') return String(val);
  }
  return '';
}

export function numField(obj: unknown, ...keys: string[]): number {
  if (!obj || typeof obj !== 'object') return 0;
  const rec = obj as Record<string, unknown>;
  for (const k of keys) {
    const val = rec[k];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '') {
      const n = Number(val);
      if (Number.isFinite(n)) return n;
    }
  }
  return 0;
}

export function boolField(obj: unknown, ...keys: string[]): boolean {
  if (!obj || typeof obj !== 'object') return false;
  const rec = obj as Record<string, unknown>;
  for (const k of keys) {
    if (k in rec && rec[k] !== undefined && rec[k] !== null) {
      return Boolean(rec[k]);
    }
  }
  return false;
}

export function successOutcome(): NodeOutcome {
  return { status: 'complete' };
}

export function failedOutcome(err: unknown): NodeOutcome {
  const message = err instanceof Error ? err.message : String(err ?? '');
  return {
    status: 'failed',
    signal: 'failed',
    resultCode: 'failure',
    resultMessage: message,
  };
}

export type GrokNodeFn = (req: NodeRequest) => NodeOutcome;

function recordGrokFailure(err: unknown): void {
  const { value, exists } = runtimeStateGet(RUNTIME_STATE_REGISTRATION);
  let state: GrokRegistrationRuntimeState = {};
  if (exists && value.trim()) {
    state = JSON.parse(value) as GrokRegistrationRuntimeState;
  }
  state.failed = true;
  if (err) {
    state.failureMessage = err instanceof Error ? err.message : String(err);
  }
  saveGrokRegistrationRuntimeState(state);
}

export function grokNodeHandler(execute: GrokNodeFn): GrokNodeFn {
  return (req: NodeRequest): NodeOutcome => {
    try {
      const outcome = execute(req);
      if (
        outcome.status === 'failed' ||
        outcome.signal === 'failed' ||
        outcome.resultCode === 'failure'
      ) {
        const msg = String(outcome.resultMessage ?? '').trim() || 'Grok 节点执行失败';
        recordGrokFailure(msg);
        return failedOutcome(msg);
      }
      return outcome;
    } catch (err) {
      recordGrokFailure(err);
      return failedOutcome(err);
    }
  };
}

function getJsonState<T>(key: string): T | null {
  const { value, exists } = runtimeStateGet(key);
  if (!exists || !value.trim()) return null;
  return JSON.parse(value) as T;
}

function setJsonState(key: string, value: unknown): void {
  runtimeStateSet(key, value === null || value === undefined ? '' : JSON.stringify(value));
}

export function loadGrokRegistrationRuntimeState(): GrokRegistrationRuntimeState {
  const state = getJsonState<GrokRegistrationRuntimeState>(RUNTIME_STATE_REGISTRATION);
  if (!state) throw new Error('Grok 注册运行状态不存在');
  return state;
}

export function tryLoadGrokRegistrationRuntimeState(): {
  state: GrokRegistrationRuntimeState | null;
  error?: string;
} {
  try {
    return { state: loadGrokRegistrationRuntimeState() };
  } catch (err) {
    return { state: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export function saveGrokRegistrationRuntimeState(state: GrokRegistrationRuntimeState): void {
  setJsonState(RUNTIME_STATE_REGISTRATION, state);
}

export function setStoredAccount(binding: AccountPoolBinding | null): void {
  setJsonState(RUNTIME_STATE_ACCOUNT, binding);
}

export function getStoredAccount(): AccountPoolBinding {
  const binding = getJsonState<AccountPoolBinding>(RUNTIME_STATE_ACCOUNT);
  if (!binding || !binding.account || !String(binding.account.email ?? '').trim()) {
    throw new Error('Grok 注册账号未初始化');
  }
  return binding;
}

export function tryGetStoredAccount(): AccountPoolBinding | null {
  try {
    return getStoredAccount();
  } catch {
    return null;
  }
}

export function setStoredProxy(binding: Record<string, unknown> | null): void {
  setJsonState(RUNTIME_STATE_PROXY, binding);
}

export function getStoredProxy(): Record<string, unknown> | null {
  return getJsonState<Record<string, unknown>>(RUNTIME_STATE_PROXY);
}

export function setStoredBrowserNode(node: ControlNode | null): void {
  setJsonState(RUNTIME_STATE_BROWSER_NODE, node);
}

export function tryGetStoredBrowserNode(): ControlNode | null {
  const node = getJsonState<ControlNode>(RUNTIME_STATE_BROWSER_NODE);
  return node && node.id ? node : null;
}

export function setStoredBrowserSession(session: Record<string, unknown> | null): void {
  setJsonState(RUNTIME_STATE_BROWSER_SESSION, session);
}

export function getStoredBrowserSession(): Record<string, unknown> | null {
  return getJsonState<Record<string, unknown>>(RUNTIME_STATE_BROWSER_SESSION);
}

export function setStoredWebSession(info: { key: string; mode: string } | null): void {
  setJsonState(RUNTIME_STATE_WEB_SESSION, info);
}

export function getStoredWebSession(): { key: string; mode: string } {
  return (
    getJsonState<{ key: string; mode: string }>(RUNTIME_STATE_WEB_SESSION) ?? {
      key: '',
      mode: '',
    }
  );
}

export function setStoredHasProtocol(hasProtocol: boolean): void {
  runtimeStateSet(RUNTIME_STATE_HAS_PROTOCOL, hasProtocol ? 'true' : '');
}

export function getStoredHasProtocol(): boolean {
  return runtimeStateGet(RUNTIME_STATE_HAS_PROTOCOL).value === 'true';
}

export function setStoredLastSnapshot(snapshot: Record<string, unknown> | null): void {
  setJsonState(RUNTIME_STATE_LAST_SNAPSHOT, snapshot);
}

export function getStoredLastSnapshot(): Record<string, unknown> | null {
  return getJsonState<Record<string, unknown>>(RUNTIME_STATE_LAST_SNAPSHOT);
}

export function clearRuntimeExceptBrowser(): void {
  runtimeStateSet(RUNTIME_STATE_REGISTRATION, '');
  setStoredAccount(null);
  setStoredProxy(null);
  setStoredHasProtocol(false);
  setStoredLastSnapshot(null);
  setStoredWebSession(null);
  setStoredBrowserSession(null);
}

export function clearRuntimeState(): void {
  clearRuntimeExceptBrowser();
  setStoredBrowserNode(null);
}

export function taskExecutionId(task: TaskDescriptor): string {
  const execId = String(task.executionId ?? '').trim();
  if (!execId) throw new Error('missing required task identity: executionId');
  return execId;
}

export function taskLeaseId(task: TaskDescriptor): string {
  // Browser and proxy leases are isolated by task execution.
  return taskExecutionId(task);
}

export function taskWorkerId(task: TaskDescriptor): string {
  const workerId = String(task.workerId ?? '').trim();
  if (!workerId) throw new Error('missing required task identity: workerId');
  return workerId;
}

export function parentTaskId(task: TaskDescriptor): string {
  const id = String(task.parentTaskId ?? '').trim();
  if (!id) throw new Error('missing required task identity: parentTaskId');
  return id;
}

export function grokModuleString(task: TaskDescriptor, key: string): string {
  const mod = task.config?.module ?? {};
  const val = mod[key];
  return val === undefined || val === null ? '' : String(val).trim();
}

export function grokVerificationTimeoutSeconds(task: TaskDescriptor): number {
  const raw = grokModuleString(task, MODULE_SETTING_VERIFICATION_TIMEOUT_SECONDS);
  if (!/^\d+$/.test(raw)) {
    throw new Error('浏览器验证等待超时必须大于 0');
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error('浏览器验证等待超时必须大于 0');
  }
  return value;
}

export function platformAPIOrigin(rawURL: string): string {
  let parsed: URL;
  try {
    parsed = new URL(String(rawURL ?? '').trim());
  } catch {
    throw new Error('platform address is invalid');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.host) {
    throw new Error('platform address is invalid');
  }
  return parsed.origin;
}

export function grokPlatformAPIConfig(task: TaskDescriptor): {
  platform: string;
  url: string;
  adminKey: string;
} {
  const ap = (task.config?.module ?? {}) as Record<string, unknown>;
  const platform = String(ap.authPlatform ?? '').trim().toLowerCase();
  const url = String(ap.authPlatformUrl ?? '').trim();
  const adminKey = String(ap.authPlatformAdminKey ?? '').trim();
  if (platform !== PLATFORM_CODEX2API && platform !== PLATFORM_SUB2API) {
    throw new Error(`unsupported authorization platform: ${platform}`);
  }
  platformAPIOrigin(url);
  if (!adminKey) {
    throw new Error('auth platform admin key is required');
  }
  return { platform, url, adminKey };
}

export function validateGrokRegistrationInput(task: TaskDescriptor): void {
  grokVerificationTimeoutSeconds(task);
  grokPlatformAPIConfig(task);
}

export function grokRegistrationProxyAddress(): string {
  const binding = getStoredProxy();
  if (!binding || !binding.enabled) return '';
  const ip = strField(binding, 'ipAddress').trim();
  if (ip) return ip;
  const host = strField(binding, 'host').trim();
  const port = numField(binding, 'port');
  if (host && port > 0) return `${host}:${port}`;
  if (host) return host;
  const label = strField(binding, 'label').trim();
  if (label) return label;
  return strField(binding, 'source').trim();
}

export function grokRegistrationProxyCountry(): string {
  const binding = getStoredProxy();
  if (!binding || !binding.enabled) return '';
  return strField(binding, 'countryCode').trim();
}

export function grokRegistrationProxySource(): string {
  const binding = getStoredProxy();
  if (!binding || !binding.enabled) return '';
  return strField(binding, 'source').trim().toLowerCase();
}

export function accountPluginProxyValues(binding: Record<string, unknown>): Record<string, string> {
  const values: Record<string, string> = {};
  const source = strField(binding, 'source').trim();
  if (source) values[ACCOUNT_FIELD_PROXY_SOURCE] = source;
  const id =
    strField(binding, 'identity').trim() ||
    strField(binding, 'key').trim() ||
    strField(binding, 'id').trim();
  if (id) values[ACCOUNT_FIELD_PROXY_IDENTITY] = id;
  return values;
}

export function grokRegistrationTime(nowInfo: { unixMs: number; offsetMinutes?: number }): string {
  const offsetMin =
    typeof nowInfo.offsetMinutes === 'number'
      ? nowInfo.offsetMinutes
      : -new Date(nowInfo.unixMs).getTimezoneOffset();
  const d = new Date(nowInfo.unixMs + offsetMin * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export function resolveGrokProxy(task: TaskDescriptor): Record<string, unknown> {
  const prx = (task.config?.proxy ?? {}) as Record<string, unknown>;
  const source = getString(prx, 'source', 'none').toLowerCase() || 'none';
  if (!source || source === 'none') {
    return {};
  }
  const workerId = taskWorkerId(task);
  const account = tryGetStoredAccount()?.account;
  const lastSource = account?.pluginData?.[TASK_TYPE_GROK]?.proxySource ?? '';
  const lastIdentity = account?.pluginData?.[TASK_TYPE_GROK]?.[ACCOUNT_FIELD_PROXY_IDENTITY] ?? '';
  const request = buildProxyRequest({
    taskId: workerId,
    parentTaskId: parentTaskId(task),
    workerId,
    allocationScope: TASK_TYPE_GROK,
    proxyConfig: prx,
    preferredProxySource: lastSource || source,
    preferredProxyIdentity: lastIdentity,
  });
  try {
    return proxyResolveBrowser(request);
  } catch (err) {
    runtimeReportIssue({ message: err instanceof Error ? err.message : String(err) });
    throw err;
  }
}

function randomInt(max: number): number {
  if (max <= 0) throw new Error('随机范围必须大于 0');
  const { data } = am.crypto.randomBytes({ size: 4, encoding: 'hex' });
  const raw = Number.parseInt(data, 16);
  return raw % max;
}

export function randomProfile(): { givenName: string; familyName: string } {
  return {
    givenName: FIRST_NAMES[randomInt(FIRST_NAMES.length)],
    familyName: LAST_NAMES[randomInt(LAST_NAMES.length)],
  };
}

export function randomPassword(): string {
  const { data } = am.crypto.randomBytes({ size: 20, encoding: 'base64' });
  const rawBytes = base64ToBytes(data);
  const b64url = bytesToBase64(rawBytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `Gk1!${b64url}`;
}

export function appendLog(level: 'info' | 'warn' | 'error', message: string): void {
  runtimeLog(level, message);
}

export function appendProgressLog(slot: string, level: string, message: string): void {
  runtimeLogEvent({ kind: 'progress', slot, level, message });
}

export function getGrokNow(): { unixMs: number; offsetMinutes?: number } {
  return runtimeNow();
}
