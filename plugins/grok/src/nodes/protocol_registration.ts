import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  type ControlNode,
  getString,
  proxyReleaseLease,
  proxyReleaseTask,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeReportIssue,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  setAccountPluginData,
} from '@am/compat';
import {
  ACCOUNT_FIELD_PASSWORD,
  ACCOUNT_FIELD_REGISTRATION_COUNTRY,
  ACCOUNT_FIELD_REGISTRATION_IP,
  ACCOUNT_FIELD_REGISTRATION_IP_SOURCE,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_REGISTRATION_TIME,
  ACCOUNT_FIELD_SSO,
  ACCOUNT_REGISTRATION_FAILED,
  ACCOUNT_REGISTRATION_PENDING,
  ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
  ACCOUNT_REGISTRATION_REGISTERED,
  SIGNAL_PENDING_AUTHORIZATION,
  TASK_TYPE_GROK,
} from '../contract.ts';
import {
  type GrokRegistrationRuntimeState,
  accountPluginProxyValues,
  appendLog,
  clearRuntimeExceptBrowser,
  clearRuntimeState,
  failedOutcome,
  getGrokNow,
  getStoredAccount,
  getStoredBrowserSession,
  getStoredHasProtocol,
  getStoredLastSnapshot,
  getStoredProxy,
  getStoredWebSession,
  grokRegistrationProxyAddress,
  grokRegistrationProxyCountry,
  grokRegistrationProxySource,
  grokRegistrationTime,
  loadGrokRegistrationRuntimeState,
  parentTaskId,
  randomPassword,
  randomProfile,
  resolveGrokProxy,
  saveGrokRegistrationRuntimeState,
  setStoredAccount,
  setStoredBrowserNode,
  setStoredBrowserSession,
  setStoredHasProtocol,
  setStoredLastSnapshot,
  setStoredProxy,
  setStoredWebSession,
  strField,
  successOutcome,
  taskExecutionId,
  taskLeaseId,
  taskOf,
  taskWorkerId,
  tryGetStoredAccount,
  tryGetStoredBrowserNode,
  tryLoadGrokRegistrationRuntimeState,
  validateGrokRegistrationInput,
} from '../runtime.ts';
import { grokAccountPoolRequestForTask } from './account_request.ts';
import {
  browserOpenSignup,
  browserSubmitEmail,
  browserSubmitProfile,
  browserVerifyEmailCode,
} from './browser_flow.ts';

function releaseGrokTemporaryBrowser(): void {
  const node = tryGetStoredBrowserNode();
  if (!node) return;
  try {
    const snap = am.browser.exportWebSession({ node }) as Record<string, unknown>;
    if (snap && Object.keys(snap).length > 0) {
      setStoredLastSnapshot(snap);
    }
  } catch {
    // Best-effort snapshot capture before release
  }
  am.controlNodes.releaseBrowser({ node });
  setStoredBrowserNode(null);
}

