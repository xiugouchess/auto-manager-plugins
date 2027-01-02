import type { NodeRequest } from '@am/sdk';
// ZERO-POLLUTION CONTRACT:
// This module must NEVER import or call proxyResolveBrowser, proxyReleaseLease,
// proxyReportResult, proxyCooldownExit, runtimeSetRunProxy, runtimeSetLastProxy,
// or setProxyBinding. All temporary QR proxies must stay strictly isolated from
// the primary task proxy provenance, failure counters, cooldown pool, and sticky IP.
import {
  browserClearProxy,
  browserOpenURL,
  browserSetProxy,
  proxyListCandidates,
  proxyProbe,
  proxyReleaseTask,
  proxyResolveEphemeralResin,
  proxySwitchWorker,
  type ControlNode,
  type TaskProxyConfig,
} from '@am/compat';
import { MODULE_SETTING_QR_SWITCH_HK_PROXY, PROXY_SCOPE_QR } from '../contract.ts';
import { normalizeGoogleQRProxyConfig } from '../config/module.ts';
import {
  appendLog,
  errorMessage,
  firstNonEmptyString,
  getProxyBinding,
  getStateJSON,
  googleModuleBool,
  googleProxyValidationTargets,
  proxyRuntimeStateSafe,
  setStateJSON,
  setStateString,
  stateValue,
  STATE_QR_PROXY_CONFIG,
  STATE_QR_PROXY_IDENTITY,
  STATE_QR_SWITCH_HK_PROXY,
  taskModuleConfig,
  type ProxyBinding,
  type RuntimeTask,
} from '../runtime.ts';
import {
  GOOGLE_LOGIN_PAGE,
  probeGoogleLoginPage,
  waitGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import {
  clickGoogleChallengeAlternateOption,
  googleRuntimeRecoveryEmailValue,
  hasGoogleChallengeAlternateOption,
  trySelectGoogleAuthenticator,
  trySelectGoogleNewPhoneFromSelection,
  trySelectGoogleRecoveryEmail,
  waitGoogleLoginURLChange,
} from './login_challenge_actions.ts';

const GOOGLE_QR_SWITCH_HK_COUNTRY_CODE = 'HK';
export const GOOGLE_QR_PROXY_PROBE_TIMEOUT_MS = 10_000;
const MAX_QR_PROXY_CANDIDATE_ATTEMPTS = 6;

export interface GoogleQRProxyRuntimeIdentity {
  parentTaskId: string;
  workerId: string;
  executionId: string;
}

export interface GoogleQRTempLeaseIdentity {
  tempTaskId: string;
  tempParentId: string;
  tempWorkerId: string;
  runId: string;
}

export interface GoogleQRTemporaryProxyResolution {
  binding?: ProxyBinding;
  releaseTaskId: string;
  sourceLabel: string;
  skipped?: boolean;
  skipReason?: string;
}

export function googleQRSwitchHKProxyStateValue(task: RuntimeTask): string {
  return googleModuleBool(taskModuleConfig(task), MODULE_SETTING_QR_SWITCH_HK_PROXY) ? 'true' : '';
}

export function googleQRSwitchHKProxyEnabled(task?: RuntimeTask): boolean {
  if (task && googleModuleBool(taskModuleConfig(task), MODULE_SETTING_QR_SWITCH_HK_PROXY)) {
    return true;
  }
  return stateValue(STATE_QR_SWITCH_HK_PROXY) === 'true';
}

function extractGoogleQRProxyIdentity(
  task?: RuntimeTask,
  req?: NodeRequest,
): GoogleQRProxyRuntimeIdentity {
  const rawWorkerFromTask =
    typeof task?.workerId === 'string' ? task.workerId : '';
  return {
    parentTaskId: firstNonEmptyString(req?.parentTaskId, task?.parentTaskId, task?.id),
    workerId: firstNonEmptyString(req?.workerId, task?.runWorkerId, rawWorkerFromTask),
    executionId: firstNonEmptyString(req?.executionId, task?.executionId),
  };
}

export function syncGoogleQRProxyRuntimeState(task: RuntimeTask, req?: NodeRequest): void {
  setStateString(STATE_QR_SWITCH_HK_PROXY, googleQRSwitchHKProxyStateValue(task));
  setStateJSON(
    STATE_QR_PROXY_CONFIG,
    normalizeGoogleQRProxyConfig(task.config?.[PROXY_SCOPE_QR]),
  );
  setStateJSON(STATE_QR_PROXY_IDENTITY, extractGoogleQRProxyIdentity(task, req));
}

export function googleQRProxyConfigForTask(task?: RuntimeTask): TaskProxyConfig {
  if (
    task?.config &&
    Object.prototype.hasOwnProperty.call(task.config, PROXY_SCOPE_QR) &&
    task.config[PROXY_SCOPE_QR] !== undefined
  ) {
    return normalizeGoogleQRProxyConfig(task.config[PROXY_SCOPE_QR]);
  }
  const stored = getStateJSON<TaskProxyConfig>(STATE_QR_PROXY_CONFIG);
  return normalizeGoogleQRProxyConfig(stored ?? {});
}

function sanitizeLeaseSegment(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/[\/\s]+/g, '_');
}

