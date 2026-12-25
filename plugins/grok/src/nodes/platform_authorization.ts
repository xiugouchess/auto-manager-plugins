import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { authorizeGrokSSO as authorizeGrokSSOWithPlatform } from '../platform_client.ts';
import {
  ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
  ACCOUNT_REGISTRATION_REGISTERED,
} from '../contract.ts';
import {
  appendLog,
  grokPlatformAPIConfig,
  loadGrokRegistrationRuntimeState,
  numField,
  saveGrokRegistrationRuntimeState,
  successOutcome,
  taskOf,
} from '../runtime.ts';

export function authorizeGrokSSO(req: NodeRequest): NodeOutcome {
  const runState = loadGrokRegistrationRuntimeState();
  const statusOk =
    runState.registrationStatus === ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION ||
    runState.registrationStatus === ACCOUNT_REGISTRATION_REGISTERED;
  if (!statusOk || !String(runState.sso ?? '').trim()) {
    throw new Error('Grok 注册会话尚未完成，不能提交授权平台');
  }
  const config = grokPlatformAPIConfig(taskOf(req));
  appendLog('info', '提交 SSO 授权。');
  let response: Record<string, unknown>;
  try {
    response = authorizeGrokSSOWithPlatform(config, { sso: String(runState.sso ?? '') });
  } catch (err) {
    throw new Error(
      `授权平台转换 Grok SSO 失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const accountId = numField(response, 'accountId', 'AccountID');
  if (accountId <= 0) {
    throw new Error('授权平台 Grok SSO 响应缺少账号ID');
  }
  runState.platformAccountId = accountId;
  saveGrokRegistrationRuntimeState(runState);
  appendLog('info', `OAuth账号已创建:${accountId}。`);
  return successOutcome();
}
