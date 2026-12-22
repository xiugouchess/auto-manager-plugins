import type { NodeOutcome, NodeRequest } from '@am/sdk';
import type { ControlNode } from '@am/compat';
import {
  ACCOUNT_ANTIGRAVITY_STATUS_NORMAL,
  ACCOUNT_ANTIGRAVITY_STATUS_ORIGINAL_PHONE_LOGIN,
  ACCOUNT_ANTIGRAVITY_STATUS_RISK_CONTROLLED,
  ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_NORMAL,
  ACCOUNT_RISK_STATUS_NORMAL,
  MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED,
  MODULE_SETTING_ANTIGRAVITY_SKIP_ACCOUNT_VERIFICATION,
  NODE_ANTIGRAVITY_AUTHORIZE,
} from '../contract.ts';
import {
  ERR_ANTIGRAVITY_CALLBACK_CODE_PENDING,
  extractStateFromAuthURL,
  isAntigravityCallbackURL,
  parseAntigravityCallbackCode,
} from '../antigravity/callback.ts';
import { VERIFICATION_STATUS } from '../antigravity/cloudcode.ts';
import { ERR_INVALID_REFRESH_TOKEN } from '../antigravity/oauth.ts';
import {
  beginAntigravityOAuth,
  verifyAntigravityRefreshToken,
  type AntigravityResult,
} from '../antigravity/probe.ts';
import {
  STATE_ANTIGRAVITY_REFRESH_TOKEN,
  STATE_ANTIGRAVITY_VERIFICATION_SKIPPED,
  STATE_POST_LOGIN_FACE_SHOWN,
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  getProxyBinding,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  googleSavedAntigravityRt,
  proxyURLFromBinding,
  requireAccountBinding,
  requireBrowserNode,
  setGoogleAntigravityRt,
  setGoogleAntigravityStatus,
  setGoogleAntigravityStatusAndVerification,
  setGoogleRiskStatus,
  setStateString,
  stateValue,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { confirmGoogleIdentifierAndWait, selectGoogleAccountAndWait } from './account_chooser.ts';
import {
  resolveGoogleAntigravityVerificationState,
  resolveGoogleAntigravityVerificationStatus,
} from './auto_provision.ts';
import {
  GOOGLE_SOMETHING_WENT_WRONG_RETRY_LIMIT,
  consumeSomethingWentWrongRetry,
  submitGoogleIdentifier,
} from './fill_identifier.ts';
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

function finalizeGoogleAntigravityAuthResult(
  task: RuntimeTask,
  targetEmail: string,
  res: AntigravityResult,
  probeErr: unknown,
  skipVerification: boolean,
  reusedSavedRT: boolean,
): NodeOutcome {
  if (res.email && res.email.toLowerCase() !== targetEmail.toLowerCase()) {
    return failedOutcome(new Error(`反重力授权邮箱 ${res.email} 与目标账号 ${targetEmail} 不一致`));
  }
  const rt = res.refreshToken.trim();
  if (rt) {
    setStateString(STATE_ANTIGRAVITY_REFRESH_TOKEN, rt);
    if (!reusedSavedRT) {
      setGoogleAntigravityRt(rt);
    }
  }

  if (
    res.status === VERIFICATION_STATUS.FIRST_REQUIRED ||
    res.status === VERIFICATION_STATUS.SECOND_REQUIRED ||
    res.status === VERIFICATION_STATUS.BANNED
  ) {
    const resolvedStatus = resolveGoogleAntigravityVerificationStatus(res.status);
    const resolvedVerification = resolveGoogleAntigravityVerificationState(res.status);
    try {
      setGoogleAntigravityStatusAndVerification(resolvedStatus, resolvedVerification);
    } catch {
      // ignore
    }
    let detail = resolvedStatus;
    if (res.verificationURL) {
      detail += ` (${res.verificationURL})`;
    }
    if (skipVerification) {
      setStateString(STATE_ANTIGRAVITY_VERIFICATION_SKIPPED, 'true');
      if (rt) {
        appendLog('warn', `反重力返回需要账号验证，已按「跳过账号验证」设置保存 RT 并继续运行: ${detail}`);
      } else {
        appendLog('warn', `反重力返回需要账号验证，已按「跳过账号验证」设置继续运行: ${detail}`);
      }
      return {
        status: 'complete',
        resultMessage: '反重力授权需要账号验证（已跳过）',
        signal: googleNextMaintenanceSignalAfter(task, NODE_ANTIGRAVITY_AUTHORIZE),
      };
    }
    return failedOutcome(new Error(`反重力授权触发验证风控: ${detail}`));
  }

  if (probeErr) {
    return failedOutcome(probeErr);
  }
  if (!rt) {
    return failedOutcome(new Error('反重力授权未返回有效的 refresh_token'));
  }
  if (res.status === VERIFICATION_STATUS.NORMAL || !skipVerification) {
    setGoogleAntigravityStatusAndVerification(
      ACCOUNT_ANTIGRAVITY_STATUS_NORMAL,
      ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_NORMAL,
    );
  }
  if (skipVerification && res.status !== VERIFICATION_STATUS.NORMAL) {
    setStateString(STATE_ANTIGRAVITY_VERIFICATION_SKIPPED, 'true');
  }
  if (stateValue(STATE_POST_LOGIN_FACE_SHOWN) === 'true') {
    setGoogleRiskStatus(ACCOUNT_RISK_STATUS_NORMAL);
    setStateString(STATE_POST_LOGIN_FACE_SHOWN, '');
  }
  if (reusedSavedRT) {
    appendLog('info', `已使用保存的反重力 RT 完成状态与额度校验:${targetEmail}。`);
  } else {
    appendLog('info', `反重力授权已完成，已保存 RT:${targetEmail}。`);
  }
  return {
    status: 'complete',
    resultMessage: '反重力授权已完成',
    signal: googleNextMaintenanceSignalAfter(task, NODE_ANTIGRAVITY_AUTHORIZE),
  };
}

function extractAntigravityCallbackCode(probe: GoogleLoginPageProbe, expectedState: string): string {
  for (let i = probe.navigationHistory.length - 1; i >= 0; i--) {
    const historyURL = probe.navigationHistory[i].trim();
    if (!isAntigravityCallbackURL(historyURL)) continue;
    try {
      return parseAntigravityCallbackCode(historyURL, '', expectedState);
    } catch (err) {
      if (!errorMessage(err).includes(ERR_ANTIGRAVITY_CALLBACK_CODE_PENDING)) {
        throw err;
      }
    }
  }
  return parseAntigravityCallbackCode(probe.url, probe.text, expectedState);
}

function captureAntigravityCallbackCode(
  node: ControlNode,
  probe: GoogleLoginPageProbe,
  expectedState: string,
): string {
  let code = '';
  try {
    code = extractAntigravityCallbackCode(probe, expectedState);
  } catch (err) {
    if (!errorMessage(err).includes(ERR_ANTIGRAVITY_CALLBACK_CODE_PENDING)) {
      throw err;
    }
    let lastErr: unknown = err;
    const transition = runBrowserTransition<string>(
      { timeoutMs: 15_000, pollIntervalMs: 500 },
      null,
      () => {
        const nextProbe = probeGoogleLoginPage(node);
        try {
          return extractAntigravityCallbackCode(nextProbe, expectedState);
        } catch (parseErr) {
          lastErr = parseErr;
          if (!errorMessage(parseErr).includes(ERR_ANTIGRAVITY_CALLBACK_CODE_PENDING)) {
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
  appendLog('info', '已捕获反重力 OAuth 授权码。');
  return code;
}

function driveGoogleAntigravityOAuth(
  task: RuntimeTask,
  node: ControlNode,
  nodeId: string,
  authURL: string,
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
        appendLog('info', `Google 反重力授权需要选择账号，正在选择:${binding.account.email}。`);
        const next = selectGoogleAccountAndWait(node, curProbe, binding.account.email);
        probe = next.probe;
        page = next.page;
        hasProbe = true;
        break;
      }
      case GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER: {
        appendLog('info', `Google 反重力授权需要确认账号，正在确认:${binding.account.email}。`);
        const next = confirmGoogleIdentifierAndWait(node, curProbe, binding.account.email);
        probe = next.probe;
        page = next.page;
        hasProbe = true;
        break;
      }
      case GOOGLE_LOGIN_PAGE.OAUTH_WARNING:
        appendLog('info', 'Google 反重力授权出现未验证应用提示，正在继续。');
        proceedGoogleOAuthWarning(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.OAUTH_CONSENT:
        appendLog('info', 'Google 反重力授权确认页已打开，正在确认。');
        continueGoogleOAuthConsent(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.OAUTH_CALLBACK:
        return { code: captureAntigravityCallbackCode(node, curProbe, expectedState) };
      case GOOGLE_LOGIN_PAGE.IDENTIFIER:
        submitGoogleIdentifier(node, binding.account.email);
        break;
      case GOOGLE_LOGIN_PAGE.PASSWORD: {
        const pwd = String(binding.account.password ?? '').trim();
        if (!pwd) {
          return {
            code: '',
            failOutcome: failedOutcome(new Error('Google 账号未保存密码，反重力授权无法自动继续')),
          };
        }
        const next = submitGooglePasswordWithFallback(node, pwd);
        if (next.page === GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED) {
          return {
            code: '',
            failOutcome: failedOutcome(new Error('Google 反重力授权密码错误或已变更')),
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
        appendLog('warn', '反重力授权需要二步验证，请在浏览器中完成并点击“继续登录”。');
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
              new Error('Google 反重力授权需要确认辅助邮箱，但账号未配置辅助邮箱'),
            ),
          };
        }
        submitGoogleRecoveryEmail(node, recoveryEmail);
        break;
      }
      case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
        solveGoogleHumanVerification(node, curProbe);
        break;
      case GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG: {
        const retry = consumeSomethingWentWrongRetry();
        if (!retry.ok) {
          return {
            code: '',
            failOutcome: failedOutcome(
              new Error(`Google 反重力授权页面持续出现临时异常（Something went wrong）: ${curProbe.url}`),
            ),
          };
        }
        appendLog(
          'warn',
          `Google 反重力授权页遇到临时异常（Something went wrong），正在重新打开授权页重试（第 ${retry.attempt}/${GOOGLE_SOMETHING_WENT_WRONG_RETRY_LIMIT} 次重试）。`,
        );
        try {
          openGoogleURLWithNetworkProtocolRetry(node, authURL);
        } catch (err) {
          return {
            code: '',
            failOutcome: failedOutcome(new Error(`重新打开 Google 反重力授权页面失败: ${errorMessage(err)}`)),
          };
        }
        waitGoogleOAuthNavigationCommitted(node);
        break;
      }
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
      case GOOGLE_LOGIN_PAGE.WORKSPACE_TERMS:
        appendLog('info', '检测到 Google Workspace 服务条款确认页，正在确认。');
        dismissGoogleWorkspaceTerms(node, curProbe);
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
              `Google 反重力授权手机验证触发限流（失败次数过多）: ${googlePhoneTerminalError(curProbe)}`,
            ),
          ),
        };
      case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
        return {
          code: '',
          failOutcome: failedOutcome(new Error('Google 反重力授权需要邮箱验证')),
        };
      case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
      case GOOGLE_LOGIN_PAGE.BOUND_PHONE: {
        try {
          if (!verifyGoogleOriginalOrBoundPhone(node, curProbe, page)) {
            try {
              setGoogleAntigravityStatus(ACCOUNT_ANTIGRAVITY_STATUS_ORIGINAL_PHONE_LOGIN);
            } catch {
              // ignore
            }
            return {
              code: '',
              failOutcome: failedOutcome(
                new Error(`Google 反重力授权需要人工完成${googleLoginPageLabel(page)}`),
              ),
            };
          }
        } catch (err) {
          try {
            setGoogleAntigravityStatus(ACCOUNT_ANTIGRAVITY_STATUS_ORIGINAL_PHONE_LOGIN);
          } catch {
            // ignore
          }
          return { code: '', failOutcome: failedOutcome(err) };
        }
        break;
      }
      case GOOGLE_LOGIN_PAGE.NEW_PHONE:
        if (!verifyGoogleLoginNewPhone(task, node)) {
          return {
            code: '',
            failOutcome: failedOutcome(new Error('Google 反重力授权需要人工完成新手机号验证')),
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
              new Error(`Google 反重力授权需要人工完成${googleLoginPageLabel(page)}`),
            ),
          };
        }
        break;
      }
      case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
        try {
          setGoogleAntigravityStatus(ACCOUNT_ANTIGRAVITY_STATUS_RISK_CONTROLLED);
        } catch {
          // ignore
        }
        return {
          code: '',
          failOutcome: failedOutcome(
            new Error(`Google 反重力授权触发异常活动风控（账号已被强制登出）: ${curProbe.url}`),
          ),
        };
      case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
        try {
          setGoogleAntigravityStatus(ACCOUNT_ANTIGRAVITY_STATUS_RISK_CONTROLLED);
        } catch {
          // ignore
        }
        return {
          code: '',
          failOutcome: failedOutcome(new Error('Google 反重力授权触发风控（无法验证您的身份）')),
        };
      case GOOGLE_LOGIN_PAGE.QR_CODE:
        try {
          setGoogleAntigravityStatus(ACCOUNT_ANTIGRAVITY_STATUS_RISK_CONTROLLED);
        } catch {
          // ignore
        }
        return {
          code: '',
          failOutcome: failedOutcome(
            new Error(`Google 反重力授权触发风控（扫码验证）: ${curProbe.url}`),
          ),
        };
      case GOOGLE_LOGIN_PAGE.FACE_VERIFICATION:
      case GOOGLE_LOGIN_PAGE.DISABLED:
        try {
          setGoogleAntigravityStatus(ACCOUNT_ANTIGRAVITY_STATUS_RISK_CONTROLLED);
        } catch {
          // ignore
        }
        return { code: '', failOutcome: googleLoginRouteOutcome(curProbe, page) };
      case GOOGLE_LOGIN_PAGE.COMPLETE:
        return {
          code: '',
          failOutcome: failedOutcome(new Error('Google 反重力授权页面返回网站首页，未完成授权')),
        };
      default: {
        const out = googleLoginRouteOutcome(curProbe, page);
        if (out.status === 'failed') return { code: '', failOutcome: out };
        return {
          code: '',
          failOutcome: failedOutcome(
            new Error(`Google 反重力授权遇到未预期页面(${googleLoginPageLabel(page)}): ${curProbe.url}`),
          ),
        };
      }
    }
    void nodeId;
  }
  return { code: '', failOutcome: failedOutcome(new Error('Google 反重力授权步骤超过上限')) };
}

