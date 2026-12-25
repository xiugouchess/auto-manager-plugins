import {
  outcomeComplete,
  outcomeFailed,
  type NodeOutcome,
  type NodeRequest,
} from '@am/sdk';
import {
  type AccountPoolBinding,
  type ControlNode,
  type TaskConfig,
  runtimeLog,
  runtimeLogEvent,
  runtimeNow,
  runtimeSleep,
  runtimeStateGet,
  runtimeStateSet,
} from '@am/compat';

export interface TaskNodeSnapshot {
  id: string;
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
  RUNTIME_STATE_ACCOUNT,
  RUNTIME_STATE_BROWSER_NODE,
  RUNTIME_STATE_BROWSER_SESSION,
  RUNTIME_STATE_PROXY,
  RUNTIME_STATE_REGISTRATION,
  RUNTIME_STATE_WEB_SESSION,
} from './contract.ts';
import * as openxlab from './openxlab.ts';

export const PAGE_TIMEOUT_MS = 30_000;
export const NAVIGATION_ATTEMPT_TIMEOUT_MS = 45_000;
export const NAVIGATION_ATTEMPTS = 3;

export interface RegistrationState {
  accountEmail?: string;
  username?: string;
  password?: string;
  ssoUid?: string;
  pendingActivation?: boolean;
  alreadyRegistered?: boolean;
  registrationRequestedAtUnixMilli?: number;
  activationUrl?: string;
  jwt?: string;
  apiKey?: string;
  keyId?: string;
  createKeyIdempotencyKey?: string;
  registeredAtUnixMilli?: number;
  quotaBlocked?: boolean;
  failure?: string;
}

export interface BrowserStateNormalized {
  url: string;
  readyState: string;
  lastNavigationError: string;
  lastNavigationErrorUrl: string;
  text: string;
}

export interface BrowserElementNormalized {
  selector: string;
  text: string;
}

export class HttpStatusError extends Error {
  readonly method: string;
  readonly url: string;
  readonly status: number;
  readonly retryAfter: string;
  readonly text: string;

  constructor(method: string, url: string, status: number, retryAfter: string, text: string) {
    const trimmed = String(text ?? '').trim();
    const preview = trimmed.length > 300 ? trimmed.slice(0, 300) : trimmed;
    super(`${method} ${url} HTTP ${status}: ${preview}`);
    this.method = method;
    this.url = url;
    this.status = status;
    this.retryAfter = retryAfter;
    this.text = text;
  }

  get retryable(): boolean {
    return this.status === 429 || this.status === 408 || (this.status >= 500 && this.status <= 599);
  }
}

export function strField(obj: unknown, ...keys: string[]): string {
  if (!obj || typeof obj !== 'object') {
    return '';
  }
  const rec = obj as Record<string, unknown>;
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'string') {
      return val;
    }
    if (typeof val === 'number') {
      return String(val);
    }
  }
  return '';
}

export function numField(obj: unknown, ...keys: string[]): number {
  if (!obj || typeof obj !== 'object') {
    return 0;
  }
  const rec = obj as Record<string, unknown>;
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === 'string' && val.trim() !== '') {
      const n = Number(val);
      if (Number.isFinite(n)) {
        return n;
      }
    }
  }
  return 0;
}

export function boolField(obj: unknown, ...keys: string[]): boolean {
  if (!obj || typeof obj !== 'object') {
    return false;
  }
  const rec = obj as Record<string, unknown>;
  for (const key of keys) {
    if (key in rec && rec[key] !== undefined && rec[key] !== null) {
      return Boolean(rec[key]);
    }
  }
  return false;
}

export function objField(obj: unknown, ...keys: string[]): Record<string, unknown> | undefined {
  if (!obj || typeof obj !== 'object') {
    return undefined;
  }
  const rec = obj as Record<string, unknown>;
  for (const key of keys) {
    const val = rec[key];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return val as Record<string, unknown>;
    }
  }
  return undefined;
}

export function stateSecrets(state: RegistrationState): string[] {
  return [state.password, state.jwt, state.apiKey]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);
}

export function redactSecrets(message: string, secrets: string[]): string {
  let out = message;
  for (const secret of secrets) {
    if (secret) {
      out = out.split(secret).join('[敏感信息]');
    }
  }
  return out;
}

