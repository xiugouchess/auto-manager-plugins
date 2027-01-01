import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  emulatorAcquire,
  emulatorRelease,
  findGoogleByEmail,
  parseTotpSecret,
  runtimeNow,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  runtimeSleep,
} from '@am/compat';
import {
  ACCOUNT_RISK_STATUS_NORMAL,
  MODULE_SETTING_LOGIN_ALLOW_SMS,
  NODE_LOGIN_SUCCESS,
  SIGNAL_COMPLETE_REQUIRED,
  SIGNAL_LOGGED_IN,
} from '../contract.ts';
import { ensureGMS } from '../gemini/device.ts';
import { ensureRoot } from '../gemini/frida.ts';
import {
  GOOGLE_ERROR_CODE,
  STATE_DB_PASSWORD,
  STATE_DB_PHONE_CODE_URL,
  STATE_DB_PHONE_NUMBER,
  STATE_DB_RECOVERY_EMAIL,
  STATE_DB_TWO_FACTOR_SECRET,
  STATE_MANUAL_ADD_EXISTING,
  STATE_MANUAL_ADD_MODE,
  STATE_PHONE_CODE_URL,
  STATE_PHONE_NUMBER,
  STATE_POST_LOGIN_FACE_SHOWN,
  STATE_RECOVERY_EMAIL,
  STATE_TWO_FACTOR_SECRET,
  STATE_VERIFIED_RECOVERY_EMAIL,
  accountPoolRequestForTask,
  accountRefValid,
  appendLog,
  asTask,
  clearRuntimeResources,
  errorMessage,
  failedOutcome,
  finalizeProxy,
  firstNonEmptyString,
  googleCompletedExceptionMessage,
  googleErrorCodeFromError,
  googleErrorWithCode,
  googleFailedOutcome,
  googleInlineManualAccountForRun,
  googleModuleBool,
  googleRuntimeAccountDetails,
  markGoogleEnteredLoginFlow,
  parentTaskId,
  releaseTaskAccountLeases,
  requireAccountBinding,
  resolveGoogleAccountForRun,
  resolveProxyForTask,
  saveGoogleBrowserLoginAccount,
  setAccountBinding,
  setGoogleRiskStatus,
  setProxyBinding,
  setStateString,
  taskExecutionId,
  taskHasExceptionBeforeNode,
  taskHasFailureBeforeNode,
  taskLeaseId,
  taskModuleConfig,
  taskWorkerIndex,
  type RuntimeTask,
} from '../runtime.ts';
import {
  claimEmulatorForRelease,
  emulatorProxySpecFromBinding,
  geminiInstanceName,
  normalizeEmulatorSettings,
  requireEmulatorNode,
  setEmulatorNode,
} from './gemini.ts';
import { tryRetryGoogleLoginOnOriginalEmail } from './handle_two_factor.ts';
import {
  GOOGLE_TWO_FA_STATUS,
  googleRuntimeRecoveryEmailValue,
  waitGoogleManualContinue,
} from './login_challenge_actions.ts';
import { GOOGLE_LOGIN_PAGE } from './login_page_probe.ts';
import {
  mumuDismissInterstitial,
  mumuHandleChooseAccount,
  mumuHandleConfirmIdentifier,
  mumuLaunchAddGoogleAccount,
  mumuSubmitIdentifier,
  mumuSubmitPasswordWithFallback,
  mumuSubmitRecoveryEmail,
  mumuSubmitTOTPCode,
  mumuTapButtonWithScroll,
  mumuTrySelectAuthenticator,
  mumuTrySelectRecoveryEmail,
  mumuTryTwoFA,
  mumuVerifyNewPhoneWithPolicy,
} from './mumu_login_actions.ts';
import {
  MUMU_LOGIN_PAGE,
  MUMU_LOGIN_PAGE_WAIT_TIMEOUT_MS,
  mumuEmailsContain,
  mumuLoginPageLabel,
  mumuLoginRouteOutcome,
  mumuProbeSummary,
  mumuQRCodeHasAlternateOption,
  queryMuMuDeviceGoogleEmails,
  waitMuMuLoginPage,
} from './mumu_login_page.ts';

function validateEmailAddress(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(raw ?? '').trim());
}

