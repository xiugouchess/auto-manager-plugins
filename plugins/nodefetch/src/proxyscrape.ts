import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserOpenURL,
  browserSolveTurnstile,
  buildAccountPoolRequest as buildCommonAccountPoolRequest,
  controlNodesInitBrowser,
  httpRequest,
  mailGetMessage,
  mailListMessages,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyReportResult,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeNow,
  runtimeSetLastProxy,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  runtimeSleep,
  setAccountPluginData,
} from '@am/compat';
import {
  ACCOUNT_FIELD_PROXYSCRAPE_NODE_FETCH_STATUS,
  ACCOUNT_FIELD_PROXYSCRAPE_PASSWORD,
  ACCOUNT_FIELD_PROXYSCRAPE_REGISTRATION_STATUS,
  DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
  MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_STATUS_FILTER_MODE,
  PROXYSCRAPE_NODE_FETCH_FETCHED,
  PROXYSCRAPE_NODE_FETCH_PENDING,
  PROXYSCRAPE_REGISTRATION_PENDING,
  PROXYSCRAPE_REGISTRATION_PENDING_VERIFICATION,
  PROXYSCRAPE_REGISTRATION_REGISTERED,
  RUNTIME_STATE_PROXYSCRAPE_REGISTRATION,
  TASK_TYPE_NODE_FETCH,
} from './contract.ts';
import {
  STATE_ACCOUNT_BINDING,
  STATE_BROWSER_NODE,
  STATE_PROXY_BINDING,
  accountDisplayName,
  accountPluginProxyValues,
  appendLog,
  appendProgressLog,
  asTaskObj,
  clearStateKey,
  failedOutcome,
  getStateJSON,
  getStoredAccountBinding,
  getStoredBrowserNode,
  getStoredProxyBinding,
  parentTaskID,
  proxyBindingLabel,
  proxyBindingURL,
  releaseStoredBrowserNode,
  reportIssueSafe,
  resolveTaskProxyBinding,
  setStateJSON,
  setStoredAccountBinding,
  setStoredBrowserNode,
  setStoredProxyBinding,
  successOutcome,
  taskExecutionID,
  taskLeaseID,
  taskWorkerID,
} from './runtime.ts';
import {
  createResinLocalSubscription,
  resinPlatformConfigForTask,
  resinSubscriptionContent,
} from './resin.ts';

export const PROXYSCRAPE_BASE_URL = 'https://dashboard.proxyscrape.com';
export const PROXYSCRAPE_SIGNUP_PAGE_URL = `${PROXYSCRAPE_BASE_URL}/v2/sign-up`;
export const PROXYSCRAPE_SITE_KEY = '0x4AAAAAAAFWUVCKyusT9T8r';
export const PROXYSCRAPE_USER_AGENT = 'AutoManager';

const VERIFICATION_CODE_PATTERN = /verification\s+code:\s*([A-Za-z0-9]{6,})/i;
const HTML_TAG_PATTERN = /<[^>]+>/g;

export interface ProxyScrapeRuntimeState {
  accountEmail?: string;
  password?: string;
  accessToken?: string;
  accountId?: string;
  verificationRequestedAtUnixMilli?: number;
  proxyCount?: number;
  proxies?: string[];
  resinSubscriptionId?: string;
  resinSubscriptionNodeCount?: number;
  failed?: boolean;
  failureMessage?: string;
}

function loadPSRuntimeState(): ProxyScrapeRuntimeState {
  const state = getStateJSON<ProxyScrapeRuntimeState>(RUNTIME_STATE_PROXYSCRAPE_REGISTRATION);
  if (!state) {
    throw new Error('获取节点运行状态不存在');
  }
  return state;
}

function savePSRuntimeState(state: ProxyScrapeRuntimeState): void {
  setStateJSON(RUNTIME_STATE_PROXYSCRAPE_REGISTRATION, state);
}

