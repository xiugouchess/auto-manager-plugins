import { AmError, NodeOutcome, outcomeFailed, outcomeSignal } from '@am/sdk';
import {
  ControlNode,
  browserGetNetworkRequests,
  browserSetProxy,
  proxyCooldownExit,
  proxyListCandidates,
  proxyReleaseLease,
  proxyResolveBrowser,
  proxySwitchWorker,
  runtimeSetRunProxy,
} from '@am/compat';
import {
  MODULE_SETTING_PRIME_CLICK,
  MODULE_SETTING_WORKBUDDY_HANDOFF,
  PROXY_SCOPE_PRIMARY,
  PROXY_SCOPE_PRIME,
  RUN_MODE_DUAL,
  RUN_MODE_ROTATE,
  RUN_MODE_SINGLE,
  SIGNAL_PROBE_RETRY,
} from './contract.ts';
import {
  ProxyBinding,
  TaskLike,
  XRegistrationRuntimeState,
  errorMessageOf,
  loadRegistrationState,
  loadRuntimeProxy,
  normalizedProxySettingsForScope,
  normalizeRunModeValue,
  proxyRequestForTaskScope,
  runModeFromConfig,
  saveRegistrationState,
  saveRuntimeProxy,
  taskWorkerId,
  parentTaskId,
} from './runtime.ts';

export const X_MAX_PROXY_SWITCHES = 400;
export const X_NETWORK_REQUEST_TAIL = 30;

export { normalizeRunModeValue, runModeFromConfig };

export function runModeEnabled(): string {
  try {
    const state = loadRegistrationState();
    return normalizeRunModeValue(state.runMode) || RUN_MODE_SINGLE;
  } catch {
    return RUN_MODE_SINGLE;
  }
}

export function primeClickEnabled(task: TaskLike): boolean {
  const mod = task.config?.module as Record<string, unknown> | undefined;
  if (!mod || mod[MODULE_SETTING_PRIME_CLICK] === undefined) {
    return true;
  }
  return mod[MODULE_SETTING_PRIME_CLICK] === true;
}

export function workBuddyHandoffEnabled(task: TaskLike): boolean {
  const mod = task.config?.module as Record<string, unknown> | undefined;
  return mod?.[MODULE_SETTING_WORKBUDDY_HANDOFF] === true;
}

export function proxyFailoverEnabled(): boolean {
  return runModeEnabled() !== RUN_MODE_SINGLE;
}

export function xBranchRejectReason(branch: string): string {
  if (branch === 'page_error') {
    return 'X 页面报错';
  }
  return 'X 提交邮箱后无响应';
}

export function initialProxyScope(task: TaskLike): string {
  return runModeFromConfig(task) === RUN_MODE_DUAL ? PROXY_SCOPE_PRIME : PROXY_SCOPE_PRIMARY;
}

export function proxyScopeForState(state: XRegistrationRuntimeState): string {
  const scope = String(state.proxyScope ?? '').trim();
  if (scope) {
    return scope;
  }
  if (state.runMode === RUN_MODE_DUAL && !state.dualSwitched) {
    return PROXY_SCOPE_PRIME;
  }
  return PROXY_SCOPE_PRIMARY;
}

export function primeProxyConfigured(task: TaskLike): boolean {
  const prime = normalizedProxySettingsForScope(task.config, PROXY_SCOPE_PRIME);
  const source = String(prime.source ?? '').trim().toLowerCase();
  return source !== '' && source !== 'none';
}

export function proxyScopeForBinding(task: TaskLike, binding: ProxyBinding): string {
  if (runModeFromConfig(task) !== RUN_MODE_DUAL) {
    return PROXY_SCOPE_PRIMARY;
  }
  if (!primeProxyConfigured(task) || !binding.enabled) {
    return PROXY_SCOPE_PRIMARY;
  }
  return PROXY_SCOPE_PRIME;
}

