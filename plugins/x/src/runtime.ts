import { AmError } from '@am/sdk';
import {
  AccountPoolBinding,
  AccountRecord,
  ControlNode,
  configHelpers,
  proxyResolveBrowser,
  runtimeNow,
  runtimeSleep,
  runtimeStateGet,
  runtimeStateSet,
} from '@am/compat';
import {
  ACCOUNT_FILTER_MODE_EXCLUDE,
  ACCOUNT_FILTER_MODE_INCLUDE,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_SELECTION_GENERATE,
  ACCOUNT_SOURCE_MANUAL,
  MODULE_SETTING_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_RUN_MODE,
  MODULE_SETTING_STATUS_FILTER_MODE,
  PROXY_SCOPE_PRIMARY,
  PROXY_SCOPE_PRIME,
  RUN_MODE_DUAL,
  RUN_MODE_ROTATE,
  RUN_MODE_SINGLE,
  RUNTIME_STATE_ACCOUNT,
  RUNTIME_STATE_BROWSER_NODE,
  RUNTIME_STATE_PROXY,
  RUNTIME_STATE_REGISTRATION,
  TASK_TYPE_X,
} from './contract.ts';

export function normalizeRunModeValue(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  switch (value.trim().toLowerCase()) {
    case RUN_MODE_SINGLE:
      return RUN_MODE_SINGLE;
    case RUN_MODE_ROTATE:
      return RUN_MODE_ROTATE;
    case RUN_MODE_DUAL:
      return RUN_MODE_DUAL;
    default:
      return '';
  }
}

export function runModeFromConfig(task: { config?: Record<string, unknown> }): string {
  const mod = task.config?.module as Record<string, unknown> | undefined;
  if (!mod) {
    return RUN_MODE_SINGLE;
  }
  const mode = normalizeRunModeValue(mod[MODULE_SETTING_RUN_MODE]);
  if (mode) {
    return mode;
  }
  return RUN_MODE_SINGLE;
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
  label?: string;
  key?: string;
  country?: string;
  timezone?: string;
  [key: string]: unknown;
}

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
}

export interface XRegistrationRuntimeState {
  emailCodeRequestedAtUnixMilli?: number;
  emailCode?: string;
  name?: string;
  username?: string;
  password?: string;
  alreadyRegistered?: boolean;
  registrationStatus?: string;
  webSessionFinalized?: boolean;
  failed?: boolean;
  failureMessage?: string;
  riskControl?: boolean;
  humanVerification?: boolean;
  runMode?: string;
  dualSwitched?: boolean;
  proxyScope?: string;
  holdForWorkBuddy?: boolean;
}

export class XRiskControlError extends AmError {
  constructor(message: string) {
    super('X_RISK_CONTROL', `X 账号风控: ${message}`);
    this.name = 'XRiskControlError';
  }
}

export class XHumanVerificationError extends AmError {
  constructor() {
    super('X_HUMAN_VERIFICATION', 'X 要求真人验证，当前邮箱注册链路无法继续');
    this.name = 'XHumanVerificationError';
  }
}

