import {
  NodeOutcome,
  NodeRequest,
  outcomeComplete,
  outcomeFailed,
  outcomeSignal,
} from '@am/sdk';
import {
  ControlNode,
  POOL,
  browserGetState,
  buildAccountPoolRequest,
  buildProxyRequest,
  configHelpers,
  controlNodesBorrowBrowserForProtocol,
  controlNodesInitBrowser,
  controlNodesReleaseBrowser,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyResolveBrowser,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeReportIssue,
  runtimeSetLastProxy,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
} from '@am/compat';
import {
  ACCOUNT_FIELD_REGION,
  ACCOUNT_FIELD_UID,
  ACCOUNT_PLUGIN_ID,
  HANDLER_AUTHORIZE,
  HANDLER_COMPLETE,
  HANDLER_INITIALIZE,
  INPUT_ACCOUNT_EMAIL,
  INPUT_ACCOUNT_ID,
  INPUT_API_TOKEN,
  INPUT_BORROW_BROWSER,
  INPUT_EMAIL,
  INPUT_EXECUTION_KIND,
  INPUT_GATEWAY_URL,
  INPUT_LOGIN_METHOD,
  INPUT_PLUGIN_DATA,
  INPUT_POOL,
  INPUT_REGION,
  SIGNAL_ALREADY_AUTHORIZED,
  SIGNAL_AUTHORIZED,
  SIGNAL_FAILED,
  SIGNAL_OK,
  TASK_TYPE_WORKBUDDY,
} from './contract.ts';
import {
  AccountBinding,
  markAccountAuthorizationFailed,
  saveAccountAuthorization,
} from './accountState.ts';
import { authorizeInBrowser } from './browserFlow.ts';
import { gatewayConfigFromModuleConfig, loginMethodFromModuleConfig } from './config.ts';
import { isAccountAuthorized, normalizeLoginMethod, parseGatewayConfig } from './gateway.ts';
import {
  clearRuntimeProxyBinding,
  loadRuntimeProxyBinding,
  saveRuntimeProxyBinding,
} from './runtime.ts';

interface TaskNodeLike {
  id?: string;
  order?: number;
  status?: string;
  resultCode?: string;
  resultMessage?: string;
}

interface TaskLike {
  id?: string;
  executionId?: string;
  parentTaskId?: string;
  runWorkerId?: string;
  config?: Record<string, unknown>;
  nodes?: TaskNodeLike[];
}

function getTask(req: NodeRequest): TaskLike {
  const rawTask = (req.task as TaskLike | undefined) ?? {};
  return {
    ...rawTask,
    executionId: req.executionId ?? rawTask.executionId,
    runWorkerId: req.workerId ?? rawTask.runWorkerId ?? req.executionId ?? rawTask.id,
    parentTaskId: req.parentTaskId ?? rawTask.parentTaskId,
  };
}

function taskExecutionId(task: TaskLike): string {
  return String(task.executionId ?? '').trim();
}

function taskWorkerId(task: TaskLike): string {
  const workerId = String(task.runWorkerId ?? '').trim();
  return workerId || String(task.id ?? '').trim();
}

function taskParentId(task: TaskLike): string {
  const parentId = String(task.parentTaskId ?? '').trim();
  return parentId || String(task.id ?? '').trim();
}

function taskLeaseId(task: TaskLike): string {
  return taskWorkerId(task);
}

function errorMessageOf(err: unknown, fallback = 'WorkBuddy 授权失败'): string {
  if (err instanceof Error && err.message.trim() !== '') {
    return err.message.trim();
  }
  const text = String(err ?? '').trim();
  return text || fallback;
}

function failedWithData(message: string): NodeOutcome {
  return outcomeFailed(message, {
    signal: SIGNAL_FAILED,
    resultCode: 'failure',
    data: { error: message },
  });
}

function normalizePluginDataMap(raw: unknown): Record<string, Record<string, string>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, Record<string, string>> = {};
  for (const [pluginId, bucket] of Object.entries(raw as Record<string, unknown>)) {
    if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) {
      continue;
    }
    const fields: Record<string, string> = {};
    for (const [key, val] of Object.entries(bucket as Record<string, unknown>)) {
      if (typeof val === 'string') {
        fields[key] = val;
      }
    }
    out[pluginId] = fields;
  }
  return out;
}