function randomFallbackToken(): string {
  try {
    const hex = am.crypto.randomBytes({ size: 6, encoding: 'hex' }).data;
    const clean = sanitizeLeaseSegment(hex);
    if (clean) return clean;
  } catch {
    // fallback in unit tests without am.crypto mock
  }
  return Math.random().toString(16).slice(2, 14) || 'fallback';
}

export function buildGoogleQRTempLeaseIdentity(
  task?: RuntimeTask,
  req?: NodeRequest,
): GoogleQRTempLeaseIdentity {
  const direct = extractGoogleQRProxyIdentity(task, req);
  const stored = getStateJSON<Partial<GoogleQRProxyRuntimeIdentity>>(STATE_QR_PROXY_IDENTITY);
  const rawParent = firstNonEmptyString(direct.parentTaskId, stored?.parentTaskId);
  const rawWorker = firstNonEmptyString(direct.workerId, stored?.workerId);
  const runId = firstNonEmptyString(direct.executionId, stored?.executionId);
  const safeParent = sanitizeLeaseSegment(rawParent) || `qr_${randomFallbackToken()}`;
  const safeWorker = sanitizeLeaseSegment(rawWorker) || randomFallbackToken();
  // Host proxyTaskParentKey splits on '/'. Keep tempId strictly slash-free so
  // proxy.releaseTask(tempId) never touches the parent task's primary proxy leases.
  const tempId = `${safeParent}__qr_temp__${safeWorker}`;
  return {
    tempTaskId: tempId,
    tempParentId: tempId,
    tempWorkerId: tempId,
    runId,
  };
}

function cryptoRandIndex(upperExclusive: number): number | null {
  if (upperExclusive <= 1) return 0;
  try {
    const maxUint32 = 0x1_0000_0000;
    const threshold = maxUint32 - (maxUint32 % upperExclusive);
    for (let i = 0; i < 8; i++) {
      const hex = am.crypto.randomBytes({ size: 4, encoding: 'hex' }).data;
      const val = Number.parseInt(hex, 16) >>> 0;
      if (val < threshold) {
        return val % upperExclusive;
      }
    }
    const hex = am.crypto.randomBytes({ size: 4, encoding: 'hex' }).data;
    return (Number.parseInt(hex, 16) >>> 0) % upperExclusive;
  } catch {
    return null;
  }
}

function shuffleCandidates<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = cryptoRandIndex(i + 1);
    if (j === null) {
      return [...items];
    }
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function qrProxySourceRequestFields(cfg: TaskProxyConfig): Record<string, unknown> {
  return {
    source: cfg.source ?? 'none',
    manualTimezone: cfg.manualTimezone ?? '',
    manualMode: cfg.manualMode ?? '',
    manualProxy: cfg.manualProxy ?? '',
    manualProxies: Array.isArray(cfg.manualProxies) ? [...cfg.manualProxies] : [],
    resinCountryCode: cfg.resinCountryCode ?? '',
    resinRegionPlaceId: Number(cfg.resinRegionPlaceId ?? 0) || 0,
    resinCityPlaceId: Number(cfg.resinCityPlaceId ?? 0) || 0,
    resinSubscriptionIds: Array.isArray(cfg.resinSubscriptionIds) ? [...cfg.resinSubscriptionIds] : [],
    resinResidentialOnly: Boolean(cfg.resinResidentialOnly),
    resinSelectedIp: cfg.resinSelectedIp ?? '',
    nexCountryCode: cfg.nexCountryCode ?? '',
  };
}

