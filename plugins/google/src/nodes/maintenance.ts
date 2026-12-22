import type { NodeOutcome } from '@am/sdk';
import {
  browserGetState,
  httpRequest,
  type ControlNode,
} from '@am/compat';
import {
  MODULE_SETTING_PASSWORD_CHANGE_MODE,
  MODULE_SETTING_TWO_FACTOR_ALLOW_BIND_PHONE,
  NODE_CHANGE_PASSWORD,
  NODE_CHANGE_TWO_FACTOR,
  NODE_CLEAR_SECURITY_ALERTS,
  NODE_ENSURE_TWO_FACTOR_ENABLED,
  NODE_KEEP_ALIVE,
  NODE_REVOKE_ANTIGRAVITY,
  NODE_SIGNOUT_MOBILE_DEVICES,
  PASSWORD_CHANGE_MODE_OFF,
  WORKFLOW_ANTIGRAVITY_APPEAL,
  FAMILY_EXECUTION_RANGE_REMOVE,
  isGoogleFamilyWorkflow,
} from '../contract.ts';
import { familyExecutionRange } from '../config/manual_add_account.ts';
import {
  appendLog,
  errorMessage,
  failedOutcome,
  getProxyBinding,
  googleDeviceSignoutStageLabel,
  googleModuleBool,
  googleModuleString,
  googleNextMaintenanceSignalAfter,
  googleProxyValidationTargets,
  nodeOrder,
  requireAccountBinding,
  requireBrowserNode,
  taskModuleConfig,
  type ProxyBinding,
  type RuntimeTask,
  type TaskNodeItem,
} from '../runtime.ts';
import { confirmGoogleIdentifier, selectGoogleAccount } from './account_chooser.ts';
import { completeGoogleForcePasswordChange } from './change_password.ts';
import { submitGooglePasswordWithFallback } from './fill_password.ts';
import { solveGoogleHumanVerification } from './human_verification.ts';
import {
  GOOGLE_TWO_FA_STATUS,
  completeGoogleBirthdayInterstitial,
  dismissGoogleHomeAddress,
  dismissGooglePasskeyEnrollment,
  dismissGoogleProfilePicture,
  dismissGoogleRecoveryOptions,
  dismissGoogleSelfiePrecollection,
  dismissGoogleWorkspaceTerms,
  googleRuntimeRecoveryEmailValue,
  hasGoogleChallengeAlternateOption,
  submitGoogleRecoveryEmail,
  tryGoogleTwoFA,
  trySelectGoogleAuthenticator,
  trySelectGoogleRecoveryEmail,
} from './login_challenge_actions.ts';
import {
  GOOGLE_LOGIN_PAGE,
  classifyGoogleLoginPage,
  googleLoginPageIsComplete,
  googleLoginPageLabel,
  googleLoginURLPath,
  googlePhoneTerminalError,
  isGoogleIdentityVerificationRequired,
  isGoogleInsecureBrowserRejected,
  isGoogleMyAccountHost,
  isGoogleUnusualActivityRejected,
  probeGoogleLoginPage,
  waitGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import {
  getGoogleBrowserState,
  openGoogleURLWithNetworkProtocolRetry,
} from './navigation_error.ts';
import { runBrowserTransition, BROWSER_TRANSITION_PENDING, BROWSER_TRANSITION_REACHED } from './transition.ts';

export const GOOGLE_IDENTITY_VERIFICATION_MESSAGE = 'Google 无法验证您的身份，请稍后再试';

function proxyURLFromBinding(binding: ProxyBinding | null): string {
  if (!binding?.enabled || !binding.host || !binding.port) return '';
  const scheme = String(binding.scheme ?? 'http').trim() || 'http';
  let auth = '';
  if (binding.username || binding.password) {
    auth = `${encodeURIComponent(String(binding.username ?? ''))}:${encodeURIComponent(String(binding.password ?? ''))}@`;
  }
  return `${scheme}://${auth}${binding.host}:${binding.port}`;
}

export function probeGoogleCurrentProxyHealth(extraTargets: string[] = []): void {
  const binding = getProxyBinding();
  if (!binding?.enabled) return;
  const proxy = proxyURLFromBinding(binding);
  const targets = [...googleProxyValidationTargets(), ...extraTargets];
  for (const target of targets) {
    try {
      const res = httpRequest({
        method: 'GET',
        url: target,
        proxy: proxy || undefined,
        timeoutMs: 8000,
        followRedirects: true,
      });
      if (res.status > 0) return;
    } catch {
      // try next target
    }
  }
  throw new Error('代理连通性探活失败');
}

export function waitGoogleMaintenanceNavigationCommitted(node: ControlNode, targetURL: string): void {
  const targetPath = googleLoginURLPath(targetURL).replace(/\/+$/, '');
  if (!targetPath) return;
  const navRefreshed = { done: false };
  try {
    runBrowserTransition(
      { timeoutMs: 20_000, pollIntervalMs: 500 },
      null,
      () => {
        const state = getGoogleBrowserState(node, navRefreshed);
        if (String(state.pendingUrl ?? '').trim()) return false;
        const curURL = String(state.url ?? '');
        if (!isGoogleMyAccountHost(curURL)) return true;
        const currentPath = googleLoginURLPath(curURL).replace(/\/+$/, '');
        return (
          currentPath === targetPath ||
          currentPath.startsWith(`${targetPath}/`) ||
          currentPath === '/intro' ||
          currentPath.startsWith('/intro/')
        );
      },
      (committed) => (committed ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
    );
  } catch (err) {
    throw new Error(`等待 Google 维护页面跳转提交失败: ${errorMessage(err)}`);
  }
}

export function waitGoogleOAuthNavigationCommitted(node: ControlNode): void {
  const navRefreshed = { done: false };
  try {
    runBrowserTransition(
      { timeoutMs: 20_000, pollIntervalMs: 500 },
      null,
      () => {
        const state = getGoogleBrowserState(node, navRefreshed);
        if (String(state.pendingUrl ?? '').trim()) return false;
        const curURL = String(state.url ?? '').trim();
        if (!curURL || curURL.toLowerCase() === 'about:blank') return false;
        return !googleLoginPageIsComplete(curURL);
      },
      (committed) => (committed ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
    );
  } catch (err) {
    throw new Error(`等待 Google OAuth 授权页跳转提交失败: ${errorMessage(err)}`);
  }
}

export function openGoogleMaintenancePage(
  targetURL: string,
): { node: ControlNode; probe: GoogleLoginPageProbe; page: string } {
  const node = requireBrowserNode();
  try {
    openGoogleURLWithNetworkProtocolRetry(node, targetURL);
  } catch (err) {
    throw new Error(`打开 Google 维护页面失败: ${errorMessage(err)}`);
  }
  try {
    waitGoogleMaintenanceNavigationCommitted(node, targetURL);
  } catch (err) {
    try {
      probeGoogleCurrentProxyHealth();
    } catch (probeErr) {
      throw new Error(`等待 Google 维护页面跳转提交失败（${errorMessage(probeErr)}）`);
    }
    throw err;
  }
  const { probe, page } = waitGoogleLoginPage(node);
  return { node, probe, page };
}

export function resolveGoogleMaintenanceIdentityChallenge(
  node: ControlNode,
  initialProbe: GoogleLoginPageProbe,
  initialPage: string,
): { probe: GoogleLoginPageProbe; page: string; identityException: boolean } {
  let probe = initialProbe;
  let page = initialPage;
  let forcePasswordChanged = false;
  for (let attempts = 0; attempts < 12; attempts++) {
    if (isGoogleUnusualActivityRejected(probe) || page === GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY) {
      throw new Error(`Google 账号因异常活动触发风控（已被强制登出）: ${probe.url}`);
    }
    if (isGoogleInsecureBrowserRejected(probe)) {
      throw new Error(`Google 判定当前浏览器或环境不安全: ${probe.url}`);
    }
    if (isGoogleIdentityVerificationRequired(probe)) {
      return { probe, page, identityException: true };
    }
    switch (page) {
      case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
        return { probe, page, identityException: true };
      case GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED:
        throw new Error('Google 二次验证密码错误或已变更');
      case GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT: {
        const binding = requireAccountBinding();
        selectGoogleAccount(node, binding.account.email);
        break;
      }
      case GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER: {
        const binding = requireAccountBinding();
        confirmGoogleIdentifier(node, probe, binding.account.email);
        break;
      }
      case GOOGLE_LOGIN_PAGE.PASSWORD: {
        const binding = requireAccountBinding();
        const password = String(binding.account.password ?? '').trim();
        if (!password) {
          throw new Error('Google 二次验证需要当前账号密码');
        }
        const next = submitGooglePasswordWithFallback(node, password);
        probe = next.probe;
        page = next.page;
        continue;
      }
      case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
      case GOOGLE_LOGIN_PAGE.BOUND_PHONE: {
        if (!hasGoogleChallengeAlternateOption(node, probe.text)) {
          return { probe, page, identityException: false };
        }
        let switched = false;
        try {
          switched = trySelectGoogleAuthenticator(node, page);
        } catch {
          switched = false;
        }
        if (!switched) {
          try {
            const recoveryEmail = googleRuntimeRecoveryEmailValue();
            if (recoveryEmail) {
              let currentPage: string = page;
              try {
                currentPage = waitGoogleLoginPage(node).page;
              } catch {
                // keep page
              }
              if (currentPage === GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL) {
                switched = true;
              } else if (trySelectGoogleRecoveryEmail(node, currentPage)) {
                switched = true;
              }
            }
          } catch {
            // ignore
          }
        }
        if (!switched) {
          try {
            const curProbe = probeGoogleLoginPage(node);
            const curPage = classifyGoogleLoginPage(curProbe);
            if (isGoogleUnusualActivityRejected(curProbe) || curPage === GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY) {
              throw new Error(`Google 账号因异常活动触发风控（已被强制登出）: ${curProbe.url}`);
            }
            if (isGoogleIdentityVerificationRequired(curProbe) || curPage === GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED) {
              return { probe: curProbe, page: curPage, identityException: true };
            }
          } catch (err) {
            if (errorMessage(err).includes('异常活动')) throw err;
          }
          return { probe, page, identityException: false };
        }
        break;
      }
      case GOOGLE_LOGIN_PAGE.DEVICE_PROMPT:
      case GOOGLE_LOGIN_PAGE.SELECTION:
      case GOOGLE_LOGIN_PAGE.SECURITY_KEY:
      case GOOGLE_LOGIN_PAGE.SECURITY_CODE:
      case GOOGLE_LOGIN_PAGE.BACKUP_CODE: {
        let selected = false;
        let switchErr: unknown = null;
        try {
          selected = trySelectGoogleAuthenticator(node, page);
        } catch (err) {
          switchErr = err;
        }
        if (!selected) {
          try {
            const recoveryEmail = googleRuntimeRecoveryEmailValue();
            if (recoveryEmail) {
              let currentPage: string = page;
              try {
                currentPage = waitGoogleLoginPage(node).page;
              } catch {
                // keep page
              }
              if (currentPage === GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL) {
                selected = true;
              } else if (trySelectGoogleRecoveryEmail(node, currentPage)) {
                selected = true;
              }
            }
          } catch {
            // ignore
          }
        }
        if (!selected) {
          if (switchErr) throw switchErr;
          throw new Error('Google 二次验证需要人工确认或未提供身份验证器选项');
        }
        break;
      }
      case GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL: {
        const recoveryEmail = googleRuntimeRecoveryEmailValue();
        if (!recoveryEmail) {
          throw new Error('Google 二次验证需要确认辅助邮箱，但账号未配置辅助邮箱');
        }
        submitGoogleRecoveryEmail(node, recoveryEmail);
        break;
      }
      case GOOGLE_LOGIN_PAGE.TWO_FA: {
        const binding = requireAccountBinding();
        const twoFAResult = tryGoogleTwoFA(node, binding.account.email);
        if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.SUBMITTED) {
          break;
        }
        if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.REJECTED) {
          throw new Error(twoFAResult.reason.trim() || 'Google 2FA 验证码连续验证被拒绝');
        }
        if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.ERROR) {
          throw new Error(twoFAResult.reason.trim() || '执行 Google 2FA 验证失败');
        }
        if (twoFAResult.reason) {
          throw new Error(`Google 身份验证器验证码不可用: ${twoFAResult.reason}`);
        }
        throw new Error('Google 身份验证器验证码不可用');
      }
      case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
        solveGoogleHumanVerification(node, probe);
        break;
      case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
        try {
          dismissGooglePasskeyEnrollment(node, probe);
        } catch (err) {
          throw new Error(`跳过 Google 通行密钥引导页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.WORKSPACE_TERMS:
        try {
          dismissGoogleWorkspaceTerms(node, probe);
        } catch (err) {
          throw new Error(`确认 Google Workspace 服务条款页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.FORCE_PASSWORD_CHANGE:
        if (forcePasswordChanged) {
          throw new Error(`提交 Google 强制修改密码后仍停留在改密页面: ${probe.url}`);
        }
        completeGoogleForcePasswordChange(node, probe);
        forcePasswordChanged = true;
        break;
      case GOOGLE_LOGIN_PAGE.BIRTHDAY:
        try {
          completeGoogleBirthdayInterstitial(node, probe);
        } catch (err) {
          throw new Error(`处理 Google 生日信息补全页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
        try {
          dismissGoogleSelfiePrecollection(node, probe);
        } catch (err) {
          throw new Error(`跳过 Google 自拍登录引导页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
        try {
          dismissGoogleRecoveryOptions(node, probe);
        } catch (err) {
          throw new Error(`跳过 Google 恢复信息确认页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
        try {
          dismissGoogleHomeAddress(node, probe);
        } catch (err) {
          throw new Error(`跳过 Google 家庭住址引导页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
        try {
          dismissGoogleProfilePicture(node, probe);
        } catch (err) {
          throw new Error(`跳过 Google 头像引导页失败: ${errorMessage(err)}`);
        }
        break;
      case GOOGLE_LOGIN_PAGE.QR_CODE:
        throw new Error('Google 二次验证触发登录风控（仅支持扫码验证）');
      case GOOGLE_LOGIN_PAGE.FACE_VERIFICATION:
        throw new Error('Google 二次验证需要人脸验证');
      case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
        throw new Error(`Google 二次验证手机验证触发限流（失败次数过多）: ${googlePhoneTerminalError(probe)}`);
      case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
        throw new Error('Google 二次验证需要邮箱验证码');
      case GOOGLE_LOGIN_PAGE.DISABLED:
        throw new Error('Google 账号已被停用');
      case GOOGLE_LOGIN_PAGE.UNSUPPORTED:
        throw new Error(`Google 二次验证需要人工完成${googleLoginPageLabel(page)}`);
      default:
        return { probe, page, identityException: false };
    }
    const next = waitGoogleLoginPage(node);
    probe = next.probe;
    page = next.page;
  }
  throw new Error('Google 身份验证页面未完成');
}

export function isGoogleMaintenanceChallengePage(page: string): boolean {
  switch (page) {
    case GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT:
    case GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER:
    case GOOGLE_LOGIN_PAGE.PASSWORD:
    case GOOGLE_LOGIN_PAGE.TWO_FA:
    case GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL:
    case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
    case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
    case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
    case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
    case GOOGLE_LOGIN_PAGE.WORKSPACE_TERMS:
    case GOOGLE_LOGIN_PAGE.FORCE_PASSWORD_CHANGE:
    case GOOGLE_LOGIN_PAGE.BIRTHDAY:
    case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
    case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
    case GOOGLE_LOGIN_PAGE.DEVICE_PROMPT:
    case GOOGLE_LOGIN_PAGE.SELECTION:
    case GOOGLE_LOGIN_PAGE.SECURITY_KEY:
    case GOOGLE_LOGIN_PAGE.SECURITY_CODE:
    case GOOGLE_LOGIN_PAGE.BACKUP_CODE:
    case GOOGLE_LOGIN_PAGE.QR_CODE:
    case GOOGLE_LOGIN_PAGE.FACE_VERIFICATION:
    case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
    case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
    case GOOGLE_LOGIN_PAGE.DISABLED:
    case GOOGLE_LOGIN_PAGE.UNSUPPORTED:
    case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
    case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
    case GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED:
      return true;
    default:
      return false;
  }
}

export function isGoogleMaintenancePhoneChallengePage(page: string): boolean {
  return (
    page === GOOGLE_LOGIN_PAGE.NEW_PHONE ||
    page === GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE ||
    page === GOOGLE_LOGIN_PAGE.BOUND_PHONE
  );
}

export function googleExceptionOutcome(message: string): NodeOutcome {
  return {
    status: 'complete',
    resultCode: 'exception',
    resultMessage: message.trim(),
  };
}

export function googleChangePasswordPhoneExceptionOutcome(task: RuntimeTask, originalPhone: boolean): NodeOutcome {
  let message: string;
  if (originalPhone) {
    message = '修改密码需要原手机';
    appendLog('warn', '修改密码需要原手机验证，跳过本步并继续后续维护段。');
  } else {
    message = '修改密码需要绑定手机';
    appendLog('warn', '修改密码需要绑定新手机号，跳过本步并继续后续维护段。');
  }
  const outcome = googleExceptionOutcome(message);
  outcome.signal = googleNextMaintenanceSignalAfter(task, NODE_CHANGE_PASSWORD);
  return outcome;
}

export function googleIdentityExceptionOutcome(
  task: RuntimeTask,
  nodeId: string,
  stageLabel: string,
): NodeOutcome {
  const label = stageLabel.trim();
  appendLog('warn', `Google 暂时无法验证账号身份，跳过${label}并继续后续维护段。`);
  let message = GOOGLE_IDENTITY_VERIFICATION_MESSAGE;
  if (label) {
    message = `${label}异常：${GOOGLE_IDENTITY_VERIFICATION_MESSAGE}`;
  }
  const outcome = googleExceptionOutcome(message);
  outcome.signal = googleNextMaintenanceSignalAfter(task, nodeId);
  return outcome;
}

export function googleEnsureTwoFactorPhoneExceptionOutcome(
  task: RuntimeTask,
  nodeId: string,
  stageLabel: string,
  originalPhone: boolean,
): NodeOutcome {
  const label = stageLabel.trim() || '开启2FA';
  let message: string;
  if (originalPhone) {
    message = `${label}需要原手机`;
    appendLog('warn', `${label}需要原手机验证，跳过本步并继续后续维护段（不影响密码修改）。`);
  } else {
    message = `${label}需要绑定手机`;
    const cfg = taskModuleConfig(task);
    if (googleModuleBool(cfg, MODULE_SETTING_TWO_FACTOR_ALLOW_BIND_PHONE) && !task.config?.sms?.enabled) {
      appendLog('warn', `${label}需要绑定新手机号，但未启用短信服务，跳过本步并继续后续维护段（不影响密码修改）。`);
    } else {
      appendLog('warn', `${label}需要绑定新手机号，但未开启「允许绑定手机」，跳过本步并继续后续维护段（不影响密码修改）。`);
    }
  }
  const outcome = googleExceptionOutcome(message);
  outcome.signal = googleNextMaintenanceSignalAfter(task, nodeId);
  return outcome;
}

export function googleEnsureTwoFactorRiskExceptionOutcome(task: RuntimeTask): NodeOutcome {
  const cfg = taskModuleConfig(task);
  const passwordMode = googleModuleString(cfg, MODULE_SETTING_PASSWORD_CHANGE_MODE);
  const skipPasswordChange = passwordMode !== '' && passwordMode !== PASSWORD_CHANGE_MODE_OFF;
  if (skipPasswordChange) {
    appendLog('warn', '开启 2FA 遇到账号风控，跳过密码修改并继续后续维护段。');
    const outcome = googleExceptionOutcome('开启2FA遇到账号风控、跳过密码修改');
    outcome.signal = googleNextMaintenanceSignalAfter(task, NODE_CHANGE_PASSWORD);
    return outcome;
  }
  appendLog('warn', '开启 2FA 遇到账号风控，继续后续维护段。');
  const outcome = googleExceptionOutcome('开启2FA遇到账号风控');
  outcome.signal = googleNextMaintenanceSignalAfter(task, NODE_ENSURE_TWO_FACTOR_ENABLED);
  return outcome;
}

export {
  browserGetState,
  failedOutcome,
  familyExecutionRange,
  FAMILY_EXECUTION_RANGE_REMOVE,
  isGoogleFamilyWorkflow,
  nodeOrder,
  WORKFLOW_ANTIGRAVITY_APPEAL,
  NODE_CHANGE_PASSWORD,
  NODE_CHANGE_TWO_FACTOR,
  NODE_CLEAR_SECURITY_ALERTS,
  NODE_ENSURE_TWO_FACTOR_ENABLED,
  NODE_KEEP_ALIVE,
  NODE_REVOKE_ANTIGRAVITY,
  NODE_SIGNOUT_MOBILE_DEVICES,
};
