import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { EXECUTION_RANGE_FULL } from '@am/compat';
import {
  browserSolveRecaptchaV2,
  buildAccountPoolRequest,
  controlNodesInitBrowser,
  httpRequest,
  nexbrowserEnsureIdentity,
  nexbrowserExtract,
  nexbrowserPrepareAccount,
  nexbrowserSyncEntitlement,
  persistentDataGet,
  persistentDataUpdate,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyReportResult,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeNow,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  setAccountPluginData,
  type AccountRecord,
} from '@am/compat';
import {
  ACCOUNT_FIELD_NEXBROWSER_ACTIVITY_CLAIMED,
  ACCOUNT_FIELD_NEXBROWSER_DEVICE_ID,
  ACCOUNT_FIELD_NEXBROWSER_DEVICE_NAME,
  ACCOUNT_FIELD_NEXBROWSER_LAST_EXTRACTED_AT,
  ACCOUNT_FIELD_NEXBROWSER_LAST_ORDER_ID,
  ACCOUNT_FIELD_NEXBROWSER_PASSWORD,
  ACCOUNT_FIELD_NEXBROWSER_QUOTA_TOTAL,
  ACCOUNT_FIELD_NEXBROWSER_QUOTA_USED,
  ACCOUNT_FIELD_NEXBROWSER_REGISTERED_AT,
  ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS,
  ACCOUNT_FIELD_NEXBROWSER_TEAM_ID,
  ACCOUNT_FIELD_NEXBROWSER_TOKEN,
  ACCOUNT_FIELD_NEXBROWSER_UID,
  CAPTCHA_CHALLENGE_URL,
  CAPTCHA_SOLVE_TIMEOUT_SECONDS,
  DEFAULT_API_BASE_URL,
  EXECUTION_RANGE_CLAIM_ONLY,
  EXECUTION_RANGE_EXTRACT_ONLY,
  EXECUTION_RANGE_REGISTER_AND_CLAIM,
  EXECUTION_RANGE_REGISTER_ONLY,
  MODULE_SETTING_API_BASE_URL,
  MODULE_SETTING_APP_VERSION,
  MODULE_SETTING_CAPTCHA_USE_REQUEST_PROXY,
  MODULE_SETTING_COUNTRY_CODE,
  MODULE_SETTING_NEXBROWSER_ACTIVITY_CLAIMED_FILTERS,
  MODULE_SETTING_NEXBROWSER_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_NUM_PER_ACCOUNT,
  MODULE_SETTING_ORDER_POLL_SECONDS,
  MODULE_SETTING_ORDER_TIMEOUT_SECONDS,
  MODULE_SETTING_STATUS_FILTER_MODE,
  NEXBROWSER_ACCOUNT_PLUGIN_ID,
  NEXBROWSER_ACTIVITY_CLAIMED,
  NEXBROWSER_ACTIVITY_UNCLAIMED,
  NEXBROWSER_REGISTRATION_PENDING,
  NEXBROWSER_REGISTRATION_REGISTERED,
  NEXBROWSER_REGISTRATION_RISK,
  PERSISTENT_DATA_KEY_NEXBROWSER,
  RUNTIME_STATE_SHORT_IP,
  SIGNAL_ACCOUNT_READY,
  SIGNAL_ACCOUNT_REGISTERED,
  SIGNAL_ACCOUNT_RISK,
  SIGNAL_CAPTCHA_REQUIRED,
  SIGNAL_CLAIM_COMPLETE,
  SIGNAL_REGISTRATION_COMPLETE,
  SIGNAL_REGISTRATION_NOT_REQUIRED,
  TASK_TYPE_NODE_FETCH,
} from './contract.ts';
import {
  STATE_ACCOUNT_BINDING,
  STATE_BROWSER_NODE,
  STATE_PROXY_BINDING,
  appendLog,
  asTaskObj,
  clearStateKey,
  failedOutcome,
  getStateJSON,
  getStoredAccountBinding,
  getStoredBrowserNode,
  getStoredProxyBinding,
  moduleBool,
  moduleInt,
  moduleString,
  parentTaskID,
  proxyBindingURL,
  releaseStoredBrowserNode,
  reportIssueSafe,
  resolveTaskProxyBinding,
  setStateJSON,
  setStoredAccountBinding,
  setStoredProxyBinding,
  setStoredBrowserNode,
  successOutcome,
  taskExecutionID,
  taskLeaseID,
  taskWorkerID,
  type ProxyBinding,
} from './runtime.ts';

export interface NexAccount {
  ref: { pool: string; id: string };
  email?: string;
  password?: string;
  registrationStatus?: string;
  uid?: string;
  teamId?: string;
  token?: string;
  deviceName?: string;
  deviceId?: string;
  activityClaimed?: boolean;
  lastOrderId?: number;
  quotaTotal?: number;
  quotaUsed?: number;
  quotaTotalKnown?: boolean;
  quotaUsedKnown?: boolean;
  registeredAtUnix?: number;
  lastExtractedUnix?: number;
}

export interface NexClientConfig {
  apiBaseUrl: string;
  appVersion: string;
  proxyUrl?: string;
}

