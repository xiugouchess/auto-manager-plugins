import { outcomeComplete, type NodeOutcome } from '@am/sdk';
import {
  httpRequest,
  NODE_RESULT,
  runtimeLog,
  runtimeSetLastProxy,
} from '@am/compat';
import {
  CASA_DEFAULT_BASE_URL,
  MODULE_SETTING_CASA_EMAIL,
  MODULE_SETTING_CASA_PASSWORD,
} from '../contract.ts';
import {
  applyRunProxy,
  cleanupRuntimeResources,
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
  taskModuleConfig,
  taskProxyConfig,
} from '../runtime.ts';
import { isCanceledOrDeadline } from './browser_helpers.ts';

const CASA_REQUEST_TIMEOUT_MS = 30_000;
const CASA_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CASA_TIMEZONE_QUERY = 'timezone=Asia%2FShanghai';

export interface CasaCheckInConfig {
  email: string;
  password: string;
}

export interface CasaLoginResult {
  accessToken: string;
  balance?: number;
}

export interface CasaCheckInStatus {
  checkedIn: boolean;
  reward: number;
}

export interface CasaCheckInRunResult {
  alreadyCheckedIn: boolean;
  reward: number;
  balance?: number;
}

interface CasaAPIEnvelope<T> {
  code?: number | string;
  message?: string;
  data?: T;
}

export function casaCheckInConfigFromModule(
  moduleConfig: Record<string, unknown>,
): CasaCheckInConfig {
  return {
    email: String(moduleConfig[MODULE_SETTING_CASA_EMAIL] ?? '').trim(),
    password: String(moduleConfig[MODULE_SETTING_CASA_PASSWORD] ?? '').trim(),
  };
}

export function formatCasaUSD(amount: number): string {
  if (!Number.isFinite(amount)) {
    return '$0.00';
  }
  if (Math.abs(amount) > 0 && Math.abs(amount) < 0.01) {
    return `$${amount.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;
  }
  return `$${amount.toFixed(2)}`;
}

function redactSecrets(message: string, secrets: string[]): string {
  let out = message;
  for (const secret of secrets) {
    if (secret && secret.length > 0) {
      out = out.split(secret).join('<redacted>');
    }
  }
  return out;
}

function parseCasaAPIResponse<T>(
  status: number,
  rawBody: string,
  actionName: string,
  secrets: string[],
): T {
  const trimmed = rawBody.trim();
  let parsed: CasaAPIEnvelope<T> | null = null;
  if (trimmed !== '') {
    try {
      parsed = JSON.parse(trimmed) as CasaAPIEnvelope<T>;
    } catch {
      parsed = null;
    }
  }
  if (status < 200 || status >= 300) {
    const detail = redactSecrets(
      String(parsed?.message ?? trimmed).trim() || '上游未返回有效响应',
      secrets,
    );
    throw new Error(`${actionName}失败（HTTP ${status}）: ${detail.slice(0, 240)}`);
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`${actionName}返回非 JSON 响应`);
  }
  if (parsed.code !== 0) {
    const detail = redactSecrets(
      String(parsed.message ?? '').trim() || '未知错误',
      secrets,
    );
    throw new Error(`${actionName}失败（code=${String(parsed.code ?? '')}）: ${detail.slice(0, 240)}`);
  }
  if (parsed.data === undefined || parsed.data === null) {
    throw new Error(`${actionName}未返回 data 字段`);
  }
  return parsed.data;
}

function casaAPIRequest<T>(options: {
  baseUrl?: string;
  method: 'GET' | 'POST';
  path: string;
  actionName: string;
  accessToken?: string;
  body?: Record<string, unknown>;
  proxyBinding?: ProxyBinding;
  secrets?: string[];
}): T {
  const baseUrl = (options.baseUrl ?? CASA_DEFAULT_BASE_URL).replace(/\/+$/, '');
  const queryPrefix = options.method === 'GET' ? (options.path.includes('?') ? '&' : '?') : '';
  const url = `${baseUrl}/api/v1${options.path}${options.method === 'GET' ? `${queryPrefix}${CASA_TIMEZONE_QUERY}` : ''}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Accept-Language': 'zh-CN',
    'User-Agent': CASA_USER_AGENT,
  };
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }
  let bodyStr: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(options.body);
  }
  const secrets = [...(options.secrets ?? [])];
  if (options.accessToken) {
    secrets.push(options.accessToken);
  }

  let resp;
  try {
    resp = httpRequest({
      method: options.method,
      url,
      headers,
      body: bodyStr,
      proxy: proxyUrlForBinding(options.proxyBinding),
      timeoutMs: CASA_REQUEST_TIMEOUT_MS,
    });
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err), secrets);
    throw new Error(`${options.actionName}请求异常: ${msg}`);
  }
  return parseCasaAPIResponse<T>(resp.status, resp.text(), options.actionName, secrets);
}

export function casaLogin(
  email: string,
  password: string,
  proxyBinding?: ProxyBinding,
  baseUrl?: string,
): CasaLoginResult {
  const data = casaAPIRequest<{
    access_token?: string;
    requires_2fa?: boolean;
    user?: { balance?: number };
  }>({
    baseUrl,
    method: 'POST',
    path: '/auth/login',
    actionName: 'Casa 登录',
    body: { email, password },
    proxyBinding,
    secrets: [password],
  });
  if (data.requires_2fa) {
    throw new Error('Casa 账号开启了 2FA，暂不支持纯协议登录');
  }
  const accessToken = String(data.access_token ?? '').trim();
  if (accessToken === '') {
    throw new Error('Casa 登录响应缺少 access_token');
  }
  const balance = typeof data.user?.balance === 'number' ? data.user.balance : undefined;
  return { accessToken, balance };
}