function recordPSFailure(err: unknown): Error {
  const failure = err instanceof Error ? err : new Error(String(err ?? '获取节点执行失败'));
  let state: ProxyScrapeRuntimeState;
  try {
    state = loadPSRuntimeState();
  } catch {
    state = {};
  }
  state.failed = true;
  state.failureMessage = failure.message;
  savePSRuntimeState(state);
  return failure;
}

function wrapPS(fn: (req: NodeRequest) => NodeOutcome): (req: NodeRequest) => NodeOutcome {
  return (req: NodeRequest) => {
    try {
      const outcome = fn(req);
      if (
        outcome.status === 'failed' ||
        outcome.signal === 'failed' ||
        outcome.resultCode === 'failure'
      ) {
        const msg = outcome.resultMessage?.trim() || '获取节点执行失败';
        return failedOutcome(recordPSFailure(new Error(msg)));
      }
      return outcome;
    } catch (err) {
      return failedOutcome(recordPSFailure(err));
    }
  };
}

export function proxyScrapePasswordForAccount(account: {
  pool?: string;
  id?: string;
  email?: string;
}): string {
  const identity = [
    String(account.pool ?? '').trim().toLowerCase(),
    String(account.id ?? '').trim(),
    String(account.email ?? '').trim().toLowerCase(),
  ].join(':');
  if (identity.replace(/:/g, '') === '') {
    throw new Error('ProxyScrape 注册账号身份为空');
  }
  const hex = String(am.crypto.randomBytes({ size: 16, encoding: 'hex' }).data ?? '');
  if (!/^[0-9a-f]{20,}$/i.test(hex)) {
    throw new Error('生成 ProxyScrape 随机密码失败');
  }
  return `Ps${hex.slice(0, 20)}!9`;
}