export function loadState(): RegistrationState {
  const { value, exists } = runtimeStateGet(RUNTIME_STATE_REGISTRATION);
  if (!exists || !value.trim()) {
    throw new Error('Intern 运行状态不存在，请从初始化节点重新开始');
  }
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('格式不是 JSON 对象');
    }
    return parsed as RegistrationState;
  } catch (err) {
    throw new Error(`Intern 运行状态无效: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function tryLoadState(): RegistrationState | null {
  try {
    return loadState();
  } catch {
    return null;
  }
}

export function saveState(state: RegistrationState): void {
  runtimeStateSet(RUNTIME_STATE_REGISTRATION, JSON.stringify(state));
}

function getJsonState<T>(key: string): T | null {
  const { value, exists } = runtimeStateGet(key);
  if (!exists || !value.trim()) {
    return null;
  }
  return JSON.parse(value) as T;
}

function setJsonState(key: string, value: unknown): void {
  runtimeStateSet(key, value === null || value === undefined ? '' : JSON.stringify(value));
}

export function setStoredAccount(binding: AccountPoolBinding | null): void {
  setJsonState(RUNTIME_STATE_ACCOUNT, binding);
}

export function getStoredAccount(): AccountPoolBinding {
  const binding = getJsonState<AccountPoolBinding>(RUNTIME_STATE_ACCOUNT);
  if (!binding || !binding.account || !String(binding.account.email ?? '').trim()) {
    throw new Error('Intern 账号尚未初始化');
  }
  return binding;
}

export function hasStoredAccount(): boolean {
  try {
    return Boolean(getJsonState<AccountPoolBinding>(RUNTIME_STATE_ACCOUNT)?.account?.email);
  } catch {
    return false;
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

export function getStoredBrowserNode(): ControlNode {
  const node = getJsonState<ControlNode>(RUNTIME_STATE_BROWSER_NODE);
  if (!node || !node.id) {
    throw new Error('Intern 浏览器尚未初始化');
  }
  return node;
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
  return getJsonState<{ key: string; mode: string }>(RUNTIME_STATE_WEB_SESSION) ?? { key: '', mode: '' };
}

export function clearRuntimeState(): void {
  runtimeStateSet(RUNTIME_STATE_REGISTRATION, '');
  setStoredAccount(null);
  setStoredProxy(null);
  setStoredBrowserNode(null);
  setStoredBrowserSession(null);
  setStoredWebSession(null);
}

export function appendLog(level: 'info' | 'warn' | 'error', message: string): void {
  runtimeLog(level, message);
}

export function appendProgressLog(slot: string, level: string, message: string): void {
  runtimeLogEvent({ kind: 'progress', slot, level, message });
}

export type InternNodeFn = (req: NodeRequest) => NodeOutcome;

export function internHandler(fn: InternNodeFn): InternNodeFn {
  return (req: NodeRequest): NodeOutcome => {
    try {
      return fn(req);
    } catch (err) {
      let message = err instanceof Error ? err.message : String(err);
      const state = tryLoadState();
      if (state) {
        message = redactSecrets(message, stateSecrets(state));
        state.failure = message;
        saveState(state);
      }
      return outcomeFailed(message, { resultCode: 'failure' });
    }
  };
}

export function successOutcome(): NodeOutcome {
  return outcomeComplete(undefined, undefined);
}

export function signalOutcome(signal: string): NodeOutcome {
  return outcomeComplete(undefined, { signal });
}

export function waitFor(timeoutMs: number, check: (deadlineMs: number) => boolean): void {
  const deadlineMs = runtimeNow().unixMs + timeoutMs;
  for (;;) {
    if (runtimeNow().unixMs >= deadlineMs) {
      throw new Error('context deadline exceeded');
    }
    if (check(deadlineMs)) {
      return;
    }
    const remaining = deadlineMs - runtimeNow().unixMs;
    if (remaining <= 0) {
      throw new Error('context deadline exceeded');
    }
    runtimeSleep(Math.min(500, remaining));
  }
}

export function isDeadlineError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return msg.toLowerCase().includes('deadline exceeded');
}

export function getBrowserState(node: ControlNode): BrowserStateNormalized {
  const raw = am.browser.getState({ node });
  return {
    url: strField(raw, 'url', 'URL'),
    readyState: strField(raw, 'readyState', 'ReadyState'),
    lastNavigationError: strField(raw, 'lastNavigationError', 'LastNavigationError'),
    lastNavigationErrorUrl: strField(raw, 'lastNavigationErrorUrl', 'LastNavigationErrorURL'),
    text: strField(raw, 'text', 'Text'),
  };
}

export function queryBrowserElements(
  node: ControlNode,
  query: Record<string, unknown>,
): BrowserElementNormalized[] {
  const raw = am.browser.queryElements({ node, query });
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    if (Array.isArray(rec.elements)) {
      list = rec.elements;
    } else if (Array.isArray(rec.Elements)) {
      list = rec.Elements;
    }
  }
  return list.map((item) => ({
    selector: strField(item, 'selector', 'Selector'),
    text: strField(item, 'text', 'Text'),
  }));
}

export function documentAtOrigin(matches: (url: string) => boolean): (page: BrowserStateNormalized) => boolean {
  return (page: BrowserStateNormalized) => matches(page.url) && page.readyState !== '';
}

export function waitPage(
  node: ControlNode,
  timeoutMs: number,
  ready: (page: BrowserStateNormalized) => boolean,
): void {
  waitFor(timeoutMs, () => {
    const page = getBrowserState(node);
    if (page.lastNavigationError !== '') {
      throw new Error(`页面导航失败: ${page.lastNavigationError}（${page.lastNavigationErrorUrl}）`);
    }
    return ready(page);
  });
}

export function openPage(
  node: ControlNode,
  rawURL: string,
  ready: (page: BrowserStateNormalized) => boolean,
): void {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= NAVIGATION_ATTEMPTS; attempt++) {
    am.browser.openURLNoWait({ node, url: rawURL });
    try {
      waitPage(node, NAVIGATION_ATTEMPT_TIMEOUT_MS, ready);
      return;
    } catch (err) {
      lastErr = err;
      if (!isDeadlineError(err)) {
        throw err;
      }
      appendProgressLog(
        'intern_navigation_retry',
        'info',
        `页面 ${rawURL} 在 ${Math.floor(NAVIGATION_ATTEMPT_TIMEOUT_MS / 1000)} 秒内未就绪，重新导航（第 ${attempt}/${NAVIGATION_ATTEMPTS} 次）。`,
      );
    }
  }
  throw new Error(
    `页面 ${rawURL} 连续 ${NAVIGATION_ATTEMPTS} 次导航都未就绪: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
  );
}

