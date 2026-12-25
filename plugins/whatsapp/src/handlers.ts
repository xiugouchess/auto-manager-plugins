import { NodeOutcome, NodeRequest, outcomeComplete, outcomeFailed, outcomeSignal } from '@am/sdk';
import {
  SMSUsageResult,
  proxyReleaseLease,
  proxyReleaseTask,
  runtimeSetLastProxy,
  runtimeSetPhoneVerification,
  runtimeSetRunProxy,
  smsAcquirePhone,
  smsReportUsage,
  smsWaitCode,
  whatsappCheckLoginState,
  whatsappHealth,
  whatsappProbePhoneSMS,
  whatsappStartRegistration,
  whatsappSubmitRegistrationOTP,
} from '@am/compat';
import {
  HANDLER_ACQUIRE_CODE,
  HANDLER_ACQUIRE_PHONE,
  HANDLER_COMPLETE,
  HANDLER_INITIALIZE,
  HANDLER_REQUEST_SMS,
  HANDLER_SUBMIT_CODE,
  HANDLER_SUBMIT_PHONE,
  HANDLER_VERIFY_LOGIN,
  SIGNAL_PHONE_REJECTED,
} from './contract.ts';
import { clientConfigFromTaskConfig } from './config.ts';
import {
  BLOCKED_PHONE_REASON,
  INVALID_PHONE_NUMBER_FORMAT_REASON,
  RegistrationRuntimeContext,
  SmsLease,
  TaskLike,
  classifyPhoneProbeResponse,
  clearRegistrationRuntime,
  emptyRegistrationContext,
  errorMessageOf,
  firstFailedNodeMessage,
  firstNonEmpty,
  formatRetryAfter,
  loadRegistrationRuntime,
  loadRuntimeProxy,
  normalizeRegistrationError,
  phoneProbeRejectionReasonFromError,
  phoneTargetFromLease,
  resolveWhatsappProxyBinding,
  responseMessage,
  responseSucceeded,
  responseText,
  saveRegistrationRuntime,
  saveRuntimeProxy,
  shortSmsProbeCooldownSeconds,
  smsRequestRejectionReasonFromError,
  smsRequestRejectionReasonFromResponse,
  taskHasFailureBeforeNode,
  whatsappProxyBindingLabel,
  whatsappRequestConfig,
} from './runtime.ts';

function failRegistration(data: RegistrationRuntimeContext, err: unknown): NodeOutcome {
  const normalized = normalizeRegistrationError(err);
  data.lastError = normalized.message;
  try {
    saveRegistrationRuntime(data);
  } catch {
    // Best-effort state persistence on failure
  }
  return outcomeFailed(normalized.message);
}

function phoneRejectedOutcome(data: RegistrationRuntimeContext, reason: string): NodeOutcome {
  const cleanReason = String(reason ?? '').trim() || '号码被平台拒绝';
  if (!data.smsAcquired) {
    return failRegistration(data, new Error('短信手机号未准备'));
  }
  const usageResult: SMSUsageResult =
    cleanReason === BLOCKED_PHONE_REASON || cleanReason === INVALID_PHONE_NUMBER_FORMAT_REASON
      ? 'rejected'
      : 'failure';
  try {
    smsReportUsage(data.smsLease.leaseId, usageResult);
  } catch (err) {
    return failRegistration(data, new Error(`上报手机号平台拒绝状态失败: ${errorMessageOf(err)}`));
  }
  const resetData: RegistrationRuntimeContext = {
    ...emptyRegistrationContext(),
    lastError: cleanReason,
  };
  saveRegistrationRuntime(resetData);
  am.log.info(`${cleanReason}。`);
  return outcomeSignal(SIGNAL_PHONE_REJECTED, undefined, { resultMessage: cleanReason });
}

function executeInitialize(task: TaskLike): NodeOutcome {
  clearRegistrationRuntime();
  const data = emptyRegistrationContext();
  try {
    const response = whatsappHealth(clientConfigFromTaskConfig(task.config) as unknown as Record<string, unknown>);
    if (response.ok === false) {
      return failRegistration(data, new Error('wa-app 健康检查未通过'));
    }
  } catch (err) {
    return failRegistration(data, new Error(`连接 wa-app 失败: ${errorMessageOf(err)}`));
  }

  try {
    const proxyBinding = resolveWhatsappProxyBinding(task);
    if (proxyBinding.enabled) {
      saveRuntimeProxy(proxyBinding);
      runtimeSetRunProxy(proxyBinding as Record<string, unknown>);
      am.log.info(`Whatsapp 注册代理已准备:${whatsappProxyBindingLabel(proxyBinding)}。`);
    } else {
      am.log.info('Whatsapp 注册代理未启用。');
    }
  } catch (err) {
    return failRegistration(data, err);
  }

  saveRegistrationRuntime(data);
  am.log.info('wa-app 地址与 Basic Auth 验证通过。');
  return outcomeComplete();
}