export function tryGoogleAntigravityAuthorizeWithSavedRT(task: RuntimeTask): NodeOutcome | null {
  const binding = requireAccountBinding();
  const savedRT = googleSavedAntigravityRt();
  if (!savedRT) return null;
  const proxy = proxyURLFromBinding(getProxyBinding());
  const skipVerification = googleModuleBool(
    taskModuleConfig(task),
    MODULE_SETTING_ANTIGRAVITY_SKIP_ACCOUNT_VERIFICATION,
  );
  setStateString(STATE_ANTIGRAVITY_REFRESH_TOKEN, '');
  setStateString(STATE_ANTIGRAVITY_VERIFICATION_SKIPPED, '');
  appendLog('info', '检测到账号已保存反重力 RT，正在直接通过纯 HTTP 协议校验状态与额度（无需打开浏览器）。');

  let res: AntigravityResult = {
    refreshToken: savedRT,
    email: '',
    status: '',
    verificationURL: '',
  };
  let probeErr: unknown = null;
  try {
    res = verifyAntigravityRefreshToken(savedRT, { proxy: proxy || undefined });
    if (!res.refreshToken.trim()) res.refreshToken = savedRT;
  } catch (err) {
    if (errorMessage(err).includes(ERR_INVALID_REFRESH_TOKEN)) {
      appendLog('warn', '账号已保存的反重力 RT 已失效，将回退通过浏览器重新授权。');
      return null;
    }
    probeErr = err;
  }
  return finalizeGoogleAntigravityAuthResult(
    task,
    binding.account.email,
    res,
    probeErr,
    skipVerification,
    true,
  );
}