function unwrapSwitchedProxyBinding(raw: Record<string, unknown> | null | undefined): ProxyBinding {
  if (!raw || typeof raw !== 'object') return {};
  const maybeProxy = (raw as { proxy?: unknown }).proxy;
  if (maybeProxy && typeof maybeProxy === 'object' && !Array.isArray(maybeProxy)) {
    return maybeProxy as ProxyBinding;
  }
  return raw as ProxyBinding;
}

function releaseGoogleQRTempLeaseSafe(releaseTaskId: string): void {
  const id = String(releaseTaskId ?? '').trim();
  if (!id) return;
  try {
    proxyReleaseTask(id);
  } catch (err) {
    appendLog('warn', `释放扫码临时代理租约失败（${id}）: ${errorMessage(err)}。`);
  }
}

export function probeGoogleQRTemporaryProxy(
  binding: ProxyBinding,
): { reachable: boolean; error?: string } {
  try {
    const res = proxyProbe({
      targets: googleProxyValidationTargets(),
      timeoutMs: GOOGLE_QR_PROXY_PROBE_TIMEOUT_MS,
      proxy: binding as Record<string, unknown>,
    });
    if (res?.reachable) {
      return { reachable: true };
    }
    return {
      reachable: false,
      error: firstNonEmptyString(res?.error, '目标连通性探测失败'),
    };
  } catch (err) {
    return {
      reachable: false,
      error: firstNonEmptyString(errorMessage(err), '目标连通性探测异常'),
    };
  }
}

const QR_RESIN_SKIP_REASON = '当前账号未启用 Resin，跳过扫码临时代理切换并保持原任务代理。';

