import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  type ControlNode,
  base64ToBytes,
  bytesToUtf8,
  proxyReleaseLease,
  proxyReleaseTask,
  runtimeNow,
  runtimeSetRunProxy,
} from '@am/compat';
import {
  MODULE_SETTING_TURNSTILE_CLICK_METHOD,
  MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS,
} from '../contract.ts';
import {
  GROK_BASE_URL,
  GROK_SIGNUP_URL,
  type TaskDescriptor,
  appendLog,
  boolField,
  clearRuntimeState,
  failedOutcome,
  getStoredBrowserSession,
  getStoredLastSnapshot,
  getStoredProxy,
  grokModuleString,
  numField,
  parentTaskId,
  resolveGrokProxy,
  setStoredBrowserNode,
  setStoredBrowserSession,
  setStoredHasProtocol,
  setStoredLastSnapshot,
  setStoredProxy,
  strField,
  successOutcome,
  taskExecutionId,
  taskOf,
  taskWorkerId,
  tryGetStoredBrowserNode,
} from '../runtime.ts';
import { grokLoadTurnstileSiteKey } from '../signup_context.ts';

function turnstileProtocolDiagnosticSettings(task: TaskDescriptor): {
  method: string;
  timeoutSeconds: number;
} {
  const method = grokModuleString(task, MODULE_SETTING_TURNSTILE_CLICK_METHOD).toLowerCase();
  if (!['dom', 'native', 'human', 'vnc'].includes(method)) {
    throw new Error(`Turnstile 点击方式无效: ${method}`);
  }
  const rawTimeout = grokModuleString(task, MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS);
  const timeoutSeconds = /^\d+$/.test(rawTimeout) ? Number.parseInt(rawTimeout, 10) : 0;
  if (timeoutSeconds < 20 || timeoutSeconds > 300) {
    throw new Error('Turnstile 超时秒数必须在20到300之间');
  }
  return { method, timeoutSeconds };
}

function diagnosticProxyMetadata(
  binding: Record<string, unknown> | null,
  agentSource: string,
  agentTransport: string,
  runtimeMode: string,
): Record<string, unknown> {
  return {
    enabled: Boolean(binding?.enabled),
    ...(binding?.source ? { source: binding.source } : {}),
    ...(agentSource ? { agentSource } : {}),
    ...(agentTransport ? { agentTransport } : {}),
    ...(runtimeMode ? { runtimeMode } : {}),
    ...(binding?.ipAddress ? { ipAddress: binding.ipAddress } : {}),
    ...(binding?.country ? { country: binding.country } : {}),
  };
}

function readEnvironmentDiagnostics(node: ControlNode): Record<string, unknown> {
  const res = am.browser.executeAction({
    node,
    commandType: 'get_environment_diagnostics',
    params: {},
    waitMs: 5000,
  }) as Record<string, unknown>;
  const diag =
    res && typeof res === 'object' && res.result && typeof res.result === 'object'
      ? (res.result as Record<string, unknown>)
      : (res ?? {});
  return diag;
}

function decodeProtocolBody(resp: Record<string, unknown>): string {
  if (typeof resp?.bodyBase64 === 'string' && resp.bodyBase64.length > 0) {
    return bytesToUtf8(base64ToBytes(resp.bodyBase64));
  }
  if (typeof resp?.body === 'string') {
    return resp.body;
  }
  return '';
}

export function turnstileProtocolDiagnosticInitialize(req: NodeRequest): NodeOutcome {
  clearRuntimeState();
  const task = taskOf(req);
  try {
    turnstileProtocolDiagnosticSettings(task);
  } catch (err) {
    return failedOutcome(err);
  }
  let proxyBinding: Record<string, unknown> = {};
  try {
    proxyBinding = resolveGrokProxy(task);
  } catch (err) {
    return failedOutcome(err);
  }
  if (proxyBinding && proxyBinding.enabled) {
    setStoredProxy(proxyBinding);
    runtimeSetRunProxy(proxyBinding);
  }
  try {
    const initResp = am.controlNodes.initBrowserProtocol({
      request: {
        persistenceMode: 'temporary',
        proxy: proxyBinding,
      },
    }) as {
      node?: ControlNode;
      session?: Record<string, unknown>;
      snapshot?: Record<string, unknown>;
    };
    if (initResp?.node?.id) {
      setStoredBrowserNode(initResp.node);
    }
    if (initResp?.session && typeof initResp.session === 'object') {
      setStoredBrowserSession(initResp.session);
    }
    if (initResp?.snapshot && typeof initResp.snapshot === 'object') {
      setStoredLastSnapshot(initResp.snapshot);
    }
    setStoredHasProtocol(true);
  } catch (err) {
    return failedOutcome(err);
  }
  appendLog('info', 'Turnstile协议Token诊断：浏览器控制节点与协议客户端已初始化。');
  return successOutcome();
}

