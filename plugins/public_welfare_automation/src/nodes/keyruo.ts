import { outcomeComplete, type NodeOutcome } from '@am/sdk';
import {
  accountWebSessionKey,
  controlNodesFinalizeProtocol,
  controlNodesInitProtocol,
  httpRequest,
  NODE_RESULT,
  openProtocolClient,
  type ProtocolClientHandle,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeLog,
  runtimeNow,
  runtimeSetLastProxy,
  runtimeSetRunAccount,
  setAccountPluginData,
  webSessionPrepare,
  webSessionSave,
} from '@am/compat';
import {
  ACCOUNT_FIELD_PROXY_IDENTITY,
  ACCOUNT_FIELD_PROXY_SOURCE,
  ACCOUNT_SELECTION_GENERATE,
  KEYRUO_ACCOUNT_FIELD_CLAUDE_KEY,
  KEYRUO_ACCOUNT_FIELD_OPENAI_KEY,
  KEYRUO_ACCOUNT_FIELD_PASSWORD,
  KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS,
  KEYRUO_ACCOUNT_PLUGIN_ID,
  KEYRUO_PASSWORD_MIN_LENGTH,
  KEYRUO_REGISTRATION_FAILED,
  KEYRUO_REGISTRATION_PENDING,
  KEYRUO_REGISTRATION_REGISTERED,
  KEYRUO_SUB2API_ACCOUNT_NAME_PREFIX,
  KEYRUO_SUB2API_BASE_URL,
  KEYRUO_SUB2API_CONCURRENCY,
  KEYRUO_SUB2API_PRIORITY,
  KEYRUO_SUB2API_RATE_MULTIPLIER,
  MODULE_SETTING_KEYRUO_PASSWORD,
  MODULE_SETTING_KEYRUO_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_KEYRUO_SUB2API_ENABLED,
  MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID,
  MODULE_SETTING_KEYRUO_SUB2API_URL,
  MODULE_SETTING_KEYRUO_SUB2API_ADMIN_KEY,
  RUNTIME_STATE_KEYRUO_REGISTRATION,
} from '../contract.ts';
import { isPlainRecord, moduleString, normalizeBoolValue } from '../config.ts';
import {
  applyRunProxy,
  cleanupRuntimeResources,
  cryptoRandInt,
  type ExecuteNodeRequest,
  failedOutcome,
  firstFailedNodeMessage,
  type ProxyBinding,
  proxyBindingLabel,
  proxyUrlForBinding,
  reportRuntimeIssue,
  resolveProxyForTask,
  RuntimeResourceStore,
  taskHasFailureBeforeNode,
  taskLeaseId,
  taskModuleConfig,
  taskWebSessionPersistenceMode,
  taskWorkerId,
} from '../runtime.ts';

const KEYRUO_BASE_URL = 'https://keyruo.com';
const KEYRUO_REGISTER_PATH = '/api/v1/auth/register';
const KEYRUO_AVAILABLE_GROUPS_PATH = '/api/v1/groups/available';
const KEYRUO_KEYS_PATH = '/api/v1/keys';
const KEYRUO_PLATFORM_OPENAI = 'openai';
const KEYRUO_PLATFORM_CLAUDE = 'anthropic';
const KEYRUO_OPENAI_KEY_NAME = 'openai';
const KEYRUO_CLAUDE_KEY_NAME = 'claude';
const KEYRUO_HTTP_TIMEOUT_MS = 20_000;

const KEYRUO_PASSWORD_LEN = 16;
const KEYRUO_UPPER_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const KEYRUO_LOWER_CHARS = 'abcdefghijkmnopqrstuvwxyz';
const KEYRUO_DIGIT_CHARS = '23456789';
const KEYRUO_ALL_CHARS = KEYRUO_UPPER_CHARS + KEYRUO_LOWER_CHARS + KEYRUO_DIGIT_CHARS;
const KEYRUO_SHORT_ID_MIN = 8;
const KEYRUO_SHORT_ID_MAX = 10;
const KEYRUO_SHORT_ID_LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const KEYRUO_SHORT_ID_ALPHANUM = 'abcdefghijklmnopqrstuvwxyz0123456789';

export interface KeyruoGroup {
  id: number;
  name: string;
  description?: string;
  platform: string;
  status?: string;
}

export interface KeyruoRegistrationRuntimeState {
  accountEmail?: string;
  password?: string;
  accessToken?: string;
  registered?: boolean;
  persisted?: boolean;
  openaiKey?: string;
  claudeKey?: string;
  generatedAccount?: boolean;
  sub2APIEnabled?: boolean;
  sub2APIAccountName?: string;
  sub2APIProxyId?: number;
  sub2APIOpenAIAccountId?: number;
  sub2APIClaudeAccountId?: number;
}

export interface KeyruoAuthResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  user?: unknown;
}