export function cooldownXProxyBinding(
  task: TaskLike,
  binding: ProxyBinding,
  scope: string,
): void {
  const cfg = normalizedProxySettingsForScope(task.config, scope);
  const identity = String(binding.identity ?? '').trim() || String(binding.ipAddress ?? '').trim();
  const workerId = taskWorkerId(task);
  try {
    proxyCooldownExit({
      taskId: workerId,
      parentTaskId: parentTaskId(task),
      workerId,
      source: cfg.source ?? 'none',
      ipAddress: identity,
      resinCountryCode: cfg.resinCountryCode ?? '',
      resinRegionPlaceId: cfg.resinRegionPlaceId ?? 0,
      resinCityPlaceId: cfg.resinCityPlaceId ?? 0,
      resinSubscriptionIds: Array.isArray(cfg.resinSubscriptionIds) ? cfg.resinSubscriptionIds : [],
      resinResidentialOnly: Boolean(cfg.resinResidentialOnly),
    });
    am.log.info(`X 代理：已冷却出口 ${identity}。`);
  } catch (err) {
    am.log.warn(`X 代理：冷却出口 ${identity} 失败: ${errorMessageOf(err)}`);
  }
}

export function markCurrentXProxyUsed(task: TaskLike, state: XRegistrationRuntimeState): void {
  const binding = loadRuntimeProxy();
  if (!binding?.enabled) {
    return;
  }
  cooldownXProxyBinding(task, binding, proxyScopeForState(state));
}

export function coolCurrentXProxy(task: TaskLike): void {
  const binding = loadRuntimeProxy();
  if (!binding?.enabled) {
    am.log.warn(`X 代理：没有可冷却的出口绑定（ok=${Boolean(binding)} enabled=${Boolean(binding?.enabled)}）`);
    return;
  }
  let state: XRegistrationRuntimeState = {};
  try {
    state = loadRegistrationState();
  } catch {
    // Use default scope when runtime state is missing
  }
  cooldownXProxyBinding(task, binding, proxyScopeForState(state));
  try {
    proxyReleaseLease(taskWorkerId(task));
  } catch (err) {
    am.log.warn(`X 代理：释放出口租约失败: ${errorMessageOf(err)}`);
  }
}

export function switchToNextXProxyScope(
  task: TaskLike,
  node: ControlNode,
  scope: string,
): boolean {
  const current = loadRuntimeProxy();
  const cfg = normalizedProxySettingsForScope(task.config, scope);
  const candidates = proxyListCandidates({
    source: cfg.source ?? 'none',
    resinCountryCode: cfg.resinCountryCode ?? '',
    resinRegionPlaceId: cfg.resinRegionPlaceId ?? 0,
    resinCityPlaceId: cfg.resinCityPlaceId ?? 0,
    resinSubscriptionIds: Array.isArray(cfg.resinSubscriptionIds) ? cfg.resinSubscriptionIds : [],
    resinResidentialOnly: Boolean(cfg.resinResidentialOnly),
    resinSelectedIp: cfg.resinSelectedIp ?? '',
  });
  const workerId = taskWorkerId(task);
  for (const candidate of candidates) {
    const candidateId = String(candidate.id ?? '');
    if (current?.enabled && candidateId && candidateId === current.identity) {
      continue;
    }
    let binding: ProxyBinding;
    try {
      binding = proxySwitchWorker({
        taskId: workerId,
        parentTaskId: parentTaskId(task),
        workerId,
        runId: String(task.runGeneration ?? 0),
        candidate,
        resinCountryCode: cfg.resinCountryCode ?? '',
        resinRegionPlaceId: cfg.resinRegionPlaceId ?? 0,
        resinCityPlaceId: cfg.resinCityPlaceId ?? 0,
        resinSubscriptionIds: Array.isArray(cfg.resinSubscriptionIds) ? cfg.resinSubscriptionIds : [],
        resinResidentialOnly: Boolean(cfg.resinResidentialOnly),
        resinSelectedIp: cfg.resinSelectedIp ?? '',
      }) as ProxyBinding;
    } catch {
      continue;
    }
    browserSetProxy(binding as Record<string, unknown>, node);
    saveRuntimeProxy(binding);
    try {
      runtimeSetRunProxy(binding as Record<string, unknown>);
    } catch {
      // Best-effort run proxy display update
    }
    try {
      const state = loadRegistrationState();
      state.proxyScope = scope;
      saveRegistrationState(state);
    } catch {
      // Best-effort scope persistence
    }
    return true;
  }
  return false;
}

export function switchToNextXProxy(task: TaskLike, node: ControlNode): boolean {
  return switchToNextXProxyScope(task, node, PROXY_SCOPE_PRIMARY);
}

