import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  proxyReleaseLease,
  proxyReleaseTask,
  releaseTaskAccounts,
  runtimeSetLastProxy,
} from '@am/compat';
import {
  ACCOUNT_FIELD_API_KEY,
  ACCOUNT_FIELD_JWT,
  ACCOUNT_FIELD_KEY_ID,
  ACCOUNT_FIELD_KEY_IDEMPOTENCY_KEY,
  ACCOUNT_FIELD_PASSWORD,
  ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_SSO_UID,
  ACCOUNT_FIELD_USERNAME,
  INTERN_REGISTRATION_REGISTERED,
  NODE_RESULT_QUOTA_BLOCKED,
} from '../contract.ts';
import * as openxlab from '../openxlab.ts';
import {
  appendLog,
  boolField,
  clearRuntimeState,
  discoveryPageFetch,
  getStoredAccount,
  getStoredProxy,
  getStoredWebSession,
  hasStoredAccount,
  loadState,
  numField,
  parentTaskId,
  saveState,
  strField,
  successOutcome,
  taskExecutionId,
  taskLeaseId,
  taskOf,
  taskWorkerId,
  tryGetStoredBrowserNode,
  tryLoadState,
} from '../runtime.ts';
import { saveAccountPluginData } from './setup.ts';

function uuidV4(): string {
  const { data } = am.crypto.randomBytes({ size: 16, encoding: 'hex' });
  const bytes: number[] = [];
  for (let i = 0; i < 16; i++) {
    bytes.push(Number.parseInt(data.slice(i * 2, i * 2 + 2), 16));
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function claimGrant(_req: NodeRequest): NodeOutcome {
  const state = loadState();
  if (!state.jwt) {
    throw new Error('Intern 运行状态缺少 JWT');
  }
  const headers = openxlab.bearerHeaders(state.jwt);
  let statusObj: Record<string, unknown> | null;
  try {
    statusObj = discoveryPageFetch('GET', openxlab.PATH_FREE_GRANT_STATUS, headers, '');
  } catch (err) {
    throw new Error(`查询免费额度状态失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!boolField(statusObj, 'has_received')) {
    try {
      discoveryPageFetch('POST', openxlab.PATH_FREE_GRANT, headers, '');
    } catch (err) {
      throw new Error(`领取免费额度失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    appendLog('info', '免费额度已领取。');
  } else {
    appendLog('info', '免费额度此前已领取，跳过领取。');
  }

  let balanceObj: Record<string, unknown> | null;
  try {
    balanceObj = discoveryPageFetch('GET', openxlab.PATH_BALANCE, headers, '');
  } catch (err) {
    throw new Error(`查询额度余额失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const credits = strField(balanceObj, 'available_credits').trim();
  const rpmLimit = numField(balanceObj, 'rpm_limit');
  appendLog('info', `当前可用额度 ${credits}，RPM 上限 ${rpmLimit}。`);
  return successOutcome();
}

export function createKey(_req: NodeRequest): NodeOutcome {
  const binding = getStoredAccount();
  const state = loadState();
  if (!state.jwt) {
    throw new Error('Intern 运行状态缺少 JWT');
  }
  if (state.apiKey) {
    throw new Error(`本轮已经创建过 API Key（${state.keyId ?? ''}），不能重复创建`);
  }
  let idempotencyKey = String(state.createKeyIdempotencyKey ?? '').trim();
  if (!idempotencyKey) {
    idempotencyKey = uuidV4();
    state.createKeyIdempotencyKey = idempotencyKey;
    saveState(state);
    saveAccountPluginData(binding, {
      [ACCOUNT_FIELD_KEY_IDEMPOTENCY_KEY]: idempotencyKey,
    });
  }
  const headers = {
    ...openxlab.bearerHeaders(state.jwt),
    'Idempotency-Key': idempotencyKey,
  };
  const body = openxlab.createKeyBody(openxlab.DEFAULT_API_KEY_NAME);
  let keyObj: Record<string, unknown> | null;
  try {
    keyObj = discoveryPageFetch('POST', openxlab.PATH_KEYS, headers, body);
  } catch (err) {
    throw new Error(`创建 API Key 失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const key = strField(keyObj, 'key').trim();
  if (!key) {
    throw new Error('创建 API Key 响应缺少 key 明文');
  }
  const keyId = strField(keyObj, 'id').trim();
  const maskedKey = strField(keyObj, 'masked_key').trim();
  state.apiKey = key;
  state.keyId = keyId;
  saveState(state);
  appendLog('info', `API Key 已创建: ${maskedKey}。`);
  return successOutcome();
}

function accountPluginProxyValues(binding: Record<string, unknown>): Record<string, string> {
  if (!binding.enabled || binding.adminDefault) {
    return {};
  }
  const source = strField(binding, 'source').trim();
  const identity =
    strField(binding, 'identity').trim() || strField(binding, 'ipAddress').trim();
  return {
    proxySource: source,
    proxyIdentity: identity,
  };
}

export function persistAccount(_req: NodeRequest): NodeOutcome {
  const binding = getStoredAccount();
  const state = loadState();
  if (!state.apiKey || !state.jwt) {
    throw new Error('Intern 运行状态缺少 API Key 或 JWT，不能保存');
  }
  const values: Record<string, string> = {
    [ACCOUNT_FIELD_REGISTRATION_STATUS]: INTERN_REGISTRATION_REGISTERED,
    [ACCOUNT_FIELD_USERNAME]: state.username ?? '',
    [ACCOUNT_FIELD_PASSWORD]: state.password ?? '',
    [ACCOUNT_FIELD_SSO_UID]: state.ssoUid ?? '',
    [ACCOUNT_FIELD_JWT]: state.jwt,
    [ACCOUNT_FIELD_API_KEY]: state.apiKey,
    [ACCOUNT_FIELD_KEY_ID]: state.keyId ?? '',
    [ACCOUNT_FIELD_KEY_IDEMPOTENCY_KEY]: '',
  };
  if (state.registeredAtUnixMilli && state.registeredAtUnixMilli > 0) {
    values[ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI] = String(state.registeredAtUnixMilli);
  }
  const proxyBinding = getStoredProxy();
  if (proxyBinding && proxyBinding.enabled && !proxyBinding.adminDefault) {
    Object.assign(values, accountPluginProxyValues(proxyBinding));
  }
  saveAccountPluginData(binding, values);
  state.createKeyIdempotencyKey = '';
  saveState(state);
  appendLog('info', 'Intern 注册状态、凭据、JWT 与 API Key 已保存到账号侧载数据。');
  return successOutcome();
}

function firstFailedNode(req: NodeRequest): { resultMessage?: string } | null {
  const nodes = taskOf(req).nodes ?? [];
  const current = nodes.find((n) => n.id === req.nodeId);
  const currentOrder = current?.order ?? 0;
  for (const node of nodes) {
    if (node.id === req.nodeId || (currentOrder > 0 && (node.order ?? 0) > currentOrder)) {
      continue;
    }
    if (node.status === 'failed' || String(node.resultCode ?? '').trim() === 'failure') {
      return node;
    }
  }
  return null;
}

export function complete(req: NodeRequest): NodeOutcome {
  const task = taskOf(req);
  let state = tryLoadState();
  let failure = String(state?.failure ?? '').trim();
  if (!state) {
    failure = 'Intern 运行状态不存在，请从初始化节点重新开始';
  }
  if (!failure) {
    const failed = firstFailedNode(req);
    if (failed) {
      failure = String(failed.resultMessage ?? '').trim() || 'Intern 任务失败';
    }
  }

  const cleanupErrors: string[] = [];
  const browserNode = tryGetStoredBrowserNode();
  if (browserNode) {
    try {
      const { key, mode } = getStoredWebSession();
      if (key && mode !== 'temporary') {
        const snapshot = am.browser.exportWebSession({ node: browserNode }) as Record<string, unknown>;
        am.webSession.saveWithRemovedSites({ key, snapshot, removedSites: [] });
      }
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
    try {
      am.controlNodes.releaseBrowser({ node: browserNode });
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  const proxyBinding = getStoredProxy();
  if (proxyBinding && proxyBinding.enabled) {
    if (!failure && !state?.quotaBlocked) {
      try {
        runtimeSetLastProxy(proxyBinding);
      } catch (err) {
        cleanupErrors.push(err instanceof Error ? err.message : String(err));
      }
    }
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

  if (hasStoredAccount()) {
    try {
      releaseTaskAccounts(taskLeaseId(task));
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  clearRuntimeState();

  if (cleanupErrors.length > 0) {
    const combined = failure ? [failure, ...cleanupErrors].join('; ') : cleanupErrors.join('; ');
    throw new Error(combined);
  }
  if (failure) {
    return {
      status: 'complete',
      resultCode: 'failure',
      resultMessage: failure,
    };
  }
  if (state?.quotaBlocked) {
    return {
      status: 'complete',
      resultCode: NODE_RESULT_QUOTA_BLOCKED,
      resultMessage: 'OpenXLab 注册配额触顶（B0000）',
    };
  }
  return {
    status: 'complete',
    resultCode: 'success',
  };
}