export function protocolInitialize(req: NodeRequest): NodeOutcome {
  clearRuntimeState();
  const task = taskOf(req);
  validateGrokRegistrationInput(task);

  const poolReq = grokAccountPoolRequestForTask(task);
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

  let proxyBinding: Record<string, unknown> = {};
  try {
    proxyBinding = resolveGrokProxy(task);
  } catch (err) {
    runtimeReportIssue({ message: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  if (proxyBinding && proxyBinding.enabled) {
    setStoredProxy(proxyBinding);
    runtimeSetRunProxy(proxyBinding);
  }

  const persistenceMode =
    getString((task.config?.webSession ?? {}) as Record<string, unknown>, 'persistenceMode', 'account').toLowerCase() ||
    'account';
  const initResp = am.controlNodes.initBrowserProtocol({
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
    snapshot?: Record<string, unknown>;
  };

  if (initResp?.node?.id) {
    setStoredBrowserNode(initResp.node);
  }
  setStoredBrowserSession(initResp?.session ?? {});
  const resolvedMode = initResp?.persistenceMode || persistenceMode;
  const resolvedKey =
    initResp?.webSessionKey ||
    strField(initResp?.session, 'webSessionKey') ||
    (resolvedMode === 'account' && pool && id
      ? `account/${pool}/${id}/profile`
      : resolvedMode === 'task' && task.id
        ? `grok/task/${task.id}/profile`
        : '');
  setStoredWebSession({ key: resolvedKey, mode: resolvedMode });
  setStoredHasProtocol(true);
  if (initResp?.snapshot) {
    setStoredLastSnapshot(initResp.snapshot);
    const cookies = initResp.snapshot.cookies as Record<string, unknown> | undefined;
    if (cookies && Object.keys(cookies).length > 0) {
      appendLog('info', 'Cookies已恢复。');
    }
  }

  const pluginData = (binding.account.pluginData?.[TASK_TYPE_GROK] ?? {}) as Record<string, string>;
  const existingStatus = String(pluginData[ACCOUNT_FIELD_REGISTRATION_STATUS] ?? '').trim();
  const existingSso = String(pluginData[ACCOUNT_FIELD_SSO] ?? '').trim();
  if (existingStatus === ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION && existingSso) {
    const existingPassword = String(pluginData[ACCOUNT_FIELD_PASSWORD] ?? '').trim();
    const existingRegTime =
      String(pluginData[ACCOUNT_FIELD_REGISTRATION_TIME] ?? '').trim() ||
      grokRegistrationTime(getGrokNow());
    saveGrokRegistrationRuntimeState({
      sso: existingSso,
      password: existingPassword,
      registrationTime: existingRegTime,
      registrationStatus: ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
    });
    appendLog('info', '账号处于待授权状态且已有 SSO，跳过注册直接进入平台授权。');
    return { status: 'complete', signal: SIGNAL_PENDING_AUTHORIZATION };
  }

  const { givenName, familyName } = randomProfile();
  const password = randomPassword();
  saveGrokRegistrationRuntimeState({
    givenName,
    familyName,
    password,
    registrationStatus: ACCOUNT_REGISTRATION_PENDING,
  });
  return successOutcome();
}

export function browserCompleteRegistration(req: NodeRequest): NodeOutcome {
  const borrowed = am.controlNodes.borrowBrowserForProtocol({}) as
    | ControlNode
    | { node?: ControlNode }
    | null
    | undefined;
  const wrapped = borrowed as { node?: ControlNode } | null | undefined;
  const node =
    wrapped && typeof wrapped === 'object' && wrapped.node && wrapped.node.id
      ? wrapped.node
      : (borrowed as ControlNode);
  if (!node || !node.id) {
    throw new Error('借用 Grok 浏览器控制节点失败');
  }
  setStoredBrowserNode(node);

  const steps = [
    browserOpenSignup,
    browserSubmitEmail,
    browserVerifyEmailCode,
    browserSubmitProfile,
  ];
  for (const step of steps) {
    const out = step(req);
    if (out.status === 'failed') {
      throw new Error(out.resultMessage || 'Grok 浏览器注册步骤失败');
    }
  }
  try {
    releaseGrokTemporaryBrowser();
  } catch (err) {
    throw new Error(`释放 Grok 注册浏览器失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return successOutcome();
}

export function grokRegistrationPluginDataWithStatus(
  runState: GrokRegistrationRuntimeState,
  status: string,
): Record<string, string> {
  const values: Record<string, string> = {
    [ACCOUNT_FIELD_REGISTRATION_STATUS]: status,
    [ACCOUNT_FIELD_REGISTRATION_IP]: grokRegistrationProxyAddress(),
    [ACCOUNT_FIELD_REGISTRATION_COUNTRY]: grokRegistrationProxyCountry(),
    [ACCOUNT_FIELD_REGISTRATION_IP_SOURCE]: grokRegistrationProxySource(),
    [ACCOUNT_FIELD_REGISTRATION_TIME]: runState.registrationTime ?? '',
    [ACCOUNT_FIELD_SSO]: runState.sso ?? '',
    [ACCOUNT_FIELD_PASSWORD]: runState.password ?? '',
  };
  const proxyBinding = getStoredProxy();
  if (proxyBinding && proxyBinding.enabled) {
    Object.assign(values, accountPluginProxyValues(proxyBinding));
  }
  return values;
}

export function grokRegistrationPluginData(runState: GrokRegistrationRuntimeState): Record<string, string> {
  return grokRegistrationPluginDataWithStatus(runState, ACCOUNT_REGISTRATION_REGISTERED);
}

function resolveSnapshotForSave(): Record<string, unknown> | null {
  const browserNode = tryGetStoredBrowserNode();
  let snapshot = getStoredLastSnapshot();
  if (browserNode) {
    const exported = am.browser.exportWebSession({ node: browserNode }) as Record<string, unknown>;
    if (exported && Object.keys(exported).length > 0) {
      snapshot = exported;
      setStoredLastSnapshot(exported);
    }
  }
  if (!snapshot) return null;
  const session = getStoredBrowserSession();
  if (session) {
    return {
      ...snapshot,
      ...(session.identity ? { identity: session.identity } : {}),
      ...(session.environment ? { environment: session.environment } : {}),
    };
  }
  return snapshot;
}

export function protocolPersistRegistration(_req: NodeRequest): NodeOutcome {
  const binding = getStoredAccount();
  const runState = loadGrokRegistrationRuntimeState();
  if (!String(runState.sso ?? '').trim()) {
    throw new Error('Grok SSO Cookie 为空');
  }
  if (!String(runState.registrationTime ?? '').trim()) {
    throw new Error('Grok 注册时间为空');
  }
  if (!runState.platformAccountId || runState.platformAccountId <= 0) {
    throw new Error('Grok 账号尚未完成平台授权，不能标记为已注册');
  }
  const ref = { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() };
  setAccountPluginData(ref, TASK_TYPE_GROK, grokRegistrationPluginData(runState));
  runState.registrationStatus = ACCOUNT_REGISTRATION_REGISTERED;

  const { key, mode } = getStoredWebSession();
  if (key && mode !== 'temporary') {
    const snapshot = resolveSnapshotForSave();
    if (snapshot) {
      am.webSession.save({ key, snapshot });
    }
  }
  runState.webSessionFinalized = true;
  saveGrokRegistrationRuntimeState(runState);
  appendLog('info', '注册资料已保存，WebSession 已按当前模式处理。');
  return successOutcome();
}

export function protocolComplete(req: NodeRequest): NodeOutcome {
  const task = taskOf(req);
  const { state: runState, error: stateErr } = tryLoadGrokRegistrationRuntimeState();
  const failed = Boolean(stateErr || runState?.failed);
  let message = String(runState?.failureMessage ?? '').trim();
  if (stateErr) message = stateErr;

  const cleanupErrors: string[] = [];
  if (failed) {
    const binding = tryGetStoredAccount();
    if (binding) {
      let status = String(runState?.registrationStatus ?? '').trim();
      if (!status || status === ACCOUNT_REGISTRATION_PENDING) {
        status = ACCOUNT_REGISTRATION_FAILED;
      }
      const hasSso = String(runState?.sso ?? '').trim() !== '';
      const values =
        (status === ACCOUNT_REGISTRATION_REGISTERED ||
          status === ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION) &&
        hasSso
          ? grokRegistrationPluginDataWithStatus(runState!, status)
          : { [ACCOUNT_FIELD_REGISTRATION_STATUS]: status };
      try {
        setAccountPluginData(
          { pool: String(binding.account.pool ?? '').trim(), id: String(binding.account.id ?? '').trim() },
          TASK_TYPE_GROK,
          values,
        );
      } catch (err) {
        cleanupErrors.push(`更新 Grok 失败状态异常: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  try {
    const { key, mode } = getStoredWebSession();
    const snapshot = resolveSnapshotForSave();
    if (getStoredHasProtocol()) {
      am.controlNodes.finalizeProtocol({});
    }
    if (key && mode !== 'temporary' && snapshot) {
      am.webSession.saveWithRemovedSites({ key, snapshot, removedSites: [] });
    }
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  try {
    releaseGrokTemporaryBrowser();
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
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

  try {
    releaseTaskAccounts(taskLeaseId(task));
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  if (tryGetStoredBrowserNode()) {
    clearRuntimeExceptBrowser();
  } else {
    clearRuntimeState();
  }

  if (cleanupErrors.length > 0) {
    const joined = cleanupErrors.join('; ');
    return failedOutcome(failed && message ? `${message}: ${joined}` : joined);
  }
  if (failed) {
    return {
      status: 'complete',
      resultCode: 'failure',
      resultMessage: message || 'Grok 注册失败',
    };
  }
  return {
    status: 'complete',
    resultCode: 'success',
  };
}
