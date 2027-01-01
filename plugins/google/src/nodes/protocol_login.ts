import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  findGoogleByEmail,
  parseTotpSecret,
  runtimeNow,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  type ProtocolClientHandle,
} from '@am/compat';
import {
  ACCOUNT_RISK_STATUS_NORMAL,
  FAMILY_EXECUTION_RANGE_DELETE,
  FAMILY_EXECUTION_RANGE_MEMBER,
  FAMILY_EXECUTION_RANGE_REMOVE,
  MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED,
  MODULE_SETTING_AUTO_PROVISION_ENABLED,
  MODULE_SETTING_COLAB_AUTH_ENABLED,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED,
  MODULE_SETTING_NEW_PASSWORD,
  MODULE_SETTING_OAUTH_ENABLED,
  MODULE_SETTING_PASSWORD_CHANGE_MODE,
  MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED,
  MODULE_SETTING_WORKBUDDY_AUTH_ENABLED,
  PASSWORD_CHANGE_MODE_AUTO,
  PASSWORD_CHANGE_MODE_MANUAL,
  PASSWORD_CHANGE_MODE_OFF,
  SIGNAL_ANTIGRAVITY_APPEAL_REQUIRED,
  SIGNAL_COMPLETE_REQUIRED,
  SIGNAL_FAMILY_DELETE_REQUIRED,
  SIGNAL_FAMILY_MEMBER_ACCEPT_REQUIRED,
  SIGNAL_FAMILY_REMOVE_REQUIRED,
  SIGNAL_FAMILY_SETUP_REQUIRED,
  SIGNAL_LOGGED_IN,
  WORKFLOW_ANTIGRAVITY_APPEAL,
  WORKFLOW_PROTOCOL_LOGIN,
  isGoogleFamilyWorkflow,
} from '../contract.ts';
import {
  autoProvisionConfigFromModuleConfig,
  familyExecutionRange,
  keepAliveYouTubeDurationMinutesFromModuleConfig,
  oauthClientFromModuleConfig,
  workbuddyConfigFromModuleConfig,
} from '../config/manual_add_account.ts';
import {
  STATE_ANTIGRAVITY_REFRESH_TOKEN,
  STATE_ANTIGRAVITY_VERIFICATION_SKIPPED,
  STATE_APPEAL_CONTACT_DOMAIN,
  STATE_DB_PASSWORD,
  STATE_DB_PHONE_CODE_URL,
  STATE_DB_PHONE_NUMBER,
  STATE_DB_RECOVERY_EMAIL,
  STATE_DB_TWO_FACTOR_SECRET,
  STATE_MANUAL_ADD_EXISTING,
  STATE_MANUAL_ADD_MODE,
  STATE_MANUAL_ADD_OAUTH_STATE,
  STATE_PHONE_CODE_URL,
  STATE_PHONE_NUMBER,
  STATE_POST_LOGIN_FACE_SHOWN,
  STATE_QR_SWITCH_HK_PROXY,
  STATE_RECOVERY_EMAIL,
  STATE_TWO_FACTOR_SECRET,
  STATE_WORKSPACE_CHECKOUT_LOGGED_IN,
  accountRefValid,
  appendLog,
  asTask,
  clearRuntimeResources,
  clearRuntimeResourcesExceptBrowser,
  discardRuntimeProfilePersistence,
  errorMessage,
  failedOutcome,
  finalizeAndReleaseProtocolRuntime,
  finalizeProxy,
  firstNonEmptyString,
  generateOAuthStateString,
  getBrowserNode,
  googleAnyKeepAliveEnabled,
  googleCompletedExceptionMessage,
  googleInlineManualAccountForRun,
  googleModuleBool,
  googleModuleString,
  googleNextMaintenanceSignal,
  googleResumeMaintenanceSignal,
  googleRuntimeAccountDetails,
  googleSavedAntigravityRt,
  googleSavedColabRt,
  initGoogleBrowserProtocol,
  initGoogleProtocol,
  initializeGoogleOAuthClient,
  markGoogleEnteredLoginFlow,
  releaseTaskAccountLeases,
  requireAccountBinding,
  requireProtocolClient,
  resolveGoogleAccountForRun,
  resolveProxyForTask,
  saveGoogleBrowserLoginAccount,
  saveRuntimeProfile,
  setAccountBinding,
  setGoogleRiskStatus,
  setProxyBinding,
  setStateString,
  stateValue,
  syncBrowserSessionToProtocolIfNeeded,
  taskHasExceptionBeforeNode,
  taskHasFailureBeforeNode,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { googleAppealContactDomain } from './disabled_appeal.ts';
import { clearFamilyRunPlan } from './family_queue.ts';
import { executeFillIdentifier } from './fill_identifier.ts';
import { executeFillPassword } from './fill_password.ts';
import { executeHandleTwoFactor } from './handle_two_factor.ts';
import {
  GOOGLE_LOGIN_PAGE,
  extractGoogleEmail,
  isGoogleWorkspaceCheckoutURL,
  waitGoogleLoginPage,
} from './login_page_probe.ts';
import { executeOpenLoginPage } from './open_login_page.ts';
import {
  GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
  extractGoogleWizPageContext,
  googleProtocolExtractSignedInEmail,
  googleProtocolHasBrowser,
  googleProtocolWrapBrowserNode,
  isWizValidForWrite,
  protocolNavigate,
  withBorrowedBrowserForProtocol,
} from './protocol_client.ts';
import { googleQRSwitchHKProxyStateValue } from './qr_hk_proxy.ts';

const STATE_PROTOCOL_BROWSER_LOGIN_USED = 'google_protocol_browser_login_used';

const GOOGLE_AUTH_COOKIE_NAMES = new Set([
  'SID',
  'HSID',
  'SSID',
  'APISID',
  'SAPISID',
  '__Secure-1PSID',
  '__Secure-3PSID',
  '__Secure-1PAPISID',
  '__Secure-3PAPISID',
  'OSID',
  '__Secure-OSID',
  'LSID',
  '__Host-1PLSID',
  '__Host-3PLSID',
]);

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

function countSnapshotCookies(snapshot: Record<string, unknown> | null | undefined): number {
  const raw = snapshot?.cookies;
  if (!raw) return 0;
  if (Array.isArray(raw)) return raw.length;
  if (typeof raw === 'object') {
    let total = 0;
    for (const list of Object.values(raw as Record<string, unknown>)) {
      if (Array.isArray(list)) total += list.length;
    }
    return total;
  }
  return 0;
}

function hasGoogleAuthCookie(snapshot: Record<string, unknown> | null | undefined, entryURL: string): boolean {
  const rawCookies = snapshot?.cookies;
  if (!rawCookies) return false;
  let entryHost = '';
  try {
    entryHost = new URL(entryURL.trim()).hostname.trim().toLowerCase();
  } catch {
    entryHost = '';
  }
  const nowUnix = Math.floor(runtimeNow().unixMs / 1000);

  const checkList = (origin: string, list: unknown[]): boolean => {
    let originHost = '';
    if (origin) {
      try {
        originHost = new URL(origin.trim()).hostname.trim().toLowerCase();
      } catch {
        originHost = origin.trim().toLowerCase();
      }
    }
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const cookie = item as Record<string, unknown>;
      const name = String(cookie.name ?? '').trim();
      const value = String(cookie.value ?? '').trim();
      if (!value || !GOOGLE_AUTH_COOKIE_NAMES.has(name)) continue;
      const isSession = Boolean(cookie.session);
      const exp = Number(cookie.expirationDate ?? cookie.expires ?? 0);
      if (!isSession && Number.isFinite(exp) && exp > 0 && exp <= nowUnix) continue;
      let domain = String(cookie.domain ?? '').trim().toLowerCase().replace(/^\.+/, '');
      if (!domain) domain = originHost;
      if (domain === 'google.com' || domain.endsWith('.google.com')) return true;
      if (entryHost && (domain === entryHost || entryHost.endsWith(`.${domain}`))) return true;
    }
    return false;
  };

  if (Array.isArray(rawCookies)) {
    return checkList('', rawCookies);
  }
  if (typeof rawCookies === 'object') {
    for (const [origin, list] of Object.entries(rawCookies as Record<string, unknown>)) {
      if (Array.isArray(list) && checkList(origin, list)) return true;
    }
  }
  return false;
}