export interface PersistentProxy {
  host: string;
  port: number;
  username: string;
  password: string;
  protocol: string;
  expireAt?: string;
  countryCode?: string;
  sourceEmail?: string;
  pulledAtUnixMilli?: number;
}

export interface NexRuntimeState {
  account: NexAccount;
  countryCode?: string;
  siteKey?: string;
  captchaToken?: string;
  proxies?: PersistentProxy[];
  failed?: boolean;
  failureMessage?: string;
  pendingRisk?: boolean;
  clientConfig: NexClientConfig;
}

export class NexAPIError extends Error {
  readonly statusCode: number;
  readonly apiCode: string;

  constructor(statusCode: number, code: string, message: string) {
    super(
      code
        ? `NexBrowser API HTTP ${statusCode} (${code}): ${message}`
        : `NexBrowser API HTTP ${statusCode}: ${message}`,
    );
    this.name = 'NexAPIError';
    this.statusCode = statusCode;
    this.apiCode = code;
  }
}

export function isNexCaptchaRequiredError(err: unknown): boolean {
  if (err instanceof NexAPIError) {
    return (
      err.apiCode.toLowerCase().includes('captcha') ||
      err.message.toLowerCase().includes('captcha')
    );
  }
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return msg.includes('captcha');
}

export function isNexAccountRiskError(err: unknown): boolean {
  if (err instanceof NexAPIError) {
    const code = err.apiCode.toLowerCase();
    const msg = err.message.toLowerCase();
    return code.includes('risk') || msg.includes('risk') || msg.includes('风控');
  }
  const lower = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return lower.includes('risk') || lower.includes('风控');
}

export function nexAccountFromPool(acct: AccountRecord): NexAccount {
  const data = acct.pluginData?.[NEXBROWSER_ACCOUNT_PLUGIN_ID] ?? {};
  const status = (data[ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS] ?? '').trim().toLowerCase();
  const out: NexAccount = {
    ref: { pool: acct.pool, id: acct.id },
    email: acct.email.trim(),
    password: (data[ACCOUNT_FIELD_NEXBROWSER_PASSWORD] ?? '').trim(),
    registrationStatus: status || NEXBROWSER_REGISTRATION_PENDING,
    uid: (data[ACCOUNT_FIELD_NEXBROWSER_UID] ?? '').trim(),
    teamId: (data[ACCOUNT_FIELD_NEXBROWSER_TEAM_ID] ?? '').trim(),
    token: (data[ACCOUNT_FIELD_NEXBROWSER_TOKEN] ?? '').trim(),
    deviceName: (data[ACCOUNT_FIELD_NEXBROWSER_DEVICE_NAME] ?? '').trim(),
    deviceId: (data[ACCOUNT_FIELD_NEXBROWSER_DEVICE_ID] ?? '').trim(),
    activityClaimed:
      (data[ACCOUNT_FIELD_NEXBROWSER_ACTIVITY_CLAIMED] ?? '').trim().toLowerCase() ===
      NEXBROWSER_ACTIVITY_CLAIMED,
  };
  const orderId = Number.parseInt((data[ACCOUNT_FIELD_NEXBROWSER_LAST_ORDER_ID] ?? '').trim(), 10);
  if (Number.isFinite(orderId) && String(orderId) === (data[ACCOUNT_FIELD_NEXBROWSER_LAST_ORDER_ID] ?? '').trim()) {
    out.lastOrderId = orderId;
  }
  const totalStr = (data[ACCOUNT_FIELD_NEXBROWSER_QUOTA_TOTAL] ?? '').trim();
  if (totalStr !== '' && Number.isInteger(Number(totalStr))) {
    out.quotaTotal = Number(totalStr);
    out.quotaTotalKnown = true;
  }
  const usedStr = (data[ACCOUNT_FIELD_NEXBROWSER_QUOTA_USED] ?? '').trim();
  if (usedStr !== '' && Number.isInteger(Number(usedStr))) {
    out.quotaUsed = Number(usedStr);
    out.quotaUsedKnown = true;
  }
  const regAt = Number.parseInt((data[ACCOUNT_FIELD_NEXBROWSER_REGISTERED_AT] ?? '').trim(), 10);
  if (Number.isFinite(regAt)) out.registeredAtUnix = regAt;
  const extAt = Number.parseInt((data[ACCOUNT_FIELD_NEXBROWSER_LAST_EXTRACTED_AT] ?? '').trim(), 10);
  if (Number.isFinite(extAt)) out.lastExtractedUnix = extAt;
  return out;
}

