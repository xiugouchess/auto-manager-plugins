import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  emulatorAcquire,
  emulatorRelease,
  findGoogleByEmail,
  parseTotpSecret,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
} from '@am/compat';
import { geminiConfigFromModuleConfig, geminiExecutionRange, type GeminiCard } from '../config/gemini.ts';
import {
  GEMINI_EXECUTION_RANGE_ACTIVATE,
  GEMINI_EXECUTION_RANGE_INSTALL,
  SIGNAL_COMPLETE_REQUIRED,
  SIGNAL_GEMINI_ACTIVATE_REQUIRED,
  SIGNAL_GEMINI_INSTALL_APP_REQUIRED,
  SIGNAL_GEMINI_SIGN_IN_REQUIRED,
} from '../contract.ts';
import { selectCardForRunIndex } from '../gemini/cards.ts';
import {
  ensureGMS,
  ERR_NO_TWO_FA_SOURCE,
  installGoogleOne,
  launchGoogleOneOnboarding,
  signInGoogle,
} from '../gemini/device.ts';
import {
  cleanupNodeFrida,
  ensureBaseEnv,
  ensureRoot,
  type EmulatorNode,
} from '../gemini/frida.ts';
import { runRoute } from '../gemini/routes.ts';
import {
  accountPoolRequestForTask,
  accountRefValid,
  acquireLocalTwoFACode,
  appendLog,
  asTask,
  clearRuntimeResources,
  errorMessage,
  failedOutcome,
  finalizeProxy,
  firstNonEmptyString,
  getStateJSON,
  getStateString,
  googleAccountRef,
  googleInlineManualAccountForRun,
  googleRuntimeAccountDetails,
  googleTwoFASecretsEqual,
  markGoogleEnteredLoginFlow,
  releaseTaskAccountLeases,
  resolveGoogleAccountForRun,
  resolveProxyForTask,
  saveGoogleBrowserLoginAccount,
  setAccountBinding,
  setProxyBinding,
  setStateJSON,
  setStateString,
  STATE_DB_PASSWORD,
  STATE_DB_PHONE_CODE_URL,
  STATE_DB_PHONE_NUMBER,
  STATE_DB_RECOVERY_EMAIL,
  STATE_DB_TWO_FACTOR_SECRET,
  STATE_MANUAL_ADD_EXISTING,
  STATE_MANUAL_ADD_MODE,
  STATE_PHONE_CODE_URL,
  STATE_PHONE_NUMBER,
  STATE_RECOVERY_EMAIL,
  STATE_TWO_FACTOR_SECRET,
  taskExecutionId,
  taskHasExceptionBeforeNode,
  taskHasFailureBeforeNode,
  taskLeaseId,
  taskModuleConfig,
  taskWorkerIndex,
  type ProxyBinding,
  type RuntimeTask,
} from '../runtime.ts';

const GEMINI_RUNTIME_CARD_JSON = 'google_gemini_card_json';
const GEMINI_RUNTIME_ENV_PREPARED = 'google_gemini_env_prepared';
const GEMINI_RUNTIME_SUMMARY = 'google_gemini_summary';
export const STATE_EMULATOR_NODE = 'google.runtime.emulator_node';

export const SIGNAL_GEMINI_SETUP_DEVICE_REQUIRED = 'gemini_setup_device_required';

export interface NormalizedEmulatorConfig {
  mode: string;
  targetAgentId: string;
  templateIndex: string;
  vmIndex: string;
  androidVersion: string;
  proxyMode: string;
  hideWindow: boolean;
  onSuccess: string;
  onFailure: string;
  onException: string;
}

function normalizeEmulatorReleaseAction(raw: unknown, fallback: string): string {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'keep_running' || s === 'shutdown_keep' || s === 'shutdown_delete') {
    return s;
  }
  return fallback;
}

export function normalizeEmulatorSettings(task: RuntimeTask): NormalizedEmulatorConfig {
  const raw = ((task.config as Record<string, unknown> | undefined)?.emulator ?? {}) as Record<
    string,
    unknown
  >;
  const mode = String(raw.mode ?? '').trim().toLowerCase() || 'clone_template';
  const androidVersion = String(raw.androidVersion ?? '').trim() || '15';
  const proxyMode = String(raw.proxyMode ?? '').trim().toLowerCase() || 'transparent';
  const hideWindow = typeof raw.hideWindow === 'boolean' ? raw.hideWindow : true;
  return {
    mode,
    targetAgentId: String(raw.targetAgentId ?? '').trim(),
    templateIndex: String(raw.templateIndex ?? '').trim(),
    vmIndex: String(raw.vmIndex ?? '').trim(),
    androidVersion,
    proxyMode,
    hideWindow,
    onSuccess: normalizeEmulatorReleaseAction(raw.onSuccess, 'shutdown_delete'),
    onFailure: normalizeEmulatorReleaseAction(raw.onFailure, 'shutdown_keep'),
    onException: normalizeEmulatorReleaseAction(raw.onException, 'shutdown_keep'),
  };
}