export function googleProtocolTaskRequiresBrowser(task: RuntimeTask): boolean {
  if (String(task.config?.runtime?.workflow ?? '').trim() !== WORKFLOW_PROTOCOL_LOGIN) {
    return false;
  }
  const values = taskModuleConfig(task);
  if (googleModuleBool(values, MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED)) {
    return true;
  }
  const mode = googleModuleString(values, MODULE_SETTING_PASSWORD_CHANGE_MODE);
  if (mode && mode !== PASSWORD_CHANGE_MODE_OFF) {
    return true;
  }
  if (googleModuleBool(values, MODULE_SETTING_OAUTH_ENABLED)) {
    return true;
  }
  if (googleAnyKeepAliveEnabled(values)) {
    return true;
  }
  if (googleModuleBool(values, MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED) && !googleSavedAntigravityRt()) {
    return true;
  }
  if (googleModuleBool(values, MODULE_SETTING_COLAB_AUTH_ENABLED) && !googleSavedColabRt()) {
    return true;
  }
  return false;
}

function checkProtocolSignedInEmail(client: ProtocolClientHandle): {
  signedIn: boolean;
  email: string;
  url: string;
} {
  const entry = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL}/`;
  const resp = protocolNavigate(client, entry);
  const respURL = String(resp.finalUrl ?? '').trim() || entry;
  const status = Number(resp.status ?? 0);
  let hostname = '';
  let pathname = '';
  try {
    const parsed = new URL(respURL);
    hostname = parsed.hostname.trim().toLowerCase();
    pathname = parsed.pathname.trim().toLowerCase();
  } catch {
    // ignore parse failure
  }
  if (
    hostname === 'accounts.google.com' ||
    pathname.startsWith('/intro') ||
    pathname.startsWith('/account/about') ||
    status === 401 ||
    status === 403
  ) {
    return { signedIn: false, email: '', url: respURL };
  }
  if (status < 200 || status >= 300) {
    throw new Error(`Google 登录态检查返回 HTTP ${status}`);
  }
  const html = resp.text();
  const email = googleProtocolExtractSignedInEmail(html) || extractGoogleEmail(html);
  const wiz = extractGoogleWizPageContext(html);
  const signedIn =
    email !== '' || isWizValidForWrite(wiz) || html.toLowerCase().includes('welcome');
  return { signedIn, email, url: respURL };
}

export function executeProtocolInitialize(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  clearRuntimeResources(true);
  const mod = taskModuleConfig(task);

  try {
    const { account: inlineAccount, isInline: accountSourceInline } = googleInlineManualAccountForRun(req, task);
    const passwordMode = googleModuleString(mod, MODULE_SETTING_PASSWORD_CHANGE_MODE);
    const autoProvisionEnabled = googleModuleBool(mod, MODULE_SETTING_AUTO_PROVISION_ENABLED);

    if (passwordMode === PASSWORD_CHANGE_MODE_MANUAL && !googleModuleString(mod, MODULE_SETTING_NEW_PASSWORD)) {
      return failedOutcome(new Error('Google 密码修改为手动输入时必须填写新密码'));
    }
    if (
      passwordMode &&
      passwordMode !== PASSWORD_CHANGE_MODE_OFF &&
      passwordMode !== PASSWORD_CHANGE_MODE_AUTO &&
      passwordMode !== PASSWORD_CHANGE_MODE_MANUAL
    ) {
      return failedOutcome(new Error(`不支持 Google 密码修改模式: ${passwordMode}`));
    }
    if (autoProvisionEnabled) {
      autoProvisionConfigFromModuleConfig(mod);
    }
    if (googleModuleBool(mod, MODULE_SETTING_WORKBUDDY_AUTH_ENABLED)) {
      workbuddyConfigFromModuleConfig(mod);
    }
    if (googleModuleBool(mod, MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED)) {
      keepAliveYouTubeDurationMinutesFromModuleConfig(mod);
    }

    const binding = resolveGoogleAccountForRun(req, task);
    setAccountBinding(binding);
    setStateString(STATE_APPEAL_CONTACT_DOMAIN, googleAppealContactDomain(task));
    setStateString(STATE_QR_SWITCH_HK_PROXY, googleQRSwitchHKProxyStateValue(task));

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
        appendLog('warn', `检测到疑似 2FA 链接但未提取到 Base32 密钥（${inlineAccount.twoFactorURLHintMissed}），暂按手机取码地址处理。`);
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

    if (googleModuleBool(mod, MODULE_SETTING_OAUTH_ENABLED)) {
      const oauthConfig = oauthClientFromModuleConfig(mod);
      initializeGoogleOAuthClient(String(binding.account.email ?? ''), oauthConfig);
      setStateString(STATE_MANUAL_ADD_OAUTH_STATE, generateOAuthStateString());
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
      appendLog('info', `Google 手动添加账号已准备:${binding.account.email}。`);
    }

    const outputData = {
      pool: binding.pool,
      accountId: binding.account.id,
      email: binding.account.email,
      accountEmail: binding.account.email,
      pluginData: binding.account.pluginData ?? {},
    };

    // 家庭管理「子号模式」下，跳过母号会话与代理初始化，直接进入子号接受邀请节点。
    if (
      isGoogleFamilyWorkflow(String(task.config?.runtime?.workflow ?? '')) &&
      familyExecutionRange((task.config ?? {}) as any) === FAMILY_EXECUTION_RANGE_MEMBER
    ) {
      appendLog(
        'info',
        `子号模式（半协议）：母号为 ${binding.account.email}，跳过母号会话初始化，准备依次为子号列表接受邀请。`,
      );
      return {
        status: 'complete',
        signal: SIGNAL_FAMILY_MEMBER_ACCEPT_REQUIRED,
        data: outputData,
      };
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

    if (googleProtocolTaskRequiresBrowser(task)) {
      const browserProto = initGoogleBrowserProtocol(task, binding, proxyBinding);
      const cookieCount = countSnapshotCookies(browserProto.snapshot);
      if (cookieCount > 0) {
        appendLog('info', `任务配置需要浏览器，已初始化浏览器与协议运行时（已加载 ${cookieCount} 条 Cookie）。`);
      } else {
        appendLog('info', '任务配置需要浏览器，已初始化浏览器与协议运行时（无历史 Cookie）。');
      }
      return { status: 'complete', data: outputData };
    }

    const protoRuntime = initGoogleProtocol(task, binding, proxyBinding);
    const cookieCount = countSnapshotCookies(protoRuntime.snapshot);
    if (cookieCount > 0) {
      appendLog('info', `Google 协议运行时已就绪（已加载 ${cookieCount} 条 Cookie，未启动浏览器）。`);
    } else {
      appendLog('info', 'Google 协议运行时已就绪（无历史 Cookie，未启动浏览器）。');
    }
    return { status: 'complete', data: outputData };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeProtocolOpenLoginPage(req: NodeRequest): NodeOutcome {
  let binding;
  let client: ProtocolClientHandle;
  try {
    binding = requireAccountBinding();
  } catch (err) {
    discardRuntimeProfilePersistence();
    return failedOutcome(err);
  }
  try {
    client = requireProtocolClient();
  } catch (err) {
    return failedOutcome(err);
  }

  if (googleProtocolHasBrowser()) {
    setStateString(STATE_PROTOCOL_BROWSER_LOGIN_USED, 'true');
    return googleProtocolWrapBrowserNode(() => executeOpenLoginPage(req));
  }

  let currentSnap: Record<string, unknown> = {};
  try {
    currentSnap = client.snapshot();
  } catch {
    currentSnap = {};
  }
  const entryURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL}/`;
  if (!hasGoogleAuthCookie(currentSnap, entryURL)) {
    appendLog('info', '当前账号尚无有效 Google 登录态 Cookie，跳过 HTTP 登录态检查，启动浏览器完成登录。');
    setStateString(STATE_PROTOCOL_BROWSER_LOGIN_USED, 'true');
    return googleProtocolWrapBrowserNode(() => executeOpenLoginPage(req));
  }

  appendLog('info', '正在通过 HTTP 协议检查 Google 当前登录态。');
  try {
    const state = checkProtocolSignedInEmail(client);
    const acceptedByURL = isGoogleWorkspaceCheckoutURL(state.url);
    if (state.signedIn || acceptedByURL) {
      const expectedEmail = String(binding.account.email ?? '').trim();
      if (state.email && state.email.toLowerCase() !== expectedEmail.toLowerCase()) {
        discardRuntimeProfilePersistence();
        return failedOutcome(new Error(`Google 当前登录邮箱 ${state.email} 与目标账号 ${expectedEmail} 不一致`));
      }
      if (state.email || acceptedByURL) {
        if (acceptedByURL) {
          setStateString(STATE_WORKSPACE_CHECKOUT_LOGGED_IN, 'true');
        }
        setStateString(STATE_PROTOCOL_BROWSER_LOGIN_USED, '');
        if (state.email) {
          appendLog('info', `Google HTTP 协议登录态有效（${state.email}），无需启动浏览器。`);
        } else {
          appendLog('info', `Google HTTP 协议登录态有效（${state.url}），无需启动浏览器。`);
        }
        return {
          status: 'complete',
          signal: SIGNAL_LOGGED_IN,
        };
      }
    }
  } catch (err) {
    appendLog('warn', `HTTP 协议检查 Google 登录态失败（${errorMessage(err)}），转入浏览器处理。`);
  }

  try {
    client.replaceWebSession(currentSnap);
  } catch (err) {
    appendLog('warn', `还原 HTTP 探测前 Google WebSession 失败（${errorMessage(err)}），继续使用当前会话启动浏览器。`);
  }
  appendLog('info', 'Google HTTP 协议未检测到有效登录态，启动浏览器完成登录。');
  setStateString(STATE_PROTOCOL_BROWSER_LOGIN_USED, 'true');
  return googleProtocolWrapBrowserNode(() => executeOpenLoginPage(req));
}

