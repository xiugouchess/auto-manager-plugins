import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  ACCOUNT_RISK_STATUS_NORMAL,
  NODE_OAUTH_SAVE,
  isGoogleAccountWorkflow,
} from '../contract.ts';
import { OAuthClient } from '../oauth/oauth.ts';
import {
  STATE_MANUAL_ADD_OAUTH_CODE,
  STATE_MANUAL_ADD_REFRESH_TOKEN,
  STATE_MANUAL_ADD_STORED_CLIENT_ID,
  STATE_POST_LOGIN_FACE_SHOWN,
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  googleManualAddInput,
  googleNextMaintenanceSignalAfter,
  googleTransientAccount,
  incrementOAuthClientAuthorizedCountIfAvailable,
  saveGoogleAccount,
  setGoogleRiskStatus,
  setStateString,
  stateValue,
} from '../runtime.ts';

const googleManualAddOAuthClient = new OAuthClient();

export function executeOAuthExchange(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  try {
    const account = googleManualAddInput(task);
    const code = stateValue(STATE_MANUAL_ADD_OAUTH_CODE);
    if (!code) {
      return failedOutcome(new Error('授权码丢失'));
    }
    const credentials = googleManualAddOAuthClient.exchangeCode(
      account.clientID ?? '',
      account.clientSecret ?? '',
      code,
    );
    if (!credentials.refreshToken) {
      return failedOutcome(
        new Error(
          'Google 没有返回 refresh_token,请到 https://myaccount.google.com/permissions 移除该应用后重新授权',
        ),
      );
    }
    if (!credentials.accessToken) {
      return failedOutcome(new Error('Google 没有返回 access_token,无法核对授权邮箱'));
    }
    const authorized = googleManualAddOAuthClient.profile(credentials.accessToken);
    if (authorized.toLowerCase() !== account.email.toLowerCase()) {
      return failedOutcome(
        new Error(`浏览器里授权的是 ${authorized},与填写的 ${account.email} 不一致,凭据未保存`),
      );
    }
    setStateString(STATE_MANUAL_ADD_REFRESH_TOKEN, credentials.refreshToken);
    appendLog('info', `已换到 refresh_token,授权邮箱核对通过:${authorized}。`);
    return { status: 'complete' };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOAuthSave(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  try {
    const account = googleManualAddInput(task);
    const token = stateValue(STATE_MANUAL_ADD_REFRESH_TOKEN);
    if (!token) {
      return failedOutcome(new Error('refresh token 丢失'));
    }
    const transient = googleTransientAccount();
    try {
      saveGoogleAccount(task, {
        email: account.email,
        password: account.password,
        clientId: account.clientID,
        clientSecret: account.clientSecret,
        token,
        status: ACCOUNT_RISK_STATUS_NORMAL,
      });
    } catch (err) {
      return failedOutcome(new Error(`写入 Google 账号池失败: ${errorMessage(err)}`));
    }
    if (transient) {
      setGoogleRiskStatus(ACCOUNT_RISK_STATUS_NORMAL);
      setStateString(STATE_POST_LOGIN_FACE_SHOWN, '');
    }
    const storedClientID = stateValue(STATE_MANUAL_ADD_STORED_CLIENT_ID);
    if (storedClientID !== (account.clientID ?? '')) {
      try {
        incrementOAuthClientAuthorizedCountIfAvailable(account.clientID ?? '');
      } catch (err) {
        appendLog('warn', `更新 OAuth 客户端授权计数失败:${errorMessage(err)}`);
      }
    }
    const outcome: NodeOutcome = { status: 'complete' };
    const workflow = String(task.config?.runtime?.workflow ?? '').trim();
    if (isGoogleAccountWorkflow(workflow)) {
      outcome.signal = googleNextMaintenanceSignalAfter(task, NODE_OAUTH_SAVE);
    }
    return outcome;
  } catch (err) {
    return failedOutcome(err);
  }
}