export function nexAccountPluginValues(account: NexAccount): Record<string, string> {
  const values: Record<string, string> = {};
  if (account.registrationStatus?.trim()) {
    values[ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS] = account.registrationStatus.trim();
  }
  if (account.password?.trim()) values[ACCOUNT_FIELD_NEXBROWSER_PASSWORD] = account.password.trim();
  if (account.uid?.trim()) values[ACCOUNT_FIELD_NEXBROWSER_UID] = account.uid.trim();
  if (account.teamId?.trim()) values[ACCOUNT_FIELD_NEXBROWSER_TEAM_ID] = account.teamId.trim();
  if (account.token?.trim()) values[ACCOUNT_FIELD_NEXBROWSER_TOKEN] = account.token.trim();
  if (account.deviceName?.trim()) values[ACCOUNT_FIELD_NEXBROWSER_DEVICE_NAME] = account.deviceName.trim();
  if (account.deviceId?.trim()) values[ACCOUNT_FIELD_NEXBROWSER_DEVICE_ID] = account.deviceId.trim();
  if (account.activityClaimed) {
    values[ACCOUNT_FIELD_NEXBROWSER_ACTIVITY_CLAIMED] = NEXBROWSER_ACTIVITY_CLAIMED;
  }
  if (account.lastOrderId && account.lastOrderId > 0) {
    values[ACCOUNT_FIELD_NEXBROWSER_LAST_ORDER_ID] = String(account.lastOrderId);
  }
  if (account.quotaTotalKnown && account.quotaTotal !== undefined) {
    values[ACCOUNT_FIELD_NEXBROWSER_QUOTA_TOTAL] = String(account.quotaTotal);
  }
  if (account.quotaUsedKnown && account.quotaUsed !== undefined) {
    values[ACCOUNT_FIELD_NEXBROWSER_QUOTA_USED] = String(account.quotaUsed);
  }
  if (account.registeredAtUnix && account.registeredAtUnix > 0) {
    values[ACCOUNT_FIELD_NEXBROWSER_REGISTERED_AT] = String(account.registeredAtUnix);
  }
  if (account.lastExtractedUnix && account.lastExtractedUnix > 0) {
    values[ACCOUNT_FIELD_NEXBROWSER_LAST_EXTRACTED_AT] = String(account.lastExtractedUnix);
  }
  return values;
}

export function initializeAccountRoute(executionRange: string, account: NexAccount): string {
  const status = (account.registrationStatus ?? '').trim().toLowerCase();
  if (status === NEXBROWSER_REGISTRATION_RISK) {
    throw new Error('NexBrowser 账号已标记为风控');
  }
  const registered = status === NEXBROWSER_REGISTRATION_REGISTERED;
  switch (executionRange.trim()) {
    case EXECUTION_RANGE_REGISTER_ONLY:
      if (registered) {
        return SIGNAL_REGISTRATION_NOT_REQUIRED;
      }
      break;
    case EXECUTION_RANGE_CLAIM_ONLY:
      if (!registered) {
        throw new Error('仅领取需要已注册 NexBrowser 账号');
      }
      if (account.activityClaimed) {
        throw new Error('NexBrowser 活动已领取');
      }
      break;
    case EXECUTION_RANGE_EXTRACT_ONLY:
      if (!registered) {
        throw new Error('仅提取需要已注册 NexBrowser 账号');
      }
      if (!account.activityClaimed) {
        throw new Error('NexBrowser 活动未领取，无法仅提取');
      }
      break;
    case EXECUTION_RANGE_REGISTER_AND_CLAIM:
      if (account.activityClaimed) {
        throw new Error('NexBrowser 活动已领取');
      }
      break;
    case '':
    case EXECUTION_RANGE_FULL:
      break;
    default:
      throw new Error(`不支持的 NexBrowser 执行范围:${executionRange}`);
  }
  return registered ? SIGNAL_ACCOUNT_READY : '';
}

export function needsRegistrationCaptchaResources(
  executionRange: string,
  account: NexAccount,
): boolean {
  const range = executionRange.trim();
  const needsReg =
    range === '' ||
    range === EXECUTION_RANGE_FULL ||
    range === EXECUTION_RANGE_REGISTER_ONLY ||
    range === EXECUTION_RANGE_REGISTER_AND_CLAIM;
  const registered = (account.registrationStatus ?? '').trim().toLowerCase() === NEXBROWSER_REGISTRATION_REGISTERED;
  return needsReg && !registered;
}

export function registrationCaptchaProxy(
  mod: Record<string, unknown> | undefined,
  proxyBinding: ProxyBinding | null,
): ProxyBinding {
  if (!moduleBool(mod, MODULE_SETTING_CAPTCHA_USE_REQUEST_PROXY) || !proxyBinding?.enabled) {
    return { enabled: false };
  }
  return proxyBinding;
}

