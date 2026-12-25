import { AmError, NodeOutcome, outcomeFailed } from '@am/sdk';
import {
  AccountPoolBinding,
  BrowserElement,
  BrowserElementQuery,
  BrowserState,
  ControlNode,
  browserQueryElements,
  runtimeNow,
  runtimeSleep,
  runtimeStateGet,
  runtimeStateSet,
} from '@am/compat';
import {
  MODULE_SETTING_CARD_CVN,
  MODULE_SETTING_CARD_NUMBER,
  MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY,
  MODULE_SETTING_OCI_PRIVATE_KEY,
  MODULE_SETTING_PASSWORD,
  RUNTIME_STATE_ACCOUNT,
  RUNTIME_STATE_BROWSER_NODE,
  RUNTIME_STATE_FAILURE,
  RUNTIME_STATE_LAUNCH_ALREADY_DONE,
  RUNTIME_STATE_LAUNCH_RESOURCES,
  RUNTIME_STATE_LAUNCH_SUCCEEDED,
  RUNTIME_STATE_PAYMENT_SUBMITTED,
  RUNTIME_STATE_PAYMENT_VERIFIED,
  RUNTIME_STATE_PROXY,
  RUNTIME_STATE_TRIAL_SUBMITTED,
  RUNTIME_STATE_VERIFICATION_REQUESTED_AT,
  RUNTIME_STATE_VERIFICATION_URL,
} from './contract.ts';

export const ORACLE_SIGNUP_URL = 'https://signup.cloud.oracle.com/';
export const ORACLE_PAGE_TIMEOUT_MS = 30_000;

export interface TaskLike {
  id?: string;
  parentTaskId?: string;
  executionId?: string;
  runWorkerId?: string;
  runGeneration?: number;
  runIndex?: number;
  batchAccount?: unknown;
  moduleId?: string;
  config?: Record<string, unknown>;
  lastProxy?: { source?: string; identity?: string };
}

export interface OracleControlNode extends ControlNode {
  frameOrigin?: string;
  frameSelector?: string;
}

export interface ProxyBinding {
  enabled?: boolean;
  source?: string;
  scheme?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  identity?: string;
  ipAddress?: string;
  [key: string]: unknown;
}

export function taskWorkerId(task: TaskLike): string {
  const id = String(task.runWorkerId ?? '').trim();
  if (!id) throw new Error('missing required task identity: runWorkerId');
  return id;
}

export function parentTaskId(task: TaskLike): string {
  const id = String(task.parentTaskId ?? '').trim();
  if (!id) throw new Error('missing required task identity: parentTaskId');
  return id;
}

export function taskExecutionId(task: TaskLike): string {
  const id = String(task.executionId ?? '').trim();
  if (!id) throw new Error('missing required task identity: executionId');
  return id;
}

export function errorMessageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? '');
}

export function stateGet(key: string): string {
  const res = runtimeStateGet(key);
  return res.exists ? String(res.value ?? '') : '';
}

export function stateSet(key: string, value: string): void {
  runtimeStateSet(key, value);
}

function getJsonState<T>(key: string): T | undefined {
  const raw = stateGet(key);
  if (!raw || raw.trim() === '') {
    return undefined;
  }
  return JSON.parse(raw) as T;
}

export function clearRuntimeResources(): void {
  for (const key of [
    RUNTIME_STATE_FAILURE,
    RUNTIME_STATE_VERIFICATION_REQUESTED_AT,
    RUNTIME_STATE_VERIFICATION_URL,
    RUNTIME_STATE_PAYMENT_SUBMITTED,
    RUNTIME_STATE_PAYMENT_VERIFIED,
    RUNTIME_STATE_TRIAL_SUBMITTED,
    RUNTIME_STATE_ACCOUNT,
    RUNTIME_STATE_PROXY,
    RUNTIME_STATE_BROWSER_NODE,
    RUNTIME_STATE_LAUNCH_ALREADY_DONE,
    RUNTIME_STATE_LAUNCH_RESOURCES,
    RUNTIME_STATE_LAUNCH_SUCCEEDED,
  ]) {
    runtimeStateSet(key, '');
  }
}

export function loadRuntimeAccount(): AccountPoolBinding | undefined {
  return getJsonState<AccountPoolBinding>(RUNTIME_STATE_ACCOUNT);
}

export function saveRuntimeAccount(binding: AccountPoolBinding): void {
  stateSet(RUNTIME_STATE_ACCOUNT, JSON.stringify(binding));
}

export function clearRuntimeAccount(): void {
  stateSet(RUNTIME_STATE_ACCOUNT, '');
}

export function loadRuntimeProxy(): ProxyBinding | undefined {
  return getJsonState<ProxyBinding>(RUNTIME_STATE_PROXY);
}