export function taskWorkerId(task: TaskLike): string {
  const workerId = String(task.runWorkerId ?? '').trim();
  if (!workerId) throw new Error('missing required task identity: runWorkerId');
  return workerId;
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

function getJsonState<T>(key: string): T | undefined {
  const res = runtimeStateGet(key);
  if (!res.exists || !res.value || res.value.trim() === '') {
    return undefined;
  }
  return JSON.parse(res.value) as T;
}

function setJsonState(key: string, value: unknown): void {
  runtimeStateSet(key, JSON.stringify(value));
}

export function clearRuntimeResources(): void {
  runtimeStateSet(RUNTIME_STATE_REGISTRATION, '');
  runtimeStateSet(RUNTIME_STATE_ACCOUNT, '');
  runtimeStateSet(RUNTIME_STATE_PROXY, '');
  runtimeStateSet(RUNTIME_STATE_BROWSER_NODE, '');
}

export function loadRegistrationState(): XRegistrationRuntimeState {
  const res = runtimeStateGet(RUNTIME_STATE_REGISTRATION);
  if (!res.exists || !res.value || res.value.trim() === '') {
    throw new AmError('MISSING_STATE', 'X 注册运行状态不存在，请从初始化节点重新开始');
  }
  try {
    return JSON.parse(res.value) as XRegistrationRuntimeState;
  } catch (err) {
    throw new AmError('INVALID_STATE', `X 注册运行状态无效: ${errorMessageOf(err)}`);
  }
}

export function saveRegistrationState(state: XRegistrationRuntimeState): void {
  setJsonState(RUNTIME_STATE_REGISTRATION, state);
}

export function loadRuntimeAccount(): AccountPoolBinding | undefined {
  return getJsonState<AccountPoolBinding>(RUNTIME_STATE_ACCOUNT);
}

export function saveRuntimeAccount(binding: AccountPoolBinding): void {
  setJsonState(RUNTIME_STATE_ACCOUNT, binding);
}

export function requireRuntimeAccount(): AccountPoolBinding {
  const binding = loadRuntimeAccount();
  if (!binding?.account || !String(binding.account.email ?? '').trim()) {
    throw new AmError('ACCOUNT_NOT_INITIALIZED', 'X 注册账号未初始化');
  }
  return binding;
}

export function loadRuntimeProxy(): ProxyBinding | undefined {
  return getJsonState<ProxyBinding>(RUNTIME_STATE_PROXY);
}

export function saveRuntimeProxy(binding: ProxyBinding): void {
  setJsonState(RUNTIME_STATE_PROXY, binding);
}

export function loadBrowserNode(): ControlNode | undefined {
  return getJsonState<ControlNode>(RUNTIME_STATE_BROWSER_NODE);
}

export function saveBrowserNode(node: ControlNode): void {
  setJsonState(RUNTIME_STATE_BROWSER_NODE, node);
}

export function requireBrowserNode(): ControlNode {
  const node = loadBrowserNode();
  if (!node) {
    throw new AmError('BROWSER_NOT_INITIALIZED', 'X 浏览器尚未初始化');
  }
  return node;
}

export function accountPluginData(binding: AccountPoolBinding): Record<string, string> {
  return binding.account?.pluginData?.[TASK_TYPE_X] ?? {};
}

export function proxySettingsForScope(
  config: Record<string, unknown> | undefined,
  scope: string,
): Record<string, unknown> {
  const cleanScope = String(scope ?? '').trim();
  if (!cleanScope || cleanScope === PROXY_SCOPE_PRIMARY) {
    return ((config?.proxy as Record<string, unknown> | undefined) ?? {});
  }
  return ((config?.[cleanScope] as Record<string, unknown> | undefined) ?? {});
}

export function normalizedProxySettingsForScope(
  config: Record<string, unknown> | undefined,
  scope: string,
): Record<string, unknown> {
  const raw = proxySettingsForScope(config, scope);
  const source = configHelpers.getString(raw, 'source', 'none').toLowerCase() || 'none';
  const rotationInterval = configHelpers.getInt(raw, 'rotationInterval', 1);
  return {
    ...raw,
    source,
    rotationInterval: rotationInterval < 1 ? 1 : rotationInterval,
  };
}

export function proxyRequestForTaskScope(task: TaskLike, scope: string): Record<string, unknown> {
  const cfg = normalizedProxySettingsForScope(task.config, scope);
  const source = String(cfg.source ?? 'none');
  const enabled = source !== '' && source !== 'none';
  const workerId = taskWorkerId(task);
  return {
    taskId: workerId,
    parentTaskId: parentTaskId(task),
    workerId,
    enabled,
    source,
    manualMode: cfg.manualMode ?? '',
    manualProxy: cfg.manualProxy ?? '',
    manualTimezone: cfg.manualTimezone ?? '',
    manualProxies: Array.isArray(cfg.manualProxies) ? [...cfg.manualProxies] : [],
    resinCountryCode: cfg.resinCountryCode ?? '',
    resinRegionPlaceId: cfg.resinRegionPlaceId ?? 0,
    resinCityPlaceId: cfg.resinCityPlaceId ?? 0,
    resinSubscriptionIds: Array.isArray(cfg.resinSubscriptionIds) ? [...cfg.resinSubscriptionIds] : [],
    resinResidentialOnly: Boolean(cfg.resinResidentialOnly),
    resinSelectedIp: cfg.resinSelectedIp ?? '',
    nexCountryCode: cfg.nexCountryCode ?? '',
    rotationInterval: cfg.rotationInterval ?? 1,
    cooldownMinutes: cfg.cooldownMinutes ?? 0,
    stickyEnabled: Boolean(cfg.stickyEnabled),
  };
}

export function proxyRequestWithAccountLastProxy(
  req: Record<string, unknown>,
  account: AccountRecord,
  pluginId: string,
): Record<string, unknown> {
  const lastProxy = String(account.pluginData?.[pluginId]?.lastProxyIdentity ?? '').trim();
  if (!lastProxy) {
    return req;
  }
  return { ...req, lastProxyIdentity: lastProxy };
}

export function accountPluginProxyValues(binding: ProxyBinding): Record<string, string> {
  if (!binding.enabled) {
    return {};
  }
  const identity = String(binding.identity ?? '').trim() || String(binding.ipAddress ?? '').trim();
  return { lastProxyIdentity: identity };
}

function normalizeStatusFiltersList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      return undefined;
    }
    out.push(item.trim().toLowerCase());
  }
  return out;
}