export function validateShortIPConfig(req: NodeRequest): void {
  const task = asTaskObj(req);
  const mod = task.config?.module;
  if (!mod) {
    throw new Error('NexBrowser 模块配置缺失');
  }
  const baseUrl = moduleString(mod, MODULE_SETTING_API_BASE_URL);
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('NexBrowser API 地址只支持 http/https');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('只支持')) throw err;
    throw new Error(`NexBrowser API 地址无效: ${baseUrl}`);
  }
  if (!moduleString(mod, MODULE_SETTING_APP_VERSION)) {
    throw new Error('NexBrowser AppVersion 不能为空');
  }

  const range = String(task.config?.runtime?.executionRange ?? '').trim();
  const needsExtract = range === '' || range === EXECUTION_RANGE_FULL || range === EXECUTION_RANGE_EXTRACT_ONLY;
  const needsOrder =
    range === '' ||
    range === EXECUTION_RANGE_FULL ||
    range === EXECUTION_RANGE_CLAIM_ONLY ||
    range === EXECUTION_RANGE_EXTRACT_ONLY ||
    range === EXECUTION_RANGE_REGISTER_AND_CLAIM;

  if (needsExtract) {
    const country = moduleString(mod, MODULE_SETTING_COUNTRY_CODE);
    if (country.length !== 2) {
      throw new Error('国家码必须是两位 ISO 国家码');
    }
    if (!/^[A-Z]{2}$/.test(country)) {
      throw new Error('国家码必须是大写英文字母');
    }
    const num = moduleInt(mod, MODULE_SETTING_NUM_PER_ACCOUNT);
    if (num < 1 || num > 100) {
      throw new Error('每号提取数量必须是 1-100 的整数');
    }
  }

  if (needsOrder) {
    const timeout = moduleInt(mod, MODULE_SETTING_ORDER_TIMEOUT_SECONDS);
    if (timeout < 1 || timeout > 600) {
      throw new Error('订单轮询超时必须是 1-600 的整数');
    }
    const poll = moduleInt(mod, MODULE_SETTING_ORDER_POLL_SECONDS);
    if (poll < 1 || poll > 60) {
      throw new Error('订单轮询间隔必须是 1-60 的整数');
    }
  }
}

export function nexAccountPluginDataFilters(req: NodeRequest): Array<{
  pluginId: string;
  key: string;
  operator: string;
  values: string[];
}> {
  const task = asTaskObj(req);
  const acc = (task.config?.account ?? {}) as Record<string, unknown>;
  const source = String(acc.source ?? '').trim().toLowerCase();
  const mode = String(acc.accountSelectionMode ?? 'auto').trim().toLowerCase();
  if (!source || source === 'manual' || mode === 'generate') {
    return [];
  }
  const mod = task.config?.module ?? {};
  const rawReg = mod[MODULE_SETTING_NEXBROWSER_REGISTRATION_STATUS_FILTERS];
  if (!Array.isArray(rawReg)) {
    throw new Error('NexBrowser registration status filters are required');
  }
  const regValues = rawReg.map((v) => String(v).trim().toLowerCase()).filter(Boolean);
  for (const v of regValues) {
    if (
      v !== NEXBROWSER_REGISTRATION_PENDING &&
      v !== NEXBROWSER_REGISTRATION_REGISTERED &&
      v !== NEXBROWSER_REGISTRATION_RISK
    ) {
      throw new Error(`unsupported NexBrowser registration status filter: ${v}`);
    }
  }
  const rawClaim = mod[MODULE_SETTING_NEXBROWSER_ACTIVITY_CLAIMED_FILTERS];
  if (!Array.isArray(rawClaim)) {
    throw new Error('NexBrowser activity claimed filters are required');
  }
  const claimValues = rawClaim.map((v) => String(v).trim().toLowerCase()).filter(Boolean);
  for (const v of claimValues) {
    if (v !== NEXBROWSER_ACTIVITY_CLAIMED && v !== NEXBROWSER_ACTIVITY_UNCLAIMED) {
      throw new Error(`unsupported NexBrowser activity claimed filter: ${v}`);
    }
  }

  const filters = [];
  if (regValues.length > 0) {
    filters.push({
      pluginId: NEXBROWSER_ACCOUNT_PLUGIN_ID,
      key: ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS,
      operator: 'equal',
      values: regValues,
    });
  }
  if (claimValues.length > 0) {
    filters.push({
      pluginId: NEXBROWSER_ACCOUNT_PLUGIN_ID,
      key: ACCOUNT_FIELD_NEXBROWSER_ACTIVITY_CLAIMED,
      operator: 'equal',
      values: claimValues,
    });
  }
  return filters;
}

function loadNexState(): NexRuntimeState {
  const s = getStateJSON<NexRuntimeState>(RUNTIME_STATE_SHORT_IP);
  if (!s) {
    throw new Error('NexBrowser 运行状态不存在');
  }
  return s;
}

function saveNexState(state: NexRuntimeState): void {
  setStateJSON(RUNTIME_STATE_SHORT_IP, state);
}

function recordNexFailure(err: unknown): Error {
  const failure = err instanceof Error ? err : new Error(String(err ?? 'NexBrowser 节点执行失败'));
  let state: NexRuntimeState;
  try {
    state = loadNexState();
  } catch {
    state = {
      account: { ref: { pool: '', id: '' } },
      clientConfig: { apiBaseUrl: DEFAULT_API_BASE_URL, appVersion: '2.0.7' },
    };
  }
  state.failed = true;
  state.failureMessage = failure.message;
  saveNexState(state);
  return failure;
}

