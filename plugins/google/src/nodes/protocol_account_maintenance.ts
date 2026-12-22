import type { NodeOutcome, NodeRequest } from '@am/sdk';
import type { ControlNode, ProtocolResponse } from '@am/compat';
import {
  ACCOUNT_GCP_VERIFICATION_STATUS_UNVERIFIED,
  ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED,
  MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED,
  MODULE_SETTING_CHECK_GCP_ENABLED,
  MODULE_SETTING_CHECK_PLAY_REGION_ENABLED,
  MODULE_SETTING_CHECK_REGION_ENABLED,
  MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA,
  MODULE_SETTING_COLAB_AUTH_ENABLED,
  MODULE_SETTING_PASSWORD_CHANGE_MODE,
  MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED,
  MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED,
  MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED,
  NODE_ANTIGRAVITY_AUTHORIZE,
  NODE_CHECK_GCP,
  NODE_CHECK_REGION,
  NODE_COLAB_AUTHORIZE,
  NODE_ENSURE_TWO_FACTOR_ENABLED,
  NODE_REVOKE_ANTIGRAVITY,
  NODE_SIGNOUT_MOBILE_DEVICES,
  PASSWORD_CHANGE_MODE_OFF,
} from '../contract.ts';
import {
  appendLog,
  asTask,
  clearGoogleAntigravityRevokedState,
  clearGoogleFirstVerificationRequiredIfNeeded,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  googleModuleBool,
  googleModuleBoolDefault,
  googleModuleString,
  googleNextMaintenanceSignalAfter,
  googleSavedGcpVerificationStatus,
  requireProtocolClient,
  setGoogleGcpVerificationStatus,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import {
  executeAntigravityAuthorizeViaBrowser,
  tryGoogleAntigravityAuthorizeWithSavedRT,
} from './antigravity_login.ts';
import { executeChangePassword } from './change_password.ts';
import { executeChangeTwoFactor, executeEnsureTwoFactorEnabled } from './change_two_factor.ts';
import { executeCheckGCP, runGoogleGCPDirectVerification } from './check_gcp.ts';
import {
  checkGoogleAccountRegionInBrowser,
  checkGooglePlayRegionInBrowser,
  evaluateCachedGoogleAccountRegion,
  extractGoogleRegionFromHTML,
  finalizeGoogleAccountRegionResult,
  finalizeGooglePlayRegionResult,
} from './check_region.ts';
import {
  executeColabAuthorizeViaBrowser,
  tryGoogleColabAuthorizeWithSavedRT,
} from './colab_authorize.ts';
import {
  executeOAuthCallback,
  executeOAuthChooseAccount,
  executeOAuthConsent,
  executeOAuthOpenAuthorization,
  executeOAuthWarning,
} from './oauth_maintenance.ts';
import {
  canRotateGoogleProxy,
  isGoogleProxySwitchableError,
  switchGoogleLoginProxy,
} from './open_login_page.ts';
import {
  GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
  GOOGLE_PROTOCOL_POLICIES_BASE_URL,
  extractGoogleInitDataArray,
  googleProtocolHasBrowser,
  googleProtocolSyncedClient,
  googleProtocolWrapBrowserNode,
  protocolIsAuthRedirect,
  protocolNavigate,
} from './protocol_client.ts';
import { protocolInspectGooglePlayRegion } from './protocol_family_overview.ts';
import {
  isGoogleGCPProtocolProxyRetryableError,
  protocolProbeGCPCloudShell,
} from './protocol_gcp.ts';
import { executeRevokeAntigravity } from './revoke_antigravity.ts';
import {
  executeSignoutMobileDevices,
  googleDeviceSignoutTargetsFromModule,
  parseGoogleActiveDeviceSessions,
} from './signout_mobile_devices.ts';

const GOOGLE_ANTIGRAVITY_APP_NAME = 'Google Antigravity';

function tryProtocolCheckAccountRegion(
  req: NodeRequest,
  task: RuntimeTask,
  failOnChina: boolean,
): { summary: string; done: boolean } {
  const client = googleProtocolSyncedClient();
  if (!client) {
    return { summary: '', done: false };
  }
  appendLog('info', '正在通过 HTTP 协议查询 Google 账号关联地区。');
  const targetURL = `${GOOGLE_PROTOCOL_POLICIES_BASE_URL.replace(/\/+$/, '')}/country-association-form?hl=en&source=policies-site`;
  let resp: ProtocolResponse | undefined;
  let navErr: unknown = null;
  try {
    resp = protocolNavigate(client, targetURL);
  } catch (err) {
    navErr = err;
  }
  if (navErr && isGoogleProxySwitchableError(navErr) && canRotateGoogleProxy(task)) {
    try {
      const nextProxy = switchGoogleLoginProxy(req, task, { id: '' } as ControlNode);
      appendLog(
        'info',
        `HTTP 协议查询 Google 账号地区遇到代理异常，已切换新代理（出口:${firstNonEmptyString(nextProxy.ipAddress, nextProxy.label, nextProxy.host)}）并重试。`,
      );
      const refreshedClient = requireProtocolClient();
      resp = protocolNavigate(refreshedClient, targetURL);
      navErr = null;
    } catch (retryErr) {
      navErr = retryErr;
    }
  }
  if (navErr || !resp) {
    appendLog('warn', `HTTP 协议查询 Google 账号地区失败（${errorMessage(navErr)}），转入浏览器查询。`);
    return { summary: '', done: false };
  }
  if (protocolIsAuthRedirect(resp.finalUrl) || resp.status !== 200) {
    appendLog('info', 'Google 账号地区查询触发登录/验证跳转，转入浏览器处理。');
    return { summary: '', done: false };
  }
  const region = extractGoogleRegionFromHTML(resp.text());
  if (!region) {
    appendLog('warn', 'HTTP 协议未从页面提取到 Google 账号关联地区，转入浏览器复查。');
    return { summary: '', done: false };
  }
  return {
    summary: finalizeGoogleAccountRegionResult(region, failOnChina, true),
    done: true,
  };
}

function tryProtocolCheckPlayRegion(
  req: NodeRequest,
  task: RuntimeTask,
  failOnChina: boolean,
): { summary: string; done: boolean } {
  const client = googleProtocolSyncedClient();
  if (!client) {
    return { summary: '', done: false };
  }
  appendLog('info', '正在通过 HTTP 协议查询 Google Play 付款地区。');
  let playRes: { iso2: string; hasProfile: boolean } | undefined;
  let playErr: unknown = null;
  try {
    playRes = protocolInspectGooglePlayRegion(client);
  } catch (err) {
    playErr = err;
  }
  if (playErr && isGoogleProxySwitchableError(playErr) && canRotateGoogleProxy(task)) {
    try {
      const nextProxy = switchGoogleLoginProxy(req, task, { id: '' } as ControlNode);
      appendLog(
        'info',
        `HTTP 协议查询 Google Play 地区遇到代理异常，已切换新代理（出口:${firstNonEmptyString(nextProxy.ipAddress, nextProxy.label, nextProxy.host)}）并重试。`,
      );
      const refreshedClient = requireProtocolClient();
      playRes = protocolInspectGooglePlayRegion(refreshedClient);
      playErr = null;
    } catch (retryErr) {
      playErr = retryErr;
    }
  }
  if (playErr || !playRes) {
    appendLog('warn', `HTTP 协议查询 Google Play 地区失败（${errorMessage(playErr)}），转入浏览器查询。`);
    return { summary: '', done: false };
  }
  return {
    summary: finalizeGooglePlayRegionResult(playRes.iso2, playRes.hasProfile, failOnChina, true),
    done: true,
  };
}

export function executeProtocolCheckRegion(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const mod = taskModuleConfig(task);
  const wantAccountRegion = googleModuleBool(mod, MODULE_SETTING_CHECK_REGION_ENABLED);
  const wantPlayRegion = googleModuleBool(mod, MODULE_SETTING_CHECK_PLAY_REGION_ENABLED);
  if (!wantAccountRegion && !wantPlayRegion) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_REGION),
    };
  }
  const failOnChina = googleModuleBoolDefault(mod, MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA, true);
  const summaries: string[] = [];

  try {
    if (wantAccountRegion) {
      const cached = evaluateCachedGoogleAccountRegion(failOnChina);
      if (cached.cached) {
        summaries.push(cached.summary);
      } else {
        const proto = tryProtocolCheckAccountRegion(req, task, failOnChina);
        if (proto.done) {
          summaries.push(proto.summary);
        } else {
          const outcome = googleProtocolWrapBrowserNode(() => {
            const summary = checkGoogleAccountRegionInBrowser(failOnChina);
            return { status: 'complete', resultMessage: summary };
          });
          if (outcome.status !== 'complete') return outcome;
          if (outcome.resultMessage) summaries.push(outcome.resultMessage);
        }
      }
    }

    if (wantPlayRegion) {
      const proto = tryProtocolCheckPlayRegion(req, task, failOnChina);
      if (proto.done) {
        summaries.push(proto.summary);
      } else {
        const outcome = googleProtocolWrapBrowserNode(() => {
          const summary = checkGooglePlayRegionInBrowser(failOnChina);
          return { status: 'complete', resultMessage: summary };
        });
        if (outcome.status !== 'complete') return outcome;
        if (outcome.resultMessage) summaries.push(outcome.resultMessage);
      }
    }

    return {
      status: 'complete',
      resultMessage: summaries.join('，'),
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_REGION),
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeProtocolCheckGCP(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_CHECK_GCP_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_GCP),
    };
  }
  if (googleSavedGcpVerificationStatus() === ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED) {
    appendLog('info', '账号 GCP 验证状态已为已验证，跳过重复查询。');
    return {
      status: 'complete',
      resultMessage: 'GCP 已验证（跳过）',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_GCP),
    };
  }

  const client = googleProtocolSyncedClient();
  if (client) {
    appendLog('info', '正在通过 HTTP 协议检测 Google Cloud Shell 验证状态。');
    let probe: ReturnType<typeof protocolProbeGCPCloudShell> | undefined;
    let probeErr: unknown = null;
    try {
      probe = protocolProbeGCPCloudShell(client);
    } catch (err) {
      probeErr = err;
    }
    if (probeErr && isGoogleGCPProtocolProxyRetryableError(probeErr) && canRotateGoogleProxy(task)) {
      try {
        const nextProxy = switchGoogleLoginProxy(req, task, { id: '' } as ControlNode);
        appendLog(
          'info',
          `HTTP 协议检测 Google Cloud Shell 异常（${errorMessage(probeErr)}），已切换新代理（出口:${firstNonEmptyString(nextProxy.ipAddress, nextProxy.label, nextProxy.host)}）并重试协议探测。`,
        );
        const refreshedClient = requireProtocolClient();
        probe = protocolProbeGCPCloudShell(refreshedClient);
        probeErr = null;
      } catch (switchErr) {
        appendLog('warn', `HTTP 协议检测 Google Cloud Shell 异常后切换新代理失败: ${errorMessage(switchErr)}。`);
      }
    }
    if (!probeErr && probe) {
      if (!probe.needsVerify) {
        try {
          setGoogleGcpVerificationStatus(ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED);
          clearGoogleFirstVerificationRequiredIfNeeded();
        } catch {
          // ignore persistence error
        }
        appendLog(
          'info',
          googleProtocolHasBrowser()
            ? 'HTTP 协议检测 Google Cloud Shell 会话正常，无需验证。'
            : 'HTTP 协议检测 Google Cloud Shell 会话正常，无需验证（未启动浏览器）。',
        );
        return {
          status: 'complete',
          resultMessage: 'GCP 无需验证',
          signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_GCP),
        };
      }
      try {
        setGoogleGcpVerificationStatus(ACCOUNT_GCP_VERIFICATION_STATUS_UNVERIFIED);
      } catch {
        // ignore
      }
      if (probe.uplevelUri) {
        appendLog('info', 'HTTP 协议检测到 Google Cloud 需要账号验证，转入浏览器直开验证地址。');
        return googleProtocolWrapBrowserNode(() => runGoogleGCPDirectVerification(task, probe!.uplevelUri));
      }
    } else if (probeErr) {
      appendLog('warn', `HTTP 协议检测 Google Cloud Shell 失败（${errorMessage(probeErr)}），转入浏览器走控制台流程。`);
    }
  } else {
    appendLog('info', '未初始化协议客户端，转入浏览器走 GCP 控制台流程。');
  }

  return googleProtocolWrapBrowserNode(() => executeCheckGCP(req));
}