function accountBindingFromRequest(req: NodeRequest): AccountBinding {
  const input = req.input ?? {};
  const batchAccount = (req.batchAccount as Record<string, unknown> | undefined) ?? {};
  const pool =
    configHelpers.getString(input, INPUT_POOL) || configHelpers.getString(batchAccount, 'pool');
  const accountId =
    configHelpers.getString(input, INPUT_ACCOUNT_ID) || configHelpers.getString(batchAccount, 'id');
  const email =
    configHelpers.getString(input, INPUT_EMAIL) ||
    configHelpers.getString(input, INPUT_ACCOUNT_EMAIL) ||
    configHelpers.getString(batchAccount, 'email');
  const rawPluginData =
    input[INPUT_PLUGIN_DATA] !== undefined ? input[INPUT_PLUGIN_DATA] : batchAccount.pluginData;

  return {
    pool,
    accountId,
    email,
    pluginData: normalizePluginDataMap(rawPluginData),
  };
}

function shouldBorrowProtocolBrowser(req: NodeRequest): boolean {
  const input = req.input ?? {};
  if (configHelpers.getBool(input, INPUT_BORROW_BROWSER, false)) {
    return true;
  }
  const execKind = configHelpers.getString(input, INPUT_EXECUTION_KIND).toLowerCase();
  if (execKind === 'protocol') {
    return true;
  }
  const task = getTask(req);
  const runtimeCfg = (task.config?.runtime as Record<string, unknown> | undefined) ?? {};
  const workflowName = configHelpers.getString(runtimeCfg, 'workflow').toLowerCase();
  return workflowName.includes('protocol');
}

function resolveBrowserNodeForAuthorize(req: NodeRequest): ControlNode | undefined {
  if (shouldBorrowProtocolBrowser(req)) {
    return controlNodesBorrowBrowserForProtocol();
  }
  try {
    browserGetState();
    return undefined;
  } catch (err) {
    try {
      return controlNodesBorrowBrowserForProtocol();
    } catch {
      throw err;
    }
  }
}

