import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { httpRequest } from '@am/compat';
import {
  ACCOUNT_ANTIGRAVITY_STATUS_BANNED,
  ACCOUNT_ANTIGRAVITY_STATUS_NORMAL,
  ACCOUNT_ANTIGRAVITY_STATUS_SECOND_REQUIRED,
  ACCOUNT_ANTIGRAVITY_STATUS_UNVERIFIED,
  ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_REQUIRED,
  ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_VERIFIED_SECOND_PENDING,
  ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_NORMAL,
  ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_UNVERIFIED,
  ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED,
  MODULE_SETTING_AUTO_PROVISION_ENABLED,
  NODE_AUTO_PROVISION,
} from '../contract.ts';
import { verifyAntigravityRefreshToken } from '../antigravity/probe.ts';
import { VERIFICATION_STATUS, type VerificationStatus } from '../antigravity/cloudcode.ts';
import { autoProvisionConfigFromModuleConfig } from '../config/manual_add_account.ts';
import {
  STATE_TWO_FACTOR_SECRET,
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  getProxyBinding,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  googleSavedAntigravityRt,
  googleSavedGcpVerificationStatus,
  proxyURLFromBinding,
  requireAccountBinding,
  setGoogleAntigravityStatusAndVerification,
  stateValue,
  taskModuleConfig,
} from '../runtime.ts';

const GOOGLE_AUTO_PROVISION_START_PATH = '/api/tasks/start';
const GOOGLE_AUTO_PROVISION_TIMEOUT_MS = 30_000;

function resolveGoogleAntigravityVerificationStatus(status: VerificationStatus | ''): string {
  switch (status) {
    case VERIFICATION_STATUS.BANNED:
      return ACCOUNT_ANTIGRAVITY_STATUS_BANNED;
    case VERIFICATION_STATUS.FIRST_REQUIRED:
    case VERIFICATION_STATUS.SECOND_REQUIRED:
      if (googleSavedGcpVerificationStatus() === ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED) {
        return ACCOUNT_ANTIGRAVITY_STATUS_SECOND_REQUIRED;
      }
      return ACCOUNT_ANTIGRAVITY_STATUS_UNVERIFIED;
    default:
      return String(status);
  }
}

function resolveGoogleAntigravityVerificationState(status: VerificationStatus | ''): string {
  switch (status) {
    case VERIFICATION_STATUS.NORMAL:
      return ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_NORMAL;
    case VERIFICATION_STATUS.FIRST_REQUIRED:
    case VERIFICATION_STATUS.SECOND_REQUIRED:
      if (googleSavedGcpVerificationStatus() === ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED) {
        return ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_VERIFIED_SECOND_PENDING;
      }
      if (status === VERIFICATION_STATUS.FIRST_REQUIRED) {
        return ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_REQUIRED;
      }
      return ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_UNVERIFIED;
    default:
      return '';
  }
}

function verifyGoogleAntigravityAccountBeforeAutoProvision(email: string): void {
  appendLog('info', `自动开通前正在通过纯 HTTP 协议验证反重力账号状态:${email}。`);
  const rt = googleSavedAntigravityRt();
  if (!rt) {
    throw new Error(`账号 ${email} 缺少反重力 RT，无法执行开通前验证`);
  }
  const proxyBinding = getProxyBinding();
  const proxy = proxyURLFromBinding(proxyBinding);
  let resStatus: VerificationStatus | '' = '';
  let probeErr: unknown = null;
  try {
    const res = verifyAntigravityRefreshToken(rt, { proxy: proxy || undefined });
    resStatus = res.status;
  } catch (err) {
    probeErr = err;
  }
  if (
    resStatus === VERIFICATION_STATUS.FIRST_REQUIRED ||
    resStatus === VERIFICATION_STATUS.SECOND_REQUIRED ||
    resStatus === VERIFICATION_STATUS.BANNED
  ) {
    const resolvedStatus = resolveGoogleAntigravityVerificationStatus(resStatus);
    const resolvedVerification = resolveGoogleAntigravityVerificationState(resStatus);
    try {
      setGoogleAntigravityStatusAndVerification(resolvedStatus, resolvedVerification);
    } catch {
      // ignore save error
    }
    throw new Error(`反重力账号需要账号验证，已中止自动开通: ${resolvedStatus}`);
  }
  if (resStatus === VERIFICATION_STATUS.NORMAL) {
    try {
      setGoogleAntigravityStatusAndVerification(
        ACCOUNT_ANTIGRAVITY_STATUS_NORMAL,
        ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_NORMAL,
      );
    } catch {
      // ignore
    }
    appendLog('info', `反重力账号验证通过（无需账号验证），继续唤醒自动开通:${email}。`);
    return;
  }
  if (probeErr) {
    appendLog(
      'info',
      `反重力账号验证未触发账号验证（非验证类状态:${errorMessage(probeErr)}），继续唤醒自动开通:${email}。`,
    );
  }
}

