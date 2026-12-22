import {
  isErrorCode,
  outcomeComplete,
  outcomeFailed,
  outcomeSignal,
  type NodeOutcome,
  type NodeRequest,
} from '@am/sdk';
import {
  browserClick,
  browserFill,
  browserFillCode,
  browserGetState,
  browserOpenURL,
  browserSelectOption,
  buildProxyRequest,
  controlNodesInitBrowser,
  controlNodesReleaseBrowser,
  NODE_RESULT,
  NODE_SIGNAL,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyReportResult,
  proxyResolveBrowser,
  runtimeLog,
  runtimeLogEvent,
  runtimeNow,
  runtimeReportIssue,
  runtimeSetLastProxy,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  runtimeSleep,
  runtimeStateGet,
  runtimeStateSet,
  setAccountPluginData,
  type AccountPoolBinding,
  type ControlNode,
  type TaskConfig,
} from '@am/compat';
import {
  ACCOUNT_FILTER_MODE_EXCLUDE,
  ACCOUNT_FILTER_MODE_INCLUDE,
  ACCOUNT_SOURCE_MANUAL,
  MODULE_SETTING_APPLY_STATUS_FILTERS,
  MODULE_SETTING_STATUS_FILTER_MODE,
  RUNTIME_STATE_UMGC_APPLY,
  RUNTIME_STATE_UMGC_PORTAL_LOGIN,
  RUNTIME_STATE_UMGC_SELECT_COURSE,
  RUNTIME_STATE_UMGC_SET_FORWARDING,
  TASK_TYPE_UMGC,
  UMGC_APPLY_HOST_DEFAULT,
  WORKFLOW_UMGC_SELECT_COURSE,
  WORKFLOW_UMGC_SET_FORWARDING,
} from './helper_constants.ts';
import {
  ACCOUNT_FIELD_BIRTHDATE,
  ACCOUNT_FIELD_CITY,
  ACCOUNT_FIELD_FIRST_NAME,
  ACCOUNT_FIELD_LAST_NAME,
  ACCOUNT_FIELD_NATIONAL_ID,
  ACCOUNT_FIELD_PHONE,
  ACCOUNT_FIELD_POSTAL_CODE,
  ACCOUNT_FIELD_STATE,
  ACCOUNT_FIELD_STREET,
} from './contract.ts';
import { isPlainRecord, statusFilterValues } from './config.ts';

export type ControlNodeRef = ControlNode;

export interface ProxyBinding {
  enabled: boolean;
  url?: string;
  key?: string;
  name?: string;
  source?: string;
  label?: string;
  scheme?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  ipAddress?: string;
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

export interface BrowserElementSnapshot {
  id?: string;
  selector?: string;
  tag?: string;
  tagName?: string;
  text?: string;
  value?: string;
  ariaLabel?: string;
  enabled?: boolean;
  checked?: boolean;
  attributes?: Record<string, string>;
  [key: string]: unknown;
}

export interface BrowserState {
  url: string;
  title: string;
  text: string;
  pendingUrl?: string;
  readyState?: string;
  ready?: boolean;
}

export interface UMGCApplyRuntimeState {
  accountEmail?: string;
  proxyUrl?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  postalCode?: string;
  street?: string;
  city?: string;
  state?: string;
  birthdate?: string;
  nationalId?: string;
  emailCodeRequestedAtUnixMilli?: number;
  appliedAtUnixMilli?: number;
  feeWaived?: boolean;
  studentEmail?: string;
  studentPassword?: string;
  studentId?: string;
  approvedAtUnixMilli?: number;
  failed?: boolean;
  failureMessage?: string;
}

export interface SelectCourseRuntimeState {
  accountEmail?: string;
  proxyUrl?: string;
  enrolledClass?: string;
  enrolledAtUnixMilli?: number;
  profileRetryCount?: number;
  failed?: boolean;
  failureMessage?: string;
}

export interface SetForwardingRuntimeState {
  accountEmail?: string;
  proxyUrl?: string;
  forwardTo?: string;
  forwardedAtUnixMilli?: number;
}

export interface PortalLoginState {
  totpSecret?: string;
}

const RUNTIME_RESOURCE_STATE_KEY = '__umgc_runtime_resources';

export interface PersistedResources {
  account?: AccountPoolBinding;
  proxy?: ProxyBinding;
  node?: ControlNodeRef;
  state: Record<string, string>;
}

export class RuntimeResourceStore {
  data: PersistedResources;