export function casaGetCheckInStatus(
  accessToken: string,
  proxyBinding?: ProxyBinding,
  baseUrl?: string,
): CasaCheckInStatus {
  const data = casaAPIRequest<{ checked_in?: boolean; reward?: number }>({
    baseUrl,
    method: 'GET',
    path: '/redeem/checkin',
    actionName: '查询 Casa 签到状态',
    accessToken,
    proxyBinding,
  });
  return {
    checkedIn: Boolean(data.checked_in),
    reward: typeof data.reward === 'number' && Number.isFinite(data.reward) ? data.reward : 0,
  };
}

export function casaSubmitCheckIn(
  accessToken: string,
  proxyBinding?: ProxyBinding,
  baseUrl?: string,
): CasaCheckInStatus {
  const data = casaAPIRequest<{ checked_in?: boolean; reward?: number }>({
    baseUrl,
    method: 'POST',
    path: '/redeem/checkin',
    actionName: '执行 Casa 签到',
    accessToken,
    body: {},
    proxyBinding,
  });
  return {
    checkedIn: Boolean(data.checked_in),
    reward: typeof data.reward === 'number' && Number.isFinite(data.reward) ? data.reward : 0,
  };
}

export function casaGetUserBalance(
  accessToken: string,
  proxyBinding?: ProxyBinding,
  baseUrl?: string,
): number | undefined {
  const data = casaAPIRequest<{ balance?: number }>({
    baseUrl,
    method: 'GET',
    path: '/auth/me',
    actionName: '查询 Casa 余额',
    accessToken,
    proxyBinding,
  });
  return typeof data.balance === 'number' && Number.isFinite(data.balance)
    ? data.balance
    : undefined;
}

export function runCasaCheckIn(
  email: string,
  password: string,
  proxyBinding?: ProxyBinding,
  baseUrl?: string,
): CasaCheckInRunResult {
  const trimmedEmail = email.trim();
  const trimmedPassword = password.trim();
  if (trimmedEmail === '') {
    throw new Error('Casa 邮箱不能为空');
  }
  if (trimmedPassword === '') {
    throw new Error('Casa 密码不能为空');
  }

  runtimeLog('info', '正在通过协议登录 Casa。');
  const login = casaLogin(trimmedEmail, trimmedPassword, proxyBinding, baseUrl);
  const status = casaGetCheckInStatus(login.accessToken, proxyBinding, baseUrl);

  if (status.checkedIn) {
    const balance = casaGetUserBalance(login.accessToken, proxyBinding, baseUrl) ?? login.balance;
    const balanceSuffix = balance !== undefined ? `，余额:${formatCasaUSD(balance)}` : '';
    runtimeLog('info', `Casa 今日已签到${balanceSuffix}。`);
    return { alreadyCheckedIn: true, reward: status.reward, balance };
  }

  if (status.reward <= 0) {
    throw new Error('Casa 每日签到暂未开启（今日奖励为 0）');
  }

  runtimeLog('info', `Casa 今日未签到（今日奖励:${formatCasaUSD(status.reward)}），正在执行签到。`);
  const after = casaSubmitCheckIn(login.accessToken, proxyBinding, baseUrl);
  if (!after.checkedIn) {
    throw new Error('Casa 签到提交后状态仍为未签到');
  }
  const reward = after.reward > 0 ? after.reward : status.reward;
  const balance = casaGetUserBalance(login.accessToken, proxyBinding, baseUrl) ?? login.balance;
  const balanceSuffix = balance !== undefined ? `，余额:${formatCasaUSD(balance)}` : '';
  runtimeLog('info', `Casa 签到成功（奖励:${formatCasaUSD(reward)}）${balanceSuffix}。`);
  return { alreadyCheckedIn: false, reward, balance };
}

export function casaCheckIn(req: ExecuteNodeRequest): NodeOutcome {
  try {
    const cfg = casaCheckInConfigFromModule(taskModuleConfig(req));
    const resources = RuntimeResourceStore.load();
    let proxyBinding: ProxyBinding = { enabled: false };
    const proxySrc = String(taskProxyConfig(req).source ?? '').trim().toLowerCase();
    if (proxySrc !== '' && proxySrc !== 'none') {
      try {
        proxyBinding = resolveProxyForTask(req);
      } catch (err) {
        reportRuntimeIssue(err);
        throw err;
      }
      if (!proxyBinding.enabled) {
        throw new Error('代理调度器未返回可用代理');
      }
      applyRunProxy(resources, proxyBinding);
      try {
        runtimeSetLastProxy(proxyBinding as unknown as Record<string, unknown>);
      } catch {
        // ignore if host defers lastProxy until complete
      }
      runtimeLog('info', `代理已准备:${proxyBindingLabel(proxyBinding)}。`);
      resources.flush();
    }

    runCasaCheckIn(cfg.email, cfg.password, proxyBinding);
    return outcomeComplete();
  } catch (err) {
    if (isCanceledOrDeadline(err)) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    runtimeLog('error', `Casa 签到失败：${msg}`);
    return failedOutcome(err);
  }
}

export function casaCheckInComplete(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  const previousFailed = taskHasFailureBeforeNode(req, req.nodeId);
  const cleanupErrs = cleanupRuntimeResources(req, resources, previousFailed);
  resources.clear();
  resources.flush();
  if (cleanupErrs.length > 0) {
    return failedOutcome(cleanupErrs.join('; '));
  }
  if (previousFailed) {
    return outcomeComplete(undefined, {
      resultCode: NODE_RESULT.FAILURE,
      resultMessage: firstFailedNodeMessage(req, req.nodeId),
    });
  }
  return outcomeComplete(undefined, { resultCode: NODE_RESULT.SUCCESS });
}