export function turnstileProtocolDiagnosticRun(req: NodeRequest): NodeOutcome {
  const node = tryGetStoredBrowserNode();
  if (!node) {
    return failedOutcome(new Error('Turnstile协议Token诊断浏览器未初始化'));
  }
  let method: string;
  let timeoutSeconds: number;
  try {
    const settings = turnstileProtocolDiagnosticSettings(taskOf(req));
    method = settings.method;
    timeoutSeconds = settings.timeoutSeconds;
  } catch (err) {
    return failedOutcome(err);
  }

  const proxyBinding = getStoredProxy();
  const session = getStoredBrowserSession();
  const snapshot = getStoredLastSnapshot();
  const openConfig: Record<string, unknown> = {
    ...(proxyBinding && proxyBinding.enabled ? { proxy: proxyBinding } : {}),
    ...(session?.environment ? { environment: session.environment } : {}),
  };
  const opened = am.protocol.open({
    config: openConfig,
    ...(snapshot && Object.keys(snapshot).length > 0 ? { snapshot } : {}),
  }) as { handle?: string; id?: string };
  const handle = String(opened?.handle || opened?.id || '').trim();
  if (!handle) {
    return failedOutcome(new Error('Turnstile协议Token诊断协议客户端未初始化'));
  }

  let siteKey = '';
  try {
    const resp = am.protocol.request({
      handle,
      method: 'GET',
      url: GROK_SIGNUP_URL,
      headers: { Accept: 'text/html,application/xhtml+xml,*/*' },
    }) as Record<string, unknown>;
    siteKey = grokLoadTurnstileSiteKey(handle, {
      statusCode: Number(resp?.status ?? resp?.statusCode ?? 0),
      url: String(resp?.finalUrl ?? resp?.url ?? GROK_SIGNUP_URL),
      body: decodeProtocolBody(resp),
    });
  } catch (err) {
    return failedOutcome(
      new Error(`协议读取 xAI 注册页失败: ${err instanceof Error ? err.message : String(err)}`),
    );
  } finally {
    try {
      am.protocol.close({ handle });
    } catch {
      // Best-effort close
    }
  }

  try {
    am.browser.openURL({ node, url: GROK_SIGNUP_URL });
  } catch (err) {
    return failedOutcome(
      new Error(`浏览器打开 xAI Turnstile 页面失败: ${err instanceof Error ? err.message : String(err)}`),
    );
  }

  let environment: Record<string, unknown>;
  try {
    environment = readEnvironmentDiagnostics(node);
  } catch (err) {
    return failedOutcome(
      new Error(`采集浏览器环境诊断失败: ${err instanceof Error ? err.message : String(err)}`),
    );
  }

  appendLog(
    'info',
    `Turnstile协议Token诊断：实时 SiteKey 已读取，点击方式=${method}，超时=${timeoutSeconds}秒。`,
  );

  const startedAtMs = runtimeNow().unixMs;
  let result: Record<string, unknown> = {};
  let solveErr: unknown = null;
  try {
    result = am.browser.solveTurnstile({
      node,
      request: {
        mode: 'prepared_widget',
        clickMethod: method,
        siteKey,
        allowedOrigin: GROK_BASE_URL,
        timeoutMs: timeoutSeconds * 1000,
      },
    }) as Record<string, unknown>;
  } catch (err) {
    solveErr = err;
  }

  const runtimeMode = strField(node, 'runtimeMode', 'RuntimeMode');
  const agentId = strField(node, 'agentId', 'AgentID');
  const agentSource = strField(environment, 'agentSource', 'AgentSource');
  const agentTransport = strField(environment, 'agentTransport', 'AgentTransport');
  const phase = strField(result, 'phase', 'Phase');
  const token = strField(result, 'token', 'Token');
  const classification = strField(result, 'classification', 'Classification');
  const acceptance = strField(result, 'acceptance', 'Acceptance');
  const tokenLength = numField(result, 'tokenLength', 'TokenLength') || token.trim().length;

  const record: Record<string, unknown> = {
    classification,
    acceptance,
    consumerMode: 'protocol_prepared_widget',
    requestedMethod: method,
    actualInteraction: strField(result, 'actualInteraction', 'ActualInteraction'),
    finalPhase: phase,
    actionCompleted: boolField(result, 'actionCompleted', 'ActionCompleted'),
    verifyingObserved: boolField(result, 'verifyingObserved', 'VerifyingObserved'),
    transitionObserved: boolField(result, 'transitionObserved', 'TransitionObserved'),
    firstTransitionMs: numField(result, 'firstTransitionMs', 'FirstTransitionMs'),
    tokenReadyMs: numField(result, 'tokenReadyMs', 'TokenReadyMs'),
    phaseEvents: result.phaseEvents ?? [],
    clickAttempts: numField(result, 'clickAttempts', 'ClickAttempts'),
    effectiveClickAttempts: numField(result, 'effectiveClickAttempts', 'EffectiveClickAttempts'),
    rejectedCount: numField(result, 'rejectedCount', 'RejectedCount'),
    generations: numField(result, 'generations', 'Generations'),
    frameCount: numField(result, 'frameCount', 'FrameCount'),
    tokenLength,
    durationMs: Math.max(0, runtimeNow().unixMs - startedAtMs),
    runtimeMode,
    agentId,
    environment,
    proxy: diagnosticProxyMetadata(proxyBinding, agentSource, agentTransport, runtimeMode),
    ...(solveErr ? { error: solveErr instanceof Error ? solveErr.message : String(solveErr) } : {}),
  };
  appendLog('info', `Turnstile协议Token诊断结果:${JSON.stringify(record)}`);

  if (solveErr) {
    return failedOutcome(
      new Error(`Turnstile协议Token诊断失败: ${solveErr instanceof Error ? solveErr.message : String(solveErr)}`),
    );
  }
  if (phase !== 'token_ready' || token.trim().length < 40) {
    return failedOutcome(new Error('Turnstile协议Token诊断未返回有效 token'));
  }
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: `${classification}，${acceptance}，token长度${tokenLength}`,
  };
}