export function saveRuntimeProxy(binding: ProxyBinding): void {
  stateSet(RUNTIME_STATE_PROXY, JSON.stringify(binding));
}

export function loadBrowserNode(): ControlNode | undefined {
  return getJsonState<ControlNode>(RUNTIME_STATE_BROWSER_NODE);
}

export function saveBrowserNode(node: ControlNode): void {
  stateSet(RUNTIME_STATE_BROWSER_NODE, JSON.stringify(node));
}

export function requireBrowserNode(): OracleControlNode {
  const node = loadBrowserNode();
  if (!node) {
    throw new AmError('BROWSER_NOT_INITIALIZED', 'Oracle 浏览器尚未初始化');
  }
  return node;
}

export function moduleString(task: TaskLike, key: string): string {
  const mod = task.config?.module as Record<string, unknown> | undefined;
  const val = mod?.[key];
  return typeof val === 'string' ? val.trim() : '';
}

export function moduleNumber(task: TaskLike, key: string): number {
  const mod = task.config?.module as Record<string, unknown> | undefined;
  const val = mod?.[key];
  if (typeof val === 'number') return val;
  if (typeof val === 'string' && val.trim() !== '') return Number(val.trim());
  return Number.NaN;
}

export function moduleBool(task: TaskLike, key: string): boolean {
  const mod = task.config?.module as Record<string, unknown> | undefined;
  const val = mod?.[key];
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
    if (lower === 'false' || lower === '0' || lower === 'no') return false;
  }
  if (typeof val === 'number') return Number.isFinite(val) && val !== 0;
  return false;
}

export function isSignupOrigin(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.host === 'signup.cloud.oracle.com' &&
      parsed.username === '' &&
      parsed.password === '' &&
      !/^https:\/\/[^/]*@/.test(rawUrl)
    );
  } catch {
    return false;
  }
}

export function queryElementSnapshot(
  query: BrowserElementQuery,
  node?: ControlNode,
): { url: string; elements: BrowserElement[] } {
  const raw = browserQueryElements(query, node) as unknown;
  if (Array.isArray(raw)) {
    return { url: '', elements: raw as BrowserElement[] };
  }
  if (raw && typeof raw === 'object') {
    const snap = raw as { url?: string; elements?: BrowserElement[] };
    return {
      url: String(snap.url ?? ''),
      elements: Array.isArray(snap.elements) ? snap.elements : [],
    };
  }
  return { url: '', elements: [] };
}

export function waitForCondition(
  timeoutMs: number,
  check: () => boolean,
  intervalMs = 500,
): boolean {
  const deadline = runtimeNow().unixMs + timeoutMs;
  while (true) {
    if (check()) {
      return true;
    }
    if (runtimeNow().unixMs >= deadline) {
      return false;
    }
    runtimeSleep(intervalMs);
  }
}

export function checkEmailVerificationError(text: string): void {
  if (String(text ?? '').toLowerCase().includes('email verification unsuccessful')) {
    throw new AmError('EMAIL_VERIFICATION_FAILED', 'Oracle 邮箱验证失败：链接可能已过期、已使用或与当前邮箱不符');
  }
}

export function redactOracleSecrets(task: TaskLike, rawMessage: string): string {
  let message = String(rawMessage ?? '');
  for (const key of [
    MODULE_SETTING_PASSWORD,
    MODULE_SETTING_CARD_NUMBER,
    MODULE_SETTING_CARD_CVN,
    MODULE_SETTING_OCI_PRIVATE_KEY,
    MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY,
  ]) {
    const secret = moduleString(task, key);
    if (secret !== '') {
      message = message.split(secret).join('[敏感资料]');
    }
  }
  const link = stateGet(RUNTIME_STATE_VERIFICATION_URL);
  if (link !== '') {
    message = message.split(link).join('[Oracle 验证链接]');
    try {
      const parsed = new URL(link);
      const token = parsed.searchParams.get('verify_email') ?? '';
      if (token !== '') {
        message = message.split(token).join('[验证令牌]');
      }
    } catch {
      // Ignore unparseable verification URL during error redaction
    }
  }
  return message;
}

export function wrapOracleHandler(fn: (task: TaskLike) => NodeOutcome): (task: TaskLike) => NodeOutcome {
  return (task: TaskLike) => {
    try {
      return fn(task);
    } catch (err) {
      const redacted = redactOracleSecrets(task, errorMessageOf(err));
      try {
        stateSet(RUNTIME_STATE_FAILURE, redacted);
      } catch {
        // Best-effort failure persistence
      }
      return outcomeFailed(redacted);
    }
  };
}

export function pendingUrlOf(page: BrowserState): string {
  return String(
    (page as { pendingUrl?: string; pendingURL?: string }).pendingUrl ??
      (page as { pendingURL?: string }).pendingURL ??
      '',
  );
}