export function xAccountPoolRequestForTask(task: TaskLike): Record<string, unknown> {
  const acc = (task.config?.account as Record<string, unknown> | undefined) ?? {};
  const source = configHelpers.getString(acc, 'source').toLowerCase();
  const selectionMode = configHelpers.getString(acc, 'accountSelectionMode', 'auto').toLowerCase() || 'auto';
  const request: Record<string, unknown> = {
    taskType: String(task.moduleId ?? TASK_TYPE_X),
    taskId: String(task.id ?? ''),
    leaseScope: taskWorkerId(task),
    pool: source,
    accountDomain: configHelpers.getString(acc, 'accountDomain').toLowerCase(),
    accountSelectionMode: selectionMode,
    accountStatusFilters: configHelpers.getStringList(acc, 'statusFilters', { lowercase: true }),
    accountGroupFilters: configHelpers.getStringList(acc, 'groupFilters'),
  };

  if (source === ACCOUNT_SOURCE_MANUAL || selectionMode === ACCOUNT_SELECTION_GENERATE) {
    return request;
  }

  const moduleCfg = (task.config?.module as Record<string, unknown> | undefined) ?? {};
  const modeVal = moduleCfg[MODULE_SETTING_STATUS_FILTER_MODE];
  if (modeVal === undefined) {
    throw new AmError('MISSING_STATUS_FILTER_MODE', 'X 状态筛选作用缺失');
  }
  if (
    typeof modeVal !== 'string' ||
    (modeVal !== ACCOUNT_FILTER_MODE_INCLUDE && modeVal !== ACCOUNT_FILTER_MODE_EXCLUDE)
  ) {
    throw new AmError('INVALID_STATUS_FILTER_MODE', `不支持的 X 状态筛选作用: ${String(modeVal)}`);
  }
  const filters = normalizeStatusFiltersList(moduleCfg[MODULE_SETTING_REGISTRATION_STATUS_FILTERS]);
  if (!filters) {
    throw new AmError('INVALID_STATUS_FILTERS', 'X 注册状态筛选必须是字符串列表');
  }
  request.filterMode = modeVal;
  if (filters.length > 0) {
    request.pluginDataFilters = [
      {
        pluginId: TASK_TYPE_X,
        key: ACCOUNT_FIELD_REGISTRATION_STATUS,
        operator: 'equal',
        values: filters,
      },
    ];
  }
  return request;
}