export function executeAntigravityAuthorizeViaBrowser(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  try {
    const node = requireBrowserNode();
    const binding = requireAccountBinding();
    const proxy = proxyURLFromBinding(getProxyBinding());
    const skipVerification = googleModuleBool(
      taskModuleConfig(task),
      MODULE_SETTING_ANTIGRAVITY_SKIP_ACCOUNT_VERIFICATION,
    );
    setStateString(STATE_ANTIGRAVITY_REFRESH_TOKEN, '');
    setStateString(STATE_ANTIGRAVITY_VERIFICATION_SKIPPED, '');
    appendLog('info', '正在生成反重力 OAuth PKCE 授权地址。');
    const authSession = beginAntigravityOAuth({ proxy: proxy || undefined });
    const expectedState = extractStateFromAuthURL(authSession.authURL);
    appendLog('info', '正在打开 Google 反重力授权 OAuth 页面。');
    try {
      openGoogleURLWithNetworkProtocolRetry(node, authSession.authURL);
    } catch (err) {
      return failedOutcome(new Error(`打开 Google 反重力授权页面失败: ${errorMessage(err)}`));
    }
    waitGoogleOAuthNavigationCommitted(node);
    const { code, failOutcome } = driveGoogleAntigravityOAuth(
      task,
      node,
      String(req.nodeId ?? ''),
      authSession.authURL,
      expectedState,
    );
    if (failOutcome) return failOutcome;
    const { result, probeError } = authSession.completeOAuthAndVerify(code, skipVerification);
    return finalizeGoogleAntigravityAuthResult(
      task,
      binding.account.email,
      result,
      probeError,
      skipVerification,
      false,
    );
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeAntigravityAuthorize(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED)) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_ANTIGRAVITY_AUTHORIZE),
    };
  }
  try {
    const cached = tryGoogleAntigravityAuthorizeWithSavedRT(task);
    if (cached) return cached;
    return executeAntigravityAuthorizeViaBrowser(req);
  } catch (err) {
    return failedOutcome(err);
  }
}
