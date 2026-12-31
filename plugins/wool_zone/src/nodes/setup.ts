import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  type AccountPoolBinding,
  type ControlNode,
  buildProxyRequest as buildCommonProxyRequest,
  getString,
  mailGetMessage,
  mailListMessages,
  proxyResolveBrowser,
  resolveAccountPool,
  runtimeLog,
  runtimeNow,
  runtimeReportIssue,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  runtimeSleep,
  setAccountPluginData,
} from '@am/compat';
import {
  ACCOUNT_FILTER_MODE_EXCLUDE,
  ACCOUNT_FILTER_MODE_INCLUDE,
  DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
} from '../config.ts';
import {
  ACCOUNT_FIELD_KEY_IDEMPOTENCY_KEY,
  ACCOUNT_FIELD_PASSWORD,
  ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_REGISTRATION_REQUESTED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_SSO_UID,
  ACCOUNT_FIELD_USERNAME,
  INTERN_REGISTRATION_FAILED,
  INTERN_REGISTRATION_PENDING,
  INTERN_REGISTRATION_PENDING_ACTIVATION,
  INTERN_REGISTRATION_PENDING_LOGIN,
  INTERN_REGISTRATION_REGISTERED,
  MODULE_SETTING_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_STATUS_FILTER_MODE,
  NODE_RESULT_QUOTA_BLOCKED,
  SIGNAL_ALREADY_REGISTERED,
  SIGNAL_PENDING_ACTIVATION,
  SIGNAL_QUOTA_BLOCKED,
  TASK_TYPE_WOOL_ZONE,
} from '../contract.ts';
import * as openxlab from '../openxlab.ts';
import {
  HttpStatusError,
  type RegistrationState,
  type TaskDescriptor,
  appendLog,
  appendProgressLog,
  clearRuntimeState,
  documentAtOrigin,
  getBrowserState,
  getStoredAccount,
  isDeadlineError,
  loadState,
  numField,
  openPage,
  parentTaskId,
  saveState,
  setStoredAccount,
  setStoredBrowserNode,
  setStoredBrowserSession,
  setStoredProxy,
  setStoredWebSession,
  signalOutcome,
  ssoPageFetch,
  strField,
  successOutcome,
  taskLeaseId,
  taskOf,
  taskWorkerId,
  tryGetStoredBrowserNode,
  waitFor,
} from '../runtime.ts';