function executeAcquirePhone(task: TaskLike): NodeOutcome {
  const data = loadRegistrationRuntime();
  const smsCfg = (task.config?.sms as Record<string, unknown> | undefined) ?? {};
  if (!smsCfg.enabled) {
    return failRegistration(data, new Error('请先启用并配置短信服务'));
  }

  let lease: SmsLease;
  try {
    lease = smsAcquirePhone() as SmsLease;
  } catch (err) {
    return failRegistration(data, err);
  }

  let phone;
  try {
    phone = phoneTargetFromLease(lease as Record<string, unknown>);
  } catch (err) {
    try {
      smsReportUsage(lease.leaseId, 'failure');
    } catch (reportErr) {
      return failRegistration(
        data,
        new Error(`${errorMessageOf(err)}; 上报短信手机号失败状态失败: ${errorMessageOf(reportErr)}`),
      );
    }
    return failRegistration(data, err);
  }

  data.phone = phone;
  data.smsLease = lease;
  data.smsAcquired = true;
  data.lastError = '';
  try {
    saveRegistrationRuntime(data);
  } catch (err) {
    try {
      smsReportUsage(lease.leaseId, 'failure');
    } catch (reportErr) {
      return outcomeFailed(
        `${errorMessageOf(err)}; 上报短信手机号失败状态失败: ${errorMessageOf(reportErr)}`,
      );
    }
    return outcomeFailed(errorMessageOf(err));
  }

  try {
    runtimeSetPhoneVerification(lease.phoneNumber, '');
  } catch (err) {
    return failRegistration(data, err);
  }
  return outcomeComplete();
}

function executeSubmitPhone(task: TaskLike): NodeOutcome {
  const data = loadRegistrationRuntime();
  if (!String(data.phone.e164_number ?? '').trim()) {
    return failRegistration(data, new Error('手机号未准备'));
  }
  let requestConfig;
  try {
    requestConfig = whatsappRequestConfig(task);
  } catch (err) {
    return failRegistration(data, err);
  }

  am.log.info('正在提交手机号并检测注册通道。');
  let response: Record<string, unknown> | undefined;
  let callErr: unknown;
  try {
    response = whatsappProbePhoneSMS(
      requestConfig as unknown as Record<string, unknown>,
      data.phone as unknown as Record<string, unknown>,
    );
    const cooldownSecs = shortSmsProbeCooldownSeconds(response);
    if (cooldownSecs && cooldownSecs > 0) {
      am.log.info(`SMS通道冷却中，剩余时间${formatRetryAfter(cooldownSecs)}，等待冷却完成后重新检测。`);
      am.runtime.sleep({ ms: cooldownSecs * 1000 });
      response = whatsappProbePhoneSMS(
        requestConfig as unknown as Record<string, unknown>,
        data.phone as unknown as Record<string, unknown>,
      );
    }
  } catch (err) {
    callErr = err;
  }

  if (callErr) {
    const reason = phoneProbeRejectionReasonFromError(callErr);
    if (reason) {
      return phoneRejectedOutcome(data, reason);
    }
    return failRegistration(data, callErr);
  }

  data.probeResponse = response ?? {};
  const { allowed, reason } = classifyPhoneProbeResponse(data.probeResponse);
  if (!allowed) {
    if (reason) {
      return phoneRejectedOutcome(data, reason);
    }
    return failRegistration(
      data,
      new Error(responseMessage(data.probeResponse, '手机号当前不可注册或无法接收 SMS')),
    );
  }

  saveRegistrationRuntime(data);
  am.log.info('手机号已提交，wa-app 注册探测通过。');
  return outcomeComplete();
}