export function coolAndSwitchXProxy(task: TaskLike, node: ControlNode): boolean {
  const binding = loadRuntimeProxy();
  if (binding?.enabled) {
    let state: XRegistrationRuntimeState = {};
    try {
      state = loadRegistrationState();
    } catch {
      // Use default scope when runtime state is missing
    }
    cooldownXProxyBinding(task, binding, proxyScopeForState(state));
  }
  return switchToNextXProxyScope(task, node, PROXY_SCOPE_PRIMARY);
}

export function switchToPrimaryXProxy(
  task: TaskLike,
  node: ControlNode,
  state: XRegistrationRuntimeState,
): boolean {
  const req = proxyRequestForTaskScope(task, PROXY_SCOPE_PRIMARY);
  if (!req.enabled) {
    am.log.warn('X 代理：主代理未配置，无法作为双代理回退。');
    return false;
  }
  const current = loadRuntimeProxy();
  if (current?.enabled) {
    cooldownXProxyBinding(task, current, proxyScopeForState(state));
  }
  let binding: ProxyBinding;
  try {
    binding = proxyResolveBrowser(req) as ProxyBinding;
  } catch (err) {
    am.log.warn(`X 代理：解析主代理失败: ${errorMessageOf(err)}`);
    return false;
  }
  if (!binding.enabled) {
    return false;
  }
  browserSetProxy(binding as Record<string, unknown>, node);
  saveRuntimeProxy(binding);
  try {
    runtimeSetRunProxy(binding as Record<string, unknown>);
  } catch {
    // Best-effort run proxy display update
  }
  state.dualSwitched = true;
  state.proxyScope = PROXY_SCOPE_PRIMARY;
  am.log.info(`X 代理：已切到主代理 ${String(binding.identity ?? '')}。`);
  return true;
}

export function rejectXProxyBranch(
  task: TaskLike,
  node: ControlNode,
  state: XRegistrationRuntimeState,
  reason: string,
): NodeOutcome {
  switch (state.runMode) {
    case RUN_MODE_ROTATE: {
      const switched = coolAndSwitchXProxy(task, node);
      if (!switched) {
        state.failed = true;
        state.failureMessage = `${reason}；已无可用出口`;
        saveRegistrationState(state);
        return outcomeFailed(state.failureMessage);
      }
      state.emailCodeRequestedAtUnixMilli = 0;
      state.emailCode = '';
      saveRegistrationState(state);
      am.log.warn(`X 代理：${reason}，已冷却当前出口并切换下一条。`);
      return outcomeSignal(SIGNAL_PROBE_RETRY);
    }
    case RUN_MODE_DUAL: {
      if (state.dualSwitched) {
        state.failed = true;
        state.failureMessage = `${reason}；预热代理与主代理均失败`;
        saveRegistrationState(state);
        return outcomeFailed(state.failureMessage);
      }
      const switched = switchToPrimaryXProxy(task, node, state);
      if (!switched) {
        state.failed = true;
        state.failureMessage = `${reason}；主代理不可用`;
        saveRegistrationState(state);
        return outcomeFailed(state.failureMessage);
      }
      state.emailCodeRequestedAtUnixMilli = 0;
      state.emailCode = '';
      saveRegistrationState(state);
      am.log.warn(`X 代理：${reason}，已切到主代理重试。`);
      return outcomeSignal(SIGNAL_PROBE_RETRY);
    }
    default: {
      state.failed = true;
      state.failureMessage = reason;
      saveRegistrationState(state);
      return outcomeFailed(state.failureMessage);
    }
  }
}

export function xHasAcceptedSubmission(node: ControlNode): boolean {
  try {
    const netState = browserGetNetworkRequests(500, X_NETWORK_REQUEST_TAIL, node);
    const requests = Array.isArray(netState?.requests)
      ? (netState.requests as Array<{
          finished?: boolean;
          failed?: boolean;
          status?: number;
          url?: string;
        }>)
      : [];
    for (const request of requests) {
      if (!request.finished || request.failed || !request.status) {
        continue;
      }
      if (!String(request.url ?? '').includes('x.com')) {
        continue;
      }
      if (request.status >= 200 && request.status < 400) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function ensureProxyRuntimeReady(): void {
  if (!am.proxy) {
    throw new AmError('MISSING_PROXY', 'X 代理能力未配置');
  }
}