function validateHttpURL(raw: string): boolean {
  try {
    const u = new URL(String(raw ?? '').trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.host.trim());
  } catch {
    return false;
  }
}

export function executeMumuInitialize(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  clearRuntimeResources(true);

  if (!am?.accountPool) {
    return failedOutcome(new Error('未配置账号池能力'));
  }
  if (!am?.emulator) {
    return failedOutcome(new Error('未配置模拟器能力'));
  }

  try {
    const { account: inlineAccount, isInline: accountSourceInline } = googleInlineManualAccountForRun(req, task);
    void accountPoolRequestForTask(req, task);
    const binding = resolveGoogleAccountForRun(req, task);
    setAccountBinding(binding);

    if (accountSourceInline && inlineAccount) {
      if (inlineAccount.recoveryEmail && !validateEmailAddress(inlineAccount.recoveryEmail)) {
        return failedOutcome(new Error(`Google 手动添加辅助邮箱无效: ${inlineAccount.recoveryEmail}`));
      }
      if (inlineAccount.twoFactorSecret) {
        try {
          parseTotpSecret(inlineAccount.twoFactorSecret);
        } catch (err) {
          return failedOutcome(new Error(`Google 手动添加 2FA 密钥无效: ${errorMessage(err)}`));
        }
        if (inlineAccount.twoFactorSource) {
          appendLog('info', `已从 2FA 链接提取密钥（${inlineAccount.twoFactorSource}），如登录 2FA 异常请核对来源地址。`);
        }
      }
      if (inlineAccount.twoFactorURLHintMissed) {
        appendLog(
          'warn',
          `检测到疑似 2FA 链接但未提取到 Base32 密钥（${inlineAccount.twoFactorURLHintMissed}），暂按手机取码地址处理。`,
        );
      }
      if (inlineAccount.phoneCodeURL && !validateHttpURL(inlineAccount.phoneCodeURL)) {
        return failedOutcome(new Error(`Google 手动添加手机验证码地址无效: ${inlineAccount.phoneCodeURL}`));
      }
      setStateString(STATE_MANUAL_ADD_MODE, 'true');
      const existingRes = findGoogleByEmail(inlineAccount.email);
      const existing = existingRes.found && existingRes.account ? (existingRes.account as any) : null;
      if (existing) {
        setStateString(STATE_MANUAL_ADD_EXISTING, 'true');
        setStateString(STATE_DB_PASSWORD, String(existing.password ?? '').trim());
        setStateString(STATE_DB_TWO_FACTOR_SECRET, String(existing.twoFactorSecret ?? '').trim());
        setStateString(STATE_DB_RECOVERY_EMAIL, String(existing.recoveryEmail ?? '').trim());
        setStateString(STATE_DB_PHONE_NUMBER, String(existing.phoneNumber ?? '').trim());
        setStateString(STATE_DB_PHONE_CODE_URL, String(existing.phoneCodeUrl ?? '').trim());
      }
      const effectivePassword = firstNonEmptyString(inlineAccount.password, existing?.password);
      if (effectivePassword !== binding.account.password) {
        binding.account.password = effectivePassword;
        setAccountBinding(binding);
      }
      const effectiveTwoFA = firstNonEmptyString(inlineAccount.twoFactorSecret, existing?.twoFactorSecret);
      if (!inlineAccount.twoFactorSecret && effectiveTwoFA) {
        try {
          parseTotpSecret(effectiveTwoFA);
        } catch (err) {
          return failedOutcome(new Error(`Google 账号池 2FA 密钥无效: ${errorMessage(err)}`));
        }
      }
      setStateString(STATE_RECOVERY_EMAIL, firstNonEmptyString(inlineAccount.recoveryEmail, existing?.recoveryEmail));
      setStateString(STATE_TWO_FACTOR_SECRET, effectiveTwoFA);
      setStateString(STATE_PHONE_NUMBER, firstNonEmptyString(inlineAccount.phoneNumber, existing?.phoneNumber));
      setStateString(STATE_PHONE_CODE_URL, firstNonEmptyString(inlineAccount.phoneCodeURL, existing?.phoneCodeUrl));
    } else {
      const ref = { pool: binding.account.pool || binding.pool, id: binding.account.id };
      let details = {} as any;
      try {
        details = googleRuntimeAccountDetails();
      } catch (err) {
        if (accountRefValid(ref)) return failedOutcome(err);
      }
      if (details.twoFactorSecret) {
        try {
          parseTotpSecret(details.twoFactorSecret);
        } catch (err) {
          return failedOutcome(new Error(`Google 账号池 2FA 密钥无效: ${errorMessage(err)}`));
        }
      }
      if (details.phoneCodeUrl && !validateHttpURL(details.phoneCodeUrl)) {
        return failedOutcome(new Error(`Google 账号池手机验证码地址无效: ${details.phoneCodeUrl}`));
      }
      setStateString(STATE_RECOVERY_EMAIL, String(details.recoveryEmail ?? ''));
      setStateString(STATE_TWO_FACTOR_SECRET, String(details.twoFactorSecret ?? ''));
      setStateString(STATE_PHONE_NUMBER, String(details.phoneNumber ?? ''));
      setStateString(STATE_PHONE_CODE_URL, String(details.phoneCodeUrl ?? ''));
    }

    const accountRef = { pool: binding.account.pool || binding.pool, id: binding.account.id };
    if (accountRefValid(accountRef)) {
      try {
        runtimeSetRunAccount(accountRef, String(binding.account.email ?? ''));
      } catch {
        // optional
      }
      appendLog('info', `Google 账号已占用:${binding.account.email}。`);
    } else {
      appendLog('info', `Google 手动/批量账号已准备:${binding.account.email}。`);
    }

    const proxyBinding = resolveProxyForTask(req, task);
    if (proxyBinding.enabled) {
      setProxyBinding(proxyBinding);
      try {
        runtimeSetRunProxy(proxyBinding as Record<string, unknown>);
      } catch {
        // optional
      }
    }

    const emuCfg = normalizeEmulatorSettings(task);
    const acquireReq: Record<string, unknown> = {
      targetAgentId: emuCfg.targetAgentId,
      name: geminiInstanceName(binding.account.email),
      scopeId: taskExecutionId(task, req),
      ownerId: taskLeaseId(task, req),
      workerIndex: taskWorkerIndex(task),
      runIndex: Number(task.runIndex ?? 0),
      mode: emuCfg.mode,
      androidVersion: emuCfg.androidVersion,
      display: {
        resolutionMode: 'phone.1',
        dpi: 320,
        root: true,
      },
      hideWindow: emuCfg.hideWindow,
      proxy: emulatorProxySpecFromBinding(proxyBinding, emuCfg.proxyMode),
    };
    if (emuCfg.mode === 'clone_template') {
      const idx = parseInt(emuCfg.templateIndex.trim(), 10);
      if (Number.isFinite(idx) && idx >= 0) acquireReq.templateIndex = idx;
    }
    if (emuCfg.mode === 'reuse_instance') {
      const idx = parseInt(emuCfg.vmIndex.trim(), 10);
      if (Number.isFinite(idx) && idx >= 0) acquireReq.vmIndex = idx;
    }

    appendLog('info', `正在申请 MuMu 模拟器实例（模式=${emuCfg.mode}，名称=${String(acquireReq.name)}）…`);
    let emuNode: Record<string, unknown>;
    try {
      emuNode = emulatorAcquire(acquireReq);
    } catch (err) {
      return failedOutcome(new Error(`申请模拟器实例失败: ${errorMessage(err)}`));
    }
    setEmulatorNode(emuNode);
    appendLog(
      'info',
      `模拟器实例已就绪：节点=${firstNonEmptyString(String(emuNode.agentName ?? ''), String(emuNode.agentId ?? ''))}，实例=#${String(emuNode.vmIndex ?? '')}（${String(emuNode.name ?? '')}），ADB=${String(emuNode.adbSerial ?? '')}。`,
    );
    return { status: 'complete' };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeMumuOpenLoginPage(req: NodeRequest): NodeOutcome {
  try {
    const emuNode = requireEmulatorNode();
    const binding = requireAccountBinding();
    if (!am?.emulator) return failedOutcome(new Error('未配置模拟器能力'));

    ensureRoot(emuNode);
    ensureGMS(emuNode, appendLog);

    const emails = queryMuMuDeviceGoogleEmails(emuNode);
    if (mumuEmailsContain(emails, binding.account.email)) {
      appendLog('info', `目标 Google 账号已登录在模拟器设备中：${binding.account.email}。`);
      return { status: 'complete', signal: SIGNAL_LOGGED_IN };
    }

    appendLog('info', '正在拉起模拟器系统 Google 账号登录页。');
    markGoogleEnteredLoginFlow();
    mumuLaunchAddGoogleAccount(emuNode);
    let lastLaunch = runtimeNow().unixMs;

    for (let attempts = 0; attempts < 14; attempts++) {
      const { probe, page } = waitMuMuLoginPage(emuNode, binding.account.email, MUMU_LOGIN_PAGE_WAIT_TIMEOUT_MS);
      switch (page) {
        case MUMU_LOGIN_PAGE.EXTERNAL_APP: {
          if (runtimeNow().unixMs - lastLaunch >= 2000) {
            appendLog('info', `登录页未在前台（${mumuProbeSummary(probe)}），重新拉起添加账号页…`);
            mumuLaunchAddGoogleAccount(emuNode);
            lastLaunch = runtimeNow().unixMs;
          }
          runtimeSleep(400);
          break;
        }
        case MUMU_LOGIN_PAGE.ADD_ACCOUNT_CHOOSER: {
          const tapped = mumuTapButtonWithScroll(emuNode, probe.tree, ['Google', 'Google LLC'], null, 1);
          if (tapped.ok) {
            appendLog('info', `系统添加账号页已选择：${tapped.label}。`);
            runtimeSleep(300);
            continue;
          }
          return failedOutcome(new Error(`系统添加账号页无法点击 Google 选项: ${mumuProbeSummary(probe)}`));
        }
        case GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT:
          mumuHandleChooseAccount(emuNode, probe, binding.account.email);
          runtimeSleep(300);
          break;
        case GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER:
          mumuHandleConfirmIdentifier(emuNode, probe, binding.account.email);
          runtimeSleep(300);
          break;
        case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
          appendLog('warn', '模拟器登录入口遇到人机验证，请人工完成后点击继续。');
          waitGoogleManualContinue();
          break;
        case MUMU_LOGIN_PAGE.TERMS:
        case MUMU_LOGIN_PAGE.GOOGLE_SERVICES:
        case MUMU_LOGIN_PAGE.ADD_PHONE_PROMPT:
        case MUMU_LOGIN_PAGE.POST_LOGIN_PROMPT: {
          const dismissed = mumuDismissInterstitial(emuNode, probe, page);
          if (dismissed.ok) {
            appendLog('info', `前置页面（${mumuLoginPageLabel(page)}）已点击：${dismissed.label}。`);
            runtimeSleep(300);
            continue;
          }
          return mumuLoginRouteOutcome(probe, page);
        }
        default:
          appendLog('info', `模拟器登录入口已识别页面：${mumuLoginPageLabel(page)}。`);
          return mumuLoginRouteOutcome(probe, page);
      }
    }
    void req;
    return failedOutcome(new Error('Google 模拟器登录入口页面处理超过上限'));
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeMumuFillIdentifier(): NodeOutcome {
  markGoogleEnteredLoginFlow();
  try {
    const emuNode = requireEmulatorNode();
    const binding = requireAccountBinding();
    appendLog('info', '正在模拟器中填写 Google 账号。');
    let { probe, page } = mumuSubmitIdentifier(emuNode, binding.account.email);
    for (let step = 0; step < 6; step++) {
      if (page === GOOGLE_LOGIN_PAGE.HUMAN_VERIFY) {
        appendLog('warn', '提交账号后遇到人机验证，请人工完成后点击继续。');
        waitGoogleManualContinue();
        ({ probe, page } = waitMuMuLoginPage(emuNode, binding.account.email, MUMU_LOGIN_PAGE_WAIT_TIMEOUT_MS));
        continue;
      }
      if (page === GOOGLE_LOGIN_PAGE.IDENTIFIER) {
        return failedOutcome(new Error(`提交 Google 账号后仍停留在账号输入页面: ${mumuProbeSummary(probe)}`));
      }
      appendLog('info', `提交账号后识别到页面：${mumuLoginPageLabel(page)}。`);
      return mumuLoginRouteOutcome(probe, page);
    }
    return failedOutcome(new Error(`提交 Google 账号后页面流转超过上限: ${mumuProbeSummary(probe)}`));
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeMumuFillPassword(): NodeOutcome {
  markGoogleEnteredLoginFlow();
  try {
    const emuNode = requireEmulatorNode();
    const binding = requireAccountBinding();
    let { probe, page } = waitMuMuLoginPage(emuNode, binding.account.email, 15_000);
    if (page !== GOOGLE_LOGIN_PAGE.PASSWORD) {
      if (page === GOOGLE_LOGIN_PAGE.IDENTIFIER) {
        return failedOutcome(new Error(`Google 模拟器登录返回账号输入页面: ${mumuProbeSummary(probe)}`));
      }
      return mumuLoginRouteOutcome(probe, page);
    }

    if (!String(binding.account.password ?? '').trim()) {
      appendLog('warn', 'Google 账号未保存密码，请在模拟器中填写后点击继续。');
      waitGoogleManualContinue();
      ({ probe, page } = waitMuMuLoginPage(emuNode, binding.account.email, MUMU_LOGIN_PAGE_WAIT_TIMEOUT_MS));
      if (page === GOOGLE_LOGIN_PAGE.IDENTIFIER || page === GOOGLE_LOGIN_PAGE.PASSWORD) {
        return failedOutcome(new Error(`人工填写 Google 密码后未进入后续页面: ${mumuProbeSummary(probe)}`));
      }
      return mumuLoginRouteOutcome(probe, page);
    }

    appendLog('info', '正在模拟器中填写 Google 账号密码。');
    ({ probe, page } = mumuSubmitPasswordWithFallback(emuNode, binding.account.email, String(binding.account.password ?? '')));
    if (page === GOOGLE_LOGIN_PAGE.IDENTIFIER || page === GOOGLE_LOGIN_PAGE.PASSWORD) {
      return failedOutcome(new Error(`提交 Google 密码后未进入后续页面: ${mumuProbeSummary(probe)}`));
    }
    appendLog('info', `提交密码后识别到页面：${mumuLoginPageLabel(page)}。`);
    return mumuLoginRouteOutcome(probe, page);
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeMumuHandleTwoFactor(req: NodeRequest): NodeOutcome {
  markGoogleEnteredLoginFlow();
  const task = asTask(req);
  try {
    const emuNode = requireEmulatorNode();
    const binding = requireAccountBinding();

    let totpSubmitted = false;
    let recoveryEmailSubmitted = false;
    let submittedRecoveryEmail = '';
    let qrAlternateChecked = false;
    let interstitialSteps = 0;

    for (let step = 0; step < 30; step++) {
      const { probe, page } = waitMuMuLoginPage(emuNode, binding.account.email, MUMU_LOGIN_PAGE_WAIT_TIMEOUT_MS);
      if (recoveryEmailSubmitted && submittedRecoveryEmail && page !== GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL) {
        setStateString(STATE_VERIFIED_RECOVERY_EMAIL, submittedRecoveryEmail);
        submittedRecoveryEmail = '';
      }

      switch (page) {
        case MUMU_LOGIN_PAGE.TERMS:
        case MUMU_LOGIN_PAGE.GOOGLE_SERVICES:
        case MUMU_LOGIN_PAGE.ADD_PHONE_PROMPT:
        case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
        case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
        case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
        case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
        case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
        case MUMU_LOGIN_PAGE.POST_LOGIN_PROMPT: {
          interstitialSteps++;
          if (interstitialSteps > 16) {
            return failedOutcome(
              new Error(`模拟器登录后引导页循环超过上限（${mumuLoginPageLabel(page)}）: ${mumuProbeSummary(probe)}`),
            );
          }
          const dismissed = mumuDismissInterstitial(emuNode, probe, page);
          if (!dismissed.ok) {
            return failedOutcome(
              new Error(`处理模拟器页面（${mumuLoginPageLabel(page)}）失败，未找到操作按钮: ${mumuProbeSummary(probe)}`),
            );
          }
          appendLog('info', `检测到${mumuLoginPageLabel(page)}，已点击「${dismissed.label}」。`);
          runtimeSleep(400);
          break;
        }
        case GOOGLE_LOGIN_PAGE.PASSWORD: {
          if (!String(binding.account.password ?? '').trim()) {
            appendLog('warn', 'Google 账号未保存密码，请在模拟器中填写后点击继续。');
            waitGoogleManualContinue();
            continue;
          }
          appendLog('info', '验证流程跳转至密码页，正在模拟器中填写 Google 账号密码。');
          const { probe: nextProbe, page: nextPage } = mumuSubmitPasswordWithFallback(
            emuNode,
            binding.account.email,
            String(binding.account.password ?? ''),
          );
          if (nextPage === GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED) {
            return mumuLoginRouteOutcome(nextProbe, nextPage);
          }
          break;
        }
        case GOOGLE_LOGIN_PAGE.TWO_FA: {
          const twoFARes = mumuTryTwoFA(emuNode, binding.account.email);
          switch (twoFARes.status) {
            case GOOGLE_TWO_FA_STATUS.SUBMITTED:
              totpSubmitted = true;
              appendLog('info', '已计算或获取 Google 2FA 验证码并在模拟器提交。');
              break;
            case GOOGLE_TWO_FA_STATUS.REJECTED:
              return failedOutcome(new Error(twoFARes.reason.trim() || 'Google 2FA 验证码连续验证被拒绝'));
            case GOOGLE_TWO_FA_STATUS.ERROR:
              return failedOutcome(new Error(twoFARes.reason.trim() || '执行 Google 2FA 验证失败'));
            default: {
              if (twoFARes.reason) appendLog('warn', `未能获取 Google 验证码:${twoFARes.reason}。`);
              const signal = waitGoogleManualContinue();
              const code = String(signal.value ?? '').trim();
              if (code) {
                const sub = mumuSubmitTOTPCode(emuNode, binding.account.email, code, true);
                if (sub.rejected) return failedOutcome(new Error(sub.errMsg));
              }
              totpSubmitted = true;
              break;
            }
          }
          break;
        }
        case GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL: {
          const recoveryEmail = googleRuntimeRecoveryEmailValue();
          if (!recoveryEmail) {
            return failedOutcome(new Error('Google 登录需要确认辅助邮箱，但账号未配置辅助邮箱'));
          }
          if (recoveryEmailSubmitted) {
            return failedOutcome(new Error(`提交 Google 辅助邮箱后仍停留在辅助邮箱确认页面: ${mumuProbeSummary(probe)}`));
          }
          mumuSubmitRecoveryEmail(emuNode, binding.account.email, recoveryEmail);
          recoveryEmailSubmitted = true;
          submittedRecoveryEmail = recoveryEmail;
          appendLog('info', '已在模拟器中填写 Google 辅助邮箱并提交。');
          break;
        }
        case GOOGLE_LOGIN_PAGE.NEW_PHONE: {
          const loginAllowSMS = googleModuleBool(taskModuleConfig(task), MODULE_SETTING_LOGIN_ALLOW_SMS);
          const smsEnabled = Boolean(task.config?.sms?.enabled);
          try {
            const handled = mumuVerifyNewPhoneWithPolicy(emuNode, binding.account.email, smsEnabled && loginAllowSMS);
            if (handled) continue;
          } catch (err) {
            if (googleErrorCodeFromError(err)) {
              return googleFailedOutcome(err);
            }
            return googleFailedOutcome(
              googleErrorWithCode(
                GOOGLE_ERROR_CODE.NEW_PHONE_REQUIRED,
                `Google 模拟器新手机号短信验证失败: ${errorMessage(err)}`,
              ),
            );
          }
          const reason = !loginAllowSMS
            ? 'Google 登录需要新手机号验证，但未开启登录允许接码'
            : 'Google 登录需要新手机号验证，但未开启短信服务';
          return googleFailedOutcome(googleErrorWithCode(GOOGLE_ERROR_CODE.NEW_PHONE_REQUIRED, reason));
        }
        case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
          appendLog('warn', '模拟器登录遇到人机验证，请人工完成后点击继续。');
          waitGoogleManualContinue();
          break;
        case GOOGLE_LOGIN_PAGE.BIRTHDAY:
          appendLog('warn', '模拟器登录遇到生日信息补全页，请人工完成后点击继续。');
          waitGoogleManualContinue();
          break;
        case GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER:
          mumuHandleConfirmIdentifier(emuNode, probe, binding.account.email);
          break;
        case GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT:
          mumuHandleChooseAccount(emuNode, probe, binding.account.email);
          break;
        case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
        case GOOGLE_LOGIN_PAGE.BOUND_PHONE:
        case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
        case GOOGLE_LOGIN_PAGE.DEVICE_PROMPT:
        case GOOGLE_LOGIN_PAGE.SECURITY_CODE:
        case GOOGLE_LOGIN_PAGE.BACKUP_CODE:
        case GOOGLE_LOGIN_PAGE.SECURITY_KEY:
        case GOOGLE_LOGIN_PAGE.SELECTION:
        case GOOGLE_LOGIN_PAGE.UNSUPPORTED: {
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
                `Google 身份验证器应用验证后仍需要${mumuLoginPageLabel(page)}`,
              ),
            );
          }

          let switchErr: unknown = null;
          let switched = false;
          try {
            switched = mumuTrySelectAuthenticator(emuNode, binding.account.email, page);
          } catch (err) {
            switchErr = err;
          }
          if (switched) {
            appendLog('info', '已请求切换到 Google 身份验证器应用。');
            continue;
          }

          const recoveryEmail = googleRuntimeRecoveryEmailValue();
          if (recoveryEmail && !recoveryEmailSubmitted) {
            let curPage: string = page;
            try {
              curPage = waitMuMuLoginPage(emuNode, binding.account.email, 3_000).page;
            } catch {
              // keep current page
            }
            if (curPage === GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL) continue;
            if (mumuTrySelectRecoveryEmail(emuNode, binding.account.email, curPage)) {
              appendLog('info', '已切换到 Google 辅助邮箱确认验证方式。');
              continue;
            }
          }

          if (switchErr) {
            return googleFailedOutcome(
              googleErrorWithCode(
                GOOGLE_ERROR_CODE.AUTHENTICATOR_SWITCH_FAILED,
                `切换到 Google 身份验证器应用失败: ${errorMessage(switchErr)}`,
              ),
            );
          }
          if (page === GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE || page === GOOGLE_LOGIN_PAGE.BOUND_PHONE) {
            return googleFailedOutcome(
              googleErrorWithCode(
                GOOGLE_ERROR_CODE.ORIGINAL_PHONE_REQUIRED,
                `Google 登录需要${mumuLoginPageLabel(page)}，但没有可用的身份验证器应用验证方式`,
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
              `Google 登录需要${mumuLoginPageLabel(page)}，但没有可用的身份验证器应用验证方式`,
            ),
          );
        }
        case GOOGLE_LOGIN_PAGE.QR_CODE: {
          if (!qrAlternateChecked && mumuQRCodeHasAlternateOption(probe) && !totpSubmitted) {
            qrAlternateChecked = true;
            if (mumuTrySelectAuthenticator(emuNode, binding.account.email, page)) {
              appendLog('info', '扫码验证页存在其他验证方式，已请求切换到 Google 身份验证器应用。');
              continue;
            }
            const recoveryEmail = googleRuntimeRecoveryEmailValue();
            if (recoveryEmail && !recoveryEmailSubmitted && mumuTrySelectRecoveryEmail(emuNode, binding.account.email, page)) {
              appendLog('info', '扫码验证页存在其他验证方式，已切换到 Google 辅助邮箱确认。');
              continue;
            }
          }
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.LOGIN_RISK_CONTROLLED,
              `Google 模拟器登录触发登录风控（仅支持扫码验证）: ${mumuProbeSummary(probe)}`,
            ),
          );
        }
        case GOOGLE_LOGIN_PAGE.SERVICE_UNAVAILABLE:
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.TWO_FACTOR_PAGE_UNRECOGNIZED,
              `Google 模拟器登录服务暂时不可用或通信异常: ${mumuProbeSummary(probe)}`,
            ),
          );
        case GOOGLE_LOGIN_PAGE.COMPLETE:
          return { status: 'complete', signal: SIGNAL_LOGGED_IN };
        case GOOGLE_LOGIN_PAGE.FACE_VERIFICATION:
        case GOOGLE_LOGIN_PAGE.INVALID:
        case GOOGLE_LOGIN_PAGE.DISABLED:
        case GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED:
        case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
        case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
        case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
          return mumuLoginRouteOutcome(probe, page);
        default:
          return googleFailedOutcome(
            googleErrorWithCode(
              GOOGLE_ERROR_CODE.TWO_FACTOR_PAGE_UNRECOGNIZED,
              `无法识别 Google 模拟器二步验证页面（${mumuLoginPageLabel(page)}）: ${mumuProbeSummary(probe)}`,
            ),
          );
      }
    }
    return failedOutcome(new Error('Google 模拟器二步验证与引导流程超过最大轮次'));
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeMumuLoginSuccess(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  try {
    const emuNode = requireEmulatorNode();
    const binding = requireAccountBinding();
    if (!am?.emulator) return failedOutcome(new Error('未配置模拟器能力'));

    const { probe, page } = waitMuMuLoginPage(emuNode, binding.account.email, 15_000);
    if (!probe.targetAccountPresent) {
      return failedOutcome(
        new Error(`Google 模拟器登录未确认到目标账号入库设备（当前页=${mumuLoginPageLabel(page)}）: ${mumuProbeSummary(probe)}`),
      );
    }
    if (
      page === MUMU_LOGIN_PAGE.GOOGLE_SERVICES ||
      page === MUMU_LOGIN_PAGE.TERMS ||
      page === MUMU_LOGIN_PAGE.POST_LOGIN_PROMPT
    ) {
      mumuDismissInterstitial(emuNode, probe, page);
    }

    saveGoogleBrowserLoginAccount(task);
    setGoogleRiskStatus(ACCOUNT_RISK_STATUS_NORMAL);
    setStateString(STATE_POST_LOGIN_FACE_SHOWN, '');
    appendLog('info', `Google 模拟器登录已完成：${binding.account.email}。`);
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: 'Google 模拟器登录已完成',
      signal: SIGNAL_COMPLETE_REQUIRED,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeMumuComplete(req: NodeRequest): NodeOutcome {
  const task = asTask(req) as RuntimeTask;
  const nodeId = String(req.nodeId ?? '').trim();
  const previousFailed = taskHasFailureBeforeNode(task, nodeId);
  const previousException = taskHasExceptionBeforeNode(task, nodeId);
  const loginCompleted = Boolean(
    task.nodes?.some((n) => n.id === `mumu-${NODE_LOGIN_SUCCESS}` && n.status === 'complete'),
  );
  const stoppedBeforeSuccess = String(task.status ?? '').trim().toLowerCase() === 'stopping' && !loginCompleted;

  const emuCfg = normalizeEmulatorSettings(task);
  let releaseAction = emuCfg.onSuccess;
  if (previousFailed || stoppedBeforeSuccess) {
    releaseAction = emuCfg.onFailure;
  } else if (previousException) {
    releaseAction = emuCfg.onException;
  }

  const cleanupErrs: string[] = [];
  const emuNode = claimEmulatorForRelease();
  if (emuNode && am?.emulator) {
    try {
      emulatorRelease(emuNode, { action: releaseAction });
      appendLog('info', `模拟器实例 #${String(emuNode.vmIndex ?? '')} 已释放（策略=${releaseAction}）。`);
    } catch (err) {
      cleanupErrs.push(`释放模拟器实例失败: ${errorMessage(err)}`);
    }
  }
  try {
    finalizeProxy(req, task, !previousFailed && !stoppedBeforeSuccess);
  } catch (err) {
    cleanupErrs.push(errorMessage(err));
  }
  try {
    releaseTaskAccountLeases(req, task);
  } catch (err) {
    cleanupErrs.push(errorMessage(err));
  }
  clearRuntimeResources(true);
  void parentTaskId;

  if (cleanupErrs.length > 0) {
    return failedOutcome(new Error(cleanupErrs.join('; ')));
  }
  if (previousFailed) {
    return {
      status: 'complete',
      resultCode: 'failure',
      resultMessage: 'Google 模拟器登录流程失败',
    };
  }
  if (previousException) {
    return {
      status: 'complete',
      resultCode: 'exception',
      resultMessage: googleCompletedExceptionMessage(task, nodeId),
    };
  }
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: 'Google 模拟器登录已完成',
  };
}