export function generateKeyruoPassword(): string {
  const required = [KEYRUO_UPPER_CHARS, KEYRUO_LOWER_CHARS, KEYRUO_DIGIT_CHARS];
  const buf: string[] = [];
  for (const charset of required) {
    buf.push(charset[cryptoRandInt(charset.length)]);
  }
  while (buf.length < KEYRUO_PASSWORD_LEN) {
    buf.push(KEYRUO_ALL_CHARS[cryptoRandInt(KEYRUO_ALL_CHARS.length)]);
  }
  for (let i = buf.length - 1; i > 0; i--) {
    const swap = cryptoRandInt(i + 1);
    const tmp = buf[i];
    buf[i] = buf[swap];
    buf[swap] = tmp;
  }
  return buf.join('');
}

export function generateKeyruoShortID(): string {
  const len = KEYRUO_SHORT_ID_MIN + cryptoRandInt(KEYRUO_SHORT_ID_MAX - KEYRUO_SHORT_ID_MIN + 1);
  const buf = [KEYRUO_SHORT_ID_LETTERS[cryptoRandInt(KEYRUO_SHORT_ID_LETTERS.length)]];
  for (let i = 1; i < len; i++) {
    buf.push(KEYRUO_SHORT_ID_ALPHANUM[cryptoRandInt(KEYRUO_SHORT_ID_ALPHANUM.length)]);
  }
  return buf.join('');
}

export function keyruoConfiguredPassword(moduleCfg: Record<string, unknown>): string {
  const password = moduleString(moduleCfg, MODULE_SETTING_KEYRUO_PASSWORD);
  if (password === '') return '';
  if (Array.from(password).length < KEYRUO_PASSWORD_MIN_LENGTH) {
    throw new Error(`Keyruo注册密码长度至少为${KEYRUO_PASSWORD_MIN_LENGTH}个字符`);
  }
  return password;
}

export function keyruoRegistrationStatusFilters(
  moduleCfg: Record<string, unknown>,
): string[] | undefined {
  const raw = moduleCfg[MODULE_SETTING_KEYRUO_REGISTRATION_STATUS_FILTERS];
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    throw new Error('Keyruo注册状态筛选必须是字符串列表');
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw new Error('Keyruo注册状态筛选必须是字符串列表');
    }
    const v = item.trim().toLowerCase();
    if (
      v !== KEYRUO_REGISTRATION_PENDING &&
      v !== KEYRUO_REGISTRATION_REGISTERED &&
      v !== KEYRUO_REGISTRATION_FAILED
    ) {
      throw new Error(`不支持的Keyruo注册状态筛选: ${v}`);
    }
    out.push(v);
  }
  return out;
}

