import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  type AccountPoolBinding,
  type AccountRecord,
  type ControlNode,
  type TaskConfig,
  buildProxyRequest,
  claimAccount,
  getString,
  listAccounts,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyResolveBrowser,
  runtimeLog,
  runtimeLogEvent,
  runtimeReportIssue,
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
  ACCOUNT_FIELD_INVITED_COUNT,
  ACCOUNT_FIELD_INVITE_CODE,
  ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  EXECUTION_RANGE_AUTHORIZATION,
  EXECUTION_RANGE_FULL,
  EXECUTION_RANGE_OWN_INVITE_CODE,
  EXECUTION_RANGE_TOKEN,
  MIRASIM_REGISTRATION_FAILED,
  MIRASIM_REGISTRATION_PENDING,
  MIRASIM_REGISTRATION_REGISTERED,
  MODULE_SETTING_INVITE_ENABLED,
  MODULE_SETTING_INVITE_LIMIT,
  PLATFORM_CODEX2API,
  RUNTIME_STATE_ACCOUNT,
  RUNTIME_STATE_BROWSER_NODE,
  RUNTIME_STATE_BROWSER_SESSION,
  RUNTIME_STATE_PROTOCOL_SNAPSHOT,
  RUNTIME_STATE_PROXY,
  RUNTIME_STATE_REGISTRATION_AUTHORIZATION,
  RUNTIME_STATE_REGISTRATION_NEW,
  RUNTIME_STATE_REGISTRATION_NEW_INVITER,
  RUNTIME_STATE_WEB_SESSION,
  TASK_TYPE_MIRASIM,
} from './contract.ts';
import { executionRangeFromConfig, validatePositiveIntString } from './config.ts';
import type { MirasimDeviceProfile } from './protocol_ops.ts';

export interface RegistrationRuntimeState {
  loggedIn?: boolean;
  accountEmail?: string;
  platformUrl?: string;
  platformAdminKey?: string;
  inviteEnabled?: boolean;
  inviteCode?: string;
  inviteLimit?: number;
  invitedCount?: number;
  flowId?: string;
  authorizeUrl?: string;
  callbackUrl?: string;
  emailCodeRequestedAtUnixMilli?: number;
  inviteFilled?: boolean;
  accessToken?: string;
  refreshToken?: string;
  gatewayAccountId?: string;
  inviter?: AccountRecord;
  inviterLimit?: number;
  inviterCountUpdated?: boolean;
  deviceProfile?: MirasimDeviceProfile;
  clientSignedIn?: boolean;
  byoTriggered?: boolean;
  ownInviteCode?: string;
  ownInvitedCount?: number;
  permanentAccessToken?: string;
  onboardCredits?: number;
  byoCredits?: number;
  balanceCredits?: number;
  creditsSummary?: string;
  failed?: boolean;
  failureMessage?: string;
}

export interface RegistrationNewRuntimeState {
  executionRange?: string;
  loggedIn?: boolean;
  accountEmail?: string;
  emailCodeRequestedAtUnixMilli?: number;
  refreshToken?: string;
  accessToken?: string;
  deviceProfile?: MirasimDeviceProfile;
  clientSignedIn?: boolean;
  inviteFilled?: boolean;
  inviterCountUpdated?: boolean;
  byoTriggered?: boolean;
  inviteCode?: string;
  invitedCount?: number;
  gatewayFlowId?: string;
  gatewayAuthorizeUrl?: string;
  gatewayAccountId?: string;
  onboardCredits?: number;
  byoCredits?: number;
  balanceCredits?: number;
  creditsSummary?: string;
  warningSummary?: string;
  permanentAccessToken?: string;
  failed?: boolean;
  failureMessage?: string;
}

