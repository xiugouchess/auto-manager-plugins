import {
  browserClearProxy,
  browserOpenURL,
  browserSetProxy,
  proxyResolveEphemeralResin,
  type ControlNode,
} from '@am/compat';
import { MODULE_SETTING_QR_SWITCH_HK_PROXY } from '../contract.ts';
import {
  appendLog,
  errorMessage,
  firstNonEmptyString,
  getProxyBinding,
  googleModuleBool,
  googleProxyValidationTargets,
  proxyRuntimeStateSafe,
  stateValue,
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

export function googleQRSwitchHKProxyStateValue(task: RuntimeTask): string {
  return googleModuleBool(taskModuleConfig(task), MODULE_SETTING_QR_SWITCH_HK_PROXY) ? 'true' : '';
}

export function googleQRSwitchHKProxyEnabled(task: RuntimeTask): boolean {
  if (googleModuleBool(taskModuleConfig(task), MODULE_SETTING_QR_SWITCH_HK_PROXY)) {
    return true;
  }
  return stateValue(STATE_QR_SWITCH_HK_PROXY) === 'true';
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
): string {
  let hkProxy: ProxyBinding;
  try {
    hkProxy = proxyResolveEphemeralResin(
      GOOGLE_QR_SWITCH_HK_COUNTRY_CODE,
      googleProxyValidationTargets(),
    ) as ProxyBinding;
  } catch (err) {
    if (isGoogleQRResinUnavailableOrForbiddenError(err)) {
      appendLog('info', '当前账号未启用 Resin，跳过香港临时切换并保持原任务代理。');
      return page;
    }
    throw new Error(`获取 Resin 香港临时代理失败: ${errorMessage(err)}`);
  }
  if (!hkProxy.enabled) {
    throw new Error('Resin 返回的香港临时代理不可用');
  }

  const origProxy = (proxyRuntimeStateSafe()?.currentProxy as ProxyBinding | undefined) ?? getProxyBinding();
  try {
    browserSetProxy(hkProxy as Record<string, unknown>, node);
  } catch (err) {
    throw new Error(`临时切换浏览器到 Resin 香港代理失败: ${errorMessage(err)}`);
  }

  try {
    const exitDisplay = firstNonEmptyString(
      hkProxy.ipAddress as string | undefined,
      hkProxy.label,
      hkProxy.hideGatewayDetail ? '' : hkProxy.host,
    );
    appendLog(
      'info',
      `仅扫码验证页已临时切换 Resin 香港代理（出口:${exitDisplay}，不入冷却池/不记录），尝试切换其他验证方式。`,
    );

    let currentProbe = probe;
    let currentPage = page;
    if (currentPage === GOOGLE_LOGIN_PAGE.SELECTION && currentProbe.url.trim()) {
      try {
        browserOpenURL(currentProbe.url, node);
      } catch (err) {
        throw new Error(`切换香港临时代理后刷新验证方式选择页失败: ${errorMessage(err)}`);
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
    appendLog('info', `香港临时代理切换尝试后页面: page=${alt.page} url=${alt.probe.url.trim()}。`);
    return alt.page;
  } finally {
    try {
      restoreGoogleBrowserProxy(node, origProxy);
      appendLog('info', '扫码临时香港代理已切回原代理。');
    } catch (restoreErr) {
      const wrapped = new Error(`切回原浏览器代理失败: ${errorMessage(restoreErr)}`);
      appendLog('error', wrapped.message);
      throw wrapped;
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