export function requirePageOrigin(matches: (url: string) => boolean, label: string): void {
  const node = getStoredBrowserNode();
  const page = getBrowserState(node);
  if (!matches(page.url)) {
    throw new Error(`当前页面不在 ${label} 站点，无法发起同源请求: ${page.url}`);
  }
}

function headerLookup(headers: unknown, name: string): string {
  if (!headers || typeof headers !== 'object') {
    return '';
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
    if (k.toLowerCase() === target && typeof v === 'string') {
      return v;
    }
  }
  return '';
}

export function pageFetch(
  method: string,
  rawURL: string,
  headers?: Record<string, string>,
  body = '',
): { status: number; headers: unknown; text: string } {
  const node = getStoredBrowserNode();
  const mergedHeaders: Record<string, string> = { ...(headers ?? {}) };
  if (!('Accept' in mergedHeaders)) {
    mergedHeaders.Accept = 'application/json, text/plain, */*';
  }
  if (body !== '' && !('Content-Type' in mergedHeaders)) {
    mergedHeaders['Content-Type'] = 'application/json';
  }
  let raw: unknown;
  try {
    raw = am.browser.pageFetch({
      node,
      request: {
        url: rawURL,
        method,
        headers: mergedHeaders,
        body,
        credentials: 'include',
        maxTextLength: 200_000,
      },
    });
  } catch (err) {
    throw new Error(`浏览器请求 ${method} ${rawURL} 失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return {
    status: numField(raw, 'status', 'Status'),
    headers: objField(raw, 'headers', 'Headers') ?? {},
    text: strField(raw, 'text', 'Text'),
  };
}

export function ssoPageFetch(rawURL: string, body: string): openxlab.SSOEnvelope {
  requirePageOrigin(openxlab.ssoOrigin, 'OpenXLab SSO');
  const result = pageFetch('POST', rawURL, { lang: 'zh-CN' }, body);
  if (result.status < 200 || result.status >= 300) {
    throw new HttpStatusError(
      'POST',
      rawURL,
      result.status,
      headerLookup(result.headers, 'retry-after'),
      result.text,
    );
  }
  return openxlab.decodeEnvelope(result.text);
}

export function discoveryPageFetch(
  method: string,
  rawURL: string,
  headers: Record<string, string>,
  body: string,
): Record<string, unknown> | null {
  requirePageOrigin(openxlab.discoveryOrigin, 'discovery');
  const result = pageFetch(method, rawURL, headers, body);
  if (result.status < 200 || result.status >= 300) {
    throw new HttpStatusError(method, rawURL, result.status, '', result.text);
  }
  return openxlab.decodeDiscoveryData(result.text);
}

export function taskExecutionId(task: TaskDescriptor): string {
  const execId = String(task.executionId ?? '').trim();
  if (!execId) throw new Error('missing required task identity: executionId');
  return execId;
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

export function taskLeaseId(task: TaskDescriptor): string {
  // Browser and proxy leases are isolated by worker.
  return taskWorkerId(task);
}