export function emulatorProxySpecFromBinding(
  binding: ProxyBinding | null | undefined,
  mode: string,
): Record<string, unknown> {
  if (!binding?.enabled) return {};
  const rawMode = String(mode ?? '').trim().toLowerCase();
  const isAdminDefault = Boolean((binding as Record<string, unknown>).adminDefault);
  const resolvedMode = rawMode === 'none' && isAdminDefault ? 'transparent' : rawMode || 'transparent';
  if (resolvedMode === 'none') return {};
  const countryCode = String(binding.countryCode ?? '').trim() || String(binding.country ?? '').trim();
  const key = String((binding as Record<string, unknown>).key ?? '').trim();
  return {
    enabled: true,
    mode: resolvedMode,
    scheme: String(binding.scheme ?? '').trim().toLowerCase(),
    host: String(binding.host ?? '').trim(),
    port: binding.port,
    username: binding.username,
    password: binding.password,
    source: String(binding.source ?? '').trim(),
    ipAddress: String(binding.ipAddress ?? '').trim(),
    countryCode,
    regionPlaceId: String(binding.regionPlaceId ?? '').trim(),
    cityPlaceId: String(binding.cityPlaceId ?? '').trim(),
    ...(key ? { key } : {}),
  };
}

export function getEmulatorNode(): EmulatorNode | null {
  return getStateJSON<EmulatorNode>(STATE_EMULATOR_NODE);
}

export function requireEmulatorNode(): EmulatorNode {
  const node = getEmulatorNode();
  if (!node) {
    throw new Error('模拟器实例未初始化');
  }
  return node;
}

export function setEmulatorNode(node: EmulatorNode | null): void {
  setStateJSON(STATE_EMULATOR_NODE, node);
}

export function claimEmulatorForRelease(): EmulatorNode | null {
  const node = getEmulatorNode();
  if (!node) return null;
  setEmulatorNode(null);
  return node;
}

export function geminiInstanceName(email: string): string {
  let clean = String(email ?? '').trim();
  const atIdx = clean.indexOf('@');
  if (atIdx > 0) clean = clean.slice(0, atIdx);
  if (clean.length > 24) clean = clean.slice(0, 24);
  return clean || 'gemini';
}