export function resolveGoogleQRTemporaryProxy(
  task?: RuntimeTask,
): GoogleQRTemporaryProxyResolution {
  const cfg = googleQRProxyConfigForTask(task);
  const source = String(cfg.source ?? 'none').trim().toLowerCase() || 'none';

  // 1. Default fallback ('none'): ephemeral Resin HK
  if (source === 'none') {
    const sourceLabel = `默认 Resin(${GOOGLE_QR_SWITCH_HK_COUNTRY_CODE})`;
    let binding: ProxyBinding;
    try {
      binding = proxyResolveEphemeralResin(
        GOOGLE_QR_SWITCH_HK_COUNTRY_CODE,
        googleProxyValidationTargets(),
      ) as ProxyBinding;
    } catch (err) {
      if (isGoogleQRResinUnavailableOrForbiddenError(err)) {
        return { releaseTaskId: '', sourceLabel, skipped: true, skipReason: QR_RESIN_SKIP_REASON };
      }
      throw new Error(`获取 ${sourceLabel} 扫码临时代理失败: ${errorMessage(err)}`);
    }
    if (!binding?.enabled) {
      throw new Error(`${sourceLabel} 返回的扫码临时代理不可用`);
    }
    return { binding, releaseTaskId: '', sourceLabel };
  }

  // 2. Pure country-only Resin fast path
  const resinCountry = String(cfg.resinCountryCode ?? '').trim().toUpperCase();
  const hasResinAdvancedFilters =
    Number(cfg.resinRegionPlaceId ?? 0) > 0 ||
    Number(cfg.resinCityPlaceId ?? 0) > 0 ||
    (Array.isArray(cfg.resinSubscriptionIds) && cfg.resinSubscriptionIds.length > 0) ||
    Boolean(cfg.resinResidentialOnly);
  if (source === 'resin' && resinCountry !== '' && !hasResinAdvancedFilters) {
    const sourceLabel = `Resin(${resinCountry})`;
    let binding: ProxyBinding;
    try {
      binding = proxyResolveEphemeralResin(
        resinCountry,
        googleProxyValidationTargets(),
      ) as ProxyBinding;
    } catch (err) {
      if (isGoogleQRResinUnavailableOrForbiddenError(err)) {
        return { releaseTaskId: '', sourceLabel, skipped: true, skipReason: QR_RESIN_SKIP_REASON };
      }
      throw new Error(`获取 ${sourceLabel} 扫码临时代理失败: ${errorMessage(err)}`);
    }
    if (!binding?.enabled) {
      throw new Error(`${sourceLabel} 返回的扫码临时代理不可用`);
    }
    return { binding, releaseTaskId: '', sourceLabel };
  }

  // 3. Resin manual selected IP
  if (source === 'resin_manual') {
    const selectedIp = String(cfg.resinSelectedIp ?? '').trim();
    if (!selectedIp) {
      throw new Error('扫码临时代理选择 Resin 手选时必须指定出口 IP');
    }
    const sourceLabel = `Resin手选(${selectedIp})`;
    const lease = buildGoogleQRTempLeaseIdentity(task);
    let binding: ProxyBinding;
    try {
      const switched = proxySwitchWorker({
        taskId: lease.tempTaskId,
        parentTaskId: lease.tempParentId,
        workerId: lease.tempWorkerId,
        runId: lease.runId,
        allocationScope: lease.tempParentId,
        candidate: {
          source: 'resin_manual',
          id: selectedIp,
          label: selectedIp,
        },
        ...qrProxySourceRequestFields(cfg),
      });
      binding = unwrapSwitchedProxyBinding(switched);
    } catch (err) {
      if (isGoogleQRResinUnavailableOrForbiddenError(err)) {
        return { releaseTaskId: '', sourceLabel, skipped: true, skipReason: QR_RESIN_SKIP_REASON };
      }
      throw new Error(`获取 ${sourceLabel} 扫码临时代理失败: ${errorMessage(err)}`);
    }
    if (!binding.enabled) {
      releaseGoogleQRTempLeaseSafe(lease.tempTaskId);
      throw new Error(`${sourceLabel} 返回的扫码临时代理不可用`);
    }
    const probeRes = probeGoogleQRTemporaryProxy(binding);
    if (!probeRes.reachable) {
      releaseGoogleQRTempLeaseSafe(lease.tempTaskId);
      throw new Error(`${sourceLabel} 扫码临时代理连通性探测失败: ${probeRes.error}`);
    }
    return { binding, releaseTaskId: lease.tempTaskId, sourceLabel };
  }

  // 4. Candidate-based sources: advanced resin / manual / nex
  if (source === 'resin' || source === 'manual' || source === 'nex') {
    const sourceLabel =
      source === 'resin'
        ? (resinCountry ? `Resin(${resinCountry})` : 'Resin')
        : source === 'manual'
          ? '手动代理'
          : (cfg.nexCountryCode ? `Nex(${cfg.nexCountryCode})` : 'Nex');
    let rawCandidates: Array<Record<string, unknown>>;
    try {
      const listed = proxyListCandidates(qrProxySourceRequestFields(cfg)) as
        | Array<Record<string, unknown>>
        | { candidates?: Array<Record<string, unknown>> };
      rawCandidates = Array.isArray(listed)
        ? listed
        : Array.isArray(listed?.candidates)
          ? listed.candidates
          : [];
    } catch (err) {
      if (source === 'resin' && isGoogleQRResinUnavailableOrForbiddenError(err)) {
        return { releaseTaskId: '', sourceLabel, skipped: true, skipReason: QR_RESIN_SKIP_REASON };
      }
      throw new Error(`获取 ${sourceLabel} 扫码临时代理候选列表失败: ${errorMessage(err)}`);
    }
    if (rawCandidates.length === 0) {
      if (source === 'nex') {
        throw new Error(
          `全局 Nex 池暂无可用缓存代理（${cfg.nexCountryCode || '未指定国家'}），无法切换扫码临时代理`,
        );
      }
      throw new Error(`未获取到可用 ${sourceLabel} 扫码临时代理候选`);
    }

    const candidates = shuffleCandidates(rawCandidates).slice(0, MAX_QR_PROXY_CANDIDATE_ATTEMPTS);
    const lease = buildGoogleQRTempLeaseIdentity(task);
    let acquiredLease = false;
    let lastError = '';

    for (const candidate of candidates) {
      try {
        const switched = proxySwitchWorker({
          taskId: lease.tempTaskId,
          parentTaskId: lease.tempParentId,
          workerId: lease.tempWorkerId,
          runId: lease.runId,
          allocationScope: lease.tempParentId,
          candidate,
          ...qrProxySourceRequestFields(cfg),
        });
        acquiredLease = true;
        const binding = unwrapSwitchedProxyBinding(switched);
        if (!binding.enabled) {
          lastError = `${sourceLabel} 候选代理不可用`;
          continue;
        }
        const probeRes = probeGoogleQRTemporaryProxy(binding);
        if (probeRes.reachable) {
          return { binding, releaseTaskId: lease.tempTaskId, sourceLabel };
        }
        lastError = probeRes.error || '目标连通性探测失败';
      } catch (err) {
        if (source === 'resin' && isGoogleQRResinUnavailableOrForbiddenError(err)) {
          if (acquiredLease) {
            releaseGoogleQRTempLeaseSafe(lease.tempTaskId);
          }
          return { releaseTaskId: '', sourceLabel, skipped: true, skipReason: QR_RESIN_SKIP_REASON };
        }
        lastError = errorMessage(err) || '切换候选代理失败';
      }
    }

    if (acquiredLease) {
      releaseGoogleQRTempLeaseSafe(lease.tempTaskId);
    }
    throw new Error(
      `${sourceLabel} 扫码临时代理均不可用（已尝试 ${candidates.length} 条候选）: ${lastError || '未知错误'}`,
    );
  }

  // 5. Unsupported sources (e.g. 'pool' or unknown)
  throw new Error(`扫码临时代理不支持来源: ${source}`);
}