function wrapNex(fn: (req: NodeRequest) => NodeOutcome): (req: NodeRequest) => NodeOutcome {
  return (req: NodeRequest) => {
    try {
      const outcome = fn(req);
      if (
        outcome.status === 'failed' ||
        outcome.signal === 'failed' ||
        outcome.resultCode === 'failure'
      ) {
        const msg = outcome.resultMessage?.trim() || 'NexBrowser 节点执行失败';
        return failedOutcome(recordNexFailure(new Error(msg)));
      }
      return outcome;
    } catch (err) {
      return failedOutcome(recordNexFailure(err));
    }
  };
}

function nexClientDoJSON<T>(
  state: NexRuntimeState,
  method: string,
  path: string,
  body?: Record<string, unknown>,
): T {
  const base = state.clientConfig.apiBaseUrl.replace(/\/+$/, '');
  if (!base) {
    throw new Error('NexBrowser APIBaseURL 不能为空');
  }
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Origin: 'http://127.0.0.1:45535',
    Referer: 'http://127.0.0.1:45535/',
    'User-Agent': `NexBrowser/${(state.clientConfig.appVersion || '').trim()}`,
  };
  if (state.account.deviceName) {
    headers['X-Device-Name'] = state.account.deviceName;
  }
  if (state.account.deviceId) {
    headers['X-Device-Id'] = state.account.deviceId;
  }
  const resp = httpRequest({
    method,
    url: `${base}${path}`,
    headers,
    ...(body !== undefined ? { json: body } : {}),
    ...(state.clientConfig.proxyUrl ? { proxy: state.clientConfig.proxyUrl } : {}),
    timeoutMs: 30_000,
  });
  const text = resp.text().trim();
  if (resp.status < 200 || resp.status >= 300) {
    let code = '';
    let msg = text;
    if (text) {
      try {
        const parsed = JSON.parse(text) as { code?: string; message?: string; error?: string };
        code = String(parsed.code ?? '').trim();
        msg = String(parsed.message || parsed.error || text).trim();
      } catch {
        // keep text
      }
    }
    throw new NexAPIError(resp.status, code, msg);
  }
  if (!text) {
    return {} as T;
  }
  return JSON.parse(text) as T;
}

export function socks5URL(item: PersistentProxy): string {
  return `socks5://${item.username}:${item.password}@${item.host}:${item.port}`;
}

export function mergePersistentNexProxies(
  existingRoot: Record<string, unknown>,
  newProxies: PersistentProxy[],
  nowMs: number,
): Record<string, unknown> {
  const prevRaw = existingRoot[PERSISTENT_DATA_KEY_NEXBROWSER];
  const prevObj =
    prevRaw && typeof prevRaw === 'object' && !Array.isArray(prevRaw)
      ? (prevRaw as { proxies?: PersistentProxy[] })
      : {};
  const existingList = Array.isArray(prevObj.proxies) ? prevObj.proxies : [];
  return {
    proxies: [...existingList, ...newProxies],
    updatedAtUnixMilli: nowMs,
  };
}

function randomAlphaNum(length: number): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

function handleRegisterAPIError(state: NexRuntimeState, err: unknown): NodeOutcome {
  if (isNexAccountRiskError(err)) {
    state.pendingRisk = true;
    state.failureMessage = err instanceof Error ? err.message : String(err);
    saveNexState(state);
    return { status: 'complete', signal: SIGNAL_ACCOUNT_RISK };
  }
  return failedOutcome(recordNexFailure(err));
}

