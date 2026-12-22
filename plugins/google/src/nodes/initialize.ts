import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  parseTotpSecret,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
} from '@am/compat';
import {
  FAMILY_EXECUTION_RANGE_MEMBER,
  MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED,
  MODULE_SETTING_AUTO_PROVISION_ENABLED,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED,
  MODULE_SETTING_NEW_PASSWORD,
  MODULE_SETTING_OAUTH_ENABLED,
  MODULE_SETTING_PASSWORD_CHANGE_MODE,
  MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED,
  MODULE_SETTING_WORKBUDDY_AUTH_ENABLED,
  PASSWORD_CHANGE_MODE_AUTO,
  PASSWORD_CHANGE_MODE_MANUAL,
  PASSWORD_CHANGE_MODE_OFF,
  SIGNAL_FAMILY_MEMBER_ACCEPT_REQUIRED,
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
  accountRefValid,
  appendLog,
  asTask,
  clearRuntimeResources,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  generateOAuthStateString,
  googleInlineManualAccountForRun,
  googleModuleBool,
  googleModuleString,
  googleRuntimeAccountDetails,
  initGoogleBrowserNode,
  initializeGoogleOAuthClient,
  resolveGoogleAccountForRun,
  resolveProxyForTask,
  setAccountBinding,
  setProxyBinding,
  setStateString,
  taskModuleConfig,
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
  STATE_QR_SWITCH_HK_PROXY,
  STATE_RECOVERY_EMAIL,
  STATE_TWO_FACTOR_SECRET,
} from '../runtime.ts';
import { findGoogleByEmail } from '@am/compat';
import { googleAppealContactDomain } from './disabled_appeal.ts';
import { googleQRSwitchHKProxyStateValue } from './qr_hk_proxy.ts';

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

export function executeInitialize(req: NodeRequest): NodeOutcome {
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

    if (
      isGoogleFamilyWorkflow(String(task.config?.runtime?.workflow ?? '')) &&
      familyExecutionRange((task.config ?? {}) as any) === FAMILY_EXECUTION_RANGE_MEMBER
    ) {
      appendLog('info', `子号模式：母号为 ${binding.account.email}，跳过母号浏览器初始化，准备依次登录子号列表接受邀请。`);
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
    initGoogleBrowserNode(task, binding, proxyBinding);

    // Unused imports check note: contract settings kept referenced for config parity
    void MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED;
    void MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED;

    return {
      status: 'complete',
      data: outputData,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}