function googleAccountFinderFind(email: string): {
  id?: string;
  email?: string;
  password?: string;
  twoFactorSecret?: string;
  recoveryEmail?: string;
  phoneNumber?: string;
  phoneCodeUrl?: string;
} | null {
  try {
    const res = findGoogleByEmail(email.trim().toLowerCase());
    if (res.found && res.account) {
      return res.account as {
        id?: string;
        email?: string;
        password?: string;
        twoFactorSecret?: string;
        recoveryEmail?: string;
        phoneNumber?: string;
        phoneCodeUrl?: string;
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export function executeGeminiInitialize(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  clearRuntimeResources();
  setEmulatorNode(null);
  setStateString(GEMINI_RUNTIME_CARD_JSON, '');
  setStateString(GEMINI_RUNTIME_ENV_PREPARED, '');
  setStateString(GEMINI_RUNTIME_SUMMARY, '');

  const execRange = geminiExecutionRange(task.config?.runtime as Record<string, unknown> | undefined);
  let gemCfg;
  try {
    gemCfg = geminiConfigFromModuleConfig(taskModuleConfig(task), execRange);
  } catch (err) {
    return failedOutcome(err);
  }

  let inlineInfo;
  try {
    inlineInfo = googleInlineManualAccountForRun(req, task);
  } catch (err) {
    return failedOutcome(err);
  }

  let binding;
  try {
    void accountPoolRequestForTask(req, task);
    binding = resolveGoogleAccountForRun(req, task);
    setAccountBinding(binding);
  } catch (err) {
    return failedOutcome(err);
  }

  const acctRef = googleAccountRef(binding.account);
  if (!acctRef.pool) {
    acctRef.pool = binding.account.pool || binding.pool;
  }
  if (inlineInfo.isInline && inlineInfo.account) {
    const inlineAccount = inlineInfo.account;
    if (inlineAccount.recoveryEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inlineAccount.recoveryEmail)) {
      return failedOutcome(new Error(`Google 手动添加辅助邮箱无效: ${inlineAccount.recoveryEmail}`));
    }
    if (inlineAccount.twoFactorSecret) {
      try {
        parseTotpSecret(inlineAccount.twoFactorSecret);
      } catch (err) {
        return failedOutcome(new Error(`Google 手动添加 2FA 密钥无效: ${errorMessage(err)}`));
      }
    }
    if (inlineAccount.phoneCodeURL) {
      try {
        const parsed = new URL(inlineAccount.phoneCodeURL);
        if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.host.trim()) {
          return failedOutcome(new Error(`Google 手动添加手机验证码地址无效: ${inlineAccount.phoneCodeURL}`));
        }
      } catch {
        return failedOutcome(new Error(`Google 手动添加手机验证码地址无效: ${inlineAccount.phoneCodeURL}`));
      }
    }
    setStateString(STATE_MANUAL_ADD_MODE, 'true');
    const existing = googleAccountFinderFind(inlineAccount.email);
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
    let details;
    try {
      details = googleRuntimeAccountDetails();
    } catch (err) {
      if (accountRefValid(acctRef)) {
        return failedOutcome(err);
      }
      details = {};
    }
    if (details.twoFactorSecret) {
      try {
        parseTotpSecret(details.twoFactorSecret);
      } catch (err) {
        return failedOutcome(new Error(`Google 账号池 2FA 密钥无效: ${errorMessage(err)}`));
      }
    }
    setStateString(STATE_RECOVERY_EMAIL, String(details.recoveryEmail ?? '').trim());
    setStateString(STATE_TWO_FACTOR_SECRET, String(details.twoFactorSecret ?? '').trim());
    setStateString(STATE_PHONE_NUMBER, String(details.phoneNumber ?? '').trim());
    setStateString(STATE_PHONE_CODE_URL, String(details.phoneCodeUrl ?? '').trim());
  }

  if (accountRefValid(acctRef)) {
    try {
      runtimeSetRunAccount(acctRef, binding.account.email);
    } catch (err) {
      return failedOutcome(err);
    }
    appendLog('info', `Google 账号已占用:${binding.account.email}。`);
  } else {
    appendLog('info', `Google 手动/批量账号已准备:${binding.account.email}。`);
  }

  if (execRange !== GEMINI_EXECUTION_RANGE_INSTALL && gemCfg.cards.length > 0) {
    try {
      const { card, index } = selectCardForRunIndex(task.runIndex, gemCfg.cards);
      setStateString(GEMINI_RUNTIME_CARD_JSON, JSON.stringify(card));
      appendLog(
        'info',
        `已分配支付卡片 #${index + 1}（尾号 ${card.number.slice(-4)}）。`,
      );
    } catch (err) {
      return failedOutcome(err);
    }
  }

  let proxyBinding: ProxyBinding;
  try {
    proxyBinding = resolveProxyForTask(req, task);
  } catch (err) {
    return failedOutcome(err);
  }
  if (proxyBinding.enabled) {
    setProxyBinding(proxyBinding);
    try {
      runtimeSetRunProxy({
        ...proxyBinding,
        proxyId: proxyBinding.proxyId,
      });
    } catch (err) {
      return failedOutcome(err);
    }
  }

  const emuCfg = normalizeEmulatorSettings(task);
  const acquireReq: Record<string, unknown> = {
    targetAgentId: emuCfg.targetAgentId,
    name: geminiInstanceName(binding.account.email),
    scopeId: taskExecutionId(task, req),
    ownerId: taskLeaseId(task, req),
    workerIndex: taskWorkerIndex(task),
    runIndex: task.runIndex ?? 0,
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
    const idx = Number.parseInt(emuCfg.templateIndex, 10);
    if (Number.isFinite(idx) && idx >= 0) acquireReq.templateIndex = idx;
  }
  if (emuCfg.mode === 'reuse_instance') {
    const idx = Number.parseInt(emuCfg.vmIndex, 10);
    if (Number.isFinite(idx) && idx >= 0) acquireReq.vmIndex = idx;
  }

  appendLog('info', `正在申请 MuMu 模拟器实例（模式=${emuCfg.mode}，名称=${String(acquireReq.name)}）…`);
  let emuNode: EmulatorNode;
  try {
    emuNode = emulatorAcquire(acquireReq);
  } catch (err) {
    return failedOutcome(new Error(`申请模拟器实例失败: ${errorMessage(err)}`));
  }
  setEmulatorNode(emuNode);
  appendLog(
    'info',
    `模拟器实例已就绪：节点=${firstNonEmptyString(
      String(emuNode.agentName ?? ''),
      String(emuNode.agentId ?? ''),
    )}，实例=#${String(emuNode.vmIndex ?? '')}（${String(emuNode.name ?? '')}），ADB=${String(
      emuNode.adbSerial ?? '',
    )}。`,
  );

  const nextSignal =
    execRange === GEMINI_EXECUTION_RANGE_ACTIVATE
      ? SIGNAL_GEMINI_ACTIVATE_REQUIRED
      : SIGNAL_GEMINI_SETUP_DEVICE_REQUIRED;
  if (execRange === GEMINI_EXECUTION_RANGE_ACTIVATE) {
    appendLog('info', '执行范围为「仅开通」，跳过设备准备、登录与安装步骤。');
  }
  return { status: 'complete', signal: nextSignal };
}

export function executeGeminiSetupDevice(): NodeOutcome {
  let emuNode: EmulatorNode;
  try {
    emuNode = requireEmulatorNode();
    ensureRoot(emuNode);
    ensureGMS(emuNode, appendLog);
  } catch (err) {
    return failedOutcome(err);
  }
  return { status: 'complete', signal: SIGNAL_GEMINI_SIGN_IN_REQUIRED };
}

export function executeGeminiSignIn(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  let emuNode: EmulatorNode;
  try {
    emuNode = requireEmulatorNode();
  } catch (err) {
    return failedOutcome(err);
  }
  const binding = getStateJSON<{ account?: { email?: string; password?: string } }>('google.runtime.account_binding');
  const email = String(binding?.account?.email ?? '').trim();
  const password = String(binding?.account?.password ?? '');
  if (!email) {
    return failedOutcome(new Error('Google 账号未绑定'));
  }

  const primarySecret = getStateString(STATE_TWO_FACTOR_SECRET).trim();
  const dbFallbackSecret = getStateString(STATE_DB_TWO_FACTOR_SECRET).trim();

  const acquire2FA = (attempt: number, _prevCode: string): string => {
    let secret = primarySecret;
    if (attempt > 1 && dbFallbackSecret && !googleTwoFASecretsEqual(primarySecret, dbFallbackSecret)) {
      secret = dbFallbackSecret;
    }
    if (!secret.trim()) {
      throw new Error(ERR_NO_TWO_FA_SOURCE);
    }
    return acquireLocalTwoFACode(secret).code;
  };

  let status: string;
  try {
    status = signInGoogle(emuNode, { email, password }, acquire2FA, appendLog);
  } catch (err) {
    return failedOutcome(err);
  }
  if (status === 'added') {
    markGoogleEnteredLoginFlow();
  }

  try {
    saveGoogleBrowserLoginAccount(task);
  } catch (err) {
    return failedOutcome(err);
  }
  appendLog('info', `模拟器 Google 账号登录完成（状态=${status}）。`);
  return { status: 'complete', signal: SIGNAL_GEMINI_INSTALL_APP_REQUIRED };
}

export function executeGeminiInstallApp(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  let emuNode: EmulatorNode;
  try {
    emuNode = requireEmulatorNode();
  } catch (err) {
    return failedOutcome(err);
  }
  let installedNow = false;
  try {
    installedNow = installGoogleOne(
      emuNode,
      () => {
        appendLog('info', '已点击安装，将在安装完成后准备 frida-inject 与计费模块…');
      },
      appendLog,
    );
  } catch (err) {
    return failedOutcome(err);
  }

  try {
    ensureBaseEnv(emuNode, appendLog);
  } catch (err) {
    return failedOutcome(new Error(`准备注入环境失败: ${errorMessage(err)}`));
  }
  setStateString(GEMINI_RUNTIME_ENV_PREPARED, 'true');

  if (installedNow) {
    launchGoogleOneOnboarding(emuNode, appendLog);
  }

  if (geminiExecutionRange(task.config?.runtime as Record<string, unknown> | undefined) === GEMINI_EXECUTION_RANGE_INSTALL) {
    setStateString(GEMINI_RUNTIME_SUMMARY, 'Google 账号登录与 Google One 安装已完成');
    return { status: 'complete', signal: SIGNAL_COMPLETE_REQUIRED };
  }
  return { status: 'complete', signal: SIGNAL_GEMINI_ACTIVATE_REQUIRED };
}

export function executeGeminiActivate(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  let emuNode: EmulatorNode;
  try {
    emuNode = requireEmulatorNode();
  } catch (err) {
    return failedOutcome(err);
  }
  const binding = getStateJSON<{ account?: { email?: string; password?: string } }>('google.runtime.account_binding');
  const accountEmail = String(binding?.account?.email ?? '').trim();
  const password = String(binding?.account?.password ?? '');
  const execRange = geminiExecutionRange(task.config?.runtime as Record<string, unknown> | undefined);

  let gemCfg;
  try {
    gemCfg = geminiConfigFromModuleConfig(taskModuleConfig(task), execRange);
  } catch (err) {
    return failedOutcome(err);
  }

  let cardPtr: GeminiCard | undefined;
  const rawCard = getStateString(GEMINI_RUNTIME_CARD_JSON).trim();
  if (rawCard) {
    try {
      cardPtr = JSON.parse(rawCard) as GeminiCard;
    } catch (err) {
      return failedOutcome(new Error(`解析已分配支付卡片失败: ${errorMessage(err)}`));
    }
  }

  if (getStateString(GEMINI_RUNTIME_ENV_PREPARED).trim() !== 'true') {
    try {
      ensureBaseEnv(emuNode, appendLog);
    } catch (err) {
      return failedOutcome(new Error(`准备注入环境失败: ${errorMessage(err)}`));
    }
    setStateString(GEMINI_RUNTIME_ENV_PREPARED, 'true');
  }

  let summary: string;
  try {
    summary = runRoute(emuNode, {
      route: gemCfg.route,
      baseSKU: gemCfg.baseSku,
      addonSKU: gemCfg.addonSku,
      ultraSKU: gemCfg.ultraSku,
      trialSKU: gemCfg.trialSku,
      expectAmount: gemCfg.expectAmount,
      password,
      accountEmail,
      card: cardPtr,
      log: appendLog,
    });
  } catch (err) {
    return failedOutcome(err);
  }

  setStateString(GEMINI_RUNTIME_SUMMARY, summary);
  appendLog('info', `Gemini 开通完成：${summary}`);
  return { status: 'complete', signal: SIGNAL_COMPLETE_REQUIRED };
}

export function executeGeminiComplete(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const nodeId = String(req.nodeId ?? '').trim();
  const previousFailed = taskHasFailureBeforeNode(task, nodeId);
  const previousException = taskHasExceptionBeforeNode(task, nodeId);
  let summary = getStateString(GEMINI_RUNTIME_SUMMARY).trim();

  const emuCfg = normalizeEmulatorSettings(task);
  let releaseAction = emuCfg.onSuccess;
  if (previousFailed) releaseAction = emuCfg.onFailure;
  else if (previousException) releaseAction = emuCfg.onException;

  const cleanupErrs: string[] = [];
  const emuNode = claimEmulatorForRelease();
  if (emuNode) {
    try {
      cleanupNodeFrida(emuNode);
    } catch {
      // best effort
    }
    try {
      emulatorRelease(emuNode, { action: releaseAction });
      appendLog(
        'info',
        `模拟器实例 #${String(emuNode.vmIndex ?? '')} 已释放（策略=${releaseAction}）。`,
      );
    } catch (err) {
      cleanupErrs.push(`释放模拟器实例失败: ${errorMessage(err)}`);
    }
  }

  try {
    finalizeProxy(req, task, !previousFailed);
  } catch (err) {
    cleanupErrs.push(errorMessage(err));
  }
  try {
    releaseTaskAccountLeases(req, task);
  } catch (err) {
    cleanupErrs.push(errorMessage(err));
  }
  setStateString(GEMINI_RUNTIME_CARD_JSON, '');
  setStateString(GEMINI_RUNTIME_ENV_PREPARED, '');
  setStateString(GEMINI_RUNTIME_SUMMARY, '');
  clearRuntimeResources();

  if (cleanupErrs.length > 0) {
    return failedOutcome(new Error(cleanupErrs.join('; ')));
  }
  if (previousFailed) {
    return {
      status: 'complete',
      resultCode: 'failure',
      resultMessage: 'Google Gemini 流程失败',
    };
  }
  if (!summary) {
    summary = 'Google Gemini 流程已完成';
  }
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: summary,
  };
}
