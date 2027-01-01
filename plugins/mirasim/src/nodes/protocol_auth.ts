import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  type AccountRecord,
  getString,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeNow,
  runtimeReportIssue,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  setAccountPluginData,
} from '@am/compat';
import { finishMirasimLogin, startMirasimLogin } from '../platform_client.ts';
import {
  ACCOUNT_FIELD_ACCESS_TOKEN,
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_DEVICE_PROFILE,
  ACCOUNT_FIELD_INVITED_COUNT,
  ACCOUNT_FIELD_INVITE_CODE,
  ACCOUNT_FIELD_INVITE_STATUS,
  ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN,
  ACCOUNT_FIELD_REFRESH_TOKEN,
  ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_TOKEN_UPDATED_AT,
  EXECUTION_RANGE_AUTHORIZATION,
  EXECUTION_RANGE_FULL,
  EXECUTION_RANGE_OWN_INVITE_CODE,
  EXECUTION_RANGE_TOKEN,
  MIRASIM_AUTHORIZATION_AUTHORIZED,
  MIRASIM_AUTHORIZATION_UNAUTHORIZED,
  MIRASIM_INVITE_FILLED,
  MIRASIM_INVITE_UNFILLED,
  MIRASIM_REGISTRATION_FAILED,
  MIRASIM_REGISTRATION_PENDING,
  MIRASIM_REGISTRATION_REGISTERED,
  MODULE_SETTING_AUTHORIZATION_STATUS_FILTERS,
  MODULE_SETTING_INVITE_CODE_FETCH_ENABLED,
  MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED,
  MODULE_SETTING_REGISTRATION_STATUS_FILTERS,
  TASK_TYPE_MIRASIM,
} from '../contract.ts';
import { executionRangeFromConfig, platformAPIOrigin } from '../config.ts';
import { waitForEmailCode } from '../email.ts';
import {
  MIRASIM_BYO_TURN_HARD_MAX,
  MIRASIM_BYO_TURN_MIN,
  MIRASIM_DEFAULT_LOCALE,
  MIRASIM_SITE_BASE_URL,
  type MirasimDeviceProfile,
  type MirasimInviteRewardStatus,
  type MirasimProtocolClient,
  assertMirasimMeMatches,
  mirasimAppSigninCallback,
  mirasimAppSigninCode,
  mirasimAppSigninParameters,
  mirasimBackfillInvite,
  mirasimClientSignin,
  mirasimCreatePermanentAccessToken,
  mirasimDeviceHashFromId,
  mirasimExtractOwnInviteCode,
  mirasimGenerateDeviceProfile,
  mirasimHasInviter,
  mirasimInviteCode,
  mirasimParseDeviceProfile,
  mirasimRandomBYOTurnCount,
  mirasimReadCreditsActivity,
  mirasimReadInviteConfig,
  mirasimReadInviteStatus,
  mirasimRefreshAccessToken,
  mirasimRewardCredits,
  mirasimSendBYOSignals,
  mirasimSendEmailCode,
  mirasimSendOnboardingSignals,
  mirasimSiteMe,
  mirasimSiteSessionCookies,
  mirasimVerifyEmailCode,
  waitMirasimCredits,
  withNodeProtocolClient,
} from '../protocol_ops.ts';
import {
  type RegistrationNewRuntimeState,
  type TaskDescriptor,
  accountPluginData,
  accountPluginProxyValues,
  appendLog,
  baseAccountPoolRequest,
  clearRuntimeState,
  failedOutcome,
  firstFailedNodeMessage,
  getStoredAccount,
  getStoredProtocolSnapshot,
  getStoredProxy,
  getStoredWebSession,
  incrementInviterCount,
  inviteEnabledFromModule,
  inviteLimitFromTask,
  loadRegistrationNewInviterState,
  loadRegistrationNewRuntimeState,
  numField,
  proxyBindingLabel,
  proxyBindingURL,
  releaseMirasimProxy,
  resolveInviter,
  resolveMirasimProxy,
  saveRegistrationNewInviterState,
  saveRegistrationNewRuntimeState,
  setStoredAccount,
  setStoredProtocolSnapshot,
  setStoredProxy,
  setStoredWebSession,
  strField,
  successOutcome,
  taskHasFailureBeforeNode,
  taskLeaseId,
  taskOf,
  taskPlatformConfig,
  tryGetStoredAccount,
  tryLoadRegistrationNewRuntimeState,
} from '../runtime.ts';

function registrationNewStatusFilters(
  task: TaskDescriptor,
  key: string,
  allowed: Set<string>,
): string[] {
  const raw = (task.config?.module ?? {})[key];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string')) {
    throw new Error(`Mirasim ${key} 必须是字符串列表`);
  }
  const out: string[] = [];
  for (const item of raw as string[]) {
    const val = item.trim().toLowerCase();
    if (!allowed.has(val)) {
      throw new Error(`Mirasim 不支持的筛选值: ${val}`);
    }
    out.push(val);
  }
  return out;
}