function buildGoogleAutoProvisionText(
  email: string,
  password: string,
  twoFactorSecret: string,
  cardLine: string,
): string {
  let accountLine = `${email}----${password}`;
  if (twoFactorSecret) {
    accountLine += `----${twoFactorSecret}`;
  }
  return `${accountLine}\n${cardLine.trim()}`;
}

function containsEmailFold(items: unknown, target: string): boolean {
  const cleanTarget = target.trim().toLowerCase();
  if (!cleanTarget || !Array.isArray(items)) return false;
  return items.some((item) => typeof item === 'string' && item.trim().toLowerCase() === cleanTarget);
}

function submitGoogleAutoProvisionTask(gatewayURL: string, email: string, payloadText: string): void {
  const endpoint = `${gatewayURL.trim().replace(/\/+$/, '')}${GOOGLE_AUTO_PROVISION_START_PATH}`;
  let resp;
  try {
    resp = httpRequest({
      method: 'POST',
      url: endpoint,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ text: payloadText, prepare: true }),
      timeoutMs: GOOGLE_AUTO_PROVISION_TIMEOUT_MS,
    });
  } catch (err) {
    throw new Error(`请求自动开通网关失败: ${errorMessage(err)}`);
  }
  const bodyText = resp.text();
  let parsed: {
    ok?: boolean;
    started?: unknown;
    skipped?: unknown;
    error?: string;
    message?: string;
  } = {};
  let decodeErr: unknown = null;
  try {
    parsed = JSON.parse(bodyText) as typeof parsed;
  } catch (err) {
    decodeErr = err;
  }
  const detail = String(parsed.error ?? '').trim() || String(parsed.message ?? '').trim() || bodyText.trim();
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`自动开通网关返回 HTTP ${resp.status}: ${detail}`);
  }
  if (decodeErr) {
    throw new Error(`解析自动开通网关响应失败: ${errorMessage(decodeErr)}`);
  }
  if (!parsed.ok) {
    throw new Error(`自动开通网关建立任务失败: ${detail || '网关拒绝启动任务'}`);
  }
  if (containsEmailFold(parsed.started, email)) {
    return;
  }
  if (containsEmailFold(parsed.skipped, email)) {
    throw new Error(`自动开通网关跳过启动（账号已在运行中）: ${email}`);
  }
  throw new Error(`自动开通网关未确认建立账号任务: ${email}`);
}

export function executeAutoProvision(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const cfgModule = taskModuleConfig(task);
  if (!googleModuleBool(cfgModule, MODULE_SETTING_AUTO_PROVISION_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_AUTO_PROVISION),
    };
  }
  try {
    const binding = requireAccountBinding();
    const cfg = autoProvisionConfigFromModuleConfig(cfgModule);
    const email = String(binding.account.email ?? '').trim();
    if (!email) {
      return failedOutcome(new Error('Google 账号邮箱为空，无法提交自动开通'));
    }
    const password = String(binding.account.password ?? '').trim();
    if (!password) {
      return failedOutcome(new Error('Google 账号密码为空，无法提交自动开通'));
    }
    const twoFactorSecret = stateValue(STATE_TWO_FACTOR_SECRET);
    if (cfg.verifyAntigravity) {
      verifyGoogleAntigravityAccountBeforeAutoProvision(email);
    }
    const payloadText = buildGoogleAutoProvisionText(email, password, twoFactorSecret, cfg.cardLine);
    submitGoogleAutoProvisionTask(cfg.gatewayURL, email, payloadText);
    appendLog('info', `已向自动开通网关提交并建立任务:${email}。`);
    return {
      status: 'complete',
      resultMessage: '已提交自动开通任务',
      signal: googleNextMaintenanceSignalAfter(task, NODE_AUTO_PROVISION),
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export { resolveGoogleAntigravityVerificationState, resolveGoogleAntigravityVerificationStatus };