export function resolveXProxy(task: TaskLike, account?: AccountRecord): ProxyBinding {
  let scope = runModeFromConfig(task) === RUN_MODE_DUAL ? PROXY_SCOPE_PRIME : PROXY_SCOPE_PRIMARY;
  let cfg = normalizedProxySettingsForScope(task.config, scope);
  let source = String(cfg.source ?? 'none');
  if (!source || source === 'none') {
    if (scope !== PROXY_SCOPE_PRIME) {
      return {};
    }
    scope = PROXY_SCOPE_PRIMARY;
    cfg = normalizedProxySettingsForScope(task.config, scope);
    source = String(cfg.source ?? 'none');
    if (!source || source === 'none') {
      return {};
    }
  }
  let req = proxyRequestForTaskScope(task, scope);
  if (runModeFromConfig(task) === RUN_MODE_SINGLE && account) {
    req = proxyRequestWithAccountLastProxy(req, account, TASK_TYPE_X);
  }
  return proxyResolveBrowser(req) as ProxyBinding;
}

function randomBytes(size: number): Uint8Array {
  const res = am.crypto.randomBytes({ size, encoding: 'hex' }) as
    | { data?: string; hex?: string; bytes?: number[] }
    | string;
  if (typeof res === 'string') {
    return hexToBytes(res);
  }
  if (res && typeof res.data === 'string') {
    return hexToBytes(res.data);
  }
  if (res && typeof res.hex === 'string') {
    return hexToBytes(res.hex);
  }
  if (res && Array.isArray(res.bytes)) {
    return Uint8Array.from(res.bytes);
  }
  throw new AmError('CRYPTO_ERROR', '随机字节生成返回格式无效');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

export function randomUsername(): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(12);
  let suffix = '';
  for (let i = 0; i < 12; i += 1) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `x${suffix}`;
}

export function randomName(): string {
  const firsts = [
    'Amber', 'Brook', 'Clara', 'Dane', 'Ellis', 'Faye', 'Gavin', 'Hazel', 'Iris', 'Jules', 'Kira', 'Lane', 'Miles',
    'Nora', 'Owen', 'Piper', 'Quinn', 'Rhea', 'Silas', 'Tara', 'Uma', 'Vera', 'Wade', 'Yara', 'Zane',
  ];
  const lasts = [
    'Bennett', 'Calder', 'Dalton', 'Fletcher', 'Graves', 'Holt', 'Ives', 'Jarvis', 'Keller', 'Langley', 'Mercer',
    'Nolan', 'Osborne', 'Pierce', 'Quill', 'Rowe', 'Shaw', 'Trent', 'Underwood', 'Vale', 'Whitaker', 'Yates',
  ];
  const bytes = randomBytes(2);
  return `${firsts[bytes[0] % firsts.length]} ${lasts[bytes[1] % lasts.length]}`;
}

export function randomPassword(email: string): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = upper + lower + digits;
  const length = 18;
  const cleanEmail = String(email ?? '').trim().toLowerCase();
  const atIndex = cleanEmail.indexOf('@');
  const local = (atIndex >= 0 ? cleanEmail.slice(0, atIndex) : cleanEmail).replace(/\./g, '');

  for (let attempt = 0; attempt < 16; attempt += 1) {
    const rand = randomBytes(length);
    const chars: string[] = [];
    for (let i = 0; i < length; i += 1) {
      chars.push(all[rand[i] % all.length]);
    }
    chars[0] = upper[rand[0] % upper.length];
    chars[1] = lower[rand[1] % lower.length];
    chars[2] = digits[rand[2] % digits.length];
    const password = chars.join('');
    if (local.length >= 3 && password.toLowerCase().includes(local)) {
      continue;
    }
    return password;
  }
  throw new AmError('PASSWORD_GENERATION_FAILED', '生成 X 随机密码失败: 无法避开邮箱本地部分');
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

export { MODULE_SETTING_RUN_MODE, RUN_MODE_ROTATE, RUN_MODE_SINGLE };
