import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  ACCOUNT_RISK_STATUS_POST_LOGIN_FACE,
  MODULE_SETTING_LOGIN_ALLOW_SMS,
  MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL,
  SIGNAL_RETRY_LOGIN_REQUIRED,
} from '../contract.ts';
import {
  GOOGLE_ERROR_CODE,
  STATE_ORIGINAL_EMAIL_LOGIN_RETRIED,
  STATE_POST_LOGIN_FACE_SHOWN,
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  googleErrorCodeFromError,
  googleErrorWithCode,
  googleFailedOutcome,
  googleModuleBool,
  markGoogleEnteredLoginFlow,
  requireAccountBinding,
  requireBrowserNode,
  setGoogleRiskStatus,
  setStateString,
  stateValue,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { confirmGoogleIdentifier, selectGoogleAccount } from './account_chooser.ts';
import { completeGoogleForcePasswordChange } from './change_password.ts';
import { handleGoogleDisabledAppeal, resolveGoogleAppealContactDomain } from './disabled_appeal.ts';
import {
  GOOGLE_SOMETHING_WENT_WRONG_RETRY_LIMIT,
  consumeSomethingWentWrongRetry,
  restartGoogleLoginToPassword,
} from './fill_identifier.ts';
import { submitGooglePasswordWithFallback } from './fill_password.ts';
import {
  skipGoogleFaceVerification,
  solveGoogleHumanVerification,
  waitGooglePostLoginFacePage,
} from './human_verification.ts';
import {
  GOOGLE_TWO_FA_STATUS,
  clickGoogleChallengeAlternateOption,
  clickGoogleTOTPNext,
  completeGoogleBirthdayInterstitial,
  dismissGoogleHomeAddress,
  dismissGooglePasskeyEnrollment,
  dismissGoogleProfilePicture,
  dismissGoogleRecoveryOptions,
  dismissGoogleSelfiePrecollection,
  dismissGoogleWorkspaceTerms,
  fillGoogleTOTPCodeInput,
  googleRuntimeRecoveryEmailValue,
  hasGoogleAuthenticatorCredential,
  hasGoogleChallengeAlternateOption,
  hasGoogleNewPhoneAlternateCredential,
  submitGoogleRecoveryEmail,
  tryGoogleTwoFA,
  trySelectGoogleAuthenticator,
  trySelectGoogleNewPhoneFromSelection,
  trySelectGoogleRecoveryEmail,
  waitGoogleLoginURLChange,
  waitGoogleManualContinue,
} from './login_challenge_actions.ts';
import {
  GOOGLE_LOGIN_PAGE,
  googleLoginPageLabel,
  googlePhoneTerminalError,
  waitGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import { googleLoginRouteOutcomeForNode } from './login_route.ts';
import {
  isGooglePhoneRateLimitedError,
  verifyGoogleNewPhoneWithPolicy,
  verifyGoogleOriginalOrBoundPhone,
} from './phone_verification.ts';
import { googleQRSwitchHKProxyEnabled, tryGoogleQRAlternateOption, tryGoogleQRSwitchHKProxy } from './qr_hk_proxy.ts';

export function tryRetryGoogleLoginOnOriginalEmail(task: RuntimeTask): NodeOutcome | null {
  const cfg = taskModuleConfig(task);
  if (!googleModuleBool(cfg, MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL)) {
    return null;
  }
  if (stateValue(STATE_ORIGINAL_EMAIL_LOGIN_RETRIED) !== '') {
    return null;
  }
  setStateString(STATE_ORIGINAL_EMAIL_LOGIN_RETRIED, 'true');
  appendLog('warn', '检测到 Google 原邮箱验证，已开启重试登录，正在重新执行一次登录流程。');
  return {
    status: 'complete',
    signal: SIGNAL_RETRY_LOGIN_REQUIRED,
  };
}

export function executeHandleTwoFactor(req: NodeRequest): NodeOutcome {
  markGoogleEnteredLoginFlow();
  const task = asTask(req);
  const nodeId = String(req.nodeId ?? '').trim();
  const node = requireBrowserNode();
  const cfg = taskModuleConfig(task);

  let totpSubmitted = false;
  let recoveryEmailSubmitted = false;
  let submittedRecoveryEmail = '';
  let postLoginFace = false;
  let qrAlternateChecked = false;
  let qrHKProxyTried = false;
  let newPhoneAlternateChecked = false;
  let phoneRateLimitRestarted = false;
  let forcePasswordChanged = false;

  try {
    for (;;) {
      const { probe, page } = waitGoogleLoginPage(node);
      if (
        recoveryEmailSubmitted &&
        submittedRecoveryEmail &&
        page !== GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL
      ) {
        setStateString('google_runtime_verified_recovery_email', submittedRecoveryEmail);
        submittedRecoveryEmail = '';
      }

      switch (page) {
        case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
          solveGoogleHumanVerification(node, probe);
          break;
        case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
          appendLog('info', '检测到 Google 恢复信息确认页，正在跳过。');
          try {
            dismissGoogleRecoveryOptions(node, probe);
          } catch (err) {
            return failedOutcome(new Error(`跳过 Google 恢复信息确认页失败: ${errorMessage(err)}`));
          }
          break;
        case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
          appendLog('info', '检测到 Google 家庭住址引导页，正在跳过。');
          try {
            dismissGoogleHomeAddress(node, probe);
          } catch (err) {
            return failedOutcome(new Error(`跳过 Google 家庭住址引导页失败: ${errorMessage(err)}`));
          }
          break;
        case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
          appendLog('info', '检测到 Google 头像引导页，正在跳过。');
          try {
            dismissGoogleProfilePicture(node, probe);
          } catch (err) {
            return failedOutcome(new Error(`跳过 Google 头像引导页失败: ${errorMessage(err)}`));
          }
          break;
        case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
          appendLog('info', '检测到 Google 通行密钥引导页，正在跳过。');
          try {
            dismissGooglePasskeyEnrollment(node, probe);
          } catch (err) {
            return failedOutcome(new Error(`跳过 Google 通行密钥引导页失败: ${errorMessage(err)}`));
          }
          break;
        case GOOGLE_LOGIN_PAGE.WORKSPACE_TERMS:
          appendLog('info', '检测到 Google Workspace 服务条款确认页，正在确认。');
          try {
            dismissGoogleWorkspaceTerms(node, probe);
          } catch (err) {
            return failedOutcome(new Error(`确认 Google Workspace 服务条款页失败: ${errorMessage(err)}`));
          }
          break;
        case GOOGLE_LOGIN_PAGE.FORCE_PASSWORD_CHANGE:
          if (forcePasswordChanged) {
            return failedOutcome(new Error(`提交 Google 强制修改密码后仍停留在改密页面: ${probe.url}`));
          }
          appendLog('info', '检测到 Google 首次登录强制修改密码页，正在生成强密码并提交。');
          completeGoogleForcePasswordChange(node, probe);
          forcePasswordChanged = true;
          break;
        case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
          appendLog('info', '检测到 Google 自拍登录引导页，正在跳过。');
          try {
            dismissGoogleSelfiePrecollection(node, probe);
          } catch (err) {
            return failedOutcome(new Error(`跳过 Google 自拍登录引导页失败: ${errorMessage(err)}`));
          }
          break;
        case GOOGLE_LOGIN_PAGE.BIRTHDAY:
          appendLog('info', '检测到 Google 生日信息补全页，正在填写并确认。');
          try {
            completeGoogleBirthdayInterstitial(node, probe);
          } catch (err) {
            return failedOutcome(new Error(`处理 Google 生日信息补全页失败: ${errorMessage(err)}`));
          }
          break;
        case GOOGLE_LOGIN_PAGE.FACE_VERIFICATION: {
          postLoginFace = true;
          setStateString(STATE_POST_LOGIN_FACE_SHOWN, 'true');
          setGoogleRiskStatus(ACCOUNT_RISK_STATUS_POST_LOGIN_FACE);
          let nextPage = '';
          try {
            nextPage = skipGoogleFaceVerification(node, probe).page;
          } catch (err) {
            return googleFailedOutcome(
              googleErrorWithCode(
                GOOGLE_ERROR_CODE.POST_LOGIN_FACE_REQUIRED,
                `Google 登录后需要人脸识别，跳过验证失败: ${errorMessage(err)}`,
                err,
              ),
            );
          }
          if (nextPage === GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT) {
            const binding = requireAccountBinding();
            try {
              selectGoogleAccount(node, binding.account.email);
            } catch (err) {
              return googleFailedOutcome(
                googleErrorWithCode(
                  GOOGLE_ERROR_CODE.POST_LOGIN_FACE_REQUIRED,
                  `Google 登录后人脸验证跳过后选择账号失败: ${errorMessage(err)}`,
                  err,
                ),
              );
            }
          }
          break;
        }
        case GOOGLE_LOGIN_PAGE.TWO_FA: {
          const binding = requireAccountBinding();
          const twoFAResult = tryGoogleTwoFA(node, binding.account.email);
          if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.SUBMITTED) {
            totpSubmitted = true;
            appendLog('info', '已计算或获取 Google 验证码并提交。');
          } else if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.REJECTED) {
            return failedOutcome(new Error(twoFAResult.reason.trim() || 'Google 2FA 验证码连续验证被拒绝'));
          } else if (twoFAResult.status === GOOGLE_TWO_FA_STATUS.ERROR) {
            return failedOutcome(new Error(twoFAResult.reason.trim() || '执行 Google 2FA 验证失败'));
          } else {
            if (twoFAResult.reason) {
              appendLog('warn', `未能获取 Google 验证码:${twoFAResult.reason}。`);
            }
            const signal = waitGoogleManualContinue();
            const code = String(signal.value ?? '').trim();
            if (code) {
              try {
                fillGoogleTOTPCodeInput(node, code);
              } catch (err) {
                return failedOutcome(new Error(`填写人工 Google 验证码失败: ${errorMessage(err)}`));
              }
              try {
                clickGoogleTOTPNext(node);
              } catch (err) {
                return failedOutcome(new Error(`提交人工 Google 验证码失败: ${errorMessage(err)}`));
              }
            }
            totpSubmitted = true;
          }
          break;
        }
        case GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL: {
          const recoveryEmail = googleRuntimeRecoveryEmailValue();
          if (!recoveryEmail) {
            return failedOutcome(new Error('Google 登录需要确认辅助邮箱，但账号未配置辅助邮箱'));
          }
          if (recoveryEmailSubmitted) {
            return failedOutcome(new Error(`提交 Google 辅助邮箱后仍停留在辅助邮箱确认页面: ${probe.url}`));
          }
          submitGoogleRecoveryEmail(node, recoveryEmail);
          recoveryEmailSubmitted = true;
          submittedRecoveryEmail = recoveryEmail;
          appendLog('info', '已填写 Google 辅助邮箱并提交。');
          break;
        }
        case GOOGLE_LOGIN_PAGE.NEW_PHONE: {
          const loginAllowSMS = googleModuleBool(cfg, MODULE_SETTING_LOGIN_ALLOW_SMS);
          if (!newPhoneAlternateChecked && !totpSubmitted && hasGoogleChallengeAlternateOption(node, probe.text)) {
            newPhoneAlternateChecked = true;
            const hasAlternateCredential = hasGoogleNewPhoneAlternateCredential(recoveryEmailSubmitted);
            if (!hasAlternateCredential) {
              appendLog(
                'info',
                'Google 新手机号验证页账号未配置可用 2FA 或辅助邮箱，跳过尝试其他验证方式，直接按手机验证策略处理。',
              );
            } else {
              const hasAuth = hasGoogleAuthenticatorCredential();
              if (hasAuth) {
                appendLog('info', 'Google 新手机号验证页存在其他验证方式，优先尝试切换到身份验证器应用。');
                let switched = false;
                try {
                  switched = trySelectGoogleAuthenticator(node, page);
                } catch {
                  switched = false;
                }
                if (switched) {
                  appendLog('info', '已从新手机号验证页切换到 Google 身份验证器应用。');
                  continue;
                }
              } else {
                appendLog('info', 'Google 新手机号验证页账号未配置 2FA，尝试切换至其他方式以使用辅助邮箱验证。');
                try {
                  clickGoogleChallengeAlternateOption(node);
                } catch {
                  // ignore click error; let probe inspect transition
                }
                try {
                  waitGoogleLoginURLChange(node, probe.url);
                } catch {
                  // ignore timeout
                }
              }
              const after = waitGoogleLoginPage(node);
              let afterPage = after.page;
              if (afterPage === GOOGLE_LOGIN_PAGE.SELECTION) {
                const recoveryEmail = googleRuntimeRecoveryEmailValue();
                if (recoveryEmail && !recoveryEmailSubmitted) {
                  let switchedRecovery = false;
                  try {
                    switchedRecovery = trySelectGoogleRecoveryEmail(node, afterPage);
                  } catch {
                    switchedRecovery = false;
                  }
                  if (switchedRecovery) {
                    appendLog('info', '已从新手机号验证页切换到 Google 辅助邮箱确认。');
                    continue;
                  }
                }
                try {
                  if (trySelectGoogleNewPhoneFromSelection(node)) {
                    afterPage = GOOGLE_LOGIN_PAGE.NEW_PHONE;
                  }
                } catch {
                  // ignore
                }
              }
              if (afterPage !== GOOGLE_LOGIN_PAGE.NEW_PHONE) {
                continue;
              }
              appendLog('info', '尝试其他验证方式后仍需新手机号验证，按接码开关继续处理。');
            }
          }
          try {
            const handled = verifyGoogleNewPhoneWithPolicy(node, Boolean(task.config?.sms?.enabled) && loginAllowSMS);
            if (handled) {
              continue;
            }
            const reason = !loginAllowSMS
              ? 'Google 登录需要新手机号验证，但未开启登录允许接码'
              : 'Google 登录需要新手机号验证，但未开启短信服务';
            return googleFailedOutcome(googleErrorWithCode(GOOGLE_ERROR_CODE.NEW_PHONE_REQUIRED, reason));
          } catch (err) {
            if (isGooglePhoneRateLimitedError(err) && !phoneRateLimitRestarted) {
              phoneRateLimitRestarted = true;
              appendLog(
                'warn',
                'Google 新手机号验证触发当前会话限流（Too many failed attempts），正在重新打开登录页刷新会话后重试。',
              );
              try {
                const restarted = restartGoogleLoginToPassword(node);
                if (
                  restarted.page === GOOGLE_LOGIN_PAGE.PASSWORD &&
                  restarted.probe.passwordInput
                ) {
                  const binding = requireAccountBinding();
                  const pwd = String(binding.account.password ?? '').trim();
                  if (pwd) {
                    try {
                      submitGooglePasswordWithFallback(node, pwd);
                      continue;
                    } catch {
                      // fall through to original error
                    }
                  }
                } else if (
                  restarted.page !== GOOGLE_LOGIN_PAGE.IDENTIFIER &&
                  restarted.page !== GOOGLE_LOGIN_PAGE.PASSWORD
                ) {
                  continue;
                }
              } catch {
                // ignore restart error; report original error
              }
            }
            if (googleErrorCodeFromError(err)) {
              return googleFailedOutcome(err);
            }
            return googleFailedOutcome(
              googleErrorWithCode(
                GOOGLE_ERROR_CODE.NEW_PHONE_REQUIRED,
                `Google 新手机号短信验证失败: ${errorMessage(err)}`,
                err,
              ),
            );
          }
        }
        case GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG: {
          const retry = consumeSomethingWentWrongRetry();
          if (!retry.ok) {
            return failedOutcome(new Error(`Google 登录页持续出现临时异常（Something went wrong）: ${probe.url}`));
          }
          appendLog(
            'warn',
            `检测到 Google 验证页临时异常（Something went wrong），正在重新打开登录页恢复会话（第 ${retry.attempt}/${GOOGLE_SOMETHING_WENT_WRONG_RETRY_LIMIT} 次重试）。`,
          );
          const restarted = restartGoogleLoginToPassword(node);
          if (
            restarted.page === GOOGLE_LOGIN_PAGE.PASSWORD &&
            restarted.probe.passwordInput
          ) {
            const binding = requireAccountBinding();
            const pwd = String(binding.account.password ?? '').trim();
            if (!pwd) {
              return failedOutcome(new Error('Google 验证页临时异常重登需要重新输入密码，但账号未保存密码'));
            }
            submitGooglePasswordWithFallback(node, pwd);
          } else if (
            restarted.page === GOOGLE_LOGIN_PAGE.IDENTIFIER ||
            restarted.page === GOOGLE_LOGIN_PAGE.PASSWORD
          ) {
            return failedOutcome(
              new Error(`Google 验证页临时异常重登后仍停留在登录输入页: ${restarted.probe.url}`),
            );
          }
          continue;
        }
        case GOOGLE_LOGIN_PAGE.SERVICE_UNAVAILABLE: {
          postLoginFace = true;
          setStateString(STATE_POST_LOGIN_FACE_SHOWN, 'true');
          let nextPage = '';
          try {
            nextPage = waitGooglePostLoginFacePage(node).page;
          } catch (err) {
            return googleFailedOutcome(
              googleErrorWithCode(
                GOOGLE_ERROR_CODE.POST_LOGIN_FACE_REQUIRED,
                `Google 登录后出现服务不可用，等待人脸验证页面失败: ${errorMessage(err)}`,
                err,
              ),
            );
          }
          if (nextPage === GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT) {
            const binding = requireAccountBinding();
            try {
              selectGoogleAccount(node, binding.account.email);
            } catch (err) {
              return googleFailedOutcome(
                googleErrorWithCode(
                  GOOGLE_ERROR_CODE.POST_LOGIN_FACE_REQUIRED,
                  `Google 登录后服务不可用页面选择账号失败: ${errorMessage(err)}`,
                  err,
                ),
              );
            }
          }
          break;
        }
        case GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER: {
          const binding = requireAccountBinding();
          confirmGoogleIdentifier(node, probe, binding.account.email);
          break;
        }
        case GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT: {
          if (!postLoginFace) {
            return googleLoginRouteOutcomeForNode(nodeId, probe, page);
          }
          const binding = requireAccountBinding();
          try {
            selectGoogleAccount(node, binding.account.email);
          } catch (err) {
            return googleFailedOutcome(
              googleErrorWithCode(
                GOOGLE_ERROR_CODE.POST_LOGIN_FACE_REQUIRED,
                `Google 登录后人脸验证页面选择账号失败: ${errorMessage(err)}`,
                err,
              ),
            );
          }
          break;
        }
        case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
        case GOOGLE_LOGIN_PAGE.BOUND_PHONE:
        case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
        case GOOGLE_LOGIN_PAGE.DEVICE_PROMPT:
        case GOOGLE_LOGIN_PAGE.SECURITY_CODE:
        case GOOGLE_LOGIN_PAGE.BACKUP_CODE:
        case GOOGLE_LOGIN_PAGE.SECURITY_KEY:
        case GOOGLE_LOGIN_PAGE.SELECTION:
        case GOOGLE_LOGIN_PAGE.UNSUPPORTED: {
          if (page === GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE || page === GOOGLE_LOGIN_PAGE.BOUND_PHONE) {
            try {
              if (verifyGoogleOriginalOrBoundPhone(node, probe, page)) {
                continue;
              }
            } catch (err) {
              return googleFailedOutcome(err);
            }
          }
          if (totpSubmitted) {
            if (page === GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE || page === GOOGLE_LOGIN_PAGE.BOUND_PHONE) {
              return googleFailedOutcome(
                googleErrorWithCode(
                  GOOGLE_ERROR_CODE.ORIGINAL_PHONE_REQUIRED,
                  'Google 身份验证器应用验证后仍需要原始手机验证',
                ),
              );
            }
            if (page === GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL) {
              const retryOut = tryRetryGoogleLoginOnOriginalEmail(task);
              if (retryOut) return retryOut;
              return googleFailedOutcome(
                googleErrorWithCode(
                  GOOGLE_ERROR_CODE.ORIGINAL_EMAIL_REQUIRED,
                  'Google 身份验证器应用验证后仍需要邮箱验证',
                ),
              );
            }
            return googleFailedOutcome(
              googleErrorWithCode(
                GOOGLE_ERROR_CODE.POST_AUTHENTICATOR_UNSUPPORTED,
                `Google 身份验证器应用验证后仍需要${googleLoginPageLabel(page)}`,
              ),
            );
          }
          const hasAuth = hasGoogleAuthenticatorCredential();
          let switchErr: unknown = null;
          if (hasAuth) {
            let switched = false;
            try {
              switched = trySelectGoogleAuthenticator(node, page);
            } catch (err) {
              switchErr = err;
            }
            if (switched) {
              appendLog('info', '已请求切换到 Google 身份验证器应用，正在验证切换结果。');
              continue;
            }
          }
          const recoveryEmail = googleRuntimeRecoveryEmailValue();
          if (recoveryEmail && !recoveryEmailSubmitted) {
            let currentPage: string = page;
            try {
              currentPage = waitGoogleLoginPage(node).page;
            } catch {
              // keep page
            }
            if (currentPage === GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL) {
              continue;
            }
            const switchedRecovery = trySelectGoogleRecoveryEmail(node, currentPage);
            if (switchedRecovery) {
              appendLog('info', '已切换到 Google 辅助邮箱确认验证方式。');
              continue;
            }
          }
          if (page === GOOGLE_LOGIN_PAGE.SELECTION) {
            const loginAllowSMS = googleModuleBool(cfg, MODULE_SETTING_LOGIN_ALLOW_SMS);
            if (task.config?.sms?.enabled && loginAllowSMS) {
              try {
                if (trySelectGoogleNewPhoneFromSelection(node)) {
                  appendLog('info', '验证方式选择页已选择手机短信验证。');
                  continue;
                }
              } catch {
                // fall through
              }
            }
          }
          if (switchErr) {
            return googleFailedOutcome(
              googleErrorWithCode(
                GOOGLE_ERROR_CODE.AUTHENTICATOR_SWITCH_FAILED,
                `切换到 Google 身份验证器应用失败: ${errorMessage(switchErr)}`,
                switchErr,
              ),
            );
          }
          if (!hasAuth) {
            appendLog(
              'info',
              `Google 登录遇到${googleLoginPageLabel(page)}，且账号未配置可用 2FA、辅助邮箱或匹配手机号，跳过尝试其他方式直接失败。`,
            );
          }
          if (page === GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE || page === GOOGLE_LOGIN_PAGE.BOUND_PHONE) {
            return googleFailedOutcome(
              googleErrorWithCode(
                GOOGLE_ERROR_CODE.ORIGINAL_PHONE_REQUIRED,
                `Google 登录需要${googleLoginPageLabel(page)}，但没有可用的身份验证器应用验证方式`,
              ),
            );
          }
          if (page === GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL) {
            const retryOut = tryRetryGoogleLoginOnOriginalEmail(task);
            if (retryOut) return retryOut;
            return googleFailedOutcome(
              googleErrorWithCode(
                GOOGLE_ERROR_CODE.ORIGINAL_EMAIL_REQUIRED,
                'Google 登录需要邮箱验证，但没有可用的身份验证器应用验证方式',
              ),
            );
          }
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.AUTHENTICATOR_UNAVAILABLE,
              `Google 登录需要${googleLoginPageLabel(page)}，但没有可用的身份验证器应用验证方式`,
            ),
          );
        }
        case GOOGLE_LOGIN_PAGE.COMPLETE:
        case GOOGLE_LOGIN_PAGE.WORKSPACE_CHECKOUT:
        case GOOGLE_LOGIN_PAGE.OAUTH_CALLBACK:
        case GOOGLE_LOGIN_PAGE.OAUTH_WARNING:
        case GOOGLE_LOGIN_PAGE.OAUTH_CONSENT:
          return googleLoginRouteOutcomeForNode(nodeId, probe, page);
        case GOOGLE_LOGIN_PAGE.QR_CODE: {
          const loginAllowSMS = googleModuleBool(cfg, MODULE_SETTING_LOGIN_ALLOW_SMS);
          const smsAllowed = Boolean(task.config?.sms?.enabled) && loginAllowSMS;
          let currentProbe: GoogleLoginPageProbe = probe;
          let currentPage: string = page;
          if (!qrAlternateChecked && hasGoogleChallengeAlternateOption(node, currentProbe.text)) {
            qrAlternateChecked = true;
            const hasAlternate = hasGoogleNewPhoneAlternateCredential(recoveryEmailSubmitted);
            if (!hasAlternate && !smsAllowed) {
              appendLog('info', '扫码验证页账号未配置可用 2FA/辅助邮箱且未开启短信接码，跳过尝试其他验证方式。');
            } else {
              try {
                const alt = tryGoogleQRAlternateOption(
                  node,
                  currentProbe,
                  currentPage,
                  totpSubmitted,
                  recoveryEmailSubmitted,
                  smsAllowed,
                  () => hasGoogleAuthenticatorCredential(),
                );
                if (alt.page) {
                  currentProbe = alt.probe;
                  currentPage = alt.page;
                  if (alt.page === GOOGLE_LOGIN_PAGE.NEW_PHONE) {
                    newPhoneAlternateChecked = true;
                    appendLog('info', '扫码验证页尝试其他方式后进入新手机号验证页。');
                    continue;
                  }
                  if (
                    alt.page !== GOOGLE_LOGIN_PAGE.QR_CODE &&
                    alt.page !== GOOGLE_LOGIN_PAGE.SELECTION
                  ) {
                    appendLog('info', `扫码验证页已切换到其他验证方式（${googleLoginPageLabel(alt.page)}）。`);
                    continue;
                  }
                }
              } catch {
                // fall through
              }
            }
          }
          if (!qrHKProxyTried && smsAllowed && googleQRSwitchHKProxyEnabled(task)) {
            qrHKProxyTried = true;
            try {
              const nextPage = tryGoogleQRSwitchHKProxy(
                node,
                currentProbe,
                currentPage,
                totpSubmitted,
                recoveryEmailSubmitted,
                () => hasGoogleAuthenticatorCredential(),
                task,
              );
              if (nextPage === GOOGLE_LOGIN_PAGE.NEW_PHONE) {
                newPhoneAlternateChecked = true;
                appendLog('info', '扫码临时代理已调出新手机号验证页，已切回原代理并继续接码。');
                continue;
              }
              if (nextPage && nextPage !== GOOGLE_LOGIN_PAGE.QR_CODE && nextPage !== GOOGLE_LOGIN_PAGE.SELECTION) {
                appendLog(
                  'info',
                  `扫码临时代理已切换到其他验证方式（${googleLoginPageLabel(nextPage)}），已切回原代理。`,
                );
                continue;
              }
            } catch (hkErr) {
              if (errorMessage(hkErr).includes('切回原浏览器代理失败')) {
                return failedOutcome(hkErr);
              }
              appendLog('warn', `切换扫码临时代理未成功: ${errorMessage(hkErr)}。`);
            }
          }
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.LOGIN_RISK_CONTROLLED,
              `Google 登录触发登录风控（仅支持扫码验证）: ${firstNonEmptyString(currentProbe.url, probe.url)}`,
            ),
          );
        }
        case GOOGLE_LOGIN_PAGE.DISABLED:
          if (resolveGoogleAppealContactDomain(task)) {
            return handleGoogleDisabledAppeal(task, node, probe);
          }
          return googleLoginRouteOutcomeForNode(nodeId, probe, page);
        case GOOGLE_LOGIN_PAGE.INVALID:
        case GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED:
        case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
        case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
        case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
          return googleLoginRouteOutcomeForNode(nodeId, probe, page);
        default:
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.TWO_FACTOR_PAGE_UNRECOGNIZED,
              `无法识别 Google 二步验证页面: ${probe.url}`,
            ),
          );
      }
    }
  } catch (err) {
    return failedOutcome(err);
  }
}