function executeRequestSMS(task: TaskLike): NodeOutcome {
  const data = loadRegistrationRuntime();
  let requestConfig;
  try {
    requestConfig = whatsappRequestConfig(task);
  } catch (err) {
    return failRegistration(data, err);
  }

  am.log.info('正在请求 WhatsApp SMS 验证。');
  let response: Record<string, unknown>;
  try {
    response = whatsappStartRegistration(
      requestConfig as unknown as Record<string, unknown>,
      data.phone as unknown as Record<string, unknown>,
    );
  } catch (err) {
    const reason = smsRequestRejectionReasonFromError(err);
    if (reason) {
      return phoneRejectedOutcome(data, reason);
    }
    return failRegistration(data, err);
  }

  data.registrationResponse = response;
  data.waAccountId = responseText(response, 'wa_account_id');
  data.verificationRequestId = responseText(response, 'verification_request_id');
  if (!responseSucceeded(response)) {
    const reason = smsRequestRejectionReasonFromResponse(response);
    if (reason) {
      return phoneRejectedOutcome(data, reason);
    }
    return failRegistration(data, new Error(responseMessage(response, '请求 WhatsApp SMS 验证失败')));
  }
  if (!data.waAccountId || !data.verificationRequestId) {
    return failRegistration(data, new Error('wa-app 未返回账号 ID 或验证请求 ID'));
  }

  saveRegistrationRuntime(data);
  am.log.info('WhatsApp SMS 验证已请求。');
  return outcomeComplete();
}

function executeAcquireCode(): NodeOutcome {
  const data = loadRegistrationRuntime();
  if (!data.smsAcquired) {
    return failRegistration(data, new Error('短信手机号未准备'));
  }

  let delivery;
  try {
    delivery = smsWaitCode(data.smsLease.leaseId);
  } catch (err) {
    return failRegistration(data, err);
  }

  data.otp = String(delivery.code ?? '').trim();
  if (!data.otp) {
    return failRegistration(data, new Error('短信服务返回的验证码为空'));
  }

  saveRegistrationRuntime(data);
  try {
    runtimeSetPhoneVerification(data.smsLease.phoneNumber, data.otp);
  } catch (err) {
    return failRegistration(data, err);
  }
  return outcomeComplete();
}

function executeSubmitCode(task: TaskLike): NodeOutcome {
  const data = loadRegistrationRuntime();
  if (!data.waAccountId || !data.verificationRequestId || !data.otp) {
    return failRegistration(data, new Error('账号 ID、验证请求 ID 和手机验证码不能为空'));
  }
  let requestConfig;
  try {
    requestConfig = whatsappRequestConfig(task);
  } catch (err) {
    return failRegistration(data, err);
  }

  am.log.info('正在提交手机验证码。');
  let response: Record<string, unknown>;
  try {
    response = whatsappSubmitRegistrationOTP(
      requestConfig as unknown as Record<string, unknown>,
      data.waAccountId,
      data.verificationRequestId,
      data.otp,
    );
  } catch (err) {
    return failRegistration(data, err);
  }

  data.submitResponse = response;
  data.waAccountId = firstNonEmpty(responseText(response, 'wa_account_id'), data.waAccountId);
  if (!responseSucceeded(response)) {
    return failRegistration(data, new Error(responseMessage(response, 'WhatsApp 手机验证码提交失败')));
  }

  saveRegistrationRuntime(data);
  am.log.info('手机验证码已提交，远端账号注册完成。');
  return outcomeComplete();
}

function executeVerifyLogin(task: TaskLike): NodeOutcome {
  const data = loadRegistrationRuntime();
  const payload = {
    wa_account_id: data.waAccountId ?? '',
    client_profile_id: firstNonEmpty(
      responseText(data.submitResponse, 'client_profile_id'),
      responseText(data.registrationResponse, 'client_profile_id'),
    ),
    registered_identity_id: responseText(data.submitResponse, 'registered_identity_id'),
    login_state_id: responseText(data.submitResponse, 'login_state_id'),
    remote_timeout_seconds: 30,
  };
  let requestConfig;
  try {
    requestConfig = whatsappRequestConfig(task);
  } catch (err) {
    return failRegistration(data, err);
  }

  am.log.info('正在验证 WhatsApp 登录态。');
  let response: Record<string, unknown>;
  try {
    response = whatsappCheckLoginState(requestConfig as unknown as Record<string, unknown>, payload);
  } catch (err) {
    return failRegistration(data, err);
  }

  data.loginCheckResponse = response;
  if (!responseSucceeded(response)) {
    return failRegistration(data, new Error(responseMessage(response, 'WhatsApp 登录态未激活')));
  }
  data.loginVerified = true;
  saveRegistrationRuntime(data);
  am.log.info('WhatsApp 登录态已验证，账号由 wa-app 管理。');
  return outcomeComplete();
}