export function decodeHTMLEntitiesBasic(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

export function extractProxyScrapeVerificationCodeFromText(text: string): string {
  const clean = decodeHTMLEntitiesBasic(text.replace(HTML_TAG_PATTERN, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  const match = VERIFICATION_CODE_PATTERN.exec(clean);
  return match ? match[1].trim() : '';
}

export function proxyScrapeAccountIDFromUserData(userData: unknown): string {
  if (!userData || typeof userData !== 'object') {
    return '';
  }
  const ud = userData as Record<string, unknown>;
  const direct = String(ud.AccountID ?? ud.accountId ?? '').trim();
  if (direct) return direct;
  const subs = Array.isArray(ud.associatedSubaccounts) ? ud.associatedSubaccounts : [];
  for (const sub of subs) {
    if (sub && typeof sub === 'object') {
      const s = sub as Record<string, unknown>;
      const id = String(s.AccountID ?? s.accountId ?? '').trim();
      if (id) return id;
    }
  }
  return '';
}

export function proxyScrapeCredentialsFromOverview(payload: unknown): {
  username: string;
  password: string;
} {
  if (!payload || typeof payload !== 'object') {
    throw new Error('解析 ProxyScrape 服务总览失败');
  }
  const data = (payload as { data?: { services?: Record<string, Record<string, unknown>> } }).data;
  const svc = data?.services?.datacenter_shared;
  if (!svc) {
    throw new Error('ProxyScrape 服务总览缺少 datacenter_shared');
  }
  const username = String(svc.proxy_username ?? '').trim();
  const password = String(svc.proxy_password ?? '').trim();
  if (!username || !password) {
    throw new Error('ProxyScrape 服务总览缺少代理账密');
  }
  return { username, password };
}

export function proxyScrapeProxyLines(username: string, password: string, rawText: string): string[] {
  const u = username.trim();
  const p = password.trim();
  const fields = rawText.trim().split(/\s+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const field of fields) {
    const endpoint = field.trim();
    if (!endpoint || !endpoint.includes(':')) {
      continue;
    }
    const line = `${u}:${p}@${endpoint}`;
    if (!seen.has(line)) {
      seen.add(line);
      out.push(line);
    }
  }
  return out;
}

function psRequest(
  proxyURL: string,
  method: string,
  path: string,
  headers: Record<string, string>,
  body: string | undefined,
  action: string,
): string {
  const url =
    path.startsWith('http://') || path.startsWith('https://')
      ? path
      : `${PROXYSCRAPE_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const resp = httpRequest({
    method,
    url,
    headers: {
      Accept: 'application/json, text/plain, */*',
      'User-Agent': PROXYSCRAPE_USER_AGENT,
      Origin: PROXYSCRAPE_BASE_URL,
      Referer: PROXYSCRAPE_SIGNUP_PAGE_URL,
      ...headers,
    },
    ...(body !== undefined ? { body } : {}),
    ...(proxyURL ? { proxy: proxyURL } : {}),
    timeoutMs: 30_000,
  });

  const text = resp.text();
  if (resp.status < 200 || resp.status >= 300) {
    let trimmed = text.trim();
    if (trimmed) {
      try {
        const decoded = JSON.parse(trimmed) as { error?: string; message?: string; code?: string };
        const msg = (decoded.error || decoded.message || '').trim();
        const code = (decoded.code || '').trim();
        if (msg && code) {
          throw new Error(`${action} 返回 HTTP ${resp.status} ${code}: ${msg}`);
        }
        if (msg) {
          throw new Error(`${action} 返回 HTTP ${resp.status}: ${msg}`);
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes(`返回 HTTP ${resp.status}`)) {
          throw err;
        }
      }
      if (trimmed.length > 512) trimmed = trimmed.slice(0, 512);
      throw new Error(`${action} 返回 HTTP ${resp.status}: ${trimmed}`);
    }
    throw new Error(`${action} 返回 HTTP ${resp.status}`);
  }
  return text;
}

function buildAccountPoolRequest(req: NodeRequest): Record<string, unknown> {
  const task = asTaskObj(req);
  const acc = (task.config?.account ?? {}) as Record<string, unknown>;
  const mod = (task.config?.module ?? {}) as Record<string, unknown>;
  const source = String(acc.source ?? '').trim().toLowerCase();
  const mode = String(acc.accountSelectionMode ?? 'auto').trim().toLowerCase() || 'auto';
  const usesFilters = source !== '' && source !== 'manual' && mode !== 'generate';

  const request = buildCommonAccountPoolRequest({
    taskType: TASK_TYPE_NODE_FETCH,
    taskId: taskLeaseID(req),
    leaseScope: TASK_TYPE_NODE_FETCH,
    accountConfig: acc,
    runIndex: task.runIndex,
    batchAccount: (req.batchAccount ?? null) as Record<string, unknown> | null,
  });

  if (!usesFilters) {
    return request;
  }

  const filterMode = String(mod[MODULE_SETTING_STATUS_FILTER_MODE] ?? '').trim().toLowerCase();
  if (filterMode !== 'include' && filterMode !== 'exclude') {
    throw new Error(
      filterMode
        ? `unsupported NodeFetch status filter mode: ${filterMode}`
        : 'NodeFetch status filter mode is required',
    );
  }
  const rawFilters = mod[MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS];
  if (!Array.isArray(rawFilters)) {
    throw new Error('ProxyScrape registration status filters are required');
  }
  const values = rawFilters.map((v) => String(v).trim().toLowerCase()).filter(Boolean);
  for (const v of values) {
    if (
      v !== PROXYSCRAPE_REGISTRATION_PENDING &&
      v !== PROXYSCRAPE_REGISTRATION_PENDING_VERIFICATION &&
      v !== PROXYSCRAPE_REGISTRATION_REGISTERED
    ) {
      throw new Error(`unsupported ProxyScrape registration status filter: ${v}`);
    }
  }
  request.filterMode = filterMode;
  if (values.length > 0) {
    request.pluginDataFilters = [
      {
        pluginId: TASK_TYPE_NODE_FETCH,
        key: ACCOUNT_FIELD_PROXYSCRAPE_REGISTRATION_STATUS,
        operator: 'equal',
        values,
      },
    ];
  }
  return request;
}

export const executeProxyScrapeInitialize = wrapPS((req) => {
  clearStateKey(STATE_ACCOUNT_BINDING);
  clearStateKey(STATE_PROXY_BINDING);
  clearStateKey(STATE_BROWSER_NODE);
  clearStateKey(RUNTIME_STATE_PROXYSCRAPE_REGISTRATION);

  resinPlatformConfigForTask(req);
  const poolReq = buildAccountPoolRequest(req);
  let binding;
  try {
    binding = resolveAccountPool(poolReq);
  } catch (err) {
    reportIssueSafe(err);
    throw err;
  }
  setStoredAccountBinding(binding);
  runtimeSetRunAccount({ pool: binding.account.pool, id: binding.account.id }, binding.account.email);

  let proxyBinding;
  try {
    proxyBinding = resolveTaskProxyBinding(req, true);
  } catch (err) {
    reportIssueSafe(err);
    throw err;
  }

  let proxyURL = '';
  if (proxyBinding.enabled) {
    proxyURL = proxyBindingURL(proxyBinding, 'ProxyScrape');
    setStoredProxyBinding(proxyBinding);
    runtimeSetRunProxy(proxyBinding);
  }

  const initRes = controlNodesInitBrowser({
    persistenceMode: asTaskObj(req).config?.webSession?.persistenceMode || 'account',
    accountRef: { pool: binding.account.pool, id: binding.account.id },
    ...(proxyBinding.enabled ? { proxy: proxyBinding } : {}),
  });
  setStoredBrowserNode(initRes.node);

  savePSRuntimeState({ accountEmail: binding.account.email });

  let msg = `获取节点账号已准备:${accountDisplayName(binding)}。`;
  const label = proxyBindingLabel(proxyBinding);
  if (label && proxyURL) {
    msg += ` 代理已准备:${label}。`;
  }
  appendLog('info', msg);
  return successOutcome();
});

export const executeProxyScrapeRegister = wrapPS(() => {
  const binding = getStoredAccountBinding();
  const runState = loadPSRuntimeState();
  const node = getStoredBrowserNode();
  if (!node) {
    throw new Error('ProxyScrape 注册浏览器未初始化');
  }

  try {
    browserOpenURL(PROXYSCRAPE_SIGNUP_PAGE_URL, node);
  } catch (err) {
    throw new Error(
      `打开 ProxyScrape 注册页失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let turnstileResult: Record<string, unknown>;
  try {
    turnstileResult = browserSolveTurnstile(
      {
        mode: 'prepared_widget',
        clickMethod: 'auto',
        siteKey: PROXYSCRAPE_SITE_KEY,
        allowedOrigin: PROXYSCRAPE_BASE_URL,
        timeoutMs: 90_000,
      },
      node,
    );
  } catch (err) {
    throw new Error(
      `ProxyScrape Turnstile 失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const token = String(turnstileResult.token ?? '').trim();
  if (!token) {
    throw new Error('ProxyScrape Turnstile 返回空 token');
  }

  const password = proxyScrapePasswordForAccount(binding.account);
  const proxyURL = proxyBindingURL(getStoredProxyBinding(), 'ProxyScrape');
  const form = new URLSearchParams();
  form.set('email', binding.account.email.trim());
  form.set('password', password);
  form.set('cf_turnstile_token', token);

  let regText: string;
  try {
    regText = psRequest(
      proxyURL,
      'POST',
      '/v2/v4/account/auth/register',
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      form.toString(),
      'ProxyScrape 注册',
    );
  } catch (err) {
    throw new Error(`ProxyScrape 注册失败: ${err instanceof Error ? err.message : String(err)}`);
  }

  let regJson: Record<string, unknown>;
  try {
    regJson = JSON.parse(regText) as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `解析 ProxyScrape 注册响应失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const accessToken = String(regJson.access_token ?? '').trim();
  if (!accessToken) {
    throw new Error('ProxyScrape 注册响应缺少 access_token');
  }
  const accountId = proxyScrapeAccountIDFromUserData(regJson.userData);
  if (!accountId) {
    throw new Error('ProxyScrape 注册响应缺少 AccountID');
  }

  runState.accountEmail = binding.account.email;
  runState.password = password;
  runState.accessToken = accessToken;
  runState.accountId = accountId;
  savePSRuntimeState(runState);

  setAccountPluginData({ pool: binding.account.pool, id: binding.account.id }, TASK_TYPE_NODE_FETCH, {
    [ACCOUNT_FIELD_PROXYSCRAPE_REGISTRATION_STATUS]: PROXYSCRAPE_REGISTRATION_PENDING_VERIFICATION,
    [ACCOUNT_FIELD_PROXYSCRAPE_PASSWORD]: password,
    [ACCOUNT_FIELD_PROXYSCRAPE_NODE_FETCH_STATUS]: PROXYSCRAPE_NODE_FETCH_PENDING,
  });

  appendLog('info', `ProxyScrape 账号已创建，等待邮箱验证:${binding.account.email}。`);
  return successOutcome();
});

function waitForProxyScrapeEmailCode(
  account: { pool: string; id: string; email: string },
  requestedAtMs: number,
  timeoutSeconds: number,
): string {
  const sec = timeoutSeconds > 0 ? timeoutSeconds : DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
  const deadline = runtimeNow().unixMs + sec * 1000;
  let attempt = 0;

  while (true) {
    attempt += 1;
    let messages = mailListMessages({
      accountRef: { pool: account.pool, id: account.id },
      mailbox: 'INBOX',
      includeJunk: true,
      limit: 20,
      search: 'ProxyScrape',
      includeBody: false,
    }) as Array<Record<string, unknown>>;
    if (messages.length === 0) {
      messages = mailListMessages({
        accountRef: { pool: account.pool, id: account.id },
        mailbox: 'INBOX',
        includeJunk: true,
        limit: 20,
        includeBody: false,
      }) as Array<Record<string, unknown>>;
    }

    messages.sort((a, b) => Number(b.timestamp ?? b.date ?? 0) - Number(a.timestamp ?? a.date ?? 0));

    for (const msg of messages) {
      const ts = Number(msg.timestamp ?? msg.date ?? 0);
      if (requestedAtMs > 0 && ts > 0 && ts < requestedAtMs - 30_000) {
        continue;
      }
      const quickText = [msg.subject, msg.preview, msg.body, msg.bodyHtml, msg.text]
        .filter((v) => typeof v === 'string')
        .join('\n');
      const quickCode = extractProxyScrapeVerificationCodeFromText(quickText);
      if (quickCode) {
        return quickCode;
      }

      const id = String(msg.id ?? '').trim();
      if (!id) continue;
      const fullRes = mailGetMessage({
        accountRef: { pool: account.pool, id: account.id },
        messageId: id,
        ...(msg.mailbox ? { mailbox: String(msg.mailbox) } : {}),
        includeBody: true,
      });
      if (fullRes?.found && fullRes.message) {
        const full = fullRes.message as unknown as Record<string, unknown>;
        const fullText = [full.subject, full.preview, full.body, full.bodyHtml, full.text]
          .filter((v) => typeof v === 'string')
          .join('\n');
        const code = extractProxyScrapeVerificationCodeFromText(fullText);
        if (code) {
          return code;
        }
      }
    }

    if (runtimeNow().unixMs >= deadline) {
      throw new Error('等待 ProxyScrape 邮箱验证码超时');
    }
    if (attempt === 1 || attempt % 5 === 0) {
      appendProgressLog(
        'proxyscrape_email_code',
        'info',
        `等待 ProxyScrape 邮箱验证码(${attempt}/${sec})。`,
      );
    }
    runtimeSleep(1000);
  }
}

export const executeProxyScrapeVerifyEmail = wrapPS((req) => {
  const binding = getStoredAccountBinding();
  const runState = loadPSRuntimeState();
  const accessToken = (runState.accessToken ?? '').trim();
  if (!accessToken) {
    throw new Error('ProxyScrape access_token 为空');
  }
  const proxyURL = proxyBindingURL(getStoredProxyBinding(), 'ProxyScrape');

  psRequest(
    proxyURL,
    'POST',
    '/v2/v4/account/reset-verification-code',
    { Authorization: `Bearer ${accessToken}` },
    undefined,
    'ProxyScrape 发送邮箱验证码',
  );

  const requestedAtMs = runtimeNow().unixMs;
  appendLog('info', 'ProxyScrape 验证邮件已发送，等待邮箱验证码。');
  runState.verificationRequestedAtUnixMilli = requestedAtMs;
  savePSRuntimeState(runState);

  const accCfg = (asTaskObj(req).config?.account ?? {}) as Record<string, unknown>;
  const timeoutSeconds = Number(accCfg.emailCodeTimeoutSeconds ?? DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS);
  const code = waitForProxyScrapeEmailCode(
    { pool: binding.account.pool, id: binding.account.id, email: binding.account.email },
    requestedAtMs,
    timeoutSeconds,
  );

  const boundary = `----AutoManagerProxyScrapeBoundary${runtimeNow().unixMs}`;
  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="verificationCode"\r\n\r\n` +
    `${code.trim()}\r\n` +
    `--${boundary}--\r\n`;

  psRequest(
    proxyURL,
    'POST',
    '/v2/v4/account/verify-email',
    {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    },
    multipartBody,
    'ProxyScrape 验证邮箱',
  );

  setAccountPluginData({ pool: binding.account.pool, id: binding.account.id }, TASK_TYPE_NODE_FETCH, {
    [ACCOUNT_FIELD_PROXYSCRAPE_REGISTRATION_STATUS]: PROXYSCRAPE_REGISTRATION_REGISTERED,
  });

  appendLog('info', 'ProxyScrape 邮箱验证已完成。');
  return successOutcome();
});

export const executeProxyScrapeFetchNodes = wrapPS(() => {
  const binding = getStoredAccountBinding();
  const runState = loadPSRuntimeState();
  const accessToken = (runState.accessToken ?? '').trim();
  const accountId = (runState.accountId ?? '').trim();
  if (!accessToken) {
    throw new Error('ProxyScrape access_token 为空');
  }
  if (!accountId) {
    throw new Error('ProxyScrape AccountID 为空');
  }

  const proxyURL = proxyBindingURL(getStoredProxyBinding(), 'ProxyScrape');
  const authHeader = { Authorization: `Bearer ${accessToken}` };

  const overviewText = psRequest(
    proxyURL,
    'GET',
    `/v2/v4/account/${encodeURIComponent(accountId)}/services/overview`,
    authHeader,
    undefined,
    'ProxyScrape 获取服务总览',
  );
  const overviewJson = JSON.parse(overviewText);
  const { username, password } = proxyScrapeCredentialsFromOverview(overviewJson);

  const listPath = `/v2/v4/account/${encodeURIComponent(accountId)}/datacenter_shared/proxy-list?protocol=http&format=normal`;
  const listText = psRequest(
    proxyURL,
    'GET',
    listPath,
    authHeader,
    undefined,
    'ProxyScrape 获取节点列表',
  );
  const proxies = proxyScrapeProxyLines(username, password, listText);
  if (proxies.length === 0) {
    throw new Error('ProxyScrape 节点列表为空');
  }

  runState.proxies = proxies;
  runState.proxyCount = proxies.length;
  savePSRuntimeState(runState);

  setAccountPluginData({ pool: binding.account.pool, id: binding.account.id }, TASK_TYPE_NODE_FETCH, {
    [ACCOUNT_FIELD_PROXYSCRAPE_NODE_FETCH_STATUS]: PROXYSCRAPE_NODE_FETCH_FETCHED,
  });
  appendLog('info', `ProxyScrape 节点已获取:${proxies.length} 个。`);
  return successOutcome();
});

export const executeCreateResinLocalSubscription = wrapPS((req) => {
  const binding = getStoredAccountBinding();
  const runState = loadPSRuntimeState();
  const content = resinSubscriptionContent(runState.proxies ?? []);
  const resinCfg = resinPlatformConfigForTask(req);
  let subscription;
  try {
    subscription = createResinLocalSubscription(resinCfg, {
      name: accountDisplayName(binding),
      content,
    });
  } catch (err) {
    throw new Error(
      `创建 Resin 本地订阅失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  runState.resinSubscriptionId = subscription.id;
  runState.resinSubscriptionNodeCount = subscription.nodeCount;
  savePSRuntimeState(runState);
  appendLog('info', `Resin 本地订阅已创建:${subscription.id}。`);
  return successOutcome();
});

export const executePersistRegistration = wrapPS(() => {
  const binding = getStoredAccountBinding();
  const runState = loadPSRuntimeState();
  if (!(runState.resinSubscriptionId ?? '').trim()) {
    throw new Error('Resin 本地订阅 ID 为空');
  }
  const values: Record<string, string> = {
    [ACCOUNT_FIELD_PROXYSCRAPE_REGISTRATION_STATUS]: PROXYSCRAPE_REGISTRATION_REGISTERED,
    [ACCOUNT_FIELD_PROXYSCRAPE_NODE_FETCH_STATUS]: PROXYSCRAPE_NODE_FETCH_FETCHED,
  };
  if (runState.password?.trim()) {
    values[ACCOUNT_FIELD_PROXYSCRAPE_PASSWORD] = runState.password.trim();
  }
  Object.assign(values, accountPluginProxyValues(getStoredProxyBinding()));
  setAccountPluginData({ pool: binding.account.pool, id: binding.account.id }, TASK_TYPE_NODE_FETCH, values);
  appendLog('info', 'ProxyScrape 注册状态已保存。');
  return successOutcome();
});

export function executeProxyScrapeComplete(req: NodeRequest): NodeOutcome {
  let runState: ProxyScrapeRuntimeState = {};
  let stateErr: string | null = null;
  try {
    runState = loadPSRuntimeState();
  } catch (err) {
    stateErr = err instanceof Error ? err.message : String(err);
  }

  const failed = stateErr !== null || Boolean(runState.failed);
  let message = (runState.failureMessage ?? '').trim();
  if (stateErr) {
    message = stateErr;
  }

  const cleanupErrors: string[] = [];
  try {
    if (releaseStoredBrowserNode()) {
      appendLog('info', '控制节点已释放。');
    }
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  const proxyBinding = getStoredProxyBinding();
  if (!failed && proxyBinding?.enabled) {
    try {
      runtimeSetLastProxy(proxyBinding);
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (proxyBinding?.enabled) {
    const workerId = taskWorkerID(req);
    const pTaskId = parentTaskID(req);
    try {
      proxyReportResult({
        taskId: workerId,
        parentTaskId: pTaskId,
        workerId,
        key: proxyBinding.key ?? '',
        success: !failed,
      });
      proxyReleaseLease(workerId);
      if (taskExecutionID(req) === pTaskId) {
        proxyReleaseTask(workerId);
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
  clearStateKey(RUNTIME_STATE_PROXYSCRAPE_REGISTRATION);

  if (cleanupErrors.length > 0) {
    const combined = failed && message ? `${message}; ${cleanupErrors.join('; ')}` : cleanupErrors.join('; ');
    return failedOutcome(new Error(combined));
  }
  if (failed) {
    return {
      status: 'complete',
      resultCode: 'failure',
      resultMessage: message || '获取节点失败',
    };
  }
  return { status: 'complete', resultCode: 'success' };
}