function executeInitialize(req: NodeRequest): NodeOutcome {
  clearRuntimeProxyBinding();
  const task = getTask(req);
  const config = (task.config as Record<string, unknown> | undefined) ?? {};
  const moduleCfg = (config.module as Record<string, unknown> | undefined) ?? {};

  try {
    gatewayConfigFromModuleConfig(moduleCfg);
    loginMethodFromModuleConfig(moduleCfg);
  } catch (err) {
    return outcomeFailed(errorMessageOf(err));
  }

  const accountCfg = (config.account as Record<string, unknown> | undefined) ?? {};
  const pool = configHelpers.getString(accountCfg, 'source', POOL.GOOGLE) || POOL.GOOGLE;
  const leaseId = taskLeaseId(task);
  const parentId = taskParentId(task) || leaseId;

  const taskExt = task as TaskLike & { runIndex?: number; batchAccount?: Record<string, unknown> | null };
  let binding;
  try {
    binding = resolveAccountPool(
      buildAccountPoolRequest({
        taskType: TASK_TYPE_WORKBUDDY,
        taskId: leaseId,
        leaseScope: parentId,
        accountConfig: { ...accountCfg, source: pool },
        runIndex: taskExt.runIndex,
        batchAccount: (req.batchAccount ?? taskExt.batchAccount) as Record<string, unknown> | null | undefined,
        manualAccountPools: [POOL.GOOGLE],
      }),
    );
    runtimeSetRunAccount(
      { pool: binding.pool, id: binding.account.id },
      binding.account.email,
    );
  } catch (err) {
    return outcomeFailed(errorMessageOf(err));
  }

  am.log.info(`WorkBuddy 授权已占用账号:${binding.account.email}。`);
  const pluginData = normalizePluginDataMap(binding.account.pluginData);

  if (isAccountAuthorized(pluginData)) {
    am.log.info(`账号已完成 WorkBuddy 授权，跳过重复授权:${binding.account.email}。`);
    return outcomeSignal(
      SIGNAL_ALREADY_AUTHORIZED,
      {
        pool: binding.pool,
        accountId: binding.account.id,
        email: binding.account.email,
        pluginData,
      },
      {
        resultCode: 'success',
        resultMessage: '账号已完成 WorkBuddy 授权（已跳过）',
      },
    );
  }

  try {
    const proxyCfg = (config.proxy as Record<string, unknown> | undefined) ?? {};
    const proxySource = configHelpers.getString(proxyCfg, 'source', 'none').toLowerCase();
    const explicitProxy = proxySource !== '' && proxySource !== 'none';
    const workerId = taskWorkerId(task);
    const pId = taskParentId(task) || workerId;
    let proxyBinding: Record<string, unknown>;
    try {
      proxyBinding = proxyResolveBrowser(
        buildProxyRequest({
          taskId: workerId,
          parentTaskId: pId,
          workerId,
          allocationScope: pId,
          proxyConfig: proxyCfg,
          validationTargets: [
            'https://accounts.google.com/generate_204',
            'https://www.workbuddy.ai/login',
          ],
        }),
      );
    } catch (err) {
      try {
        runtimeReportIssue({ code: 'proxy_resolve_failed', message: errorMessageOf(err) });
      } catch {
        // Ignore issue report failure
      }
      throw err;
    }
    if (explicitProxy && !proxyBinding?.enabled) {
      throw new Error('WorkBuddy 未获取到配置的代理');
    }
    let resolvedProxy: Record<string, unknown> | undefined;
    if (proxyBinding?.enabled) {
      runtimeSetRunProxy(proxyBinding);
      saveRuntimeProxyBinding(proxyBinding);
      resolvedProxy = proxyBinding;
    }

    const webSessionCfg = (config.webSession as Record<string, unknown> | undefined) ?? {};
    const persistenceMode = configHelpers.getString(webSessionCfg, 'persistenceMode', 'account') || 'account';
    controlNodesInitBrowser({
      persistenceMode,
      accountRef: {
        pool: binding.pool,
        id: binding.account.id,
      },
      ...(resolvedProxy ? { proxy: resolvedProxy } : {}),
    });
  } catch (err) {
    return outcomeFailed(errorMessageOf(err));
  }

  return outcomeSignal(
    SIGNAL_OK,
    {
      pool: binding.pool,
      accountId: binding.account.id,
      email: binding.account.email,
      pluginData,
    },
    { resultCode: 'success' },
  );
}

function executeAuthorize(req: NodeRequest): NodeOutcome {
  const binding = accountBindingFromRequest(req);
  if (isAccountAuthorized(binding.pluginData)) {
    const data: Record<string, unknown> = {};
    const wb = binding.pluginData[ACCOUNT_PLUGIN_ID];
    if (wb) {
      const uid = String(wb[ACCOUNT_FIELD_UID] ?? '').trim();
      if (uid) data.uid = uid;
      const region = String(wb[ACCOUNT_FIELD_REGION] ?? '').trim();
      if (region) data.region = region;
    }
    return outcomeSignal(SIGNAL_ALREADY_AUTHORIZED, data, {
      resultCode: 'success',
      resultMessage: '账号已完成 WorkBuddy 授权（已跳过）',
    });
  }

  const input = req.input ?? {};
  let gateway;
  let loginMethod: string;
  try {
    gateway = parseGatewayConfig(
      configHelpers.getString(input, INPUT_GATEWAY_URL),
      configHelpers.getString(input, INPUT_API_TOKEN),
      configHelpers.getString(input, INPUT_REGION),
    );
    loginMethod = normalizeLoginMethod(configHelpers.getString(input, INPUT_LOGIN_METHOD));
  } catch (err) {
    return failedWithData(errorMessageOf(err));
  }

  let node: ControlNode | undefined;
  let result;
  try {
    node = resolveBrowserNodeForAuthorize(req);
    result = authorizeInBrowser({
      gateway,
      loginMethod,
      accountEmail: binding.email,
      node,
    });
  } catch (err) {
    try {
      markAccountAuthorizationFailed(binding);
    } catch {
      // Best-effort failure status update
    }
    return failedWithData(errorMessageOf(err));
  }

  try {
    saveAccountAuthorization(binding, result);
  } catch (err) {
    return failedWithData(errorMessageOf(err));
  }

  let summary = `WorkBuddy 授权已完成（UID:${result.uid}，地区:${result.region}）`;
  const note = result.regionNote.trim();
  if (note) {
    summary += `：${note}`;
  }
  am.log.info(`${summary}。`);

  return outcomeSignal(
    SIGNAL_AUTHORIZED,
    {
      uid: result.uid,
      region: result.region,
      nickname: result.nickname,
      regionNote: result.regionNote,
    },
    {
      resultCode: 'success',
      resultMessage: summary,
    },
  );
}