export function executeProtocolRevokeAntigravity(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED)) {
    return failedOutcome(new Error('反重力客户端下线未启用'));
  }
  if (!googleProtocolHasBrowser()) {
    const client = googleProtocolSyncedClient();
    if (client) {
      try {
        const resp = protocolNavigate(client, `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}/connections`);
        if (resp.status === 200 && !protocolIsAuthRedirect(resp.finalUrl)) {
          const ds1 = extractGoogleInitDataArray(resp.text(), 'ds:1');
          if (!ds1.toLowerCase().includes(GOOGLE_ANTIGRAVITY_APP_NAME.toLowerCase())) {
            clearGoogleAntigravityRevokedState();
            appendLog('info', 'HTTP 协议预检：Google 账号未关联 Google Antigravity 客户端，跳过下线（未启动浏览器）。');
            return {
              status: 'complete',
              signal: googleNextMaintenanceSignalAfter(task, NODE_REVOKE_ANTIGRAVITY),
            };
          }
        }
      } catch (err) {
        return failedOutcome(err);
      }
    }
    appendLog('info', '检测到需执行反重力客户端下线，启动浏览器处理。');
  }
  return googleProtocolWrapBrowserNode(() => executeRevokeAntigravity(req));
}

export function executeProtocolSignoutMobileDevices(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const targets = googleDeviceSignoutTargetsFromModule(taskModuleConfig(task));
  if (!targets.any) {
    return failedOutcome(new Error('未启用登出手机设备或登出浏览器会话'));
  }
  const targetDesc = targets.targetDescription;
  if (!googleProtocolHasBrowser()) {
    const client = googleProtocolSyncedClient();
    if (client) {
      try {
        const resp = protocolNavigate(client, `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}/device-activity`);
        if (resp.status === 200 && !protocolIsAuthRedirect(resp.finalUrl)) {
          const activeDevices = parseGoogleActiveDeviceSessions(resp.text(), targets);
          if (activeDevices.length === 0) {
            appendLog('info', `HTTP 协议预检：Google 账号当前没有${targetDesc}，跳过登出（未启动浏览器）。`);
            return {
              status: 'complete',
              signal: googleNextMaintenanceSignalAfter(task, NODE_SIGNOUT_MOBILE_DEVICES),
            };
          }
        }
      } catch {
        // fallback to browser
      }
    }
    appendLog('info', `${targets.stageLabel}检测到${targetDesc}或需二次验证，启动浏览器处理。`);
  }
  return googleProtocolWrapBrowserNode(() => executeSignoutMobileDevices(req));
}