export function keyruoSub2APIConfigForTask(
  req: ExecuteNodeRequest,
  generatedMode: boolean,
): { enabled: boolean; url: string; adminKey: string; proxyId?: number } {
  const mod = taskModuleConfig(req);
  const enabled = generatedMode || normalizeBoolValue(mod[MODULE_SETTING_KEYRUO_SUB2API_ENABLED]);
  if (!enabled) return { enabled: false, url: '', adminKey: '' };
  const cfgObj = req.task?.config as Record<string, unknown> | undefined;
  const moduleConfig = isPlainRecord(cfgObj?.module) ? cfgObj!.module : {};
  const rawURL = String(moduleConfig[MODULE_SETTING_KEYRUO_SUB2API_URL] ?? '').trim().replace(/\/+$/, '');
  const adminKey = String(moduleConfig[MODULE_SETTING_KEYRUO_SUB2API_ADMIN_KEY] ?? '').trim();
  const rawProxyID = moduleString(mod, MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID);
  let proxyId: number | undefined;
  if (rawProxyID !== '') {
    if (!/^\d+$/.test(rawProxyID) || Number.parseInt(rawProxyID, 10) <= 0) {
      throw new Error(`Sub2API 代理池 ID 无效: ${rawProxyID}`);
    }
    proxyId = Number.parseInt(rawProxyID, 10);
  }
  if (rawURL === '') {
    throw new Error(
      generatedMode
        ? '随机生成模式必须填写 Sub2API 平台地址'
        : '已启用添加到Sub2API，请填写 Sub2API 平台地址',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(rawURL);
  } catch (err) {
    throw new Error(
      `Sub2API 平台地址无效: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.host) {
    throw new Error(`Sub2API 平台地址无效: ${rawURL}`);
  }
  if (adminKey === '') {
    throw new Error(
      generatedMode
        ? '随机生成模式必须填写 Sub2API 管理员密钥'
        : '已启用添加到Sub2API，请填写 Sub2API 管理员密钥',
    );
  }
  return { enabled: true, url: rawURL, adminKey, proxyId };
}

function loadState(resources: RuntimeResourceStore): KeyruoRegistrationRuntimeState {
  const { value, exists } = resources.stateValue(RUNTIME_STATE_KEYRUO_REGISTRATION);
  if (!exists || value.trim() === '') {
    throw new Error('Keyruo注册运行状态不存在');
  }
  return JSON.parse(value) as KeyruoRegistrationRuntimeState;
}

function saveState(resources: RuntimeResourceStore, state: KeyruoRegistrationRuntimeState): void {
  resources.setStateValue(RUNTIME_STATE_KEYRUO_REGISTRATION, JSON.stringify(state));
}

function keyruoBodySnippet(text: string): string {
  const collapsed = text.trim().split(/\s+/).filter(Boolean).join(' ');
  const chars = Array.from(collapsed);
  return chars.length <= 240 ? collapsed : `${chars.slice(0, 240).join('')}...`;
}

function keyruoProtocolRequest<T>(
  client: ProtocolClientHandle,
  method: string,
  path: string,
  accessToken: string,
  refererPath: string,
  bodyObj?: unknown,
): T {
  const rawURL = `${KEYRUO_BASE_URL}${path}`;
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    Origin: KEYRUO_BASE_URL,
  };
  if (refererPath.trim() !== '') {
    headers.Referer = `${KEYRUO_BASE_URL}${refererPath.trim()}`;
  }
  if (accessToken.trim() !== '') {
    headers.Authorization = `Bearer ${accessToken.trim()}`;
  }
  const resp = client.request({
    kind: 'api',
    method,
    url: rawURL,
    headers,
    json: bodyObj,
    timeoutMs: KEYRUO_HTTP_TIMEOUT_MS,
  });
  let env: {
    code?: number;
    message?: string;
    reason?: string;
    detail?: string;
    data?: T;
  };
  const bodyText = resp.text();
  try {
    env = JSON.parse(bodyText) as typeof env;
  } catch (err) {
    if (resp.status < 200 || resp.status >= 300) {
      const snippet = keyruoBodySnippet(bodyText);
      throw new Error(
        snippet ? `Keyruo请求返回 HTTP ${resp.status}: ${snippet}` : `Keyruo请求返回 HTTP ${resp.status}`,
      );
    }
    throw new Error(
      `Keyruo响应格式无效: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const envErrMsg = () => {
    const msg = String(env.message ?? '').trim() || String(env.detail ?? '').trim();
    const reason = String(env.reason ?? '').trim();
    if (msg && reason && !msg.includes(reason)) return `${msg} (${reason})`;
    if (msg) return msg;
    if (reason) return reason;
    if (env.code) return `code=${env.code}`;
    return `HTTP ${resp.status}`;
  };
  if (env.code !== 0) {
    throw new Error(`Keyruo业务请求失败: ${envErrMsg()}`);
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`Keyruo请求返回 HTTP ${resp.status}: ${envErrMsg()}`);
  }
  if (env.data === undefined || env.data === null) {
    throw new Error('Keyruo响应缺少 data');
  }
  return env.data;
}

export function keyruoMatchTargetGroups(groups: KeyruoGroup[]): {
  openai: KeyruoGroup;
  claude: KeyruoGroup;
} {
  const openAIGroups: KeyruoGroup[] = [];
  const claudeGroups: KeyruoGroup[] = [];
  for (const g of groups) {
    if (g.id <= 0) continue;
    const p = String(g.platform ?? '').trim().toLowerCase();
    if (p === KEYRUO_PLATFORM_OPENAI) openAIGroups.push(g);
    else if (p === KEYRUO_PLATFORM_CLAUDE) claudeGroups.push(g);
  }
  const fmt = (list: KeyruoGroup[]) =>
    list.length === 0
      ? '无'
      : list.map((g) => `${g.name.trim()}(id=${g.id},platform=${g.platform.trim()})`).join(', ');
  const requireUnique = (label: string, platform: string, matched: KeyruoGroup[]) => {
    if (matched.length === 1) return matched[0];
    if (matched.length === 0) {
      throw new Error(`Keyruo未找到平台为 ${platform} 的 ${label} 分组，可用分组:${fmt(groups)}`);
    }
    throw new Error(
      `Keyruo存在多个平台为 ${platform} 的 ${label} 分组，无法自动唯一匹配:${fmt(matched)}`,
    );
  };
  return {
    openai: requireUnique('OpenAI', KEYRUO_PLATFORM_OPENAI, openAIGroups),
    claude: requireUnique('Claude', KEYRUO_PLATFORM_CLAUDE, claudeGroups),
  };
}

const KEYRUO_TEMP_SNAPSHOT_STATE_KEY = 'public_welfare_automation.keyruo.temp_snapshot';

function loadKeyruoTempSnapshot(resources: RuntimeResourceStore): Record<string, unknown> | undefined {
  const { value, exists } = resources.stateValue(KEYRUO_TEMP_SNAPSHOT_STATE_KEY);
  if (!exists || value.trim() === '') return undefined;
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore invalid cached snapshot
  }
  return undefined;
}

function openKeyruoProtocol(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): ProtocolClientHandle {
  const proxyBinding = resources.data.proxy;
  const mode = resources.data.protocolPersistenceMode || taskWebSessionPersistenceMode(req, 'account');
  let snapshot: Record<string, unknown> | undefined;
  if (mode !== 'temporary' && resources.data.account?.account?.id) {
    const key =
      resources.data.protocolSessionId ||
      accountWebSessionKey(resources.data.account.account.pool, resources.data.account.account.id);
    if (key) {
      const prep = webSessionPrepare(key);
      const prepared =
        prep && typeof prep === 'object' && prep.snapshot && typeof prep.snapshot === 'object'
          ? prep.snapshot
          : prep;
      if (prepared && typeof prepared === 'object') {
        snapshot = prepared as Record<string, unknown>;
      }
    }
  } else {
    snapshot = loadKeyruoTempSnapshot(resources);
    if (!snapshot) {
      const initRes = controlNodesInitProtocol({
        taskId: taskWorkerId(req),
        moduleId: req.task?.moduleId,
        persistenceMode: 'temporary',
        proxy: proxyBinding,
      });
      try {
        if (initRes?.snapshot && typeof initRes.snapshot === 'object') {
          snapshot = initRes.snapshot as Record<string, unknown>;
          resources.setStateValue(KEYRUO_TEMP_SNAPSHOT_STATE_KEY, JSON.stringify(snapshot));
        }
      } finally {
        try {
          controlNodesFinalizeProtocol();
        } catch {
          // best-effort cleanup of temporary host protocol handle
        }
      }
    }
  }
  return openProtocolClient({
    proxy: proxyBinding?.enabled ? (proxyBinding as unknown as Record<string, unknown>) : undefined,
    ...(snapshot ? { snapshot } : {}),
  });
}

function persistKeyruoWebSession(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
  client: ProtocolClientHandle,
): void {
  const mode = resources.data.protocolPersistenceMode || taskWebSessionPersistenceMode(req, 'account');
  if (mode === 'temporary' || !resources.data.account?.account?.id) {
    resources.setStateValue(KEYRUO_TEMP_SNAPSHOT_STATE_KEY, JSON.stringify(client.snapshot()));
    return;
  }
  const acc = resources.data.account.account;
  const key = resources.data.protocolSessionId || accountWebSessionKey(acc.pool, acc.id);
  if (key) {
    webSessionSave(key, client.snapshot());
  }
}

export function batchCreateSub2APIKeyAccounts(
  apiUrl: string,
  adminKey: string,
  accounts: Array<{
    name: string;
    platform: string;
    baseUrl: string;
    apiKey: string;
    proxyId?: number;
    concurrency: number;
    priority: number;
    rateMultiplier: number;
  }>,
  proxyBinding?: ProxyBinding,
): Array<{ id: number; name: string; platform: string; success: boolean; error?: string }> {
  const endpoint = `${apiUrl.replace(/\/+$/, '')}/api/v1/admin/accounts/batch`;
  const payload = {
    accounts: accounts.map((a) => ({
      name: a.name,
      platform: a.platform,
      type: 'apikey',
      credentials: {
        base_url: a.baseUrl,
        api_key: a.apiKey,
      },
      ...(a.proxyId !== undefined && a.proxyId > 0 ? { proxy_id: a.proxyId } : {}),
      concurrency: a.concurrency,
      priority: a.priority,
      rate_multiplier: a.rateMultiplier,
    })),
  };
  const resp = httpRequest({
    method: 'POST',
    url: endpoint,
    headers: {
      'x-api-key': adminKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    json: payload,
    proxy: proxyUrlForBinding(proxyBinding),
    timeoutMs: 30_000,
  });
  const parsed = JSON.parse(resp.text() || '{}') as {
    code?: number;
    message?: string;
    data?: {
      success?: number;
      failed?: number;
      results?: Array<{ id?: number; name?: string; success?: boolean; error?: string }>;
    };
  };
  if (resp.status < 200 || resp.status >= 300 || (parsed.code !== undefined && parsed.code !== 0)) {
    throw new Error(parsed.message || `Sub2API 批量创建请求失败 (HTTP ${resp.status})`);
  }
  const results = parsed.data?.results ?? [];
  const out = results.map((r, idx) => ({
    id: Number(r.id ?? 0),
    name: String(r.name ?? accounts[idx]?.name ?? ''),
    platform: accounts[idx]?.platform ?? '',
    success: Boolean(r.success),
    error: r.error,
  }));
  const failures = out.filter((r) => !r.success || r.id <= 0);
  if (failures.length > 0) {
    throw new Error(
      failures.map((f) => `${f.platform}: ${f.error || 'missing account id'}`).join('; '),
    );
  }
  return out;
}

export function bulkSetSub2APIAccountsSchedulable(
  apiUrl: string,
  adminKey: string,
  accountIds: number[],
  schedulable: boolean,
  proxyBinding?: ProxyBinding,
): void {
  const endpoint = `${apiUrl.replace(/\/+$/, '')}/api/v1/admin/accounts/bulk-update`;
  const resp = httpRequest({
    method: 'POST',
    url: endpoint,
    headers: {
      'x-api-key': adminKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    json: {
      account_ids: accountIds,
      schedulable,
    },
    proxy: proxyUrlForBinding(proxyBinding),
    timeoutMs: 30_000,
  });
  const parsed = JSON.parse(resp.text() || '{}') as {
    code?: number;
    message?: string;
    data?: {
      failed?: number;
      failed_ids?: number[];
      results?: Array<{ account_id?: number; success?: boolean; error?: string }>;
    };
  };
  if (resp.status < 200 || resp.status >= 300 || (parsed.code !== undefined && parsed.code !== 0)) {
    throw new Error(parsed.message || `Sub2API 批量更新调度状态失败 (HTTP ${resp.status})`);
  }
  if ((parsed.data?.failed ?? 0) > 0) {
    throw new Error(`部分 Sub2API 账号更新调度失败: ${(parsed.data?.failed_ids ?? []).join(',')}`);
  }
}

export function keyruoInitialize(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  resources.clear();
  try {
    const mod = taskModuleConfig(req);
    const configuredPassword = keyruoConfiguredPassword(mod);
    const acctCfg = (req.task?.config?.account ?? {}) as Record<string, unknown>;
    const generatedMode =
      String(acctCfg.accountSelectionMode ?? '').trim().toLowerCase() === ACCOUNT_SELECTION_GENERATE;
    const sub2APICfg = keyruoSub2APIConfigForTask(req, generatedMode);

    let accountEmail = '';
    let sub2APIAccount = '';
    let persistenceMode = taskWebSessionPersistenceMode(req, 'account');
    let lastProxySource = '';
    let lastProxyIdentity = '';

    if (generatedMode) {
      const shortID = generateKeyruoShortID();
      accountEmail = `${shortID}@gmail.com`;
      sub2APIAccount = `${KEYRUO_SUB2API_ACCOUNT_NAME_PREFIX}${shortID}`;
      persistenceMode = 'temporary';
    } else {
      const poolReq: Record<string, unknown> = {
        taskType: req.task?.moduleId,
        taskId: taskWorkerId(req),
        leaseScope: taskLeaseId(req),
        pool: String(acctCfg.source ?? '').trim().toLowerCase(),
        accountSelectionMode: String(acctCfg.accountSelectionMode ?? '').trim(),
        accountStatusFilters: Array.isArray(acctCfg.statusFilters) ? acctCfg.statusFilters : [],
        accountGroupFilters: Array.isArray(acctCfg.groupFilters) ? acctCfg.groupFilters : [],
      };
      if (req.batchAccount?.email) {
        poolReq.manualAccountEmail = String(req.batchAccount.email).trim();
      }
      if (
        String(acctCfg.source ?? '').trim().toLowerCase() !== 'manual' &&
        !generatedMode
      ) {
        const statuses = keyruoRegistrationStatusFilters(mod);
        if (statuses && statuses.length > 0) {
          poolReq.filterMode = 'include';
          poolReq.pluginDataFilters = [
            {
              pluginId: KEYRUO_ACCOUNT_PLUGIN_ID,
              key: KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS,
              operator: 'equal',
              values: statuses,
            },
          ];
        }
      }
      let binding;
      try {
        binding = resolveAccountPool(poolReq);
      } catch (err) {
        reportRuntimeIssue(err);
        throw err;
      }
      resources.data.account = binding;
      runtimeSetRunAccount(
        { pool: binding.account.pool, id: binding.account.id },
        binding.account.email,
      );
      accountEmail = String(binding.account.email ?? '').trim();
      const keyruoData = binding.account.pluginData?.[KEYRUO_ACCOUNT_PLUGIN_ID];
      if (keyruoData) {
        lastProxySource = String(keyruoData[ACCOUNT_FIELD_PROXY_SOURCE] ?? '').trim();
        lastProxyIdentity = String(keyruoData[ACCOUNT_FIELD_PROXY_IDENTITY] ?? '').trim();
      }
      if (sub2APICfg.enabled) {
        const shortID = generateKeyruoShortID();
        sub2APIAccount = `${KEYRUO_SUB2API_ACCOUNT_NAME_PREFIX}${shortID}`;
      }
    }

    resources.data.protocolPersistenceMode = persistenceMode;

    // Resolve proxy, passing account last proxy info if present
    let proxyBinding: ProxyBinding = { enabled: false };
    const proxyCfg = (req.task?.config as Record<string, unknown> | undefined)?.proxy as
      | Record<string, unknown>
      | undefined;
    const proxySrc = String(proxyCfg?.source ?? '').trim().toLowerCase();
    if (proxySrc !== '' && proxySrc !== 'none') {
      try {
        proxyBinding = resolveProxyForTask(req, {
          source: lastProxySource,
          identity: lastProxyIdentity,
        });
      } catch (err) {
        reportRuntimeIssue(err);
        throw err;
      }
    }
    if (proxyBinding.enabled) {
      applyRunProxy(resources, proxyBinding);
      for (const msg of proxyBinding.messages ?? []) {
        if (String(msg ?? '').trim() !== '') runtimeLog('info', String(msg).trim());
      }
      runtimeLog('info', `代理已准备:${proxyBindingLabel(proxyBinding)}。`);
    } else {
      runtimeLog('info', '代理未启用，跳过代理准备。');
    }

    const password = configuredPassword || generateKeyruoPassword();
    saveState(resources, {
      accountEmail,
      password,
      generatedAccount: generatedMode,
      sub2APIEnabled: sub2APICfg.enabled,
      sub2APIAccountName: sub2APIAccount,
      sub2APIProxyId: sub2APICfg.proxyId,
    });
    resources.flush();
    if (generatedMode) {
      runtimeLog('info', `Keyruo随机临时Gmail已准备:${accountEmail}（不保存本地数据）。`);
    } else {
      runtimeLog('info', `Keyruo注册账号已准备:${accountEmail}。`);
    }
    return outcomeComplete();
  } catch (err) {
    resources.flush();
    return failedOutcome(err);
  }
}

export function keyruoRegisterAccount(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  let client: ProtocolClientHandle | null = null;
  try {
    const state = loadState(resources);
    if (!state.accountEmail?.trim() || !state.password?.trim()) {
      throw new Error('Keyruo注册账号或密码未初始化');
    }
    client = openKeyruoProtocol(req, resources);
    const auth = keyruoProtocolRequest<KeyruoAuthResponse>(
      client,
      'POST',
      KEYRUO_REGISTER_PATH,
      '',
      '/register',
      {
        email: state.accountEmail.trim(),
        password: state.password,
      },
    );
    if (!String(auth.access_token ?? '').trim()) {
      throw new Error('Keyruo注册响应缺少 access_token');
    }
    if (!state.generatedAccount) {
      const snap = (client.snapshot<Record<string, unknown>>() ?? {}) as Record<string, unknown>;
      const ls = ((snap.localStorage as Record<string, Record<string, string>> | undefined) ?? {});
      const origin = KEYRUO_BASE_URL;
      const entries: Record<string, string> = { ...(ls[origin] ?? {}) };
      entries.auth_token = auth.access_token.trim();
      if (auth.refresh_token?.trim()) entries.refresh_token = auth.refresh_token.trim();
      else delete entries.refresh_token;
      if (auth.expires_in && auth.expires_in > 0) {
        entries.token_expires_at = String(runtimeNow().unixMs + auth.expires_in * 1000);
      } else {
        delete entries.token_expires_at;
      }
      if (auth.user !== undefined && auth.user !== null) {
        entries.auth_user = JSON.stringify(auth.user);
      } else {
        delete entries.auth_user;
      }
      ls[origin] = entries;
      client.replaceWebSession({ ...snap, localStorage: ls, currentUrl: `${origin}/keys` });
      persistKeyruoWebSession(req, resources, client);
    }
    state.accessToken = auth.access_token.trim();
    state.registered = true;
    saveState(resources, state);
    resources.flush();
    runtimeLog('info', 'Keyruo账号注册成功。');
    return outcomeComplete();
  } catch (err) {
    resources.flush();
    return failedOutcome(
      err instanceof Error && !err.message.startsWith('Keyruo')
        ? `注册Keyruo账号失败: ${err.message}`
        : err,
    );
  } finally {
    if (client) {
      try {
        client.close();
      } catch {
        // ignore
      }
    }
  }
}

export function keyruoCreateAPIKeys(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  let client: ProtocolClientHandle | null = null;
  try {
    const state = loadState(resources);
    if (!state.registered || !state.accessToken?.trim()) {
      throw new Error('Keyruo账号尚未完成注册登录');
    }
    client = openKeyruoProtocol(req, resources);
    const groups = keyruoProtocolRequest<KeyruoGroup[]>(
      client,
      'GET',
      KEYRUO_AVAILABLE_GROUPS_PATH,
      state.accessToken,
      '/keys',
    );
    const targets = keyruoMatchTargetGroups(groups);

    const createKey = (name: string, groupId: number) => {
      if (groupId <= 0) throw new Error(`Keyruo分组ID无效: ${groupId}`);
      const created = keyruoProtocolRequest<{ key?: string }>(
        client!,
        'POST',
        KEYRUO_KEYS_PATH,
        state.accessToken!,
        '/keys',
        { name: name.trim(), group_id: groupId },
      );
      const key = String(created.key ?? '').trim();
      if (key === '' || key.includes('*')) {
        throw new Error(`Keyruo创建API Key(${name.trim()})未返回完整密钥`);
      }
      return key;
    };

    const openAIKey = createKey(KEYRUO_OPENAI_KEY_NAME, targets.openai.id);
    state.openaiKey = openAIKey;
    saveState(resources, state);
    resources.flush();
    runtimeLog(
      'info',
      `Keyruo OpenAI API Key已创建（分组:${targets.openai.name.trim()},id=${targets.openai.id}）。`,
    );

    const claudeKey = createKey(KEYRUO_CLAUDE_KEY_NAME, targets.claude.id);
    state.claudeKey = claudeKey;
    saveState(resources, state);
    resources.flush();
    runtimeLog(
      'info',
      `Keyruo Claude API Key已创建（分组:${targets.claude.name.trim()},id=${targets.claude.id}）。`,
    );

    return outcomeComplete();
  } catch (err) {
    resources.flush();
    return failedOutcome(err);
  } finally {
    if (client) {
      try {
        client.close();
      } catch {
        // ignore
      }
    }
  }
}

export function keyruoPersistRegistration(): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  try {
    const state = loadState(resources);
    if (state.generatedAccount) {
      runtimeLog('info', '随机生成模式跳过本地账号数据保存。');
      return outcomeComplete();
    }
    if (
      !state.registered ||
      !state.password?.trim() ||
      !state.openaiKey?.trim() ||
      !state.claudeKey?.trim()
    ) {
      throw new Error('Keyruo注册结果不完整，无法保存账号数据');
    }
    const account = resources.data.account?.account;
    if (!account) {
      throw new Error('Keyruo注册账号未初始化');
    }
    const values: Record<string, string> = {
      [KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS]: KEYRUO_REGISTRATION_REGISTERED,
      [KEYRUO_ACCOUNT_FIELD_PASSWORD]: state.password,
      [KEYRUO_ACCOUNT_FIELD_OPENAI_KEY]: state.openaiKey,
      [KEYRUO_ACCOUNT_FIELD_CLAUDE_KEY]: state.claudeKey,
    };
    const proxyBinding = resources.data.proxy;
    if (proxyBinding?.enabled) {
      if (proxyBinding.source) values[ACCOUNT_FIELD_PROXY_SOURCE] = proxyBinding.source;
      if (proxyBinding.key) values[ACCOUNT_FIELD_PROXY_IDENTITY] = proxyBinding.key;
    }
    setAccountPluginData({ pool: account.pool, id: account.id }, KEYRUO_ACCOUNT_PLUGIN_ID, values);
    state.persisted = true;
    saveState(resources, state);
    resources.flush();
    runtimeLog('info', 'Keyruo账号数据已保存。');
    return outcomeComplete();
  } catch (err) {
    resources.flush();
    return failedOutcome(err);
  }
}

export function keyruoPushSub2API(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  try {
    const state = loadState(resources);
    if (!state.sub2APIEnabled) {
      runtimeLog('info', '未配置 Sub2API，跳过账号推送。');
      return outcomeComplete();
    }
    if (!state.registered || !state.openaiKey?.trim() || !state.claudeKey?.trim()) {
      throw new Error('Keyruo API Key 未就绪，无法推送到 Sub2API');
    }
    if (!state.sub2APIAccountName?.trim()) {
      throw new Error('Sub2API 账号名称未初始化');
    }
    const cfg = keyruoSub2APIConfigForTask(req, Boolean(state.generatedAccount));
    if (!cfg.enabled) {
      runtimeLog('info', '未配置 Sub2API，跳过账号推送。');
      return outcomeComplete();
    }

    const proxyBinding = resources.data.proxy;
    let created: Array<{ id: number; name: string; platform: string }> = [];
    try {
      created = batchCreateSub2APIKeyAccounts(
        cfg.url,
        cfg.adminKey,
        [
          {
            name: state.sub2APIAccountName,
            platform: KEYRUO_PLATFORM_OPENAI,
            baseUrl: KEYRUO_SUB2API_BASE_URL,
            apiKey: state.openaiKey,
            proxyId: cfg.proxyId,
            concurrency: KEYRUO_SUB2API_CONCURRENCY,
            priority: KEYRUO_SUB2API_PRIORITY,
            rateMultiplier: KEYRUO_SUB2API_RATE_MULTIPLIER,
          },
          {
            name: state.sub2APIAccountName,
            platform: KEYRUO_PLATFORM_CLAUDE,
            baseUrl: KEYRUO_SUB2API_BASE_URL,
            apiKey: state.claudeKey,
            proxyId: cfg.proxyId,
            concurrency: KEYRUO_SUB2API_CONCURRENCY,
            priority: KEYRUO_SUB2API_PRIORITY,
            rateMultiplier: KEYRUO_SUB2API_RATE_MULTIPLIER,
          },
        ],
        proxyBinding,
      );
    } catch (createErr) {
      throw new Error(
        `批量添加Sub2API账号失败: ${createErr instanceof Error ? createErr.message : String(createErr)}`,
      );
    }
    const createdIDs: number[] = [];
    for (const item of created) {
      if (item.id <= 0) continue;
      createdIDs.push(item.id);
      if (item.platform === KEYRUO_PLATFORM_OPENAI) state.sub2APIOpenAIAccountId = item.id;
      else if (item.platform === KEYRUO_PLATFORM_CLAUDE) state.sub2APIClaudeAccountId = item.id;
    }
    if (createdIDs.length > 0) {
      saveState(resources, state);
      resources.flush();
    }
    if (createdIDs.length !== 2) {
      if (createdIDs.length > 0) {
        try {
          bulkSetSub2APIAccountsSchedulable(cfg.url, cfg.adminKey, createdIDs, false, proxyBinding);
        } catch {
          // ignore
        }
      }
      throw new Error(`批量添加Sub2API账号返回数量异常: ${createdIDs.length}`);
    }
    try {
      bulkSetSub2APIAccountsSchedulable(cfg.url, cfg.adminKey, createdIDs, false, proxyBinding);
    } catch (stopErr) {
      throw new Error(
        `停止Sub2API账号调度失败(ids=${createdIDs.join(',')}): ${stopErr instanceof Error ? stopErr.message : String(stopErr)}`,
      );
    }
    runtimeLog(
      'info',
      `已批量添加Sub2API OpenAI/Claude账号（名称:${state.sub2APIAccountName},ids=${createdIDs.join(',')},优先级:${KEYRUO_SUB2API_PRIORITY}）并停止调度。`,
    );
    return outcomeComplete();
  } catch (err) {
    resources.flush();
    return failedOutcome(err);
  }
}

export function keyruoComplete(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  const failed = taskHasFailureBeforeNode(req, req.nodeId);
  const stopping = String(req.task?.status ?? '').toLowerCase() === 'stopping';
  const successful = !failed && !stopping;
  const message = firstFailedNodeMessage(req, req.nodeId);

  let state: KeyruoRegistrationRuntimeState | null = null;
  try {
    state = loadState(resources);
  } catch {
    state = null;
  }
  const acctCfg = (req.task?.config?.account ?? {}) as Record<string, unknown>;
  const generatedMode =
    String(acctCfg.accountSelectionMode ?? '').trim().toLowerCase() === ACCOUNT_SELECTION_GENERATE ||
    Boolean(state?.generatedAccount);

  const cleanupErrs: string[] = [];
  if (!generatedMode && resources.data.account?.account?.id && (failed || stopping)) {
    const account = resources.data.account.account;
    const values: Record<string, string> = {};
    if (resources.data.proxy?.enabled) {
      if (resources.data.proxy.source) values[ACCOUNT_FIELD_PROXY_SOURCE] = resources.data.proxy.source;
      if (resources.data.proxy.key) values[ACCOUNT_FIELD_PROXY_IDENTITY] = resources.data.proxy.key;
    }
    if (failed && !stopping && (!state || !state.persisted)) {
      values[KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS] = KEYRUO_REGISTRATION_FAILED;
    }
    if (state?.registered) {
      if (state.password?.trim()) values[KEYRUO_ACCOUNT_FIELD_PASSWORD] = state.password;
      if (state.openaiKey?.trim()) values[KEYRUO_ACCOUNT_FIELD_OPENAI_KEY] = state.openaiKey;
      if (state.claudeKey?.trim()) values[KEYRUO_ACCOUNT_FIELD_CLAUDE_KEY] = state.claudeKey;
    }
    if (Object.keys(values).length > 0) {
      try {
        setAccountPluginData(
          { pool: account.pool, id: account.id },
          KEYRUO_ACCOUNT_PLUGIN_ID,
          values,
        );
      } catch (err) {
        cleanupErrs.push(`保存Keyruo运行结果失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  cleanupErrs.push(...cleanupRuntimeResources(req, resources, !successful));

  if (!generatedMode) {
    try {
      releaseTaskAccounts(taskLeaseId(req));
    } catch (err) {
      cleanupErrs.push(err instanceof Error ? err.message : String(err));
    }
  }
  resources.clear();
  resources.flush();

  if (cleanupErrs.length > 0) {
    return failedOutcome(failed && message ? `${message}; ${cleanupErrs.join('; ')}` : cleanupErrs.join('; '));
  }
  if (failed) {
    return outcomeComplete(undefined, { resultCode: NODE_RESULT.FAILURE, resultMessage: message });
  }
  return outcomeComplete(undefined, { resultCode: NODE_RESULT.SUCCESS });
}