export const executeNexInitialize = wrapNex((req) => {
  clearStateKey(STATE_ACCOUNT_BINDING);
  clearStateKey(STATE_PROXY_BINDING);
  clearStateKey(STATE_BROWSER_NODE);
  clearStateKey(RUNTIME_STATE_SHORT_IP);

  validateShortIPConfig(req);

  const task = asTaskObj(req);
  const acc = (task.config?.account ?? {}) as Record<string, unknown>;
  const mod = task.config?.module ?? {};
  const source = String(acc.source ?? '').trim().toLowerCase();
  const mode = String(acc.accountSelectionMode ?? 'auto').trim().toLowerCase() || 'auto';
  const pluginDataFilters = nexAccountPluginDataFilters(req);

  const poolRequest = buildAccountPoolRequest({
    taskType: TASK_TYPE_NODE_FETCH,
    taskId: taskLeaseID(req),
    leaseScope: TASK_TYPE_NODE_FETCH,
    accountConfig: acc,
    runIndex: task.runIndex,
    batchAccount: (req.batchAccount ?? null) as Record<string, unknown> | null,
  });
  if (source !== '' && source !== 'manual' && mode !== 'generate') {
    poolRequest.filterMode = String(mod[MODULE_SETTING_STATUS_FILTER_MODE] ?? 'include')
      .trim()
      .toLowerCase();
    poolRequest.pluginDataFilters = pluginDataFilters;
  }

  let binding;
  try {
    binding = resolveAccountPool(poolRequest);
  } catch (err) {
    reportIssueSafe(err);
    throw err;
  }
  setStoredAccountBinding(binding);
  runtimeSetRunAccount({ pool: binding.account.pool, id: binding.account.id }, binding.account.email);

  let account = nexAccountFromPool(binding.account);
  const range = String(task.config?.runtime?.executionRange ?? '').trim();
  const route = initializeAccountRoute(range, account);

  const state: NexRuntimeState = {
    account,
    countryCode: moduleString(mod, MODULE_SETTING_COUNTRY_CODE).toUpperCase(),
    clientConfig: {
      apiBaseUrl: moduleString(mod, MODULE_SETTING_API_BASE_URL).replace(/\/+$/, ''),
      appVersion: moduleString(mod, MODULE_SETTING_APP_VERSION),
    },
  };

  if (route === SIGNAL_REGISTRATION_NOT_REQUIRED) {
    saveNexState(state);
    appendLog('info', '账号已注册，仅注册范围无需执行。');
    return { status: 'complete', signal: route };
  }

  const isRegistered =
    (account.registrationStatus ?? '').toLowerCase() === NEXBROWSER_REGISTRATION_REGISTERED;
  if (isRegistered && !(account.token?.trim() || account.password?.trim())) {
    throw new Error('NexBrowser 已注册账号缺少 token 和密码');
  }

  account = nexbrowserEnsureIdentity(account as unknown as Record<string, unknown>) as unknown as NexAccount;
  state.account = account;

  const proxyBinding = resolveTaskProxyBinding(req, false);
  if (proxyBinding.enabled) {
    setStoredProxyBinding(proxyBinding);
    state.clientConfig.proxyUrl = proxyBindingURL(proxyBinding, 'NexBrowser');
    runtimeSetRunProxy(proxyBinding);
    if (Array.isArray(proxyBinding.messages)) {
      for (const m of proxyBinding.messages) {
        if (String(m).trim()) appendLog('info', String(m).trim());
      }
    }
    appendLog('info', '出站代理已准备。');
  } else {
    appendLog('info', '出站代理未启用，NexBrowser API 直连。');
  }

  saveNexState(state);

  if (needsRegistrationCaptchaResources(range, account)) {
    const captchaProxy = registrationCaptchaProxy(mod, proxyBinding.enabled ? proxyBinding : null);
    if (!captchaProxy.enabled) {
      appendLog('info', 'CAPTCHA 控制节点直连，不继承任务代理。');
    } else if (captchaProxy.ipAddress?.trim()) {
      appendLog('info', `CAPTCHA 控制节点使用任务代理出口:${captchaProxy.ipAddress.trim()}。`);
    } else {
      appendLog('info', 'CAPTCHA 控制节点已启用任务代理。');
    }
    const startedAt = runtimeNow().unixMs;
    const initRes = controlNodesInitBrowser({
      persistenceMode: 'temporary',
      ...(captchaProxy.enabled ? { proxy: captchaProxy } : {}),
    });
    setStoredBrowserNode(initRes.node);
    appendLog('info', `CAPTCHA 控制节点已就绪，耗时:${runtimeNow().unixMs - startedAt}ms。`);
  }

  if (route === SIGNAL_ACCOUNT_READY) {
    appendLog('info', `已载入 NexBrowser 账号:${account.email}。`);
    return { status: 'complete', signal: route };
  }
  return successOutcome();
});

export const executeNexSubmitRegister = wrapNex(() => {
  const state = loadNexState();
  const email = (state.account.email ?? '').trim();
  if (!email) {
    throw new Error('NexBrowser 通用账号缺少邮箱');
  }
  state.account.password = state.account.password?.trim() || randomAlphaNum(12);
  saveNexState(state);

  try {
    const resp = nexClientDoJSON<{
      id?: string;
      teamId?: string;
      token?: string;
      data?: { id?: string; teamId?: string; token?: string };
    }>(state, 'POST', '/api/auth/register', {
      email,
      password: state.account.password,
    });
    state.account.uid = String(resp.id || resp.data?.id || '').trim();
    state.account.teamId = String(resp.teamId || resp.data?.teamId || '').trim();
    state.account.token = String(resp.token || resp.data?.token || '').trim();
    saveNexState(state);
    return { status: 'complete', signal: SIGNAL_ACCOUNT_REGISTERED };
  } catch (err) {
    if (isNexCaptchaRequiredError(err)) {
      appendLog('info', 'NexBrowser 注册要求 CAPTCHA。');
      return { status: 'complete', signal: SIGNAL_CAPTCHA_REQUIRED };
    }
    return handleRegisterAPIError(state, err);
  }
});

export const executeNexReadCaptcha = wrapNex(() => {
  const state = loadNexState();
  const resp = nexClientDoJSON<{
    siteKey?: string;
    data?: { siteKey?: string; recaptchaSiteKey?: string };
  }>(state, 'GET', '/api/app/config');
  const siteKey = (
    resp.siteKey ||
    resp.data?.siteKey ||
    resp.data?.recaptchaSiteKey ||
    ''
  ).trim();
  if (!siteKey) {
    throw new Error('NexBrowser 配置响应缺少 reCAPTCHA sitekey');
  }
  state.siteKey = siteKey;
  saveNexState(state);
  return successOutcome();
});