function executeComplete(task: TaskLike, nodeId: string): NodeOutcome {
  let data: RegistrationRuntimeContext;
  let loadErrMsg = '';
  try {
    data = loadRegistrationRuntime();
  } catch (err) {
    data = emptyRegistrationContext();
    loadErrMsg = errorMessageOf(err);
  }

  const failed = taskHasFailureBeforeNode(task, nodeId) || loadErrMsg !== '' || !data.loginVerified;
  let message = firstNonEmpty(data.lastError ?? '', firstFailedNodeMessage(task, nodeId));
  if (loadErrMsg) {
    message = loadErrMsg;
  }
  if (failed && !message) {
    message = 'Whatsapp 注册登录失败';
  }

  const cleanupErrors: string[] = [];

  if (data.smsAcquired) {
    const result: SMSUsageResult = failed ? 'failure' : 'success';
    try {
      smsReportUsage(data.smsLease.leaseId, result);
    } catch (err) {
      cleanupErrors.push(`上报短信手机号最终状态失败: ${errorMessageOf(err)}`);
    }
  }

  const proxyBinding = loadRuntimeProxy();
  if (proxyBinding?.enabled) {
    const workerId = String(task.runWorkerId ?? '').trim() || String(task.id ?? '').trim();
    const executionId = String(task.executionId ?? '').trim();
    const parentTaskId = String(task.parentTaskId ?? '').trim() || String(task.id ?? '').trim();

    if (!failed) {
      try {
        runtimeSetLastProxy(proxyBinding as Record<string, unknown>);
      } catch (err) {
        cleanupErrors.push(`记录 Whatsapp 最后代理失败: ${errorMessageOf(err)}`);
      }
    }
    try {
      proxyReleaseLease(workerId);
    } catch (err) {
      cleanupErrors.push(`释放 Whatsapp 代理租约失败: ${errorMessageOf(err)}`);
    }
    if (executionId !== '' && executionId === parentTaskId) {
      try {
        proxyReleaseTask(workerId);
      } catch (err) {
        cleanupErrors.push(`释放 Whatsapp 任务代理失败: ${errorMessageOf(err)}`);
      }
    }
  }

  clearRegistrationRuntime();
  if (cleanupErrors.length > 0) {
    const joined = cleanupErrors.join('; ');
    return outcomeFailed(message ? `${message}; ${joined}` : joined);
  }
  if (failed) {
    return outcomeFailed(message);
  }
  am.log.info('Whatsapp 注册完成；auto-manager 未保存账号数据。');
  return outcomeComplete(undefined, { resultCode: 'success' });
}

export function executeNode(req: NodeRequest): NodeOutcome {
  const rawTask = (req.task as TaskLike | undefined) ?? {};
  const task: TaskLike = {
    ...rawTask,
    runWorkerId: req.workerId ?? rawTask.runWorkerId,
    executionId: req.executionId ?? rawTask.executionId,
    parentTaskId: req.parentTaskId ?? rawTask.parentTaskId,
    runGeneration: req.runGeneration ?? rawTask.runGeneration,
    runIndex: req.runIndex ?? rawTask.runIndex,
    batchAccount: req.batchAccount ?? rawTask.batchAccount,
  };
  const handler = String(req.handler ?? '').trim();
  const nodeId = String(req.nodeId ?? '').trim();

  switch (handler) {
    case HANDLER_INITIALIZE:
      return executeInitialize(task);
    case HANDLER_ACQUIRE_PHONE:
      return executeAcquirePhone(task);
    case HANDLER_SUBMIT_PHONE:
      return executeSubmitPhone(task);
    case HANDLER_REQUEST_SMS:
      return executeRequestSMS(task);
    case HANDLER_ACQUIRE_CODE:
      return executeAcquireCode();
    case HANDLER_SUBMIT_CODE:
      return executeSubmitCode(task);
    case HANDLER_VERIFY_LOGIN:
      return executeVerifyLogin(task);
    case HANDLER_COMPLETE:
      return executeComplete(task, nodeId);
    default:
      return outcomeFailed(`unknown whatsapp node handler: ${handler}`);
  }
}