function firstFailedNode(nodes: TaskNodeLike[] | undefined, currentNodeId: string): TaskNodeLike | undefined {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return undefined;
  }
  let currentOrder = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].id === currentNodeId) {
      currentOrder = nodes[i].order && nodes[i].order! > 0 ? nodes[i].order! : i + 1;
      break;
    }
  }
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const order = node.order && node.order > 0 ? node.order : i + 1;
    if (node.id === currentNodeId || (currentOrder > 0 && order > currentOrder)) {
      continue;
    }
    if (node.status === 'failed' || String(node.resultCode ?? '').trim() === 'failure') {
      return node;
    }
  }
  return undefined;
}

function executeComplete(req: NodeRequest): NodeOutcome {
  const task = getTask(req);
  const input = req.input ?? {};
  let failure = configHelpers.getString(input, 'failure');
  const failedNode = firstFailedNode(task.nodes, req.nodeId ?? '');
  const hasFailure = Boolean(
    failedNode || failure || configHelpers.getString(input, 'signal') === SIGNAL_FAILED,
  );
  if (failedNode) {
    const nodeMessage = typeof failedNode.resultMessage === 'string' ? failedNode.resultMessage.trim() : '';
    if (nodeMessage) {
      failure = nodeMessage;
    }
  }
  if (hasFailure && !failure) {
    failure = 'WorkBuddy 授权失败';
  }

  const cleanupErrs: string[] = [];
  try {
    controlNodesReleaseBrowser();
  } catch (err) {
    cleanupErrs.push(errorMessageOf(err));
  }
  const proxyBinding = loadRuntimeProxyBinding();
  if (proxyBinding?.enabled) {
    const workerId = taskWorkerId(task);
    const executionId = taskExecutionId(task);
    const parentId = taskParentId(task);
    if (!failure) {
      try {
        runtimeSetLastProxy(proxyBinding);
      } catch (err) {
        cleanupErrs.push(errorMessageOf(err));
      }
    }
    try {
      proxyReleaseLease(workerId);
    } catch (err) {
      cleanupErrs.push(errorMessageOf(err));
    }
    if (executionId !== '' && executionId === parentId) {
      try {
        proxyReleaseTask(workerId);
      } catch (err) {
        cleanupErrs.push(errorMessageOf(err));
      }
    }
  }
  try {
    clearRuntimeProxyBinding();
  } catch (err) {
    cleanupErrs.push(errorMessageOf(err));
  }
  try {
    releaseTaskAccounts(taskLeaseId(task));
  } catch (err) {
    cleanupErrs.push(errorMessageOf(err));
  }

  if (cleanupErrs.length > 0) {
    let msg = `WorkBuddy 授权清理失败: ${cleanupErrs.join('; ')}`;
    if (failure) {
      msg = `${failure}; ${msg}`;
    }
    return outcomeFailed(msg);
  }
  if (failure) {
    return outcomeComplete(undefined, {
      signal: SIGNAL_FAILED,
      resultCode: 'failure',
      resultMessage: failure,
    });
  }
  return outcomeComplete(undefined, {
    signal: SIGNAL_OK,
    resultCode: 'success',
  });
}

export function executeNode(req: NodeRequest): NodeOutcome {
  const handler = String(req.handler ?? '').trim();
  switch (handler) {
    case HANDLER_INITIALIZE:
      return executeInitialize(req);
    case HANDLER_AUTHORIZE:
      return executeAuthorize(req);
    case HANDLER_COMPLETE:
      return executeComplete(req);
    default:
      return outcomeFailed(`WorkBuddy 未注册节点处理器: ${handler}`);
  }
}