const REGISTER_PAGE_URL = `${openxlab.SSO_BASE}/register`;
const USERNAME_MAX_LENGTH = 10;
const REGISTER_RETRY_ATTEMPTS = 4;
const REGISTER_RETRY_MAX_DELAY_MS = 20_000;
const ACTIVATION_URL_PATTERN = /https:\/\/[A-Za-z0-9.-]*openxlab\.org\.cn[^\s<>"']*/g;

function accountPluginDataMap(account: { pluginData?: Record<string, Record<string, string>> }): Record<string, string> {
  return account.pluginData?.[TASK_TYPE_WOOL_ZONE] ?? {};
}

export function accountNeedsActivationOnly(data: Record<string, string> | undefined): boolean {
  const status = String(data?.[ACCOUNT_FIELD_REGISTRATION_STATUS] ?? '').trim();
  return status === INTERN_REGISTRATION_PENDING_ACTIVATION;
}

export function accountNeedsLoginOnly(data: Record<string, string> | undefined): boolean {
  const status = String(data?.[ACCOUNT_FIELD_REGISTRATION_STATUS] ?? '').trim();
  return status === INTERN_REGISTRATION_REGISTERED || status === INTERN_REGISTRATION_PENDING_LOGIN;
}

const PERMANENT_MAIL_ERROR_CODES = [
  'ACCOUNT_MAIL_UNAVAILABLE',
  'CAPABILITY_DENIED',
  'CAPABILITY_UNAVAILABLE',
];

export function isPermanentMailError(err: unknown): boolean {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const haystack = `${code} ${msg}`.toUpperCase();
  return PERMANENT_MAIL_ERROR_CODES.some((marker) => haystack.includes(marker));
}

export function saveAccountPluginData(
  binding: AccountPoolBinding,
  values: Record<string, string>,
): void {
  const clean: Record<string, string> = {};
  for (const [key, val] of Object.entries(values)) {
    clean[key] = String(val ?? '').trim();
  }
  try {
    setAccountPluginData(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      TASK_TYPE_WOOL_ZONE,
      clean,
    );
  } catch (err) {
    throw new Error(
      `保存 Intern 账号侧载数据失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function markRegistrationFailed(binding: AccountPoolBinding): void {
  saveAccountPluginData(binding, {
    [ACCOUNT_FIELD_REGISTRATION_STATUS]: INTERN_REGISTRATION_FAILED,
  });
}

function accountFilterMode(task: TaskDescriptor): string {
  const mod = task.config?.module ?? {};
  if (!(MODULE_SETTING_STATUS_FILTER_MODE in mod)) {
    throw new Error('Intern 状态筛选作用缺失');
  }
  const value = mod[MODULE_SETTING_STATUS_FILTER_MODE];
  if (typeof value !== 'string') {
    throw new Error('Intern 状态筛选作用必须是字符串');
  }
  if (value !== ACCOUNT_FILTER_MODE_INCLUDE && value !== ACCOUNT_FILTER_MODE_EXCLUDE) {
    throw new Error(`不支持的 Intern 状态筛选作用: ${value}`);
  }
  return value;
}

function registrationStatusFilterValues(task: TaskDescriptor): string[] {
  const mod = task.config?.module ?? {};
  if (!(MODULE_SETTING_REGISTRATION_STATUS_FILTERS in mod)) {
    throw new Error('Intern 注册状态筛选缺失');
  }
  const raw = mod[MODULE_SETTING_REGISTRATION_STATUS_FILTERS];
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string')) {
    throw new Error('Intern 注册状态筛选必须是字符串列表');
  }
  const result: string[] = [];
  for (const item of raw as string[]) {
    const val = item.trim().toLowerCase();
    if (!val) continue;
    if (
      val !== INTERN_REGISTRATION_PENDING &&
      val !== INTERN_REGISTRATION_PENDING_ACTIVATION &&
      val !== INTERN_REGISTRATION_PENDING_LOGIN &&
      val !== INTERN_REGISTRATION_REGISTERED &&
      val !== INTERN_REGISTRATION_FAILED
    ) {
      throw new Error(`不支持的 Intern 注册状态筛选: ${val}`);
    }
    result.push(val);
  }
  return result;
}

export function buildAccountPoolRequest(task: TaskDescriptor): Record<string, unknown> {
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
    return req;
  }

  if (selectionMode !== 'generate') {
    req.filterMode = accountFilterMode(task);
    const values = registrationStatusFilterValues(task);
    if (values.length > 0) {
      req.pluginDataFilters = [
        {
          pluginId: TASK_TYPE_WOOL_ZONE,
          key: ACCOUNT_FIELD_REGISTRATION_STATUS,
          operator: 'equal',
          values,
        },
      ];
    }
  }

  return req;
}

function buildProxyRequest(task: TaskDescriptor, account: AccountPoolBinding['account']): Record<string, unknown> {
  const prx = (task.config?.proxy ?? {}) as Record<string, unknown>;
  const source = getString(prx, 'source', 'none').toLowerCase() || 'none';
  const workerId = taskWorkerId(task);
  const pluginData = accountPluginDataMap(account);
  return buildCommonProxyRequest({
    taskId: workerId,
    parentTaskId: parentTaskId(task),
    workerId,
    allocationScope: TASK_TYPE_WOOL_ZONE,
    proxyConfig: prx,
    preferredProxySource: pluginData.proxySource || source,
    preferredProxyIdentity: pluginData.proxyIdentity || '',
    validationTargets: [
      `${openxlab.SSO_BASE}/login`,
      openxlab.TOKEN_PLAN_URL,
      'https://res.wx.qq.com/connect/zh_CN/htmledition/js/wxLogin.js',
    ],
  });
}

export function initialize(req: NodeRequest): NodeOutcome {
  if (tryGetStoredBrowserNode()) {
    throw new Error('Intern 浏览器已初始化，请先停止任务再重新初始化');
  }
  clearRuntimeState();
  const task = taskOf(req);

  const poolReq = buildAccountPoolRequest(task);
  let binding: AccountPoolBinding;
  try {
    binding = resolveAccountPool(poolReq);
  } catch (err) {
    runtimeReportIssue({ message: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  setStoredAccount(binding);
  runtimeSetRunAccount(
    { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
    binding.account.email,
  );

  const proxySource = getString((task.config?.proxy ?? {}) as Record<string, unknown>, 'source').trim().toLowerCase();
  const explicitProxyRequested = Boolean(proxySource && proxySource !== 'none');
  const proxyRequest = buildProxyRequest(task, binding.account);
  let resolvedProxy: Record<string, unknown>;
  try {
    resolvedProxy = proxyResolveBrowser(proxyRequest);
  } catch (err) {
    runtimeReportIssue({ message: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  let proxyBinding: Record<string, unknown> = {};
  if (resolvedProxy && resolvedProxy.enabled) {
    proxyBinding = resolvedProxy;
    setStoredProxy(proxyBinding);
    runtimeSetRunProxy(proxyBinding);
    const messages = Array.isArray(proxyBinding.messages) ? proxyBinding.messages : [];
    for (const msg of messages) {
      const text = String(msg ?? '').trim();
      if (text) {
        appendLog('info', text);
      }
    }
  } else if (explicitProxyRequested) {
    throw new Error('Intern 未获取到配置的代理');
  }

  const pluginData = accountPluginDataMap(binding.account);
  const state: RegistrationState = { accountEmail: binding.account.email };
  const storedIdempotencyKey = String(pluginData[ACCOUNT_FIELD_KEY_IDEMPOTENCY_KEY] ?? '').trim();
  if (storedIdempotencyKey) {
    state.createKeyIdempotencyKey = storedIdempotencyKey;
  }
  if (accountNeedsActivationOnly(pluginData)) {
    state.pendingActivation = true;
    state.username = String(pluginData[ACCOUNT_FIELD_USERNAME] ?? '').trim();
    state.password = String(pluginData[ACCOUNT_FIELD_PASSWORD] ?? '').trim();
    state.ssoUid = String(pluginData[ACCOUNT_FIELD_SSO_UID] ?? '').trim();
    const rawRequestedAt = String(
      pluginData[ACCOUNT_FIELD_REGISTRATION_REQUESTED_AT_UNIX_MILLI] ?? '',
    ).trim();
    const parsedRequestedAt = Number.parseInt(rawRequestedAt, 10);
    if (Number.isFinite(parsedRequestedAt) && parsedRequestedAt > 0) {
      state.registrationRequestedAtUnixMilli = parsedRequestedAt;
    }
    if (!state.ssoUid || !state.password) {
      throw new Error(`账号 ${binding.account.email} 处于待激活状态，但侧载缺少 ssoUid 或密码，无法续跑激活`);
    }
    if (!state.registrationRequestedAtUnixMilli || state.registrationRequestedAtUnixMilli <= 0) {
      throw new Error(`账号 ${binding.account.email} 处于待激活状态，但侧载缺少注册提交时间，无法判断激活邮件`);
    }
  } else if (accountNeedsLoginOnly(pluginData)) {
    state.alreadyRegistered = true;
    state.username = String(pluginData[ACCOUNT_FIELD_USERNAME] ?? '').trim();
    state.password = String(pluginData[ACCOUNT_FIELD_PASSWORD] ?? '').trim();
    state.ssoUid = String(pluginData[ACCOUNT_FIELD_SSO_UID] ?? '').trim();
    const rawRegAt = String(pluginData[ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI] ?? '').trim();
    const parsedRegAt = Number.parseInt(rawRegAt, 10);
    if (Number.isFinite(parsedRegAt) && parsedRegAt > 0) {
      state.registeredAtUnixMilli = parsedRegAt;
    }
    if (!state.password) {
      throw new Error(`账号 ${binding.account.email} 已注册/待登录，但侧载缺少密码，无法登录`);
    }
  }
  saveState(state);

  const webSessionCfg = (task.config?.webSession ?? {}) as Record<string, unknown>;
  const persistenceMode = getString(webSessionCfg, 'persistenceMode', 'account').toLowerCase() || 'account';
  const pool = String(binding.account.pool ?? '').trim().toLowerCase();
  const id = String(binding.account.id ?? '').trim();
  const initResp = am.controlNodes.initBrowser({
    request: {
      persistenceMode,
      accountRef: { pool, id },
      proxy: proxyBinding,
    },
  }) as {
    node?: ControlNode;
    session?: Record<string, unknown>;
    webSessionKey?: string;
    persistenceMode?: string;
  };
  if (!initResp?.node?.id) {
    throw new Error('初始化 Intern 浏览器控制节点失败');
  }
  setStoredBrowserNode(initResp.node);
  setStoredBrowserSession(initResp.session ?? {});
  const resolvedMode = initResp.persistenceMode || persistenceMode;
  const resolvedKey =
    initResp.webSessionKey ||
    strField(initResp.session, 'webSessionKey') ||
    (resolvedMode === 'account' && pool && id ? `account/${pool}/${id}/profile` : '');
  setStoredWebSession({ key: resolvedKey, mode: resolvedMode });

  if (state.pendingActivation) {
    appendLog(
      'info',
      `账号 ${binding.account.email} 已提交注册待激活，跳过打开注册页与提交注册，直接读取激活邮件。`,
    );
    return signalOutcome(SIGNAL_PENDING_ACTIVATION);
  }
  if (state.alreadyRegistered) {
    appendLog(
      'info',
      `账号 ${binding.account.email} 已在 OpenXLab 注册（待登录/已注册），跳过注册与激活，直接登录。`,
    );
    return signalOutcome(SIGNAL_ALREADY_REGISTERED);
  }
  appendLog('info', `待注册账号已准备: ${binding.account.email}。`);
  return successOutcome();
}

export function openRegister(_req: NodeRequest): NodeOutcome {
  const node = tryGetStoredBrowserNode();
  if (!node) {
    throw new Error('Intern 浏览器尚未初始化');
  }
  try {
    openPage(node, REGISTER_PAGE_URL, documentAtOrigin(openxlab.ssoOrigin));
  } catch (err) {
    throw new Error(`等待 OpenXLab 注册页就绪失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return successOutcome();
}

export function usernameFromAccountEmail(email: string): string {
  const trimmed = String(email ?? '').trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex === trimmed.length - 1) {
    throw new Error(`Intern 注册邮箱无有效用户名部分: ${trimmed}`);
  }
  const name = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (!name.trim() || !domain.trim()) {
    throw new Error(`Intern 注册邮箱无有效用户名部分: ${trimmed}`);
  }
  const runes = Array.from(name);
  return runes.length > USERNAME_MAX_LENGTH ? runes.slice(0, USERNAME_MAX_LENGTH).join('') : name;
}

function randomStringFromAlphabet(alphabet: string, length: number): string {
  const { data } = am.crypto.randomBytes({ size: length * 2, encoding: 'hex' });
  let out = '';
  for (let i = 0; i < length; i++) {
    const byteHex = data.slice(i * 2, i * 2 + 2);
    const val = Number.parseInt(byteHex, 16);
    out += alphabet[val % alphabet.length];
  }
  return out;
}

export function generatePassword(): string {
  const upper = randomStringFromAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ', 1);
  const lower = randomStringFromAlphabet('abcdefghijkmnpqrstuvwxyz', 1);
  const body = randomStringFromAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789', 9);
  return `${upper}${lower}#${body}`;
}

function availableUsername(email: string): string {
  const username = usernameFromAccountEmail(email);
  const body = openxlab.checkUsernameBody(username);
  let envelope: openxlab.SSOEnvelope;
  try {
    envelope = ssoPageFetch(openxlab.PATH_CHECK_USERNAME, body);
  } catch (err) {
    throw new Error(`检查 OpenXLab 用户名失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!envelope.success) {
    throw new Error(`OpenXLab 用户名检查被拒绝: ${openxlab.envelopeRejection(envelope)}`);
  }
  if (!openxlab.usernameAvailable(envelope)) {
    throw new Error(`OpenXLab 用户名 "${username}" 已被占用`);
  }
  return username;
}

export function registerRetryDelayMs(retryAfter: string, attempt: number): number {
  const seconds = Number.parseFloat(String(retryAfter ?? '').trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(Math.round(seconds * 1000), REGISTER_RETRY_MAX_DELAY_MS);
  }
  return Math.min(1500 * (1 << (attempt - 1)), REGISTER_RETRY_MAX_DELAY_MS);
}

function registerWithBackoff(state: RegistrationState): openxlab.SSOEnvelope {
  for (let attempt = 1; ; attempt++) {
    const nowUnixSec = Math.floor(runtimeNow().unixMs / 1000);
    const body = openxlab.registerBody(
      state.username ?? '',
      state.accountEmail ?? '',
      state.password ?? '',
      nowUnixSec,
    );
    try {
      return ssoPageFetch(openxlab.PATH_REGISTER, body);
    } catch (err) {
      if (!(err instanceof HttpStatusError) || !err.retryable || attempt >= REGISTER_RETRY_ATTEMPTS) {
        throw new Error(`OpenXLab 注册请求失败: ${err instanceof Error ? err.message : String(err)}`);
      }
      const delayMs = registerRetryDelayMs(err.retryAfter, attempt);
      appendProgressLog(
        'intern_register_retry',
        'info',
        `OpenXLab 注册接口限流（HTTP ${err.status}），${Math.floor(delayMs / 1000)} 秒后第 ${attempt + 1} 次重试。`,
      );
      runtimeSleep(delayMs);
    }
  }
}

export function register(_req: NodeRequest): NodeOutcome {
  const state = loadState();
  const binding = getStoredAccount();
  if (state.ssoUid) {
    throw new Error(`本轮已经提交过注册（ssoUid=${state.ssoUid}），不能重复注册`);
  }
  const username = availableUsername(state.accountEmail ?? '');
  const password = generatePassword();
  state.username = username;
  state.password = password;
  state.registrationRequestedAtUnixMilli = runtimeNow().unixMs;
  saveState(state);

  const envelope = registerWithBackoff(state);
  if (openxlab.envelopeQuotaBlocked(envelope)) {
    state.quotaBlocked = true;
    saveState(state);
    appendLog('warn', 'OpenXLab 注册返回 B0000：当前出口 IP 的累计注册配额已触顶，本次不再继续。');
    return {
      status: 'complete',
      signal: SIGNAL_QUOTA_BLOCKED,
      resultCode: NODE_RESULT_QUOTA_BLOCKED,
      resultMessage: 'OpenXLab 注册配额触顶（B0000）',
    };
  }
  if (!envelope.success) {
    markRegistrationFailed(binding);
    throw new Error(`OpenXLab 拒绝注册: ${openxlab.envelopeRejection(envelope)}`);
  }
  const data = openxlab.decodeRegisterData(envelope);
  if (!data.ssoUid) {
    throw new Error('OpenXLab 注册成功但响应缺少 ssoUid');
  }
  state.ssoUid = data.ssoUid;
  saveState(state);
  saveAccountPluginData(binding, {
    [ACCOUNT_FIELD_REGISTRATION_STATUS]: INTERN_REGISTRATION_PENDING_ACTIVATION,
    [ACCOUNT_FIELD_USERNAME]: username,
    [ACCOUNT_FIELD_PASSWORD]: password,
    [ACCOUNT_FIELD_SSO_UID]: data.ssoUid,
    [ACCOUNT_FIELD_REGISTRATION_REQUESTED_AT_UNIX_MILLI]: String(
      state.registrationRequestedAtUnixMilli ?? 0,
    ),
  });
  appendLog('info', `OpenXLab 注册已提交: 用户名 ${username}，ssoUid ${data.ssoUid}，等待激活邮件。`);
  return successOutcome();
}

export function extractEmailAddresses(headerValue: string): string[] {
  const input = String(headerValue ?? '').trim();
  if (!input) {
    return [];
  }
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;
  let escape = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && inQuotes) {
      current += ch;
      escape = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (ch === ',' && !inQuotes) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) {
    parts.push(current.trim());
  }
  const addresses: string[] = [];
  for (const part of parts) {
    const lt = part.lastIndexOf('<');
    const gt = part.lastIndexOf('>');
    const addr = lt >= 0 && gt > lt ? part.slice(lt + 1, gt).trim() : part.trim();
    if (addr && addr.includes('@')) {
      addresses.push(addr);
    }
  }
  return addresses;
}

export function activationMailMatches(
  message: Record<string, unknown>,
  account: { id?: string; email?: string },
  requestedAt: number,
): boolean {
  const ts = numField(message, 'timestamp', 'Timestamp', 'date');
  const msgAccountId = strField(message, 'accountId', 'AccountID');
  const from = strField(message, 'from', 'From').toLowerCase();
  const to = strField(message, 'to', 'To');
  const truncatedRequestedAt = Math.floor(requestedAt / 1000) * 1000;
  if (
    requestedAt <= 0 ||
    ts <= 0 ||
    ts < truncatedRequestedAt ||
    msgAccountId !== String(account.id ?? '') ||
    !from.includes('openxlab')
  ) {
    return false;
  }
  const targetEmail = String(account.email ?? '').trim().toLowerCase();
  return extractEmailAddresses(to).some((addr) => addr.toLowerCase() === targetEmail);
}

export function validActivationURL(raw: string): boolean {
  try {
    openxlab.activationTokenSign(raw);
    return true;
  } catch {
    return false;
  }
}

export function activationLink(message: Record<string, unknown>): string {
  const bodyHtml = strField(message, 'bodyHtml', 'BodyHTML', 'html');
  const bodyText = strField(message, 'body', 'Body', 'text');
  if (bodyHtml.trim()) {
    try {
      const parsed = am.html.parse({ html: bodyHtml });
      const links = Array.isArray(parsed?.links) ? parsed.links : [];
      for (const link of links) {
        const href = String(link?.href ?? '');
        if (validActivationURL(href)) {
          return href;
        }
      }
    } catch {
      // Fall back to raw URL regex scan when HTML parse is unavailable.
    }
  }
  const combined = `${bodyText}\n${bodyHtml}`;
  const matches = combined.match(ACTIVATION_URL_PATTERN) ?? [];
  for (const candidate of matches) {
    if (validActivationURL(candidate)) {
      return candidate;
    }
  }
  return '';
}

export function readActivation(req: NodeRequest): NodeOutcome {
  const binding = getStoredAccount();
  const state = loadState();
  const requestedAt = state.registrationRequestedAtUnixMilli ?? 0;
  if (requestedAt <= 0) {
    throw new Error('缺少本轮注册提交时间，无法判断激活邮件是否属于本轮');
  }
  const task = taskOf(req);
  const timeoutSec =
    typeof task.config?.account?.emailCodeTimeoutSeconds === 'number'
      ? task.config.account.emailCodeTimeoutSeconds
      : DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
  if (timeoutSec <= 0) {
    throw new Error('收件超时设置必须大于零');
  }
  const accountRef = {
    pool: String(binding.account.pool ?? '').trim(),
    id: String(binding.account.id ?? '').trim(),
  };

  let attempt = 0;
  let lastErr: unknown;
  try {
    waitFor(timeoutSec * 1000, () => {
      attempt++;
      if (attempt === 1 || attempt % 10 === 0) {
        appendProgressLog(
          'intern_activation_mail',
          'info',
          `等待 OpenXLab 激活邮件（${Math.floor(attempt / 2)}/${timeoutSec} 秒）。`,
        );
      }
      let messages: Record<string, unknown>[];
      try {
        messages = mailListMessages({
          accountRef,
          mailbox: 'INBOX',
          includeJunk: true,
          search: 'openxlab',
          limit: 20,
          includeBody: false,
        });
      } catch (err) {
        if (isPermanentMailError(err)) {
          throw err;
        }
        lastErr = err;
        return false;
      }
      const sorted = [...messages].sort(
        (a, b) => numField(b, 'timestamp', 'Timestamp', 'date') - numField(a, 'timestamp', 'Timestamp', 'date'),
      );
      for (const message of sorted) {
        if (!activationMailMatches(message, binding.account, requestedAt)) {
          continue;
        }
        const msgId = strField(message, 'id', 'ID');
        const mailbox = strField(message, 'mailbox', 'Mailbox') || 'INBOX';
        let fullResp: Record<string, unknown>;
        try {
          fullResp = mailGetMessage({
            accountRef,
            messageId: msgId,
            mailbox,
            includeBody: true,
          }) as unknown as Record<string, unknown>;
        } catch (err) {
          if (isPermanentMailError(err)) {
            throw err;
          }
          lastErr = err;
          continue;
        }
        const found = Boolean(fullResp?.found ?? true);
        const fullMsg =
          (fullResp?.message as Record<string, unknown> | undefined) ?? fullResp;
        if (!found || !fullMsg || !activationMailMatches(fullMsg, binding.account, requestedAt)) {
          continue;
        }
        const link = activationLink(fullMsg);
        if (link) {
          state.activationUrl = link;
          saveState(state);
          return true;
        }
      }
      return false;
    });
  } catch (err) {
    const baseMsg = err instanceof Error ? err.message : String(err);
    const detail =
      isDeadlineError(err) && lastErr
        ? `${baseMsg}（最后错误: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}）`
        : baseMsg;
    throw new Error(`读取 OpenXLab 激活邮件失败: ${detail}`);
  }

  runtimeLog('info', '已读取本轮 OpenXLab 激活链接。');
  return successOutcome();
}

export function activate(_req: NodeRequest): NodeOutcome {
  const binding = getStoredAccount();
  const state = loadState();
  const { token, sign } = openxlab.activationTokenSign(state.activationUrl ?? '');
  const node = tryGetStoredBrowserNode();
  if (!node) {
    throw new Error('Intern 浏览器尚未初始化');
  }
  const currentPage = getBrowserState(node);
  if (!openxlab.ssoOrigin(currentPage.url)) {
    openPage(node, REGISTER_PAGE_URL, documentAtOrigin(openxlab.ssoOrigin));
  }
  const body = openxlab.activateBody(token, sign);
  let envelope: openxlab.SSOEnvelope;
  try {
    envelope = ssoPageFetch(openxlab.PATH_ACTIVATE, body);
  } catch (err) {
    throw new Error(`OpenXLab 激活请求失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!envelope.success) {
    throw new Error(`OpenXLab 激活被拒绝: ${openxlab.envelopeRejection(envelope)}`);
  }
  const registeredAt = runtimeNow().unixMs;
  state.registeredAtUnixMilli = registeredAt;
  saveState(state);

  saveAccountPluginData(binding, {
    [ACCOUNT_FIELD_REGISTRATION_STATUS]: INTERN_REGISTRATION_PENDING_LOGIN,
    [ACCOUNT_FIELD_USERNAME]: state.username ?? '',
    [ACCOUNT_FIELD_PASSWORD]: state.password ?? '',
    [ACCOUNT_FIELD_SSO_UID]: state.ssoUid ?? '',
    [ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI]: String(registeredAt),
  });
  appendLog('info', 'OpenXLab 账号已激活，凭据已保存到账号侧载（状态：待登录）。');
  return successOutcome();
}