export function executeProtocolChangeTwoFactor(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED)) {
    return failedOutcome(new Error('Google 2FA 修改未启用'));
  }
  if (!googleProtocolHasBrowser()) {
    appendLog('info', '修改 Google 2FA 需要浏览器处理，正在启动浏览器。');
  }
  return googleProtocolWrapBrowserNode(() => executeChangeTwoFactor(req));
}

export function executeProtocolEnsureTwoFactorEnabled(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED)) {
    return failedOutcome(new Error('检测并启用 Google 2FA 未启用'));
  }
  if (!googleProtocolHasBrowser()) {
    const client = googleProtocolSyncedClient();
    if (client) {
      try {
        const resp = protocolNavigate(client, `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}/signinoptions/twosv`);
        if (
          resp.status === 200 &&
          !protocolIsAuthRedirect(resp.finalUrl) &&
          resp.text().toLowerCase().includes('two-step-verification/backup-codes')
        ) {
          appendLog('info', 'HTTP 协议预检：Google 两步验证已开启，无需重复启用（未启动浏览器）。');
          return {
            status: 'complete',
            signal: googleNextMaintenanceSignalAfter(task, NODE_ENSURE_TWO_FACTOR_ENABLED),
          };
        }
      } catch {
        // fallback to browser
      }
    }
    appendLog('info', '检测到需在页面开启两步验证或触发验证，启动浏览器处理。');
  }
  return googleProtocolWrapBrowserNode(() => executeEnsureTwoFactorEnabled(req));
}