export const executeNexSolveCaptcha = wrapNex(() => {
  const state = loadNexState();
  const node = getStoredBrowserNode();
  if (!node) {
    throw new Error('browser control node is not initialized');
  }
  const result = browserSolveRecaptchaV2(
    {
      siteKey: (state.siteKey ?? '').trim(),
      pageMode: 'loopback_page',
      pageUrl: CAPTCHA_CHALLENGE_URL,
      timeoutMs: CAPTCHA_SOLVE_TIMEOUT_SECONDS * 1000,
    },
    {},
    node,
  );
  const token = String(result.token ?? '').trim();
  if (!token) {
    throw new Error('reCAPTCHA 求解成功但 token 为空');
  }
  state.captchaToken = token;
  saveNexState(state);
  return successOutcome();
});

export const executeNexConfirmRegister = wrapNex(() => {
  const state = loadNexState();
  if (!(state.captchaToken ?? '').trim()) {
    throw new Error('NexBrowser 注册确认缺少 CAPTCHA token');
  }
  try {
    const resp = nexClientDoJSON<{
      id?: string;
      teamId?: string;
      token?: string;
      data?: { id?: string; teamId?: string; token?: string };
    }>(state, 'POST', '/api/auth/register', {
      email: (state.account.email ?? '').trim(),
      password: state.account.password,
      captchaToken: state.captchaToken!.trim(),
    });
    state.account.uid = String(resp.id || resp.data?.id || '').trim();
    state.account.teamId = String(resp.teamId || resp.data?.teamId || '').trim();
    state.account.token = String(resp.token || resp.data?.token || '').trim();
    saveNexState(state);
    return successOutcome();
  } catch (err) {
    return handleRegisterAPIError(state, err);
  }
});

export const executeNexSaveRegister = wrapNex(() => {
  const state = loadNexState();
  const binding = getStoredAccountBinding();
  if (!(state.account.token ?? '').trim()) {
    throw new Error('NexBrowser 注册状态缺少 token');
  }
  state.account.registrationStatus = NEXBROWSER_REGISTRATION_REGISTERED;
  state.account.registeredAtUnix = runtimeNow().unixMs;
  setAccountPluginData(
    { pool: binding.account.pool, id: binding.account.id },
    NEXBROWSER_ACCOUNT_PLUGIN_ID,
    nexAccountPluginValues(state.account),
  );
  saveNexState(state);
  appendLog('info', `NexBrowser 账号注册成功:${state.account.email}。`);
  return successOutcome();
});

export const executeNexReleaseCaptcha = wrapNex(() => {
  const startedAt = runtimeNow().unixMs;
  if (releaseStoredBrowserNode()) {
    appendLog('info', `CAPTCHA 控制节点已释放，耗时:${runtimeNow().unixMs - startedAt}ms。`);
  }
  return successOutcome();
});

export const executeNexPrepareSession = wrapNex((req) => {
  const state = loadNexState();
  const updated = nexbrowserPrepareAccount({
    account: state.account,
    client: state.clientConfig,
    reportDevice: true,
  }) as unknown as NexAccount;
  state.account = updated;
  saveNexState(state);
  if (String(asTaskObj(req).config?.runtime?.executionRange ?? '').trim() === EXECUTION_RANGE_REGISTER_ONLY) {
    return { status: 'complete', signal: SIGNAL_REGISTRATION_COMPLETE };
  }
  return successOutcome();
});

export const executeNexSyncEntitlement = wrapNex((req) => {
  const state = loadNexState();
  const task = asTaskObj(req);
  const mod = task.config?.module;
  const timeoutSec = moduleInt(mod, MODULE_SETTING_ORDER_TIMEOUT_SECONDS);
  const pollSec = moduleInt(mod, MODULE_SETTING_ORDER_POLL_SECONDS);
  const range = String(task.config?.runtime?.executionRange ?? '').trim();

  const res = nexbrowserSyncEntitlement({
    account: state.account,
    client: state.clientConfig,
    allowClaim: range !== EXECUTION_RANGE_EXTRACT_ONLY,
    orderTimeout: timeoutSec * 1_000_000_000,
    orderPoll: pollSec * 1_000_000_000,
  }) as { account?: NexAccount };

  if (res.account) {
    state.account = res.account;
  }
  saveNexState(state);
  if (range === EXECUTION_RANGE_CLAIM_ONLY || range === EXECUTION_RANGE_REGISTER_AND_CLAIM) {
    return { status: 'complete', signal: SIGNAL_CLAIM_COMPLETE };
  }
  return successOutcome();
});