export interface RegistrationNewInviterState {
  account: AccountRecord;
  limit: number;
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

export type MirasimNodeFn = (req: NodeRequest) => NodeOutcome;

function recordFailure(err: unknown): void {
  const { value, exists } = runtimeStateGet(RUNTIME_STATE_REGISTRATION_AUTHORIZATION);
  let state: RegistrationRuntimeState = {};
  if (exists && value.trim()) {
    state = JSON.parse(value) as RegistrationRuntimeState;
  }
  state.failed = true;
  if (err) {
    state.failureMessage = err instanceof Error ? err.message : String(err);
  }
  saveRuntimeState(state);
}

function recordRegistrationNewFailure(err: unknown): void {
  const { value, exists } = runtimeStateGet(RUNTIME_STATE_REGISTRATION_NEW);
  let state: RegistrationNewRuntimeState = {};
  if (exists && value.trim()) {
    state = JSON.parse(value) as RegistrationNewRuntimeState;
  }
  state.failed = true;
  if (err) {
    state.failureMessage = err instanceof Error ? err.message : String(err);
  }
  saveRegistrationNewRuntimeState(state);
}

export function mirasimNodeHandler(execute: MirasimNodeFn): MirasimNodeFn {
  return (req: NodeRequest): NodeOutcome => {
    try {
      const outcome = execute(req);
      if (
        outcome.status === 'failed' ||
        outcome.signal === 'failed' ||
        outcome.resultCode === 'failure'
      ) {
        const msg = String(outcome.resultMessage ?? '').trim() || 'Mirasim 节点执行失败';
        recordFailure(msg);
        return failedOutcome(msg);
      }
      return outcome;
    } catch (err) {
      recordFailure(err);
      return failedOutcome(err);
    }
  };
}

export function registrationNewNodeHandler(execute: MirasimNodeFn): MirasimNodeFn {
  return (req: NodeRequest): NodeOutcome => {
    try {
      const outcome = execute(req);
      if (
        outcome.status === 'failed' ||
        outcome.signal === 'failed' ||
        outcome.resultCode === 'failure'
      ) {
        const msg =
          String(outcome.resultMessage ?? '').trim() || 'Mirasim 注册授权(协议)节点执行失败';
        recordRegistrationNewFailure(msg);
        return failedOutcome(msg);
      }
      return outcome;
    } catch (err) {
      recordRegistrationNewFailure(err);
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

export function loadRuntimeState(): RegistrationRuntimeState {
  const state = getJsonState<RegistrationRuntimeState>(RUNTIME_STATE_REGISTRATION_AUTHORIZATION);
  if (!state) throw new Error('Mirasim 运行状态不存在');
  return state;
}

export function tryLoadRuntimeState(): { state: RegistrationRuntimeState | null; error?: string } {
  try {
    return { state: loadRuntimeState() };
  } catch (err) {
    return { state: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export function saveRuntimeState(state: RegistrationRuntimeState): void {
  setJsonState(RUNTIME_STATE_REGISTRATION_AUTHORIZATION, state);
}

export function loadRegistrationNewRuntimeState(): RegistrationNewRuntimeState {
  const state = getJsonState<RegistrationNewRuntimeState>(RUNTIME_STATE_REGISTRATION_NEW);
  if (!state) throw new Error('Mirasim 注册授权(协议)运行状态不存在');
  return state;
}

export function tryLoadRegistrationNewRuntimeState(): {
  state: RegistrationNewRuntimeState | null;
  error?: string;
} {
  try {
    return { state: loadRegistrationNewRuntimeState() };
  } catch (err) {
    return { state: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export function saveRegistrationNewRuntimeState(state: RegistrationNewRuntimeState): void {
  setJsonState(RUNTIME_STATE_REGISTRATION_NEW, state);
}

export function loadRegistrationNewInviterState(): RegistrationNewInviterState | null {
  return getJsonState<RegistrationNewInviterState>(RUNTIME_STATE_REGISTRATION_NEW_INVITER);
}

export function saveRegistrationNewInviterState(state: RegistrationNewInviterState): void {
  setJsonState(RUNTIME_STATE_REGISTRATION_NEW_INVITER, state);
}

export function setStoredAccount(binding: AccountPoolBinding | null): void {
  setJsonState(RUNTIME_STATE_ACCOUNT, binding);
}

export function getStoredAccount(): AccountPoolBinding {
  const binding = getJsonState<AccountPoolBinding>(RUNTIME_STATE_ACCOUNT);
  if (!binding || !binding.account || !String(binding.account.email ?? '').trim()) {
    throw new Error('Mirasim 账号未初始化');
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

export function getStoredBrowserNode(): ControlNode {
  const node = getJsonState<ControlNode>(RUNTIME_STATE_BROWSER_NODE);
  if (!node || !node.id) {
    throw new Error('Mirasim 浏览器控制节点未初始化');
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
  return (
    getJsonState<{ key: string; mode: string }>(RUNTIME_STATE_WEB_SESSION) ?? {
      key: '',
      mode: '',
    }
  );
}

export function setStoredProtocolSnapshot(snapshot: Record<string, unknown> | null): void {
  setJsonState(RUNTIME_STATE_PROTOCOL_SNAPSHOT, snapshot);
}

export function getStoredProtocolSnapshot(): Record<string, unknown> {
  return getJsonState<Record<string, unknown>>(RUNTIME_STATE_PROTOCOL_SNAPSHOT) ?? {};
}

export function clearRuntimeState(): void {
  runtimeStateSet(RUNTIME_STATE_REGISTRATION_AUTHORIZATION, '');
  runtimeStateSet(RUNTIME_STATE_REGISTRATION_NEW, '');
  runtimeStateSet(RUNTIME_STATE_REGISTRATION_NEW_INVITER, '');
  setStoredAccount(null);
  setStoredProxy(null);
  setStoredBrowserNode(null);
  setStoredBrowserSession(null);
  setStoredWebSession(null);
  setStoredProtocolSnapshot(null);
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

export function taskPlatformConfig(task: TaskDescriptor): {
  platform: string;
  url: string;
  adminKey: string;
} {
  const ap = (task.config?.module ?? {}) as Record<string, unknown>;
  return {
    platform: PLATFORM_CODEX2API,
    url: String(ap.authPlatformUrl ?? '').trim(),
    adminKey: String(ap.authPlatformAdminKey ?? '').trim(),
  };
}

export function accountPluginData(account: { pluginData?: Record<string, Record<string, string>> } | undefined): Record<string, string> {
  return account?.pluginData?.[TASK_TYPE_MIRASIM] ?? {};
}

export function pluginInt(value: string | undefined): number {
  const parsed = Number.parseInt(String(value ?? '').trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function accountInvitedCount(account: { pluginData?: Record<string, Record<string, string>> } | undefined): number {
  return pluginInt(accountPluginData(account)[ACCOUNT_FIELD_INVITED_COUNT]);
}

export function baseAccountPoolRequest(task: TaskDescriptor): Record<string, unknown> {
  const acc = (task.config?.account ?? {}) as Record<string, unknown>;
  const source = getString(acc, 'source').toLowerCase();
  const selectionMode = getString(acc, 'accountSelectionMode', 'auto').toLowerCase();
  const statusFilters = Array.isArray(acc.statusFilters)
    ? acc.statusFilters.map((v) => String(v ?? '').trim().toLowerCase()).filter(Boolean)
    : [];
  const groupFilters = Array.isArray(acc.groupFilters)
    ? acc.groupFilters.map((v) => String(v ?? '').trim()).filter(Boolean)
    : [];
  const req: Record<string, unknown> = {
    taskType: task.moduleId,
    taskId: task.id,
    leaseScope: taskLeaseId(task),
    pool: source,
    accountDomain: getString(acc, 'accountDomain').toLowerCase(),
    accountSelectionMode: selectionMode,
    accountStatusFilters: statusFilters,
    accountGroupFilters: groupFilters,
  };
  if (source === 'manual') {
    const manualAccounts = Array.isArray(acc.manualAccounts)
      ? acc.manualAccounts.map((v) => String(v ?? '').trim()).filter(Boolean)
      : [];
    const runIndex = typeof task.runIndex === 'number' && task.runIndex > 0 ? task.runIndex : 1;
    req.pool = 'manual';
    req.includeUnavailableAccounts = true;
    req.manualAccountEmail = manualAccounts[runIndex - 1] ?? manualAccounts[0] ?? '';
  }
  return req;
}

export function buildRegistrationAuthAccountPoolRequest(task: TaskDescriptor): Record<string, unknown> {
  const req = baseAccountPoolRequest(task);
  const acc = (task.config?.account ?? {}) as Record<string, unknown>;
  const source = getString(acc, 'source').toLowerCase();
  const selectionMode = getString(acc, 'accountSelectionMode', 'auto').toLowerCase();
  if (source === 'manual' || selectionMode === 'generate') {
    return req;
  }
  const executionRange = executionRangeFromConfig(task.config as Record<string, unknown>);
  const statuses =
    executionRange === EXECUTION_RANGE_TOKEN || executionRange === EXECUTION_RANGE_OWN_INVITE_CODE
      ? [MIRASIM_REGISTRATION_REGISTERED]
      : [MIRASIM_REGISTRATION_PENDING, MIRASIM_REGISTRATION_FAILED];
  const filters: Array<Record<string, unknown>> = [
    {
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_REGISTRATION_STATUS,
      operator: 'equal',
      values: statuses,
    },
  ];
  if (executionRange === EXECUTION_RANGE_TOKEN) {
    filters.push({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN,
      operator: 'equal',
      values: [''],
    });
  }
  if (executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) {
    filters.push({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_INVITE_CODE,
      operator: 'equal',
      values: [''],
    });
  }
  req.pluginDataFilters = filters;
  return req;
}

export function resolveInviter(
  task: TaskDescriptor,
  registeredAccount: { pool: string; id: string },
  limit: number,
): RegistrationNewInviterState {
  const listReq = baseAccountPoolRequest(task);
  delete listReq.leaseScope;
  listReq.pluginDataFilters = [
    {
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_REGISTRATION_STATUS,
      operator: 'equal',
      values: [MIRASIM_REGISTRATION_REGISTERED],
    },
  ];
  let accounts: AccountRecord[];
  try {
    accounts = listAccounts(listReq);
  } catch (err) {
    throw new Error(
      `获取 Mirasim 邀请人账号失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  for (const account of accounts) {
    const accPool = String(account.pool ?? '').trim().toLowerCase();
    const accId = String(account.id ?? '').trim();
    if (
      (accPool === registeredAccount.pool && accId === registeredAccount.id) ||
      !String(accountPluginData(account)[ACCOUNT_FIELD_INVITE_CODE] ?? '').trim() ||
      accountInvitedCount(account) >= limit
    ) {
      continue;
    }
    try {
      claimAccount({
        taskType: TASK_TYPE_MIRASIM,
        taskId: taskLeaseId(task),
        leaseScope: TASK_TYPE_MIRASIM,
        accountRef: { pool: accPool, id: accId },
      });
      return { account, limit };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('in use') || msg.toLowerCase().includes('account_in_use')) {
        continue;
      }
      throw new Error(`占用 Mirasim 邀请人账号失败: ${msg}`);
    }
  }
  throw new Error(`没有已注册且已邀请人数小于 ${limit} 的 Mirasim 邀请人账号`);
}

export function incrementInviterCount(inviter: RegistrationNewInviterState): void {
  const current = accountInvitedCount(inviter.account);
  if (current >= inviter.limit) {
    throw new Error('Mirasim 邀请人已达到人数限制');
  }
  try {
    am.accountPool.setPluginData({
      account: {
        pool: String(inviter.account.pool ?? '').trim(),
        id: String(inviter.account.id ?? '').trim(),
      },
      pluginId: TASK_TYPE_MIRASIM,
      values: { [ACCOUNT_FIELD_INVITED_COUNT]: String(current + 1) },
    });
  } catch (err) {
    throw new Error(
      `更新 Mirasim 邀请人已邀请人数失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function resolveMirasimProxy(task: TaskDescriptor): Record<string, unknown> {
  const prx = (task.config?.proxy ?? {}) as Record<string, unknown>;
  const source = getString(prx, 'source', 'none').toLowerCase() || 'none';
  if (!source || source === 'none') {
    return {};
  }
  const workerId = taskWorkerId(task);
  const account = tryGetStoredAccount()?.account;
  const pluginData = account ? accountPluginData(account) : {};
  const request = buildProxyRequest({
    taskId: workerId,
    parentTaskId: parentTaskId(task),
    workerId,
    allocationScope: TASK_TYPE_MIRASIM,
    proxyConfig: prx,
    preferredProxySource: pluginData.proxySource || source,
    preferredProxyIdentity: pluginData.proxyIdentity || '',
  });
  let binding: Record<string, unknown>;
  try {
    binding = proxyResolveBrowser(request);
  } catch (err) {
    runtimeReportIssue({ message: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  if (!binding || !binding.enabled) {
    throw new Error('代理调度器未返回可用代理');
  }
  return binding;
}

export function releaseMirasimProxy(task: TaskDescriptor): void {
  const binding = getStoredProxy();
  if (!binding || !binding.enabled) {
    return;
  }
  const workerId = taskWorkerId(task);
  const errors: string[] = [];
  try {
    proxyReleaseLease(workerId);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }
  if (taskExecutionId(task) === parentTaskId(task)) {
    try {
      proxyReleaseTask(workerId);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (errors.length > 0) {
    throw new Error(errors.join('; '));
  }
}

export function proxyBindingURL(binding: Record<string, unknown>): string {
  if (!binding.enabled) return '';
  const scheme = strField(binding, 'scheme').trim().toLowerCase();
  if (!scheme) {
    throw new Error('Mirasim 代理协议为空');
  }
  if (!['http', 'https', 'socks5', 'socks5h'].includes(scheme)) {
    throw new Error(`Mirasim 不支持代理协议: ${scheme}`);
  }
  const host = strField(binding, 'host').trim().replace(/^\[|\]$/g, '');
  const port = numField(binding, 'port');
  if (!host || port <= 0 || port > 65535) {
    throw new Error('Mirasim 代理地址无效');
  }
  const formattedHost = host.includes(':') ? `[${host}]` : host;
  const user = strField(binding, 'username');
  const pass = strField(binding, 'password');
  const auth =
    user || pass ? `${encodeURIComponent(user)}:${encodeURIComponent(pass)}@` : '';
  return `${scheme}://${auth}${formattedHost}:${port}`;
}

export function httpProxyArgFromBinding(binding: Record<string, unknown> | null): string {
  if (!binding || !binding.enabled) return '';
  const key = strField(binding, 'key').trim();
  if (key.startsWith('am-proxy-ref:')) {
    return key;
  }
  return proxyBindingURL(binding);
}

export function proxyBindingLabel(binding: Record<string, unknown>): string {
  if (!binding.enabled) return '';
  const label = strField(binding, 'label').trim();
  if (label) return label;
  const host = strField(binding, 'host').trim().replace(/^\[|\]$/g, '');
  const port = numField(binding, 'port');
  if (host && port > 0) {
    return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
  }
  const ip = strField(binding, 'ipAddress').trim();
  if (ip) return ip;
  return strField(binding, 'source').trim();
}

export function inviteLimitFromTask(task: TaskDescriptor): number {
  const mod = (task.config?.module ?? {}) as Record<string, unknown>;
  const raw = String(mod[MODULE_SETTING_INVITE_LIMIT] ?? '').trim();
  if (!raw) {
    throw new Error('Mirasim 邀请次数限制为空');
  }
  return validatePositiveIntString(raw);
}

export function inviteEnabledFromModule(task: TaskDescriptor): boolean {
  const mod = (task.config?.module ?? {}) as Record<string, unknown>;
  return String(mod[MODULE_SETTING_INVITE_ENABLED] ?? '').trim() === 'true';
}

export function accountPluginProxyValues(binding: Record<string, unknown>): Record<string, string> {
  if (!binding.enabled) return {};
  const source = strField(binding, 'source').trim();
  const identity = strField(binding, 'identity').trim() || strField(binding, 'ipAddress').trim();
  return { proxySource: source, proxyIdentity: identity };
}

export function taskHasFailureBeforeNode(req: NodeRequest): boolean {
  return firstFailedNodeMessage(req) !== '' || firstFailedNode(req) !== null;
}

function firstFailedNode(req: NodeRequest): { resultMessage?: string } | null {
  const nodes = taskOf(req).nodes ?? [];
  const current = nodes.find((n) => n.id === req.nodeId);
  const currentOrder = current?.order ?? 0;
  for (const node of nodes) {
    if (node.id === req.nodeId) continue;
    if (currentOrder > 0 && (node.order ?? 0) > currentOrder) continue;
    if (node.status === 'failed' || String(node.resultCode ?? '').trim() === 'failure') {
      return node;
    }
  }
  return null;
}

export function firstFailedNodeMessage(req: NodeRequest): string {
  const node = firstFailedNode(req);
  return node ? String(node.resultMessage ?? '').trim() : '';
}

export function appendLog(level: 'info' | 'warn' | 'error', message: string): void {
  runtimeLog(level, message);
}

export function appendProgressLog(slot: string, level: string, message: string): void {
  runtimeLogEvent({ kind: 'progress', slot, level, message });
}