export function executeProtocolChangePassword(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const mode = googleModuleString(taskModuleConfig(task), MODULE_SETTING_PASSWORD_CHANGE_MODE);
  if (!mode || mode === PASSWORD_CHANGE_MODE_OFF) {
    return failedOutcome(new Error('Google 密码修改配置无效'));
  }
  if (!googleProtocolHasBrowser()) {
    appendLog('info', '修改 Google 密码需要浏览器处理，正在启动浏览器。');
  }
  return googleProtocolWrapBrowserNode(() => executeChangePassword(req));
}

export function executeProtocolOAuthOpenAuthorization(req: NodeRequest): NodeOutcome {
  return googleProtocolWrapBrowserNode(() => executeOAuthOpenAuthorization(req));
}

export function executeProtocolOAuthChooseAccount(req: NodeRequest): NodeOutcome {
  return googleProtocolWrapBrowserNode(() => executeOAuthChooseAccount(req));
}

export function executeProtocolOAuthWarning(req: NodeRequest): NodeOutcome {
  return googleProtocolWrapBrowserNode(() => executeOAuthWarning(req));
}

export function executeProtocolOAuthConsent(req: NodeRequest): NodeOutcome {
  return googleProtocolWrapBrowserNode(() => executeOAuthConsent(req));
}