  constructor(initial?: Partial<PersistedResources>) {
    this.data = {
      account: initial?.account,
      proxy: initial?.proxy,
      node: initial?.node,
      state: initial?.state ? { ...initial.state } : {},
    };
  }

  static load(): RuntimeResourceStore {
    const res = runtimeStateGet(RUNTIME_RESOURCE_STATE_KEY);
    if (res?.exists && res.value) {
      try {
        return new RuntimeResourceStore(JSON.parse(res.value) as Partial<PersistedResources>);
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

export function successOutcome(): NodeOutcome {
  return outcomeComplete();
}

export function signalOutcome(signal: string): NodeOutcome {
  return outcomeSignal(signal);
}

export function failedOutcome(err: unknown): NodeOutcome {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return outcomeFailed(msg);
}

export function loadRuntimeState(resources: RuntimeResourceStore): UMGCApplyRuntimeState {
  const { value, exists } = resources.stateValue(RUNTIME_STATE_UMGC_APPLY);
  if (!exists || value.trim() === '') {
    throw new Error('UMGC 申请运行状态不存在');
  }
  try {
    return JSON.parse(value) as UMGCApplyRuntimeState;
  } catch (err) {
    throw new Error(`UMGC 申请运行状态无效: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function saveRuntimeState(
  resources: RuntimeResourceStore,
  runState: UMGCApplyRuntimeState,
): void {
  resources.setStateValue(RUNTIME_STATE_UMGC_APPLY, JSON.stringify(runState));
}

export function loadIdentityState(resources: RuntimeResourceStore): UMGCApplyRuntimeState {
  const s = loadRuntimeState(resources);
  const checks: Array<[string | undefined, string]> = [
    [s.firstName, '名字'],
    [s.lastName, '姓氏'],
    [s.phone, '电话'],
    [s.postalCode, '邮编'],
    [s.street, '街道地址'],
    [s.city, '城市'],
    [s.state, '州'],
    [s.birthdate, '生日'],
    [s.nationalId, 'SSN'],
  ];
  for (const [val, label] of checks) {
    if (!val || val.trim() === '') {
      throw new Error(`UMGC 申请${label}状态为空`);
    }
  }
  return s;
}

export function loadSelectCourseState(resources: RuntimeResourceStore): SelectCourseRuntimeState {
  const { value, exists } = resources.stateValue(RUNTIME_STATE_UMGC_SELECT_COURSE);
  if (!exists || value.trim() === '') {
    throw new Error('UMGC 选课运行状态不存在');
  }
  try {
    return JSON.parse(value) as SelectCourseRuntimeState;
  } catch (err) {
    throw new Error(`UMGC 选课运行状态无效: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function saveSelectCourseState(
  resources: RuntimeResourceStore,
  state: SelectCourseRuntimeState,
): void {
  resources.setStateValue(RUNTIME_STATE_UMGC_SELECT_COURSE, JSON.stringify(state));
}

export function loadSetForwardingState(resources: RuntimeResourceStore): SetForwardingRuntimeState {
  const { value, exists } = resources.stateValue(RUNTIME_STATE_UMGC_SET_FORWARDING);
  if (!exists || value.trim() === '') {
    throw new Error('UMGC 设置转发运行状态不存在');
  }
  try {
    return JSON.parse(value) as SetForwardingRuntimeState;
  } catch (err) {
    throw new Error(
      `UMGC 设置转发运行状态无效: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function saveSetForwardingState(
  resources: RuntimeResourceStore,
  state: SetForwardingRuntimeState,
): void {
  resources.setStateValue(RUNTIME_STATE_UMGC_SET_FORWARDING, JSON.stringify(state));
}

export function loadPortalLoginState(resources: RuntimeResourceStore): PortalLoginState {
  const { value, exists } = resources.stateValue(RUNTIME_STATE_UMGC_PORTAL_LOGIN);
  if (!exists || value.trim() === '') {
    return {};
  }
  try {
    return JSON.parse(value) as PortalLoginState;
  } catch (err) {
    throw new Error(`UMGC 登录运行状态无效: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function savePortalLoginState(
  resources: RuntimeResourceStore,
  state: PortalLoginState,
): void {
  resources.setStateValue(RUNTIME_STATE_UMGC_PORTAL_LOGIN, JSON.stringify(state));
}

export function umgcNodeHandler(
  execute: (req: ExecuteNodeRequest, resources: RuntimeResourceStore) => NodeOutcome,
): (req: ExecuteNodeRequest) => NodeOutcome {
  return (req: ExecuteNodeRequest): NodeOutcome => {
    const resources = RuntimeResourceStore.load();
    let outcome: NodeOutcome;
    let failure: Error | null = null;
    try {
      outcome = execute(req, resources);
    } catch (err) {
      if (isCanceledOrDeadline(err)) {
        resources.flush();
        throw err;
      }
      failure = err instanceof Error ? err : new Error(String(err));
      outcome = failedOutcome(failure);
    }
    if (
      !failure &&
      (outcome.status === 'failed' ||
        outcome.signal === NODE_SIGNAL.FAILED ||
        outcome.resultCode === NODE_RESULT.FAILURE)
    ) {
      const msg = String(outcome.resultMessage ?? '').trim() || 'UMGC 申请节点执行失败';
      failure = new Error(msg);
    }
    if (failure) {
      let runState: UMGCApplyRuntimeState = {};
      const existing = resources.stateValue(RUNTIME_STATE_UMGC_APPLY);
      if (existing.exists && existing.value.trim() !== '') {
        try {
          runState = JSON.parse(existing.value) as UMGCApplyRuntimeState;
        } catch {
          runState = {};
        }
      }
      runState.failed = true;
      runState.failureMessage = failure.message;
      saveRuntimeState(resources, runState);
      resources.flush();
      return failedOutcome(failure);
    }
    resources.flush();
    return outcome;
  };
}

export function taskModuleConfig(req: ExecuteNodeRequest): Record<string, unknown> {
  return isPlainRecord(req.task?.config?.module) ? req.task!.config!.module : {};
}

export function taskAccountConfig(req: ExecuteNodeRequest): Record<string, unknown> {
  return isPlainRecord(req.task?.config?.account)
    ? (req.task!.config!.account as Record<string, unknown>)
    : {};
}

export function taskProxyConfig(req: ExecuteNodeRequest): Record<string, unknown> {
  return isPlainRecord(req.task?.config?.proxy)
    ? (req.task!.config!.proxy as Record<string, unknown>)
    : {};
}

export function taskWorkerId(req: ExecuteNodeRequest): string {
  return (
    String(req.workerId ?? '').trim() ||
    String(req.task?.workerId ?? '').trim() ||
    String(req.executionId ?? '').trim() ||
    String(req.task?.executionId ?? '').trim() ||
    String(req.task?.id ?? '').trim() ||
    'umgc-worker'
  );
}

export function parentTaskId(req: ExecuteNodeRequest): string {
  return (
    String(req.task?.executionId ?? '').trim() ||
    String(req.executionId ?? '').trim() ||
    String(req.task?.id ?? '').trim() ||
    taskWorkerId(req)
  );
}

export function taskLeaseId(req: ExecuteNodeRequest): string {
  return (
    String(req.task?.executionId ?? '').trim() ||
    String(req.executionId ?? '').trim() ||
    taskWorkerId(req)
  );
}

export function taskWebSessionPersistenceMode(req: ExecuteNodeRequest, fallback = 'account'): string {
  const ws = isPlainRecord(req.task?.config?.webSession)
    ? (req.task!.config!.webSession as Record<string, unknown>)
    : undefined;
  const mode = String(ws?.persistenceMode ?? '').trim().toLowerCase();
  return mode || fallback;
}

export function runtimeAccount(resources: RuntimeResourceStore): AccountPoolBinding {
  const binding = resources.data.account;
  if (!binding || !binding.account || String(binding.account.email ?? '').trim() === '') {
    throw new Error('UMGC 申请账号未初始化');
  }
  return binding;
}

export function accountDisplayName(binding: AccountPoolBinding): string {
  const email = String(binding.account?.email ?? '').trim();
  if (email !== '') return email;
  const id = String(binding.account?.id ?? '').trim();
  if (id !== '') return id;
  return String(binding.pool ?? binding.account?.pool ?? '').trim();
}

export function umgcAccountPoolBaseRequest(req: ExecuteNodeRequest): Record<string, unknown> {
  const acct = taskAccountConfig(req);
  const poolReq: Record<string, unknown> = {
    taskType: req.task?.moduleId || TASK_TYPE_UMGC,
    taskId: taskWorkerId(req),
    leaseScope: taskLeaseId(req),
    pool: String(acct.source ?? '').trim().toLowerCase(),
    accountSelectionMode: String(acct.accountSelectionMode ?? '').trim(),
    accountStatusFilters: Array.isArray(acct.statusFilters) ? acct.statusFilters : [],
    accountGroupFilters: Array.isArray(acct.groupFilters) ? acct.groupFilters : [],
  };
  if (req.batchAccount?.email) {
    poolReq.manualAccountEmail = String(req.batchAccount.email).trim();
  }
  if (req.batchAccount?.id && req.batchAccount?.pool) {
    poolReq.manualAccountRef = {
      pool: req.batchAccount.pool,
      id: req.batchAccount.id,
    };
  }
  if (String(acct.source ?? '').trim().toLowerCase() === ACCOUNT_SOURCE_MANUAL) {
    if (!poolReq.manualAccountEmail && Array.isArray(acct.manualAccounts) && acct.manualAccounts.length > 0) {
      poolReq.manualAccountEmail = String(acct.manualAccounts[0] ?? '').trim();
    }
  }
  return poolReq;
}

function umgcPluginFiltersFromTask(req: ExecuteNodeRequest): {
  usesFilters: boolean;
  filterMode?: string;
  pluginDataFilters?: Array<Record<string, unknown>>;
} {
  const acct = taskAccountConfig(req);
  const source = String(acct.source ?? '').trim().toLowerCase();
  const mode = String(acct.accountSelectionMode ?? '').trim().toLowerCase();
  if (source === ACCOUNT_SOURCE_MANUAL || mode === 'generate') {
    return { usesFilters: false };
  }
  const mod = taskModuleConfig(req);
  const rawMode = mod[MODULE_SETTING_STATUS_FILTER_MODE];
  if (typeof rawMode !== 'string') {
    throw new Error('UMGC status filter mode is required');
  }
  if (rawMode !== ACCOUNT_FILTER_MODE_INCLUDE && rawMode !== ACCOUNT_FILTER_MODE_EXCLUDE) {
    throw new Error(`unsupported UMGC status filter mode: ${rawMode}`);
  }
  if (!Object.prototype.hasOwnProperty.call(mod, MODULE_SETTING_APPLY_STATUS_FILTERS)) {
    throw new Error('UMGC apply status filters are required');
  }
  const parsed = statusFilterValues(mod[MODULE_SETTING_APPLY_STATUS_FILTERS]);
  if (!parsed.ok) {
    throw new Error('UMGC apply status filters must be a string list');
  }
  const normalized = parsed.values.map((v) => v.trim().toLowerCase());
  const pluginDataFilters =
    normalized.length === 0
      ? undefined
      : [
          {
            pluginId: TASK_TYPE_UMGC,
            key: 'umgcApplyStatus',
            operator: 'equal',
            values: normalized,
          },
        ];
  return { usesFilters: true, filterMode: rawMode, pluginDataFilters };
}

export function umgcAccountPoolRequestForTask(req: ExecuteNodeRequest): Record<string, unknown> {
  const request = umgcAccountPoolBaseRequest(req);
  const filterInfo = umgcPluginFiltersFromTask(req);
  if (!filterInfo.usesFilters) {
    return request;
  }
  request.filterMode = filterInfo.filterMode;
  if (filterInfo.pluginDataFilters) {
    request.pluginDataFilters = filterInfo.pluginDataFilters;
  }
  return request;
}

export function umgcAccountPoolListRequestForTask(req: ExecuteNodeRequest): Record<string, unknown> {
  const acct = taskAccountConfig(req);
  const request: Record<string, unknown> = {
    pool: String(acct.source ?? '').trim().toLowerCase(),
    accountStatusFilters: Array.isArray(acct.statusFilters) ? acct.statusFilters : [],
    accountGroupFilters: Array.isArray(acct.groupFilters) ? acct.groupFilters : [],
  };
  const filterInfo = umgcPluginFiltersFromTask(req);
  if (!filterInfo.usesFilters) {
    return request;
  }
  request.filterMode = filterInfo.filterMode;
  if (filterInfo.pluginDataFilters) {
    request.pluginDataFilters = filterInfo.pluginDataFilters;
  }
  return request;
}

export function resolveProxyForTask(
  req: ExecuteNodeRequest,
  resources?: RuntimeResourceStore,
): ProxyBinding {
  const cfg = taskProxyConfig(req);
  const src = String(cfg.source ?? '').trim().toLowerCase();
  if (src === '' || src === 'none') {
    return { enabled: false };
  }
  const workerId = taskWorkerId(req);
  const acctData = resources?.data.account?.account?.pluginData?.[TASK_TYPE_UMGC];
  const lastSrc = String(acctData?.lastProxySource ?? acctData?.proxySource ?? '').trim();
  const lastId = String(acctData?.lastProxyIdentity ?? acctData?.proxyIdentity ?? '').trim();
  const request = buildProxyRequest({
    taskId: workerId,
    parentTaskId: parentTaskId(req),
    workerId,
    allocationScope: TASK_TYPE_UMGC,
    proxyConfig: cfg,
    preferredProxySource: lastSrc,
    preferredProxyIdentity: lastId,
  });
  const binding = proxyResolveBrowser(request) as unknown as ProxyBinding;
  if (!binding?.enabled) {
    throw new Error('代理调度器未返回可用代理');
  }
  return binding;
}

export function proxyBindingURL(binding: ProxyBinding): string {
  if (!binding?.enabled) return '';
  if (typeof binding.url === 'string' && binding.url.trim() !== '') {
    return binding.url.trim();
  }
  const scheme = String(binding.scheme ?? '').trim().toLowerCase();
  if (!['http', 'https', 'socks5', 'socks5h'].includes(scheme)) {
    throw new Error(scheme === '' ? 'UMGC 申请代理协议为空' : `UMGC 申请不支持代理协议: ${scheme}`);
  }
  const host = String(binding.host ?? '').trim().replace(/^\[|\]$/g, '');
  const port = Number(binding.port ?? 0);
  if (host === '' || !Number.isFinite(port) || port <= 0 || port > 65535) {
    throw new Error('UMGC 申请代理地址无效');
  }
  const hostPort = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
  if (binding.username || binding.password) {
    const user = encodeURIComponent(String(binding.username ?? ''));
    const pass = encodeURIComponent(String(binding.password ?? ''));
    return `${scheme}://${user}:${pass}@${hostPort}`;
  }
  return `${scheme}://${hostPort}`;
}

export function proxyBindingLabel(binding: ProxyBinding): string {
  if (!binding?.enabled) return '';
  const label = String(binding.label ?? binding.name ?? '').trim();
  if (label !== '') return label;
  const host = String(binding.host ?? '').trim().replace(/^\[|\]$/g, '');
  const port = Number(binding.port ?? 0);
  if (host !== '' && port > 0) {
    return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
  }
  const ip = String(binding.ipAddress ?? binding.exitIp ?? '').trim();
  if (ip !== '') return ip;
  return String(binding.source ?? '').trim();
}

export function initializeBrowserNode(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
  proxyBinding: ProxyBinding,
  accountRef: { pool: string; id: string },
): ControlNodeRef {
  const res = controlNodesInitBrowser({
    taskId: taskWorkerId(req),
    moduleId: req.task?.moduleId || TASK_TYPE_UMGC,
    persistenceMode: taskWebSessionPersistenceMode(req, 'account'),
    accountRef,
    proxy: proxyBinding,
  });
  resources.data.node = res.node;
  return res.node;
}

export function reportRuntimeIssue(err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg.trim() !== '') {
    runtimeReportIssue({ code: 'UMGC_ISSUE', message: msg });
  }
}

export function saveAccountPluginData(
  binding: AccountPoolBinding,
  values: Record<string, string>,
): void {
  setAccountPluginData({ pool: binding.account.pool, id: binding.account.id }, TASK_TYPE_UMGC, values);
  if (!binding.account.pluginData) {
    binding.account.pluginData = {};
  }
  binding.account.pluginData[TASK_TYPE_UMGC] = {
    ...(binding.account.pluginData[TASK_TYPE_UMGC] ?? {}),
    ...values,
  };
}

export function saveAccountPluginDataByRef(
  ref: { pool: string; id: string },
  values: Record<string, string>,
): void {
  setAccountPluginData(ref, TASK_TYPE_UMGC, values);
}

export function identityAccountValues(runState: UMGCApplyRuntimeState): Record<string, string> {
  return {
    [ACCOUNT_FIELD_FIRST_NAME]: String(runState.firstName ?? ''),
    [ACCOUNT_FIELD_LAST_NAME]: String(runState.lastName ?? ''),
    [ACCOUNT_FIELD_PHONE]: String(runState.phone ?? ''),
    [ACCOUNT_FIELD_POSTAL_CODE]: String(runState.postalCode ?? ''),
    [ACCOUNT_FIELD_STREET]: String(runState.street ?? ''),
    [ACCOUNT_FIELD_CITY]: String(runState.city ?? ''),
    [ACCOUNT_FIELD_STATE]: String(runState.state ?? ''),
    [ACCOUNT_FIELD_BIRTHDATE]: String(runState.birthdate ?? ''),
    [ACCOUNT_FIELD_NATIONAL_ID]: String(runState.nationalId ?? ''),
  };
}

export function isCanceledOrDeadline(err: unknown): boolean {
  return isErrorCode(err, 'CANCELED') || isErrorCode(err, 'DEADLINE_EXCEEDED');
}

// --- Browser Transition & DOM Helpers ---

export const BROWSER_TRANSITION_TIMEOUT_MS = 45_000;
export const BROWSER_TRANSITION_POLL_INTERVAL_MS = 500;
export const PORTAL_REDIRECT_TIMEOUT_MS = 180_000;

export function runBrowserTransition<T>(
  options: { timeoutMs?: number; pollIntervalMs?: number },
  action: (() => void) | null,
  observe: () => T,
  decide: (obs: T) => 'pending' | 'reached' | 'retry_action',
): { matched: boolean; observation: T } {
  const timeoutMs =
    options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : BROWSER_TRANSITION_TIMEOUT_MS;
  const pollMs =
    options.pollIntervalMs && options.pollIntervalMs > 0
      ? options.pollIntervalMs
      : BROWSER_TRANSITION_POLL_INTERVAL_MS;
  const deadline = runtimeNow().unixMs + timeoutMs;

  if (action) {
    action();
  }
  while (true) {
    const obs = observe();
    const decision = decide(obs);
    if (decision === 'reached') {
      return { matched: true, observation: obs };
    }
    const remaining = deadline - runtimeNow().unixMs;
    if (remaining <= 0) {
      return { matched: false, observation: obs };
    }
    if (decision === 'retry_action' && action) {
      action();
    }
    runtimeSleep(Math.min(pollMs, remaining));
  }
}

export class UMGCBrowserRuntime {
  readonly resources: RuntimeResourceStore;
  readonly node: ControlNodeRef;

  constructor(resources: RuntimeResourceStore, node: ControlNodeRef) {
    this.resources = resources;
    this.node = node;
  }

  static require(resources: RuntimeResourceStore): UMGCBrowserRuntime {
    const node = resources.data.node;
    if (!node) {
      throw new Error('UMGC 申请浏览器控制节点未初始化');
    }
    return new UMGCBrowserRuntime(resources, node);
  }

  getState(): BrowserState {
    const raw = browserGetState(this.node) as unknown as Partial<BrowserState> | null;
    return {
      url: String(raw?.url ?? ''),
      title: String(raw?.title ?? ''),
      text: String(raw?.text ?? ''),
      pendingUrl: String(raw?.pendingUrl ?? ''),
      readyState: String(raw?.readyState ?? ''),
      ready: raw?.ready,
    };
  }

  queryElements(query: Record<string, unknown>): {
    elements: BrowserElementSnapshot[];
    url: string;
    truncated: boolean;
  } {
    const raw = am.browser.queryElements({ node: this.node, query }) as
      | { elements?: BrowserElementSnapshot[]; url?: string; truncated?: boolean }
      | BrowserElementSnapshot[]
      | null;
    if (Array.isArray(raw)) {
      return { elements: raw, url: '', truncated: false };
    }
    return {
      elements: Array.isArray(raw?.elements) ? raw.elements : [],
      url: String(raw?.url ?? ''),
      truncated: Boolean(raw?.truncated),
    };
  }

  getHTML(maxLength: number): { html: string; truncated: boolean } {
    const raw = am.browser.getHTML({ node: this.node, maxLength }) as
      | { html?: string; truncated?: boolean }
      | string
      | null;
    if (typeof raw === 'string') {
      return { html: raw, truncated: false };
    }
    return {
      html: String(raw?.html ?? ''),
      truncated: Boolean(raw?.truncated),
    };
  }

  openURL(rawURL: string, label: string): void {
    try {
      browserOpenURL(rawURL, this.node);
    } catch (err) {
      throw new Error(`打开 UMGC ${label} 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  fill(selector: string, value: string, label: string): void {
    try {
      browserFill(selector, value, this.node);
    } catch (err) {
      throw new Error(`填写 UMGC ${label} 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  fillCode(code: string): void {
    try {
      browserFillCode(code, this.node);
    } catch (err) {
      throw new Error(
        `填写 UMGC 邮箱验证码失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  click(selector: string, label: string): void {
    try {
      browserClick({ selector, method: 'dom' }, this.node);
    } catch (err) {
      throw new Error(`点击 UMGC ${label} 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  clickNative(selector: string, label: string): void {
    try {
      browserClick({ selector, method: 'native' }, this.node);
    } catch (err) {
      throw new Error(`点击 UMGC ${label} 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  clickByText(selector: string, pattern: string, label: string): void {
    try {
      browserClick({ selector, pattern, method: 'dom' }, this.node);
    } catch (err) {
      throw new Error(`点击 UMGC ${label} 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  clickByTextNative(selector: string, pattern: string, label: string): void {
    try {
      browserClick({ selector, pattern, method: 'native' }, this.node);
    } catch (err) {
      throw new Error(`点击 UMGC ${label} 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  selectOption(selector: string, value: string, label: string): void {
    try {
      browserSelectOption({ selector, value, label, method: 'native' }, this.node);
    } catch (err) {
      throw new Error(
        `选择 UMGC ${label} 失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  hasElement(selector: string): boolean {
    const res = this.queryElements({ selector, max: 1 });
    return res.elements.length > 0;
  }

  hasVisibleElement(selector: string): boolean {
    const res = this.queryElements({ selector, visibleOnly: true, max: 1 });
    return res.elements.length > 0;
  }

  hasEnabledElement(selector: string): boolean {
    const res = this.queryElements({ selector, visibleOnly: true, enabledOnly: true, max: 1 });
    return res.elements.length > 0;
  }

  waitForElement(selector: string, label: string, visibleOnly = false): void {
    const tr = runBrowserTransition<number>(
      {},
      null,
      () => this.queryElements({ selector, visibleOnly, max: 1 }).elements.length,
      (count) => (count > 0 ? 'reached' : 'pending'),
    );
    if (!tr.matched) {
      throw new Error(`UMGC ${label} 未出现`);
    }
  }

  waitForVisibleElement(selector: string, label: string): void {
    this.waitForElement(selector, label, true);
  }

  waitForEnabledMatch(selector: string, pattern: string, label: string): void {
    const tr = runBrowserTransition<boolean>(
      {},
      null,
      () =>
        this.queryElements({
          selector,
          ...(pattern ? { pattern } : {}),
          visibleOnly: true,
          enabledOnly: true,
          max: 1,
        }).elements.length > 0,
      (ok) => (ok ? 'reached' : 'pending'),
    );
    if (!tr.matched) {
      throw new Error(`UMGC ${label} 一直不可用`);
    }
  }

  ensureChecked(selector: string, label: string, toggle: () => void): boolean {
    this.waitForElement(selector, label);
    let toggled = false;
    let lastErr: unknown = null;
    const tr = runBrowserTransition<boolean>(
      {},
      null,
      () => {
        try {
          if (this.hasElement(`${selector}:checked`)) {
            return true;
          }
        } catch {
          return false;
        }
        toggled = true;
        try {
          toggle();
          lastErr = null;
        } catch (err) {
          lastErr = err;
        }
        return false;
      },
      (checked) => (checked ? 'reached' : 'pending'),
    );
    if (!tr.matched) {
      if (lastErr instanceof Error) throw lastErr;
      if (lastErr) throw new Error(String(lastErr));
      throw new Error(`UMGC ${label} 点击后仍未被勾选`);
    }
    return toggled;
  }

  clickCheckboxNative(selector: string, label: string): void {
    this.ensureChecked(selector, label, () => this.clickNative(selector, label));
  }

  visibleTextRaw(selector: string, max: number): string {
    const snapshot = this.queryElements({ selector, visibleOnly: true, max });
    return snapshot.elements
      .map((el) => String(el.text ?? '').trim())
      .filter((t) => t !== '')
      .join('\n');
  }

  visibleText(selector: string, max: number): string {
    return this.visibleTextRaw(selector, max).toLowerCase();
  }

  dismissByTextOnce(selector: string, pattern: string, label: string): void {
    const res = this.queryElements({ selector, pattern, visibleOnly: true, max: 1 });
    if (res.elements.length === 0) return;
    try {
      this.clickByTextNative(selector, pattern, label);
      runtimeLog('info', `UMGC 已关闭${label}。`);
    } catch {
      // ignore dismiss errors
    }
  }

  fillAfterDismissing(
    dismissSelector: string,
    dismissPattern: string,
    dismissLabel: string,
    selector: string,
    value: string,
    label: string,
  ): void {
    let lastErr: unknown = null;
    const tr = runBrowserTransition<boolean>(
      {},
      null,
      () => {
        this.dismissByTextOnce(dismissSelector, dismissPattern, dismissLabel);
        try {
          this.fill(selector, value, label);
          lastErr = null;
          return true;
        } catch (err) {
          lastErr = err;
          return false;
        }
      },
      (ok) => (ok ? 'reached' : 'pending'),
    );
    if (!tr.matched) {
      if (lastErr instanceof Error) throw lastErr;
      throw new Error(String(lastErr ?? `填写 UMGC ${label} 失败`));
    }
  }
}

export function completeCleanup(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
  failed: boolean,
  failureMessage: string,
  fallbackFailureMsg = 'UMGC 申请失败',
): NodeOutcome {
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
  const binding = resources.data.proxy;
  if (!failed && binding?.enabled) {
    try {
      runtimeSetLastProxy(binding as unknown as Record<string, unknown>);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (binding?.enabled) {
    const workerId = taskWorkerId(req);
    try {
      proxyReportResult({
        taskId: workerId,
        parentTaskId: parentTaskId(req),
        workerId,
        key: binding.key,
      });
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
    try {
      proxyReleaseLease(workerId);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
    if (String(req.task?.executionId ?? '').trim() === parentTaskId(req)) {
      try {
        proxyReleaseTask(workerId);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }
  try {
    am.accountPool.releaseTaskAccounts({ taskId: taskLeaseId(req) });
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }
  resources.clear();
  resources.flush();
  if (errors.length > 0) {
    const combined =
      failed && failureMessage ? `${failureMessage}; ${errors.join('; ')}` : errors.join('; ');
    return failedOutcome(combined);
  }
  if (failed) {
    return outcomeComplete(undefined, {
      resultCode: NODE_RESULT.FAILURE,
      resultMessage: failureMessage || fallbackFailureMsg,
    });
  }
  return outcomeComplete(undefined, { resultCode: NODE_RESULT.SUCCESS });
}

export function applyRunProxy(resources: RuntimeResourceStore, binding: ProxyBinding): void {
  if (binding.enabled) {
    resources.data.proxy = binding;
    runtimeSetRunProxy(binding as unknown as Record<string, unknown>);
  }
}

export function bindRunAccount(account: { pool: string; id: string; email?: string }): void {
  runtimeSetRunAccount({ pool: account.pool, id: account.id }, String(account.email ?? ''));
}

export function logProgress(slot: string, message: string): void {
  runtimeLogEvent({
    level: 'info',
    message,
    kind: 'progress',
    slot,
    overviewMessage: message,
  });
}

export function umgcURLMatchesPath(rawURL: string, path: string): boolean {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    return (
      parsed.hostname.toLowerCase() === UMGC_APPLY_HOST_DEFAULT &&
      parsed.pathname.replace(/\/+$/, '').toLowerCase() === path.replace(/\/+$/, '').toLowerCase()
    );
  } catch {
    return false;
  }
}

export function completionOutcomeForTask(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): { failed: boolean; message: string } {
  const workflow = String(req.task?.config?.runtime?.workflow ?? '').trim();
  if (workflow === WORKFLOW_UMGC_SELECT_COURSE) {
    try {
      loadSelectCourseState(resources);
      return { failed: false, message: '' };
    } catch (err) {
      return { failed: true, message: err instanceof Error ? err.message : String(err) };
    }
  }
  if (workflow === WORKFLOW_UMGC_SET_FORWARDING) {
    try {
      loadSetForwardingState(resources);
      return { failed: false, message: '' };
    } catch (err) {
      return { failed: true, message: err instanceof Error ? err.message : String(err) };
    }
  }
  try {
    const rs = loadRuntimeState(resources);
    return { failed: Boolean(rs.failed), message: String(rs.failureMessage ?? '').trim() };
  } catch (err) {
    return { failed: true, message: err instanceof Error ? err.message : String(err) };
  }
}

export { runtimeNow, runtimeSleep, runtimeLog };