export function tryGoogleQRAlternateOption(
  node: ControlNode,
  probe: GoogleLoginPageProbe,
  page: string,
  totpSubmitted: boolean,
  recoveryEmailSubmitted: boolean,
  smsAllowed: boolean,
  hasAuthFn: () => boolean,
): { probe: GoogleLoginPageProbe; page: string } {
  let hasAuth = false;
  if (!totpSubmitted) {
    hasAuth = hasAuthFn();
  }
  if (page !== GOOGLE_LOGIN_PAGE.SELECTION) {
    if (!hasGoogleChallengeAlternateOption(node, probe.text)) {
      return { probe, page };
    }
    if (hasAuth) {
      if (trySelectGoogleAuthenticator(node, page)) {
        try {
          return waitGoogleLoginPage(node);
        } catch {
          return { probe, page: GOOGLE_LOGIN_PAGE.TWO_FA };
        }
      }
    } else {
      const clicked = clickGoogleChallengeAlternateOption(node);
      if (!clicked) return { probe, page };
      try {
        waitGoogleLoginURLChange(node, probe.url);
      } catch {
        // inspect next page anyway
      }
    }
  }

  const after = waitGoogleLoginPage(node);
  if (after.page !== GOOGLE_LOGIN_PAGE.SELECTION) {
    return after;
  }

  if (hasAuth && trySelectGoogleAuthenticator(node, after.page)) {
    try {
      return waitGoogleLoginPage(node);
    } catch {
      return { probe: after.probe, page: GOOGLE_LOGIN_PAGE.TWO_FA };
    }
  }

  const recoveryEmail = googleRuntimeRecoveryEmailValue();
  if (recoveryEmail && !recoveryEmailSubmitted && trySelectGoogleRecoveryEmail(node, after.page)) {
    try {
      return waitGoogleLoginPage(node);
    } catch {
      return { probe: after.probe, page: GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL };
    }
  }

  if (smsAllowed && trySelectGoogleNewPhoneFromSelection(node)) {
    try {
      return waitGoogleLoginPage(node);
    } catch {
      return { probe: after.probe, page: GOOGLE_LOGIN_PAGE.NEW_PHONE };
    }
  }

  try {
    return waitGoogleLoginPage(node);
  } catch {
    return after;
  }
}

export function restoreGoogleBrowserProxy(
  node: ControlNode,
  origProxy: ProxyBinding | null,
): void {
  if (origProxy && origProxy.enabled) {
    browserSetProxy(origProxy as Record<string, unknown>, node);
  } else {
    browserClearProxy(node);
  }
}

