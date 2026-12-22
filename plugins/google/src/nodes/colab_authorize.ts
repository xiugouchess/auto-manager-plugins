import type { NodeOutcome, NodeRequest } from '@am/sdk';
import type { ControlNode } from '@am/compat';
import { MODULE_SETTING_COLAB_AUTH_ENABLED, NODE_COLAB_AUTHORIZE } from '../contract.ts';
import {
  ERR_COLAB_CALLBACK_CODE_PENDING,
  extractStateFromAuthURL,
  isColabCallbackURL,
  parseColabCallbackCode,
} from '../colabauth/callback.ts';
import {
  ERR_COLAB_INVALID_REFRESH_TOKEN,
  beginColabOAuth,
  verifyColabRefreshToken,
  type ColabResult,
} from '../colabauth/oauth.ts';
import {
  STATE_COLAB_REFRESH_TOKEN,
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  getProxyBinding,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  googleSavedColabRt,
  proxyURLFromBinding,
  requireAccountBinding,
  requireBrowserNode,
  setGoogleColabRt,
  setStateString,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { confirmGoogleIdentifierAndWait, selectGoogleAccountAndWait } from './account_chooser.ts';
import { submitGoogleIdentifier } from './fill_identifier.ts';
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
  googleRuntimeRecoveryEmailValue,
  submitGoogleRecoveryEmail,
  tryGoogleTwoFA,
  trySelectGoogleAuthenticator,
  trySelectGoogleRecoveryEmail,
  waitGoogleManualContinue,
} from './login_challenge_actions.ts';
import {
  GOOGLE_LOGIN_PAGE,
  googleLoginPageLabel,
  googlePhoneTerminalError,
  probeGoogleLoginPage,
  waitGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import { googleLoginRouteOutcome } from './login_route.ts';
import { waitGoogleOAuthNavigationCommitted } from './maintenance.ts';
import { openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';
import { continueGoogleOAuthConsent, proceedGoogleOAuthWarning } from './oauth_maintenance.ts';
import { verifyGoogleLoginNewPhone, verifyGoogleOriginalOrBoundPhone } from './phone_verification.ts';
import {
  BROWSER_TRANSITION_PENDING,
  BROWSER_TRANSITION_REACHED,
  runBrowserTransition,
} from './transition.ts';

function extractColabCallbackCode(probe: GoogleLoginPageProbe, expectedState: string): string {
  for (let i = probe.navigationHistory.length - 1; i >= 0; i--) {
    const historyURL = probe.navigationHistory[i].trim();
    if (!isColabCallbackURL(historyURL)) continue;
    try {
      return parseColabCallbackCode(historyURL, '', expectedState);
    } catch (err) {
      if (!errorMessage(err).includes(ERR_COLAB_CALLBACK_CODE_PENDING)) {
        throw err;
      }
    }
  }
  return parseColabCallbackCode(probe.url, probe.text, expectedState);
}

function captureColabCallbackCode(
  node: ControlNode,
  probe: GoogleLoginPageProbe,
  expectedState: string,
): string {
  let code = '';
  try {
    code = extractColabCallbackCode(probe, expectedState);
  } catch (err) {
    if (!errorMessage(err).includes(ERR_COLAB_CALLBACK_CODE_PENDING)) {
      throw err;
    }
    let lastErr: unknown = err;
    const transition = runBrowserTransition<string>(
      { timeoutMs: 15_000, pollIntervalMs: 500 },
      null,
      () => {
        const nextProbe = probeGoogleLoginPage(node);
        try {
          return extractColabCallbackCode(nextProbe, expectedState);
        } catch (parseErr) {
          lastErr = parseErr;
          if (!errorMessage(parseErr).includes(ERR_COLAB_CALLBACK_CODE_PENDING)) {
            throw parseErr;
          }
          return '';
        }
      },
      (extracted) => (extracted ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
    );
    if (!transition.matched || !transition.observation.trim()) {
      throw lastErr;
    }
    code = transition.observation.trim();
  }
  appendLog('info', '已捕获 Colab OAuth 授权码。');
  return code;
}

function driveGoogleColabOAuth(
  task: RuntimeTask,
  node: ControlNode,
  nodeId: string,
  expectedState: string,
): { code: string; failOutcome?: NodeOutcome } {
  const binding = requireAccountBinding();
  let probe: GoogleLoginPageProbe | null = null;
  let page = '';
  let hasProbe = false;

  for (let attempts = 0; attempts < 16; attempts++) {
    if (!hasProbe) {
      const waited = waitGoogleLoginPage(node);
      probe = waited.probe;
      page = waited.page;
    }
    hasProbe = false;
    const curProbe = probe!;
    switch (page) {
      case GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT: {
        appendLog('info', `Google Colab 授权需要选择账号，正在选择:${binding.account.email}。`);
        const next = selectGoogleAccountAndWait(node, curProbe, binding.account.email);
        probe = next.probe;
        page = next.page;
        hasProbe = true;
        break;
      }
      case GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER: {
        appendLog('info', `Google Colab 授权需要确认账号，正在确认:${binding.account.email}。`);
        const next = confirmGoogleIdentifierAndWait(node, curProbe, binding.account.email);
        probe = next.probe;
        page = next.page;
        hasProbe = true;
        break;
      }
      case GOOGLE_LOGIN_PAGE.OAUTH_WARNING:
        appendLog('info', 'Google Colab 授权出现未验证应用提示，正在继续。');
        proceedGoogleOAuthWarning(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.OAUTH_CONSENT:
        appendLog('info', 'Google Colab 授权确认页已打开，正在确认。');
        continueGoogleOAuthConsent(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.OAUTH_CALLBACK:
        return { code: captureColabCallbackCode(node, curProbe, expectedState) };
      case GOOGLE_LOGIN_PAGE.IDENTIFIER:
        submitGoogleIdentifier(node, binding.account.email);
        break;
      case GOOGLE_LOGIN_PAGE.PASSWORD: {
        const pwd = String(binding.account.password ?? '').trim();
        if (!pwd) {
          return {
            code: '',
            failOutcome: failedOutcome(new Error('Google 账号未保存密码，Colab 授权无法自动继续')),
          };
        }
        const next = submitGooglePasswordWithFallback(node, pwd);
        if (next.page === GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED) {
          return {
            code: '',
            failOutcome: failedOutcome(new Error('Google Colab 授权密码错误或已变更')),
          };
        }
        break;
      }
      case GOOGLE_LOGIN_PAGE.TWO_FA: {
        const twoFAResult = tryGoogleTwoFA(node, binding.account.email);
        if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.SUBMITTED) {
          break;
        }
        if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.REJECTED) {
          return {
            code: '',
            failOutcome: failedOutcome(
              new Error(twoFAResult.reason.trim() || 'Google 2FA 验证码连续验证被拒绝'),
            ),
          };
        }
        if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.ERROR) {
          return {
            code: '',
            failOutcome: failedOutcome(new Error(twoFAResult.reason.trim() || '执行 Google 2FA 验证失败')),
          };
        }
        appendLog('warn', 'Colab 授权需要二步验证，请在浏览器中完成并点击“继续登录”。');
        if (twoFAResult.reason) {
          appendLog('warn', `自动获取 Google 验证码失败:${twoFAResult.reason}`);
        }
        waitGoogleManualContinue();
        break;
      }
      case GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL: {
        const recoveryEmail = googleRuntimeRecoveryEmailValue();
        if (!recoveryEmail) {
          return {
            code: '',
            failOutcome: failedOutcome(
              new Error('Google Colab 授权需要确认辅助邮箱，但账号未配置辅助邮箱'),
            ),
          };
        }
        submitGoogleRecoveryEmail(node, recoveryEmail);
        break;
      }
      case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
        solveGoogleHumanVerification(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
        dismissGoogleRecoveryOptions(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
        dismissGoogleHomeAddress(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
        dismissGoogleProfilePicture(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
        dismissGooglePasskeyEnrollment(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
        dismissGoogleSelfiePrecollection(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.BIRTHDAY:
        completeGoogleBirthdayInterstitial(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
        return {
          code: '',
          failOutcome: failedOutcome(
            new Error(
              `Google Colab 授权手机验证触发限流（失败次数过多）: ${googlePhoneTerminalError(curProbe)}`,
            ),
          ),
        };
      case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
        return {
          code: '',
          failOutcome: failedOutcome(new Error('Google Colab 授权需要邮箱验证')),
        };
      case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
      case GOOGLE_LOGIN_PAGE.BOUND_PHONE:
        if (!verifyGoogleOriginalOrBoundPhone(node, curProbe, page)) {
          return {
            code: '',
            failOutcome: failedOutcome(
              new Error(`Google Colab 授权需要人工完成${googleLoginPageLabel(page)}`),
            ),
          };
        }
        break;
      case GOOGLE_LOGIN_PAGE.NEW_PHONE:
        if (!verifyGoogleLoginNewPhone(task, node)) {
          return {
            code: '',
            failOutcome: failedOutcome(new Error('Google Colab 授权需要人工完成新手机号验证')),
          };
        }
        break;
      case GOOGLE_LOGIN_PAGE.DEVICE_PROMPT:
      case GOOGLE_LOGIN_PAGE.SELECTION: {
        let selected = false;
        let selErr: unknown = null;
        try {
          selected = trySelectGoogleAuthenticator(node, page);
        } catch (err) {
          selErr = err;
        }
        if (!selected) {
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
        }
        if (!selected) {
          if (selErr) return { code: '', failOutcome: failedOutcome(selErr) };
          return {
            code: '',
            failOutcome: failedOutcome(
              new Error(`Google Colab 授权需要人工完成${googleLoginPageLabel(page)}`),
            ),
          };
        }
        break;
      }
      case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
        return {
          code: '',
          failOutcome: failedOutcome(
            new Error(`Google Colab 授权触发异常活动风控（账号已被强制登出）: ${curProbe.url}`),
          ),
        };
      case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
        return {
          code: '',
          failOutcome: failedOutcome(new Error('Google Colab 授权触发风控（无法验证您的身份）')),
        };
      case GOOGLE_LOGIN_PAGE.QR_CODE:
        return {
          code: '',
          failOutcome: failedOutcome(
            new Error(`Google Colab 授权触发风控（扫码验证）: ${curProbe.url}`),
          ),
        };
      case GOOGLE_LOGIN_PAGE.FACE_VERIFICATION:
      case GOOGLE_LOGIN_PAGE.DISABLED:
        return { code: '', failOutcome: googleLoginRouteOutcome(curProbe, page) };
      case GOOGLE_LOGIN_PAGE.COMPLETE:
        return {
          code: '',
          failOutcome: failedOutcome(new Error('Google Colab 授权页面返回网站首页，未完成授权')),
        };
      default: {
        const out = googleLoginRouteOutcome(curProbe, page);
        if (out.status === 'failed') return { code: '', failOutcome: out };
        return {
          code: '',
          failOutcome: failedOutcome(
            new Error(`Google Colab 授权遇到未预期页面(${googleLoginPageLabel(page)}): ${curProbe.url}`),
          ),
        };
      }
    }
    void nodeId;
  }
  return { code: '', failOutcome: failedOutcome(new Error('Google Colab 授权步骤超过上限')) };
}

export function tryGoogleColabAuthorizeWithSavedRT(task: RuntimeTask): NodeOutcome | null {
  const binding = requireAccountBinding();
  const savedRT = googleSavedColabRt();
  if (!savedRT) return null;
  const proxy = proxyURLFromBinding(getProxyBinding());
  setStateString(STATE_COLAB_REFRESH_TOKEN, '');
  appendLog('info', '检测到账号已保存 Colab RT，正在通过纯 HTTP 协议校验有效性（无需打开浏览器）。');
  let res: ColabResult;
  try {
    res = verifyColabRefreshToken(savedRT, { proxy: proxy || undefined });
  } catch (err) {
    if (errorMessage(err).includes(ERR_COLAB_INVALID_REFRESH_TOKEN)) {
      appendLog('warn', '账号已保存的 Colab RT 已失效，将回退通过浏览器重新授权。');
      return null;
    }
    return failedOutcome(err);
  }
  if (res.email && res.email.toLowerCase() !== String(binding.account.email ?? '').toLowerCase()) {
    appendLog(
      'warn',
      `账号已保存的 Colab RT 归属邮箱 ${res.email} 与目标账号 ${binding.account.email} 不一致，将回退重新授权。`,
    );
    return null;
  }
  const rt = (res.refreshToken || savedRT).trim();
  setStateString(STATE_COLAB_REFRESH_TOKEN, rt);
  if (rt !== savedRT) {
    setGoogleColabRt(rt);
  }
  appendLog('info', `已使用保存的 Colab RT 完成校验:${binding.account.email}。`);
  return {
    status: 'complete',
    resultMessage: 'Colab 授权已完成',
    signal: googleNextMaintenanceSignalAfter(task, NODE_COLAB_AUTHORIZE),
  };
}

export function executeColabAuthorizeViaBrowser(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  try {
    const node = requireBrowserNode();
    const binding = requireAccountBinding();
    const proxy = proxyURLFromBinding(getProxyBinding());
    setStateString(STATE_COLAB_REFRESH_TOKEN, '');
    appendLog('info', '正在生成 Colab OAuth PKCE 授权地址。');
    const session = beginColabOAuth({ proxy: proxy || undefined });
    const expectedState = extractStateFromAuthURL(session.authURL);
    appendLog('info', '正在打开 Google Colab 授权 OAuth 页面。');
    try {
      openGoogleURLWithNetworkProtocolRetry(node, session.authURL);
    } catch (err) {
      return failedOutcome(new Error(`打开 Google Colab 授权页面失败: ${errorMessage(err)}`));
    }
    waitGoogleOAuthNavigationCommitted(node);
    const { code, failOutcome } = driveGoogleColabOAuth(
      task,
      node,
      String(req.nodeId ?? ''),
      expectedState,
    );
    if (failOutcome) return failOutcome;
    const res = session.completeOAuth(code);
    if (res.email && res.email.toLowerCase() !== String(binding.account.email ?? '').toLowerCase()) {
      return failedOutcome(
        new Error(`Colab 授权邮箱 ${res.email} 与目标账号 ${binding.account.email} 不一致`),
      );
    }
    const rt = res.refreshToken.trim();
    if (!rt) {
      return failedOutcome(new Error('Colab 授权未返回有效的 refresh_token'));
    }
    setStateString(STATE_COLAB_REFRESH_TOKEN, rt);
    setGoogleColabRt(rt);
    appendLog('info', `Colab 授权已完成，已保存 RT:${binding.account.email}。`);
    return {
      status: 'complete',
      resultMessage: 'Colab 授权已完成',
      signal: googleNextMaintenanceSignalAfter(task, NODE_COLAB_AUTHORIZE),
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeColabAuthorize(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_COLAB_AUTH_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_COLAB_AUTHORIZE),
    };
  }
  try {
    const cachedOutcome = tryGoogleColabAuthorizeWithSavedRT(task);
    if (cachedOutcome) return cachedOutcome;
    return executeColabAuthorizeViaBrowser(req);
  } catch (err) {
    return failedOutcome(err);
  }
}