export const executeNexExtractProxies = wrapNex((req) => {
  const state = loadNexState();
  const mod = asTaskObj(req).config?.module;
  const requestedCount = moduleInt(mod, MODULE_SETTING_NUM_PER_ACCOUNT);
  const timeoutSec = moduleInt(mod, MODULE_SETTING_ORDER_TIMEOUT_SECONDS);
  const pollSec = moduleInt(mod, MODULE_SETTING_ORDER_POLL_SECONDS);

  const res = nexbrowserExtract({
    account: state.account,
    client: state.clientConfig,
    countryCode: state.countryCode ?? DEFAULT_COUNTRY_CODE_FALLBACK,
    requestedCount,
    allowClaim: false,
    reuseOrderResources: false,
    fallbackToOrderResources: true,
    orderTimeout: timeoutSec * 1_000_000_000,
    orderPoll: pollSec * 1_000_000_000,
  }) as {
    account?: NexAccount;
    proxies?: Array<{
      host?: string;
      port?: number;
      username?: string;
      password?: string;
      protocol?: string;
      expireAt?: string;
    }>;
  };

  if (res.account) {
    state.account = res.account;
  }
  const nowMs = runtimeNow().unixMs;
  const country = (state.countryCode ?? '').trim().toUpperCase();
  const email = (state.account.email ?? '').trim();
  state.proxies = (res.proxies ?? []).map((p) => ({
    host: String(p.host ?? '').trim(),
    port: Number(p.port ?? 0),
    username: String(p.username ?? '').trim(),
    password: String(p.password ?? '').trim(),
    protocol: String(p.protocol ?? '').trim() || 'socks5',
    ...(p.expireAt ? { expireAt: String(p.expireAt).trim() } : {}),
    ...(country ? { countryCode: country } : {}),
    ...(email ? { sourceEmail: email } : {}),
    pulledAtUnixMilli: nowMs,
  }));
  saveNexState(state);
  return successOutcome();
});

const DEFAULT_COUNTRY_CODE_FALLBACK = 'US';

export const executeNexPublishResult = wrapNex(() => {
  const state = loadNexState();
  const proxies = state.proxies ?? [];
  if (proxies.length === 0) {
    throw new Error('没有可保存的 NexIP 代理');
  }
  const existing = persistentDataGet();
  const next = mergePersistentNexProxies(existing, proxies, runtimeNow().unixMs);
  persistentDataUpdate({ set: { [PERSISTENT_DATA_KEY_NEXBROWSER]: next } });

  appendLog('info', `NexIP 代理已保存，数量:${proxies.length}。`);
  for (const item of proxies) {
    am.runtime.exportLine({ line: socks5URL(item) });
  }
  const redactedLines = proxies.map((item) => `socks5://${item.host}:${item.port}`);
  if (redactedLines.length > 0) {
    appendLog('info', `SOCKS5(已脱敏):\n${redactedLines.join('\n')}`);
  }
  return successOutcome();
});

export const executeNexMarkRisk = wrapNex(() => {
  const state = loadNexState();
  const binding = getStoredAccountBinding();
  if (!state.pendingRisk) {
    throw new Error('NexBrowser 风控节点缺少待处理状态');
  }
  setAccountPluginData(
    { pool: binding.account.pool, id: binding.account.id },
    NEXBROWSER_ACCOUNT_PLUGIN_ID,
    { [ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS]: NEXBROWSER_REGISTRATION_RISK },
  );
  state.account.registrationStatus = NEXBROWSER_REGISTRATION_RISK;
  state.pendingRisk = false;
  state.failed = true;
  if (!(state.failureMessage ?? '').trim()) {
    state.failureMessage = 'NexBrowser 账号触发风控';
  }
  saveNexState(state);
  appendLog('warn', 'NexBrowser 账号已标记为风控。');
  return failedOutcome(new Error(state.failureMessage));
});

export function executeNexComplete(req: NodeRequest): NodeOutcome {
  let state: NexRuntimeState | null = null;
  let stateErr: string | null = null;
  try {
    state = loadNexState();
  } catch (err) {
    stateErr = err instanceof Error ? err.message : String(err);
  }
  const successful = state !== null && !state.failed;
  const cleanupErrors: string[] = [];

  try {
    if (releaseStoredBrowserNode()) {
      appendLog('info', 'CAPTCHA 控制节点已释放。');
    }
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  const proxyBinding = getStoredProxyBinding();
  if (proxyBinding?.enabled) {
    const workerId = taskWorkerID(req);
    const pTaskId = parentTaskID(req);
    try {
      proxyReportResult({
        taskId: workerId,
        parentTaskId: pTaskId,
        workerId,
        key: proxyBinding.key ?? '',
        success: successful,
      });
      proxyReleaseLease(workerId);
      appendLog('info', '出站代理租约已释放。');
      if (taskExecutionID(req) === pTaskId) {
        proxyReleaseTask(workerId);
        appendLog('info', '出站代理使用已结束。');
      }
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  try {
    releaseTaskAccounts(taskLeaseID(req));
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  clearStateKey(STATE_ACCOUNT_BINDING);
  clearStateKey(STATE_PROXY_BINDING);
  clearStateKey(STATE_BROWSER_NODE);
  clearStateKey(RUNTIME_STATE_SHORT_IP);

  if (cleanupErrors.length > 0) {
    return failedOutcome(new Error(cleanupErrors.join('; ')));
  }
  if (stateErr !== null) {
    return failedOutcome(new Error(stateErr));
  }
  if (state?.failed) {
    return {
      status: 'complete',
      resultCode: 'failure',
      resultMessage: state.failureMessage ?? '',
    };
  }
  return { status: 'complete', resultCode: 'success' };
}