function priorDiagnosticFailure(req: NodeRequest): { failed: boolean; message: string } {
  const nodes = taskOf(req).nodes ?? [];
  const current = nodes.find((n) => n.id === req.nodeId);
  const currentOrder = current?.order ?? 0;
  for (const node of nodes) {
    if (currentOrder > 0 && (node.order ?? 0) >= currentOrder) continue;
    if (node.status !== 'failed' && node.resultCode !== 'failure') continue;
    const msg = String(node.resultMessage ?? '').trim() || `${node.name ?? node.id}失败`;
    return { failed: true, message: msg };
  }
  return { failed: false, message: '' };
}

export function turnstileProtocolDiagnosticComplete(req: NodeRequest): NodeOutcome {
  const task = taskOf(req);
  const { failed, message } = priorDiagnosticFailure(req);
  const cleanupErrors: string[] = [];

  try {
    am.controlNodes.finalizeProtocol({});
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }
  const node = tryGetStoredBrowserNode();
  if (node) {
    try {
      am.controlNodes.releaseBrowser({ node });
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }
  const proxyBinding = getStoredProxy();
  if (proxyBinding && proxyBinding.enabled) {
    const workerId = taskWorkerId(task);
    try {
      proxyReleaseLease(workerId);
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
    if (taskExecutionId(task) === parentTaskId(task)) {
      try {
        proxyReleaseTask(workerId);
      } catch (err) {
        cleanupErrors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }
  clearRuntimeState();

  if (cleanupErrors.length > 0) {
    const joined = cleanupErrors.join('; ');
    return failedOutcome(failed && message ? `${message}: ${joined}` : joined);
  }
  if (failed) {
    return { status: 'complete', resultCode: 'failure', resultMessage: message };
  }
  return { status: 'complete', resultCode: 'success' };
}