export function executeProtocolOAuthCallback(req: NodeRequest): NodeOutcome {
  return googleProtocolWrapBrowserNode(() => executeOAuthCallback(req));
}

export function executeProtocolAntigravityAuthorize(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_ANTIGRAVITY_AUTHORIZE),
    };
  }
  try {
    const outcome = tryGoogleAntigravityAuthorizeWithSavedRT(task);
    if (outcome) return outcome;
  } catch (err) {
    return failedOutcome(err);
  }
  if (!googleProtocolHasBrowser()) {
    appendLog('info', '反重力授权需在浏览器完成 Google 同意页，正在启动浏览器。');
  }
  return googleProtocolWrapBrowserNode(() => executeAntigravityAuthorizeViaBrowser(req));
}

export function executeProtocolColabAuthorize(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_COLAB_AUTH_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_COLAB_AUTHORIZE),
    };
  }
  try {
    const outcome = tryGoogleColabAuthorizeWithSavedRT(task);
    if (outcome) return outcome;
  } catch (err) {
    return failedOutcome(err);
  }
  if (!googleProtocolHasBrowser()) {
    appendLog('info', 'Colab 授权需在浏览器完成 Google 同意页，正在启动浏览器。');
  }
  return googleProtocolWrapBrowserNode(() => executeColabAuthorizeViaBrowser(req));
}