export function executeProtocolFillIdentifier(req: NodeRequest): NodeOutcome {
  markGoogleEnteredLoginFlow();
  setStateString(STATE_PROTOCOL_BROWSER_LOGIN_USED, 'true');
  return googleProtocolWrapBrowserNode(() => executeFillIdentifier(req));
}

export function executeProtocolFillPassword(req: NodeRequest): NodeOutcome {
  markGoogleEnteredLoginFlow();
  setStateString(STATE_PROTOCOL_BROWSER_LOGIN_USED, 'true');
  return googleProtocolWrapBrowserNode(() => executeFillPassword(req));
}

export function executeProtocolHandleTwoFactor(req: NodeRequest): NodeOutcome {
  markGoogleEnteredLoginFlow();
  setStateString(STATE_PROTOCOL_BROWSER_LOGIN_USED, 'true');
  return googleProtocolWrapBrowserNode(() => executeHandleTwoFactor(req));
}

export function executeProtocolLoginSuccess(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const usedBrowser = stateValue(STATE_PROTOCOL_BROWSER_LOGIN_USED).toLowerCase() === 'true';
  let workspaceCheckout = stateValue(STATE_WORKSPACE_CHECKOUT_LOGGED_IN).toLowerCase() === 'true';

  try {
    if (usedBrowser) {
      withBorrowedBrowserForProtocol((node) => {
        const { probe, page } = waitGoogleLoginPage(node);
        if (page === GOOGLE_LOGIN_PAGE.WORKSPACE_CHECKOUT) {
          workspaceCheckout = true;
          return;
        }
        if (page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
          throw new Error(`Google 登录未完成: ${probe.url}`);
        }
      });
      syncBrowserSessionToProtocolIfNeeded();
    }

    saveGoogleBrowserLoginAccount(task);
    setGoogleRiskStatus(ACCOUNT_RISK_STATUS_NORMAL);
    if (usedBrowser) {
      try {
        saveRuntimeProfile();
      } catch (err) {
        appendLog('warn', `登录后实时保存协议 WebSession 失败: ${errorMessage(err)}`);
      }
    }
    setStateString(STATE_POST_LOGIN_FACE_SHOWN, '');

    if (workspaceCheckout) {
      setStateString(STATE_WORKSPACE_CHECKOUT_LOGGED_IN, '');
      appendLog(
        'info',
        usedBrowser
          ? '检测到 Google Workspace 结账页，浏览器登录已完成并已保存登录态，跳过后续所有流程直接完成。'
          : '检测到 Google Workspace 结账页，协议登录态有效，跳过后续所有流程直接完成。',
      );
      return {
        status: 'complete',
        resultCode: 'success',
        resultMessage: 'Google Workspace 结账页已完成登录（已跳过后续流程）',
        signal: SIGNAL_COMPLETE_REQUIRED,
      };
    }

    if (usedBrowser) {
      appendLog('info', 'Google 浏览器登录已完成并已同步登录态至协议客户端。');
    } else {
      appendLog('info', 'Google 协议登录态已确认。');
    }

    const mod = taskModuleConfig(task);
    let nextSignal = googleNextMaintenanceSignal(mod);
    const workflow = String(task.config?.runtime?.workflow ?? '').trim();
    if (workflow === WORKFLOW_ANTIGRAVITY_APPEAL) {
      nextSignal = SIGNAL_ANTIGRAVITY_APPEAL_REQUIRED;
    } else if (isGoogleFamilyWorkflow(workflow)) {
      switch (familyExecutionRange((task.config ?? {}) as any)) {
        case FAMILY_EXECUTION_RANGE_MEMBER:
          nextSignal = SIGNAL_FAMILY_MEMBER_ACCEPT_REQUIRED;
          break;
        case FAMILY_EXECUTION_RANGE_REMOVE:
          nextSignal = SIGNAL_FAMILY_REMOVE_REQUIRED;
          break;
        case FAMILY_EXECUTION_RANGE_DELETE:
          nextSignal = SIGNAL_FAMILY_DELETE_REQUIRED;
          break;
        default:
          nextSignal = SIGNAL_FAMILY_SETUP_REQUIRED;
          break;
      }
    } else {
      const batch = (req.batchAccount ?? task.batchAccount) as { resumeFromNodeId?: string } | undefined;
      const resumeNodeId = String(batch?.resumeFromNodeId ?? '').trim();
      if (resumeNodeId) {
        const res = googleResumeMaintenanceSignal(mod, resumeNodeId);
        if (res.ok) {
          appendLog('info', `命中断点续跑：已跳过前置已完成阶段，直接从「${res.stageLabel}」继续执行。`);
          nextSignal = res.signal;
        }
      }
    }

    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: 'Google 登录已完成',
      signal: nextSignal,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeProtocolComplete(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const nodeId = String(req.nodeId ?? '').trim();
  const previousFailed = taskHasFailureBeforeNode(task, nodeId);

  setStateString(STATE_ANTIGRAVITY_REFRESH_TOKEN, '');
  setStateString(STATE_ANTIGRAVITY_VERIFICATION_SKIPPED, '');
  setStateString(STATE_PROTOCOL_BROWSER_LOGIN_USED, '');
  setStateString(STATE_WORKSPACE_CHECKOUT_LOGGED_IN, '');
  clearFamilyRunPlan(task);

  const cleanupErrs: string[] = [];
  try {
    finalizeAndReleaseProtocolRuntime();
  } catch (err) {
    cleanupErrs.push(errorMessage(err));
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

  if (getBrowserNode()?.id) {
    clearRuntimeResourcesExceptBrowser();
  } else {
    clearRuntimeResources(true);
  }

  if (cleanupErrs.length > 0) {
    return failedOutcome(new Error(cleanupErrs.join('; ')));
  }

  const workflow = String(task.config?.runtime?.workflow ?? '').trim();
  if (previousFailed) {
    let msg = 'Google 账号管理流程失败';
    if (workflow === WORKFLOW_ANTIGRAVITY_APPEAL) {
      msg = 'Google 反重力申诉流程失败';
    } else if (isGoogleFamilyWorkflow(workflow)) {
      switch (familyExecutionRange((task.config ?? {}) as any)) {
        case FAMILY_EXECUTION_RANGE_REMOVE:
          msg = 'Google 家庭成员移除流程失败';
          break;
        case FAMILY_EXECUTION_RANGE_DELETE:
          msg = 'Google 家庭组解散流程失败';
          break;
        default:
          msg = 'Google 家庭管理流程失败';
          break;
      }
    }
    return {
      status: 'complete',
      resultCode: 'failure',
      resultMessage: msg,
    };
  }
  if (taskHasExceptionBeforeNode(task, nodeId)) {
    return {
      status: 'complete',
      resultCode: 'exception',
      resultMessage: googleCompletedExceptionMessage(task, nodeId),
    };
  }

  let msg = 'Google 账号管理已完成';
  if (workflow === WORKFLOW_ANTIGRAVITY_APPEAL) {
    msg = 'Google 反重力申诉已完成';
  } else if (isGoogleFamilyWorkflow(workflow)) {
    switch (familyExecutionRange((task.config ?? {}) as any)) {
      case FAMILY_EXECUTION_RANGE_REMOVE:
        msg = 'Google 家庭成员移除已完成';
        break;
      case FAMILY_EXECUTION_RANGE_DELETE:
        msg = 'Google 家庭组解散已完成';
        break;
      default:
        msg = 'Google 家庭管理已完成';
        break;
    }
  }
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: msg,
  };
}