export function tryGoogleQRSwitchHKProxy(
  node: ControlNode,
  probe: GoogleLoginPageProbe,
  page: string,
  totpSubmitted: boolean,
  recoveryEmailSubmitted: boolean,
  hasAuthFn: () => boolean,
  task?: RuntimeTask,
): string {
  const resolved = resolveGoogleQRTemporaryProxy(task);
  if (resolved.skipped || !resolved.binding) {
    appendLog('info', resolved.skipReason || '跳过扫码临时代理切换并保持原任务代理。');
    return page;
  }

  const tempProxy = resolved.binding;
  const releaseTaskId = resolved.releaseTaskId;
  const sourceLabel = resolved.sourceLabel;
  const origProxy =
    (proxyRuntimeStateSafe()?.currentProxy as ProxyBinding | undefined) ?? getProxyBinding();
  let switchedBrowser = false;
  let restoreErr: Error | null = null;

  try {
    try {
      browserSetProxy(tempProxy as Record<string, unknown>, node);
      switchedBrowser = true;
    } catch (err) {
      throw new Error(`临时切换浏览器到扫码临时代理（${sourceLabel}）失败: ${errorMessage(err)}`);
    }

    const exitDisplay = firstNonEmptyString(
      tempProxy.ipAddress as string | undefined,
      tempProxy.label,
      tempProxy.hideGatewayDetail ? '' : tempProxy.host,
    );
    appendLog(
      'info',
      `仅扫码验证页已临时切换扫码临时代理（来源:${sourceLabel}，出口:${exitDisplay || '未知'}，不入冷却池/不记录），尝试切换其他验证方式。`,
    );

    let currentProbe = probe;
    let currentPage = page;
    if (currentPage === GOOGLE_LOGIN_PAGE.SELECTION && currentProbe.url.trim()) {
      try {
        browserOpenURL(currentProbe.url, node);
      } catch (err) {
        throw new Error(`切换扫码临时代理后刷新验证方式选择页失败: ${errorMessage(err)}`);
      }
      const refreshed = waitGoogleLoginPage(node);
      currentProbe = refreshed.probe;
      currentPage = refreshed.page;
      if (currentPage !== GOOGLE_LOGIN_PAGE.SELECTION && currentPage !== GOOGLE_LOGIN_PAGE.QR_CODE) {
        return currentPage;
      }
    }

    const alt = tryGoogleQRAlternateOption(
      node,
      currentProbe,
      currentPage,
      totpSubmitted,
      recoveryEmailSubmitted,
      true,
      hasAuthFn,
    );
    appendLog('info', `扫码临时代理切换尝试后页面: page=${alt.page} url=${alt.probe.url.trim()}。`);
    return alt.page;
  } finally {
    if (switchedBrowser) {
      try {
        restoreGoogleBrowserProxy(node, origProxy);
        appendLog('info', '扫码临时代理已切回原代理。');
      } catch (err) {
        restoreErr = new Error(`切回原浏览器代理失败: ${errorMessage(err)}`);
        appendLog('error', restoreErr.message);
      }
    }
    if (releaseTaskId) {
      releaseGoogleQRTempLeaseSafe(releaseTaskId);
    }
    if (restoreErr) {
      throw restoreErr;
    }
  }
}

export function isGoogleQRResinUnavailableOrForbiddenError(err: unknown): boolean {
  if (!err) return false;
  const msg = errorMessage(err);
  const upper = msg.toUpperCase();
  if (
    upper.includes('FORBIDDEN') ||
    upper.includes('CAPABILITY_DENIED') ||
    upper.includes('CAPABILITY_UNAVAILABLE')
  ) {
    return true;
  }
  const lower = msg.toLowerCase();
  return (
    msg.includes('未启用') ||
    msg.includes('未配置自有 Resin') ||
    msg.includes('尚未配置 Resin') ||
    msg.includes('未为您分配 Resin') ||
    msg.includes('未获管理员分配 Resin') ||
    lower.includes('resin service is not configured') ||
    (msg.includes('未配置') && lower.includes('resin'))
  );
}

export { probeGoogleLoginPage };