export function buildRegistrationNewAccountPoolRequest(
  task: TaskDescriptor,
): Record<string, unknown> {
  const req = baseAccountPoolRequest(task);
  const executionRange = executionRangeFromConfig(task.config as Record<string, unknown>);
  const selectionMode = String(task.config?.account?.accountSelectionMode ?? '')
    .trim()
    .toLowerCase();
  if (
    (executionRange === EXECUTION_RANGE_TOKEN || executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) &&
    selectionMode === 'generate'
  ) {
    throw new Error('Mirasim 该执行范围只能选择已有账号，不能自动生成账号');
  }
  const regFilters = registrationNewStatusFilters(
    task,
    MODULE_SETTING_REGISTRATION_STATUS_FILTERS,
    new Set([MIRASIM_REGISTRATION_PENDING, MIRASIM_REGISTRATION_REGISTERED, MIRASIM_REGISTRATION_FAILED]),
  );
  const authFilters = registrationNewStatusFilters(
    task,
    MODULE_SETTING_AUTHORIZATION_STATUS_FILTERS,
    new Set([MIRASIM_AUTHORIZATION_UNAUTHORIZED, MIRASIM_AUTHORIZATION_AUTHORIZED]),
  );
  const statuses =
    regFilters.length > 0
      ? regFilters
      : executionRange === EXECUTION_RANGE_TOKEN || executionRange === EXECUTION_RANGE_OWN_INVITE_CODE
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
  if (authFilters.length > 0) {
    filters.push({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_AUTHORIZATION_STATUS,
      operator: 'equal',
      values: authFilters,
    });
  }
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

function validateRegistrationNewInput(task: TaskDescriptor): void {
  const source = getString((task.config?.account ?? {}) as Record<string, unknown>, 'source').toLowerCase();
  if (
    !['outlook', 'outlook_alias', 'qq', 'qq_alias', 'google', 'cloudflare', 'icloud'].includes(
      source,
    )
  ) {
    throw new Error(`Mirasim 注册授权(协议)不支持账号来源: ${source}`);
  }
  const executionRange = executionRangeFromConfig(task.config as Record<string, unknown>);
  const selectionMode = String(task.config?.account?.accountSelectionMode ?? '')
    .trim()
    .toLowerCase();
  if (
    (executionRange === EXECUTION_RANGE_TOKEN || executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) &&
    selectionMode === 'generate'
  ) {
    throw new Error('Mirasim 该执行范围只能选择已有账号，不能自动生成账号');
  }
  if (executionRange === EXECUTION_RANGE_AUTHORIZATION) {
    const cfg = taskPlatformConfig(task);
    if (!cfg.url) throw new Error('Mirasim 平台地址为空');
    try {
      platformAPIOrigin(cfg.url);
    } catch (err) {
      throw new Error(`Mirasim 平台地址无效: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!cfg.adminKey) throw new Error('Mirasim 平台管理员密钥为空');
  }
  if (
    (executionRange === EXECUTION_RANGE_FULL || executionRange === EXECUTION_RANGE_AUTHORIZATION) &&
    inviteEnabledFromModule(task)
  ) {
    inviteLimitFromTask(task);
  }
}

function isRegistrationRange(state: RegistrationNewRuntimeState): boolean {
  return (
    !state.executionRange ||
    state.executionRange === EXECUTION_RANGE_FULL ||
    state.executionRange === EXECUTION_RANGE_AUTHORIZATION
  );
}

function shouldFetchOwnInviteCode(task: TaskDescriptor, state: RegistrationNewRuntimeState): boolean {
  if (state.executionRange === EXECUTION_RANGE_TOKEN) return false;
  if (state.executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) return true;
  const mod = (task.config?.module ?? {}) as Record<string, unknown>;
  if (String(mod[MODULE_SETTING_INVITE_CODE_FETCH_ENABLED] ?? '').trim() === 'true') return true;
  return Boolean(state.inviteFilled && state.byoTriggered);
}

function shouldCreatePermanentAccessToken(task: TaskDescriptor): boolean {
  const range = executionRangeFromConfig(task.config as Record<string, unknown>);
  if (range === EXECUTION_RANGE_TOKEN) return true;
  if (range === EXECUTION_RANGE_OWN_INVITE_CODE) return false;
  const mod = (task.config?.module ?? {}) as Record<string, unknown>;
  return String(mod[MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED] ?? '').trim() === 'true';
}

function persistDeviceProfile(profile: MirasimDeviceProfile): void {
  const binding = getStoredAccount();
  try {
    setAccountPluginData(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      TASK_TYPE_MIRASIM,
      { [ACCOUNT_FIELD_DEVICE_PROFILE]: JSON.stringify(profile) },
    );
  } catch (err) {
    throw new Error(`保存 Mirasim 设备标识失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function persistRegistrationNewTokenState(state: RegistrationNewRuntimeState): void {
  const accessToken = String(state.accessToken ?? '').trim();
  const refreshToken = String(state.refreshToken ?? '').trim();
  if (!accessToken && !refreshToken) {
    throw new Error('Mirasim 协议令牌为空');
  }
  const binding = getStoredAccount();
  const values: Record<string, string> = {
    [ACCOUNT_FIELD_TOKEN_UPDATED_AT]: String(runtimeNow().unixMs),
  };
  if (accessToken) values[ACCOUNT_FIELD_ACCESS_TOKEN] = accessToken;
  if (refreshToken) values[ACCOUNT_FIELD_REFRESH_TOKEN] = refreshToken;
  if (state.deviceProfile) {
    values[ACCOUNT_FIELD_DEVICE_PROFILE] = JSON.stringify(state.deviceProfile);
  }
  const proxyBinding = getStoredProxy();
  if (proxyBinding && proxyBinding.enabled) {
    Object.assign(values, accountPluginProxyValues(proxyBinding));
  }
  try {
    setAccountPluginData(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      TASK_TYPE_MIRASIM,
      values,
    );
  } catch (err) {
    throw new Error(`保存 Mirasim 最新协议令牌失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function persistRegistrationNewRegistrationSuccess(): void {
  const binding = getStoredAccount();
  const values: Record<string, string> = {
    [ACCOUNT_FIELD_REGISTRATION_STATUS]: MIRASIM_REGISTRATION_REGISTERED,
    [ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI]: String(runtimeNow().unixMs),
    [ACCOUNT_FIELD_INVITE_STATUS]: MIRASIM_INVITE_UNFILLED,
    [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: MIRASIM_AUTHORIZATION_UNAUTHORIZED,
  };
  const proxyBinding = getStoredProxy();
  if (proxyBinding && proxyBinding.enabled) {
    Object.assign(values, accountPluginProxyValues(proxyBinding));
  }
  try {
    setAccountPluginData(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      TASK_TYPE_MIRASIM,
      values,
    );
  } catch (err) {
    throw new Error(`保存 Mirasim 注册凭据失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function persistRegistrationNewRegistrationStatus(): void {
  const binding = getStoredAccount();
  if (
    String(accountPluginData(binding.account)[ACCOUNT_FIELD_REGISTRATION_STATUS] ?? '').trim() ===
    MIRASIM_REGISTRATION_REGISTERED
  ) {
    return;
  }
  try {
    setAccountPluginData(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      TASK_TYPE_MIRASIM,
      {
        [ACCOUNT_FIELD_REGISTRATION_STATUS]: MIRASIM_REGISTRATION_REGISTERED,
        [ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI]: String(runtimeNow().unixMs),
      },
    );
  } catch (err) {
    throw new Error(`保存 Mirasim 注册状态失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function persistRegistrationNewDetails(state: RegistrationNewRuntimeState): void {
  const binding = getStoredAccount();
  const values: Record<string, string> = {
    [ACCOUNT_FIELD_INVITE_STATUS]: state.inviteFilled ? MIRASIM_INVITE_FILLED : MIRASIM_INVITE_UNFILLED,
    [ACCOUNT_FIELD_INVITED_COUNT]: String(state.invitedCount ?? 0),
  };
  const inviteCode = String(state.inviteCode ?? '').trim();
  if (inviteCode) values[ACCOUNT_FIELD_INVITE_CODE] = inviteCode;
  try {
    setAccountPluginData(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      TASK_TYPE_MIRASIM,
      values,
    );
  } catch (err) {
    throw new Error(`保存 Mirasim 邀请数据失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function persistOwnInviteCode(inviteCode: string): void {
  const trimmed = String(inviteCode ?? '').trim();
  if (!trimmed) throw new Error('Mirasim 自身邀请码为空');
  const binding = getStoredAccount();
  try {
    setAccountPluginData(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      TASK_TYPE_MIRASIM,
      { [ACCOUNT_FIELD_INVITE_CODE]: trimmed },
    );
  } catch (err) {
    throw new Error(`保存 Mirasim 自身邀请码失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function persistPermanentAccessToken(token: string): void {
  const trimmed = String(token ?? '').trim();
  if (!trimmed) throw new Error('Mirasim 永久访问令牌为空');
  const binding = getStoredAccount();
  try {
    setAccountPluginData(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      TASK_TYPE_MIRASIM,
      { [ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN]: trimmed },
    );
  } catch (err) {
    throw new Error(`保存 Mirasim 永久访问令牌失败: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function appendWarning(state: RegistrationNewRuntimeState, warning: string): void {
  const trimmed = String(warning ?? '').trim();
  if (!trimmed) return;
  state.warningSummary = state.warningSummary ? `${state.warningSummary}；${trimmed}` : trimmed;
  appendLog('warn', `Mirasim ${trimmed}；账号已登录，本次仍计为成功。`);
}

function loggedInWarning(state: RegistrationNewRuntimeState, warning: string): NodeOutcome {
  appendWarning(state, warning);
  saveRegistrationNewRuntimeState(state);
  return { status: 'complete', resultMessage: String(state.warningSummary ?? '').trim() };
}

function optionalFailure(state: RegistrationNewRuntimeState, err: unknown): NodeOutcome {
  const msg = err instanceof Error ? err.message : String(err);
  if (isRegistrationRange(state) && state.loggedIn) {
    return loggedInWarning(state, msg);
  }
  return failedOutcome(err);
}

function reuseLoginState(
  client: MirasimProtocolClient,
  state: RegistrationNewRuntimeState,
  deviceProfileCreated: boolean,
): boolean {
  const refreshToken = String(state.refreshToken ?? '').trim();
  const accessToken = String(state.accessToken ?? '').trim();
  if (!accessToken && !refreshToken) {
    state.accessToken = '';
    appendLog('info', 'Mirasim 未找到可复用登录态，改用邮箱验证码。');
    return false;
  }
  if (accessToken) {
    client.setCookies(`${MIRASIM_SITE_BASE_URL}/`, mirasimSiteSessionCookies(accessToken, refreshToken));
    try {
      const me = mirasimSiteMe(client);
      assertMirasimMeMatches(me, state.accountEmail ?? '');
      state.loggedIn = true;
      if (deviceProfileCreated && state.deviceProfile) {
        persistDeviceProfile(state.deviceProfile);
      }
      appendLog('info', 'Mirasim 复用已有登录态，跳过邮箱验证码。');
      return true;
    } catch {
      // Fall through to refresh
    }
  }
  if (!refreshToken) {
    state.accessToken = '';
    appendLog('info', 'Mirasim 已有 access token 失效且缺少 refresh token，改用邮箱验证码。');
    return false;
  }
  let refreshed: { accessToken: string; refreshToken: string };
  try {
    refreshed = mirasimRefreshAccessToken(refreshToken, getStoredProxy());
  } catch (err) {
    state.accessToken = '';
    appendLog(
      'warn',
      `Mirasim 刷新已有登录态失败，改用邮箱验证码: ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
  state.accessToken = refreshed.accessToken;
  if (refreshed.refreshToken) state.refreshToken = refreshed.refreshToken;
  client.setCookies(
    `${MIRASIM_SITE_BASE_URL}/`,
    mirasimSiteSessionCookies(state.accessToken, state.refreshToken),
  );
  try {
    const me = mirasimSiteMe(client);
    assertMirasimMeMatches(me, state.accountEmail ?? '');
  } catch {
    state.accessToken = '';
    appendLog('warn', 'Mirasim 已有登录态不可用，改用邮箱验证码。');
    return false;
  }
  try {
    persistRegistrationNewTokenState(state);
  } catch (err) {
    appendLog('warn', `保存复用的 Mirasim 令牌失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  state.loggedIn = true;
  appendLog('info', 'Mirasim 刷新并复用已有登录态，跳过邮箱验证码。');
  return true;
}

function ensureSiteSession(client: MirasimProtocolClient, state: RegistrationNewRuntimeState): void {
  const setCookies = () => {
    const accessToken = String(state.accessToken ?? '').trim();
    if (!accessToken) {
      throw new Error('Mirasim 协议令牌为空');
    }
    client.setCookies(
      `${MIRASIM_SITE_BASE_URL}/`,
      mirasimSiteSessionCookies(accessToken, state.refreshToken),
    );
  };
  if (
    !client.cookieValue(`${MIRASIM_SITE_BASE_URL}/`, '__Host-msim_at') &&
    !client.cookieValue(`${MIRASIM_SITE_BASE_URL}/`, 'msim_at')
  ) {
    setCookies();
  }
  try {
    const me = mirasimSiteMe(client);
    assertMirasimMeMatches(me, state.accountEmail ?? '');
    return;
  } catch {
    // Refresh once below
  }
  const refreshToken = String(state.refreshToken ?? '').trim();
  if (!refreshToken) {
    throw new Error('Mirasim 协议登录态无效且缺少 refresh token');
  }
  let refreshed: { accessToken: string; refreshToken: string };
  try {
    refreshed = mirasimRefreshAccessToken(refreshToken, getStoredProxy());
  } catch (err) {
    throw new Error(`Mirasim 协议登录态无效: ${err instanceof Error ? err.message : String(err)}`);
  }
  state.accessToken = refreshed.accessToken;
  if (refreshed.refreshToken) state.refreshToken = refreshed.refreshToken;
  setCookies();
  const me = mirasimSiteMe(client);
  assertMirasimMeMatches(me, state.accountEmail ?? '');
  persistRegistrationNewTokenState(state);
}

function computeBYOTurnCount(status: MirasimInviteRewardStatus): number {
  const needTurns =
    numField(status.newcomer?.byo, 'needTurns') || numField(status.need, 'turns');
  const baseTurns = Math.max(MIRASIM_BYO_TURN_MIN, needTurns > 0 ? needTurns : MIRASIM_BYO_TURN_MIN);
  if (baseTurns > 5) {
    return Math.min(MIRASIM_BYO_TURN_HARD_MAX, baseTurns);
  }
  return Math.max(baseTurns, mirasimRandomBYOTurnCount());
}

export function registrationNewInitialize(req: NodeRequest): NodeOutcome {
  clearRuntimeState();
  const task = taskOf(req);
  validateRegistrationNewInput(task);

  const poolReq = buildRegistrationNewAccountPoolRequest(task);
  let binding;
  try {
    binding = resolveAccountPool(poolReq);
  } catch (err) {
    runtimeReportIssue({ message: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  setStoredAccount(binding);
  const pool = String(binding.account.pool ?? '').trim().toLowerCase();
  const id = String(binding.account.id ?? '').trim();
  runtimeSetRunAccount({ pool, id }, binding.account.email);

  const proxyBinding = resolveMirasimProxy(task);
  if (proxyBinding.enabled) {
    setStoredProxy(proxyBinding);
    runtimeSetRunProxy(proxyBinding);
    appendLog('info', `Mirasim 注册授权(协议)代理已准备:${proxyBindingLabel(proxyBinding)}。`);
  } else {
    appendLog('info', 'Mirasim 注册授权(协议)未启用代理。');
  }

  const persistenceMode =
    getString((task.config?.webSession ?? {}) as Record<string, unknown>, 'persistenceMode', 'account').toLowerCase() ||
    'account';
  let initProto: {
    webSessionKey?: string;
    persistenceMode?: string;
    snapshot?: Record<string, unknown>;
  };
  try {
    initProto = am.controlNodes.initProtocol({
      request: {
        persistenceMode,
        accountRef: { pool, id },
        proxy: proxyBinding,
      },
    }) as {
      webSessionKey?: string;
      persistenceMode?: string;
      snapshot?: Record<string, unknown>;
    };
  } catch (err) {
    throw new Error(`准备 Mirasim 协议会话失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const resolvedMode = initProto?.persistenceMode || persistenceMode;
  const resolvedKey =
    initProto?.webSessionKey ||
    (resolvedMode === 'account' && pool && id ? `account/${pool}/${id}/profile` : '');
  setStoredWebSession({ key: resolvedKey, mode: resolvedMode });
  const initialSnapshot = initProto?.snapshot ?? {};
  setStoredProtocolSnapshot(initialSnapshot);

  const pluginData = accountPluginData(binding.account as AccountRecord);
  const parsedProfile = mirasimParseDeviceProfile(pluginData[ACCOUNT_FIELD_DEVICE_PROFILE]);
  const deviceProfileCreated = parsedProfile === null;
  const deviceProfile = parsedProfile ?? mirasimGenerateDeviceProfile();

  const state: RegistrationNewRuntimeState = {
    executionRange: executionRangeFromConfig(task.config as Record<string, unknown>),
    accountEmail: binding.account.email,
    accessToken: String(pluginData[ACCOUNT_FIELD_ACCESS_TOKEN] ?? '').trim(),
    refreshToken: String(pluginData[ACCOUNT_FIELD_REFRESH_TOKEN] ?? '').trim(),
    permanentAccessToken: String(pluginData[ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN] ?? '').trim(),
    deviceProfile,
  };

  withNodeProtocolClient(initialSnapshot, (client) => {
    reuseLoginState(client, state, deviceProfileCreated);
  });

  if (isRegistrationRange(state) && inviteEnabledFromModule(task)) {
    const limit = inviteLimitFromTask(task);
    const inviter = resolveInviter(task, { pool, id }, limit);
    saveRegistrationNewInviterState(inviter);
  }
  saveRegistrationNewRuntimeState(state);
  appendLog('info', 'Mirasim 注册授权(协议)协议客户端已就绪。');
  return successOutcome();
}

export function registrationNewSendEmailCode(_req: NodeRequest): NodeOutcome {
  const state = loadRegistrationNewRuntimeState();
  if (state.loggedIn) {
    appendLog('info', 'Mirasim 已复用登录态，跳过发送邮箱验证码。');
    return successOutcome();
  }
  state.emailCodeRequestedAtUnixMilli = runtimeNow().unixMs;
  saveRegistrationNewRuntimeState(state);

  mirasimSendEmailCode(state.accountEmail ?? '', MIRASIM_DEFAULT_LOCALE, getStoredProxy());
  appendLog('info', '已发送 Mirasim 邮箱验证码。');
  return successOutcome();
}

export function registrationNewVerifyEmailCode(req: NodeRequest): NodeOutcome {
  const state = loadRegistrationNewRuntimeState();
  if (state.loggedIn) {
    if (isRegistrationRange(state)) {
      persistRegistrationNewRegistrationStatus();
    }
    appendLog('info', 'Mirasim 已复用登录态，跳过邮箱验证码。');
    return successOutcome();
  }
  const task = taskOf(req);
  const binding = getStoredAccount();
  const timeoutSec =
    typeof task.config?.account?.emailCodeTimeoutSeconds === 'number'
      ? task.config.account.emailCodeTimeoutSeconds
      : 90;
  let code: string;
  try {
    code = waitForEmailCode(
      { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
      state.emailCodeRequestedAtUnixMilli ?? 0,
      timeoutSec,
    );
  } catch (err) {
    throw new Error(`获取 Mirasim 邮箱验证码失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!/^\d{6}$/.test(code)) {
    throw new Error('Mirasim 邮箱验证码不是 6 位数字');
  }

  if (!state.deviceProfile) {
    state.deviceProfile = mirasimGenerateDeviceProfile();
  }
  const proxyBinding = getStoredProxy();
  const verified = mirasimVerifyEmailCode(
    state.accountEmail ?? '',
    code,
    state.deviceProfile,
    proxyBinding,
  );

  // 先写运行态与落库，再调 client-signin，确保已签发的令牌与注册状态不因上报异常丢失。
  state.accessToken = verified.accessToken;
  if (verified.refreshToken) {
    state.refreshToken = verified.refreshToken;
  }
  state.loggedIn = true;
  saveRegistrationNewRuntimeState(state);
  persistRegistrationNewTokenState(state);
  if (isRegistrationRange(state)) {
    persistRegistrationNewRegistrationSuccess();
  }

  try {
    mirasimClientSignin(state.accessToken, state.deviceProfile, proxyBinding);
    state.clientSignedIn = true;
    saveRegistrationNewRuntimeState(state);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    state.clientSignedIn = false;
    saveRegistrationNewRuntimeState(state);
    if (state.executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) {
      throw err;
    }
    if (isRegistrationRange(state)) {
      appendWarning(state, `首次客户端登录上报失败，将在新人礼阶段重试: ${msg}`);
      saveRegistrationNewRuntimeState(state);
    } else {
      appendLog('warn', `Mirasim 获取令牌范围客户端登录上报失败: ${msg}`);
    }
  }

  appendLog('info', 'Mirasim 邮箱验证码验证成功。');
  return successOutcome();
}

export function registrationNewReward(req: NodeRequest): NodeOutcome {
  const task = taskOf(req);
  const state = loadRegistrationNewRuntimeState();
  const proxyBinding = getStoredProxy();

  let access = String(state.accessToken ?? '').trim();
  if (!access) {
    try {
      const refreshed = mirasimRefreshAccessToken(state.refreshToken ?? '', proxyBinding);
      access = refreshed.accessToken;
      state.accessToken = access;
      if (refreshed.refreshToken) state.refreshToken = refreshed.refreshToken;
      saveRegistrationNewRuntimeState(state);
      persistRegistrationNewTokenState(state);
    } catch (err) {
      return optionalFailure(state, err);
    }
  } else {
    appendLog('info', 'Mirasim 复用已有 access token，跳过刷新。');
  }

  if (state.executionRange === EXECUTION_RANGE_TOKEN) {
    appendLog('info', 'Mirasim 已登录，获取令牌范围跳过客户端上报、邀请码与新人礼。');
    return successOutcome();
  }

  if (!state.deviceProfile) {
    state.deviceProfile = mirasimGenerateDeviceProfile();
    saveRegistrationNewRuntimeState(state);
    try {
      persistDeviceProfile(state.deviceProfile);
    } catch (err) {
      appendWarning(state, err instanceof Error ? err.message : String(err));
    }
  }

  if (!state.clientSignedIn) {
    try {
      mirasimClientSignin(access, state.deviceProfile, proxyBinding);
      state.clientSignedIn = true;
      saveRegistrationNewRuntimeState(state);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (state.executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) {
        return failedOutcome(msg);
      }
      appendWarning(state, msg);
      saveRegistrationNewRuntimeState(state);
    }
  }

  let inviteConfigEnabled = true;
  try {
    const inviteCfg = mirasimReadInviteConfig(access, proxyBinding);
    inviteConfigEnabled = inviteCfg.enabled;
  } catch (err) {
    appendWarning(state, err instanceof Error ? err.message : String(err));
  }
  if (!inviteConfigEnabled) {
    appendWarning(state, '邀请与新人礼活动当前未开启，跳过信号上报');
    saveRegistrationNewRuntimeState(state);
    return { status: 'complete', resultMessage: String(state.warningSummary ?? '').trim() };
  }

  let inviteStatus: MirasimInviteRewardStatus = {};
  try {
    inviteStatus = mirasimReadInviteStatus(access, proxyBinding);
  } catch (err) {
    appendWarning(state, err instanceof Error ? err.message : String(err));
  }

  let deviceHash = '';
  try {
    deviceHash = mirasimDeviceHashFromId(state.deviceProfile.deviceId);
  } catch (err) {
    appendWarning(state, err instanceof Error ? err.message : String(err));
    saveRegistrationNewRuntimeState(state);
    return { status: 'complete', resultMessage: String(state.warningSummary ?? '').trim() };
  }

  const mod = (task.config?.module ?? {}) as Record<string, unknown>;
  const inviteCodeFetchEnabled =
    String(mod[MODULE_SETTING_INVITE_CODE_FETCH_ENABLED] ?? '').trim() === 'true';
  const inviteEnabled = isRegistrationRange(state) && inviteEnabledFromModule(task);

  if (state.executionRange !== EXECUTION_RANGE_OWN_INVITE_CODE) {
    if (inviteEnabled) {
      if (mirasimHasInviter(inviteStatus)) {
        state.inviteFilled = true;
        state.inviterCountUpdated = true;
        saveRegistrationNewRuntimeState(state);
        appendLog('info', 'Mirasim 账号此前已绑定邀请人，跳过重复补绑与计数递增。');
      } else {
        const inviter = loadRegistrationNewInviterState();
        if (!inviter) {
          throw new Error('Mirasim 邀请人账号未初始化');
        }
        let freshlyBound = false;
        try {
          const code = mirasimInviteCode(
            accountPluginData(inviter.account)[ACCOUNT_FIELD_INVITE_CODE] ?? '',
          );
          const backfill = mirasimBackfillInvite(access, code, proxyBinding);
          if (backfill.ok) {
            state.inviteFilled = true;
            freshlyBound = true;
            saveRegistrationNewRuntimeState(state);
          } else if (backfill.error === 'already_bound' && backfill.same === true) {
            state.inviteFilled = true;
            state.inviterCountUpdated = true;
            saveRegistrationNewRuntimeState(state);
            appendLog('info', 'Mirasim 账号此前已绑定同一邀请人，无需重复递增计数。');
          } else {
            const detail =
              backfill.error === 'already_bound'
                ? `already_bound (same=${String(backfill.same ?? false)}${backfill.inviterAlias ? `, inviter=${backfill.inviterAlias}` : ''})`
                : backfill.error;
            appendWarning(state, `绑定 Mirasim 邀请码未生效: ${detail}`);
          }
        } catch (invErr) {
          appendWarning(state, invErr instanceof Error ? invErr.message : String(invErr));
        }
        if (freshlyBound && !state.inviterCountUpdated) {
          incrementInviterCount(inviter);
          state.inviterCountUpdated = true;
          saveRegistrationNewRuntimeState(state);
        }
      }
    }

    if (inviteStatus.newcomer?.onboard?.done) {
      appendLog('info', 'Mirasim onboarding 新人礼已完成，跳过重复上报。');
    } else {
      try {
        mirasimSendOnboardingSignals(access, deviceHash, runtimeNow().unixMs, proxyBinding);
      } catch (err) {
        appendWarning(state, err instanceof Error ? err.message : String(err));
      }
    }
  }

  const needBYO =
    state.executionRange === EXECUTION_RANGE_OWN_INVITE_CODE ||
    Boolean(inviteEnabled && state.inviteFilled) ||
    inviteCodeFetchEnabled;
  if (needBYO && !state.byoTriggered) {
    if (inviteStatus.newcomer?.byo?.done) {
      state.byoTriggered = true;
      appendLog('info', 'Mirasim BYO 新人礼已完成，跳过重复上报。');
    } else {
      try {
        const turns = computeBYOTurnCount(inviteStatus);
        mirasimSendBYOSignals(access, deviceHash, runtimeNow(), turns, proxyBinding);
        state.byoTriggered = true;
      } catch (err) {
        appendWarning(state, err instanceof Error ? err.message : String(err));
      }
    }
  }

  if (isRegistrationRange(state)) {
    try {
      persistRegistrationNewDetails(state);
    } catch (err) {
      appendWarning(state, err instanceof Error ? err.message : String(err));
    }
  }

  try {
    saveRegistrationNewRuntimeState(state);
  } catch (err) {
    return loggedInWarning(state, err instanceof Error ? err.message : String(err));
  }

  if (inviteEnabled && state.inviteFilled) {
    appendLog('info', 'Mirasim 邀请码已绑定，onboarding 与 BYO 新人礼信号已触发。');
  } else if (state.executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) {
    appendLog('info', 'Mirasim 已上报 BYO 信号，准备读取自身邀请码。');
  } else {
    appendLog('info', 'Mirasim onboarding 新人礼信号已触发，邀请码开关关闭并跳过 BYO 信号。');
  }
  return { status: 'complete', resultMessage: String(state.warningSummary ?? '').trim() };
}

export function registrationNewPersist(req: NodeRequest): NodeOutcome {
  const task = taskOf(req);
  const state = loadRegistrationNewRuntimeState();
  const proxyBinding = getStoredProxy();

  if (!String(state.accessToken ?? '').trim()) {
    if (isRegistrationRange(state) && state.loggedIn) {
      return loggedInWarning(state, 'Mirasim access token 为空');
    }
    throw new Error('Mirasim access token 为空');
  }
  if (isRegistrationRange(state) && state.inviteFilled && !state.inviterCountUpdated) {
    const inviter = loadRegistrationNewInviterState();
    if (!inviter) {
      throw new Error('Mirasim 邀请人账号未初始化，已邀请人数尚未更新');
    }
    incrementInviterCount(inviter);
    state.inviterCountUpdated = true;
    saveRegistrationNewRuntimeState(state);
  }

  if (shouldCreatePermanentAccessToken(task) && !String(state.permanentAccessToken ?? '').trim()) {
    const tokenResult = withNodeProtocolClient(undefined, (client) => {
      try {
        const token = mirasimCreatePermanentAccessToken(
          client,
          state.accessToken!,
          runtimeNow().unixMs,
        );
        state.permanentAccessToken = token;
        saveRegistrationNewRuntimeState(state);
        try {
          persistPermanentAccessToken(token);
        } catch (err) {
          state.permanentAccessToken = '';
          saveRegistrationNewRuntimeState(state);
          return optionalFailure(state, err);
        }
        return null;
      } catch (err) {
        return optionalFailure(state, err);
      }
    });
    if (tokenResult) {
      return tokenResult;
    }
  }

  if (state.executionRange === EXECUTION_RANGE_TOKEN) {
    appendLog('info', 'Mirasim 永久访问令牌已保存。');
    return successOutcome();
  }

  const fetchOwn = shouldFetchOwnInviteCode(task, state);
  if (fetchOwn) {
    try {
      const status = mirasimReadInviteStatus(state.accessToken!, proxyBinding);
      state.inviteCode = mirasimExtractOwnInviteCode(status);
      state.invitedCount = numField(status, 'friendsTotal');
      if (state.executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) {
        if (!state.inviteCode) {
          return failedOutcome('Mirasim 自身邀请码为空');
        }
        persistOwnInviteCode(state.inviteCode);
      } else {
        try {
          persistRegistrationNewDetails(state);
        } catch (err) {
          appendWarning(state, err instanceof Error ? err.message : String(err));
        }
      }
    } catch (err) {
      if (state.executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) {
        return failedOutcome(
          `获取 Mirasim 自身邀请码失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      appendWarning(
        state,
        `自身邀请码读取失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    saveRegistrationNewRuntimeState(state);
  }

  waitMirasimCredits();
  let creditsErr: unknown = null;
  try {
    const status = mirasimReadInviteStatus(state.accessToken!, proxyBinding);
    if (fetchOwn && !state.inviteCode) {
      state.inviteCode = mirasimExtractOwnInviteCode(status);
    }
    state.invitedCount = numField(status, 'friendsTotal');
    const credits = mirasimRewardCredits(status);
    let onboardCredits = credits.onboard;
    let byoCredits = credits.byo;
    state.balanceCredits = undefined;

    try {
      const activity = mirasimReadCreditsActivity(state.accessToken!, proxyBinding);
      if (activity) {
        if (activity.onboardLotCredits > onboardCredits) {
          onboardCredits = activity.onboardLotCredits;
        }
        if (activity.byoLotCredits > byoCredits) {
          byoCredits = activity.byoLotCredits;
        }
        if (activity.remaining !== null) {
          state.balanceCredits = activity.remaining;
        }
      }
    } catch (actErr) {
      appendLog(
        'warn',
        `查询 Mirasim 额度流水失败: ${actErr instanceof Error ? actErr.message : String(actErr)}`,
      );
    }

    state.onboardCredits = onboardCredits;
    state.byoCredits = byoCredits;
    const balanceSuffix =
      typeof state.balanceCredits === 'number' ? `，可用余额=${state.balanceCredits}` : '';
    state.creditsSummary = `新人礼额度：onboarding=${state.onboardCredits}，BYO=${state.byoCredits}${balanceSuffix}`;
    appendLog('info', `Mirasim ${state.creditsSummary}。`);
  } catch (err) {
    creditsErr = err;
    state.creditsSummary = '';
    appendWarning(state, `额度查询失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  saveRegistrationNewRuntimeState(state);
  if (!creditsErr && isRegistrationRange(state)) {
    try {
      persistRegistrationNewDetails(state);
    } catch (err) {
      return loggedInWarning(state, err instanceof Error ? err.message : String(err));
    }
  }
  appendLog('info', 'Mirasim 注册状态、邀请状态与协议凭据已保存到账号侧载数据。');
  return successOutcome();
}

export function registrationNewAuthorize(req: NodeRequest): NodeOutcome {
  const task = taskOf(req);
  if (executionRangeFromConfig(task.config as Record<string, unknown>) !== EXECUTION_RANGE_AUTHORIZATION) {
    return successOutcome();
  }
  const state = loadRegistrationNewRuntimeState();
  const binding = getStoredAccount();
  const platformCfg = taskPlatformConfig(task);
  if (!platformCfg.url) throw new Error('Mirasim 平台地址为空');
  try {
    platformAPIOrigin(platformCfg.url);
  } catch (err) {
    throw new Error(`Mirasim 平台地址无效: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!platformCfg.adminKey) throw new Error('Mirasim 平台管理员密钥为空');

  withNodeProtocolClient(undefined, (client) => {
    ensureSiteSession(client, state);
    const proxyBinding = getStoredProxy();
    const proxyURL = proxyBinding && proxyBinding.enabled ? proxyBindingURL(proxyBinding) : '';

    let start: Record<string, unknown>;
    try {
      start = startMirasimLogin(platformCfg, proxyURL, state.accountEmail ?? '');
    } catch (err) {
      throw new Error(`获取 Mirasim 授权地址失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    const flowId = strField(start, 'flowId', 'FlowID');
    const authorizeUrl = strField(start, 'authorizeUrl', 'AuthorizeURL');
    const {
      challenge,
      state: cbState,
      loopback,
      client: appClient,
    } = mirasimAppSigninParameters(authorizeUrl);
    state.gatewayFlowId = flowId;
    state.gatewayAuthorizeUrl = authorizeUrl;
    saveRegistrationNewRuntimeState(state);

    appendLog('info', '打开 Mirasim 应用授权页。');
    const page = client.navigate(authorizeUrl);
    if (page.statusCode >= 400) {
      throw new Error(`打开 Mirasim 应用授权页失败: HTTP ${page.statusCode}`);
    }
    const { code, requestId } = mirasimAppSigninCode(client, challenge, appClient);
    const cb = mirasimAppSigninCallback(loopback, code, cbState);

    let result: Record<string, unknown>;
    try {
      result = finishMirasimLogin(platformCfg, flowId, cb);
    } catch (err) {
      throw new Error(`授权平台完成 Mirasim 登录失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    const accountId = strField(result, 'accountId', 'AccountID').trim();
    if (!accountId) {
      throw new Error('授权平台未返回 Mirasim 账号ID');
    }
    const email = strField(result, 'email', 'Email').trim();
    if (email && email.toLowerCase() !== String(state.accountEmail ?? '').trim().toLowerCase()) {
      throw new Error(`授权平台返回的账号邮箱与当前账号不一致: ${email}`);
    }
    state.gatewayAccountId = accountId;
    saveRegistrationNewRuntimeState(state);

    try {
      setAccountPluginData(
        { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
        TASK_TYPE_MIRASIM,
        { [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: MIRASIM_AUTHORIZATION_AUTHORIZED },
      );
    } catch (err) {
      throw new Error(`保存 Mirasim 授权状态失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    appendLog('info', `Mirasim 纯协议授权完成: account=${accountId} request=${requestId}。`);
  });

  return successOutcome();
}

export function registrationNewResultMessage(state: RegistrationNewRuntimeState): string {
  const parts: string[] = [];
  const summary = String(state.creditsSummary ?? '').trim();
  if (summary) parts.push(summary);
  const warning = String(state.warningSummary ?? '').trim();
  if (warning) parts.push(`警告：${warning}`);
  return parts.join('；');
}

export function registrationNewComplete(req: NodeRequest): NodeOutcome {
  const task = taskOf(req);
  const { state, error: stateErr } = tryLoadRegistrationNewRuntimeState();
  const failed = Boolean(stateErr || state?.failed || taskHasFailureBeforeNode(req));
  let message = String(state?.failureMessage ?? '').trim();
  if (stateErr) message = stateErr;
  if (!message) {
    const nodeMessage = firstFailedNodeMessage(req);
    if (nodeMessage) message = nodeMessage;
  }

  const cleanupErrors: string[] = [];
  if (failed && isRegistrationRange(state ?? {}) && !state?.loggedIn) {
    const binding = tryGetStoredAccount();
    if (binding) {
      try {
        setAccountPluginData(
          { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
          TASK_TYPE_MIRASIM,
          { [ACCOUNT_FIELD_REGISTRATION_STATUS]: MIRASIM_REGISTRATION_FAILED },
        );
      } catch (err) {
        cleanupErrors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }

  try {
    am.controlNodes.finalizeProtocol({});
    const { key, mode } = getStoredWebSession();
    const snapshot = getStoredProtocolSnapshot();
    if (key && mode !== 'temporary' && snapshot && Object.keys(snapshot).length > 0) {
      am.webSession.saveWithRemovedSites({ key, snapshot, removedSites: [] });
    }
  } catch (err) {
    cleanupErrors.push(`保存 Mirasim 协议会话失败: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    releaseMirasimProxy(task);
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }
  try {
    releaseTaskAccounts(taskLeaseId(task));
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  clearRuntimeState();

  if (cleanupErrors.length > 0) {
    const joined = cleanupErrors.join('; ');
    return failedOutcome(failed && message ? `${message}: ${joined}` : joined);
  }
  if (failed && !(state?.executionRange === EXECUTION_RANGE_FULL && state?.loggedIn)) {
    return {
      status: 'complete',
      resultCode: 'failure',
      resultMessage: message || 'Mirasim 注册授权(协议)失败',
    };
  }
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: registrationNewResultMessage(state ?? {}),
  };
}
