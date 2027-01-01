import { AmError } from '@am/sdk';
import {
  DEFAULT_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES,
  FAMILY_EXECUTION_RANGE_DELETE,
  FAMILY_EXECUTION_RANGE_MANAGER,
  FAMILY_EXECUTION_RANGE_MEMBER,
  FAMILY_EXECUTION_RANGE_REMOVE,
  FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS,
  FAMILY_JOIN_FAILURE_MODE_OFF,
  FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY,
  KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST,
  MANUAL_ADD_OAUTH_MODE_AUTO,
  MANUAL_ADD_OAUTH_MODE_MANUAL,
  MANUAL_ADD_OAUTH_MODE_SELECT,
  MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED,
  MODULE_SETTING_ANTIGRAVITY_BAN_APPEAL_ENABLED,
  MODULE_SETTING_ANTIGRAVITY_SKIP_ACCOUNT_VERIFICATION,
  MODULE_SETTING_APPEAL_CONTACT_DOMAIN,
  MODULE_SETTING_AUTO_PROVISION_CARD_LINE,
  MODULE_SETTING_AUTO_PROVISION_ENABLED,
  MODULE_SETTING_AUTO_PROVISION_GATEWAY_URL,
  MODULE_SETTING_AUTO_PROVISION_VERIFY_ANTIGRAVITY,
  MODULE_SETTING_CHANGE_COUNTRY_CODE,
  MODULE_SETTING_CHANGE_COUNTRY_ENABLED,
  MODULE_SETTING_CHANGE_COUNTRY_STATE,
  MODULE_SETTING_CHANGE_LANGUAGE_ENABLED,
  MODULE_SETTING_CHECK_ANTIGRAVITY_ENABLED,
  MODULE_SETTING_CHECK_FAMILY_COOLDOWN_ENABLED,
  MODULE_SETTING_CHECK_FAMILY_ENABLED,
  MODULE_SETTING_CHECK_GCP_ENABLED,
  MODULE_SETTING_CHECK_GCP_ENABLE_PLUGIN,
  MODULE_SETTING_CHECK_PERSONAL_PLAN_ENABLED,
  MODULE_SETTING_CHECK_PLAY_REGION_ENABLED,
  MODULE_SETTING_CHECK_REGION_ENABLED,
  MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA,
  MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED,
  MODULE_SETTING_COLAB_AUTH_ENABLED,
  MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE,
  MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS,
  MODULE_SETTING_FAMILY_PAYMENT_CARD,
  MODULE_SETTING_FAMILY_TARGET_REGION,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ALLOW_SMS,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY,
  MODULE_SETTING_LOGIN_ALLOW_SMS,
  MODULE_SETTING_MANUAL_ADD_CLIENT_ID,
  MODULE_SETTING_MANUAL_ADD_CLIENT_SECRET,
  MODULE_SETTING_MANUAL_ADD_OAUTH_CLIENT,
  MODULE_SETTING_MANUAL_ADD_OAUTH_MODE,
  MODULE_SETTING_NEW_PASSWORD,
  MODULE_SETTING_OAUTH_ENABLED,
  MODULE_SETTING_PASSWORD_CHANGE_MODE,
  MODULE_SETTING_QR_SWITCH_HK_PROXY,
  MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL,
  MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED,
  MODULE_SETTING_SIGNOUT_BROWSER_SESSIONS_ENABLED,
  MODULE_SETTING_SIGNOUT_MOBILE_DEVICES_ENABLED,
  MODULE_SETTING_TWO_FACTOR_ALLOW_BIND_PHONE,
  MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED,
  MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED,
  MODULE_SETTING_WORKBUDDY_API_TOKEN,
  MODULE_SETTING_WORKBUDDY_AUTH_ENABLED,
  MODULE_SETTING_WORKBUDDY_GATEWAY_URL,
  MODULE_SETTING_WORKBUDDY_REGION,
  PASSWORD_CHANGE_MODE_OFF,
} from '../contract.ts';
import { normalizeISO2 } from '../country.ts';
import { normalizeGoogleUSStateCode } from '../us_states.ts';
import { normalizeWorkBuddyRegionForConfig, parseWorkBuddyGatewayConfig, type WorkBuddyGatewayConfig } from './workbuddy.ts';
import type { TaskConfig } from './types.ts';

export interface ManualAddAccount {
  email: string;
  password: string;
  recoveryEmail?: string;
  twoFactorSecret?: string;
  twoFactorSource?: string;
  twoFactorURLHintMissed?: string;
  phoneNumber?: string;
  phoneCodeURL?: string;
  oauthMode?: string;
  oauthClientID?: string;
  clientID?: string;
  clientSecret?: string;
}

export interface AutoProvisionConfig {
  gatewayURL: string;
  cardLine: string;
  verifyAntigravity: boolean;
}

export interface FamilyPaymentCard {
  number: string;
  expiry: string;
  cvv: string;
}

export function manualAddSetting(values: Record<string, unknown> | undefined, key: string): string {
  const raw = values?.[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

export function normalizeBooleanDefault(value: unknown, defaultValue: boolean): boolean {
  if (value === null || value === undefined) {
    return defaultValue;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (!text) return defaultValue;
    return text === 'true' || text === '1';
  }
  return defaultValue;
}

export function normalizeBoolean(value: unknown): boolean {
  return normalizeBooleanDefault(value, false);
}

export function oauthClientFromModuleConfig(values: Record<string, unknown> | undefined): ManualAddAccount {
  const account: ManualAddAccount = {
    email: '',
    password: '',
    oauthMode: manualAddSetting(values, MODULE_SETTING_MANUAL_ADD_OAUTH_MODE),
    oauthClientID: manualAddSetting(values, MODULE_SETTING_MANUAL_ADD_OAUTH_CLIENT),
    clientID: manualAddSetting(values, MODULE_SETTING_MANUAL_ADD_CLIENT_ID),
    clientSecret: manualAddSetting(values, MODULE_SETTING_MANUAL_ADD_CLIENT_SECRET),
  };
  switch (account.oauthMode) {
    case MANUAL_ADD_OAUTH_MODE_AUTO:
      break;
    case MANUAL_ADD_OAUTH_MODE_SELECT:
      if (!account.oauthClientID) {
        throw new AmError('INVALID_CONFIG', 'Google 手动添加账号需要选择 OAuth 客户端');
      }
      break;
    case MANUAL_ADD_OAUTH_MODE_MANUAL:
      if (!account.clientID) {
        throw new AmError('INVALID_CONFIG', 'Google 手动添加账号需要填写 client_id');
      }
      if (!account.clientSecret) {
        throw new AmError('INVALID_CONFIG', 'Google 手动添加账号需要填写 client_secret');
      }
      break;
    default:
      throw new AmError('INVALID_CONFIG', `Google 手动添加账号不支持 OAuth 客户端模式: ${account.oauthMode ?? ''}`);
  }
  return account;
}

export function normalizeAutoProvisionGatewayURL(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new AmError('INVALID_CONFIG', '自动开通需要填写开通网关地址');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    throw new AmError('INVALID_CONFIG', `自动开通网关地址无效: ${String(err)}`);
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') {
    throw new AmError('INVALID_CONFIG', `自动开通网关地址必须使用 http 或 https: ${trimmed}`);
  }
  if (!parsed.host.trim()) {
    throw new AmError('INVALID_CONFIG', `自动开通网关地址缺少主机名: ${trimmed}`);
  }
  if (parsed.search || parsed.hash) {
    throw new AmError('INVALID_CONFIG', `自动开通网关地址不能包含查询参数或锚点: ${trimmed}`);
  }
  let cleanPath = parsed.pathname.trim().replace(/\/+$/, '');
  if (cleanPath.endsWith('/api/tasks/start')) {
    cleanPath = cleanPath.slice(0, -'/api/tasks/start'.length);
  }
  cleanPath = cleanPath.replace(/\/+$/, '');
  return `${scheme}://${parsed.host}${cleanPath}`.replace(/\/+$/, '');
}

export function workbuddyConfigFromModuleConfig(
  values: Record<string, unknown> | undefined,
): WorkBuddyGatewayConfig {
  return parseWorkBuddyGatewayConfig(
    manualAddSetting(values, MODULE_SETTING_WORKBUDDY_GATEWAY_URL),
    manualAddSetting(values, MODULE_SETTING_WORKBUDDY_API_TOKEN),
    manualAddSetting(values, MODULE_SETTING_WORKBUDDY_REGION),
  );
}

export function autoProvisionConfigFromModuleConfig(
  values: Record<string, unknown> | undefined,
): AutoProvisionConfig {
  const gatewayURL = normalizeAutoProvisionGatewayURL(
    manualAddSetting(values, MODULE_SETTING_AUTO_PROVISION_GATEWAY_URL),
  );
  const cardLine = manualAddSetting(values, MODULE_SETTING_AUTO_PROVISION_CARD_LINE);
  if (!cardLine) {
    throw new AmError('INVALID_CONFIG', '自动开通需要填写卡片信息（卡号----有效期----cvc）');
  }
  return {
    gatewayURL,
    cardLine,
    verifyAntigravity: normalizeBoolean(values?.[MODULE_SETTING_AUTO_PROVISION_VERIFY_ANTIGRAVITY]),
  };
}

function normalizeAppealContactDomain(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().toLowerCase().replace(/^@+/, '');
}

function normalizeOAuthClientModuleConfig(values: Record<string, unknown> | undefined): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  let mode = manualAddSetting(values, MODULE_SETTING_MANUAL_ADD_OAUTH_MODE).toLowerCase();
  if (!mode) {
    if (manualAddSetting(values, MODULE_SETTING_MANUAL_ADD_OAUTH_CLIENT) !== '') {
      mode = MANUAL_ADD_OAUTH_MODE_SELECT;
    } else if (
      manualAddSetting(values, MODULE_SETTING_MANUAL_ADD_CLIENT_ID) !== '' ||
      manualAddSetting(values, MODULE_SETTING_MANUAL_ADD_CLIENT_SECRET) !== ''
    ) {
      mode = MANUAL_ADD_OAUTH_MODE_MANUAL;
    } else {
      mode = MANUAL_ADD_OAUTH_MODE_AUTO;
    }
  }
  normalized[MODULE_SETTING_MANUAL_ADD_OAUTH_MODE] = mode;
  if (mode === MANUAL_ADD_OAUTH_MODE_SELECT) {
    const val = manualAddSetting(values, MODULE_SETTING_MANUAL_ADD_OAUTH_CLIENT);
    if (val) normalized[MODULE_SETTING_MANUAL_ADD_OAUTH_CLIENT] = val;
  } else if (mode === MANUAL_ADD_OAUTH_MODE_MANUAL) {
    for (const key of [MODULE_SETTING_MANUAL_ADD_CLIENT_ID, MODULE_SETTING_MANUAL_ADD_CLIENT_SECRET]) {
      const val = manualAddSetting(values, key);
      if (val) normalized[key] = val;
    }
  }
  return normalized;
}

function normalizeKeepAliveDurationMinutes(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return DEFAULT_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES;
}

export function keepAliveYouTubeDurationMinutesFromModuleConfig(
  values: Record<string, unknown> | undefined,
): number {
  if (!values || values[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES] === undefined || values[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES] === null) {
    return DEFAULT_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES;
  }
  const raw = values[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES];
  if (typeof raw === 'number' && Number.isFinite(raw) && Math.trunc(raw) === raw && raw > 0) {
    return raw;
  }
  throw new AmError('INVALID_CONFIG', '刷油管保活时长必须为大于 0 的整数（分钟）');
}

export function normalizeBrowserLoginModuleConfig(
  values: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {
    [MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL]: normalizeBoolean(values?.[MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL]),
    [MODULE_SETTING_LOGIN_ALLOW_SMS]: normalizeBoolean(values?.[MODULE_SETTING_LOGIN_ALLOW_SMS]),
    [MODULE_SETTING_APPEAL_CONTACT_DOMAIN]: normalizeAppealContactDomain(values?.[MODULE_SETTING_APPEAL_CONTACT_DOMAIN]),
    [MODULE_SETTING_QR_SWITCH_HK_PROXY]: normalizeBoolean(values?.[MODULE_SETTING_QR_SWITCH_HK_PROXY]),
    [MODULE_SETTING_CHECK_REGION_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_CHECK_REGION_ENABLED]),
    [MODULE_SETTING_CHECK_PLAY_REGION_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_CHECK_PLAY_REGION_ENABLED]),
    [MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA]: normalizeBooleanDefault(values?.[MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA], true),
    [MODULE_SETTING_CHANGE_LANGUAGE_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_CHANGE_LANGUAGE_ENABLED]),
    [MODULE_SETTING_CHANGE_COUNTRY_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_CHANGE_COUNTRY_ENABLED]),
    [MODULE_SETTING_CHANGE_COUNTRY_CODE]: normalizeISO2(manualAddSetting(values, MODULE_SETTING_CHANGE_COUNTRY_CODE)),
    [MODULE_SETTING_CHANGE_COUNTRY_STATE]: normalizeGoogleUSStateCode(manualAddSetting(values, MODULE_SETTING_CHANGE_COUNTRY_STATE)),
    [MODULE_SETTING_CHECK_PERSONAL_PLAN_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_CHECK_PERSONAL_PLAN_ENABLED]),
    [MODULE_SETTING_CHECK_FAMILY_COOLDOWN_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_CHECK_FAMILY_COOLDOWN_ENABLED]),
    [MODULE_SETTING_CHECK_FAMILY_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_CHECK_FAMILY_ENABLED]),
    [MODULE_SETTING_CHECK_ANTIGRAVITY_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_CHECK_ANTIGRAVITY_ENABLED]),
    [MODULE_SETTING_ANTIGRAVITY_BAN_APPEAL_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_ANTIGRAVITY_BAN_APPEAL_ENABLED]),
    [MODULE_SETTING_CHECK_GCP_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_CHECK_GCP_ENABLED]),
    [MODULE_SETTING_CHECK_GCP_ENABLE_PLUGIN]: normalizeBoolean(values?.[MODULE_SETTING_CHECK_GCP_ENABLE_PLUGIN]),
    [MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED]),
    [MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED]),
    [MODULE_SETTING_SIGNOUT_MOBILE_DEVICES_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_SIGNOUT_MOBILE_DEVICES_ENABLED]),
    [MODULE_SETTING_SIGNOUT_BROWSER_SESSIONS_ENABLED]: normalizeBoolean(values?.[MODULE_SETTING_SIGNOUT_BROWSER_SESSIONS_ENABLED]),
    [MODULE_SETTING_PASSWORD_CHANGE_MODE]:
      typeof values?.[MODULE_SETTING_PASSWORD_CHANGE_MODE] === 'string' &&
      values[MODULE_SETTING_PASSWORD_CHANGE_MODE].trim() !== ''
        ? values[MODULE_SETTING_PASSWORD_CHANGE_MODE].trim().toLowerCase()
        : PASSWORD_CHANGE_MODE_OFF,
  };
  const newPwd = manualAddSetting(values, MODULE_SETTING_NEW_PASSWORD);
  if (newPwd) {
    normalized[MODULE_SETTING_NEW_PASSWORD] = newPwd;
  }
  normalized[MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED] = normalizeBoolean(values?.[MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED]);
  normalized[MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED] = normalizeBoolean(values?.[MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED]);
  normalized[MODULE_SETTING_TWO_FACTOR_ALLOW_BIND_PHONE] = normalizeBoolean(values?.[MODULE_SETTING_TWO_FACTOR_ALLOW_BIND_PHONE]);
  normalized[MODULE_SETTING_OAUTH_ENABLED] = normalizeBoolean(values?.[MODULE_SETTING_OAUTH_ENABLED]);
  Object.assign(normalized, normalizeOAuthClientModuleConfig(values));
  normalized[MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED] = normalizeBoolean(values?.[MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED]);
  normalized[MODULE_SETTING_ANTIGRAVITY_SKIP_ACCOUNT_VERIFICATION] = normalizeBoolean(values?.[MODULE_SETTING_ANTIGRAVITY_SKIP_ACCOUNT_VERIFICATION]);
  normalized[MODULE_SETTING_COLAB_AUTH_ENABLED] = normalizeBoolean(values?.[MODULE_SETTING_COLAB_AUTH_ENABLED]);
  normalized[MODULE_SETTING_WORKBUDDY_AUTH_ENABLED] = normalizeBoolean(values?.[MODULE_SETTING_WORKBUDDY_AUTH_ENABLED]);
  const wbGateway = manualAddSetting(values, MODULE_SETTING_WORKBUDDY_GATEWAY_URL).replace(/\/+$/, '');
  if (wbGateway) {
    normalized[MODULE_SETTING_WORKBUDDY_GATEWAY_URL] = wbGateway;
  }
  const wbToken = manualAddSetting(values, MODULE_SETTING_WORKBUDDY_API_TOKEN);
  if (wbToken) {
    normalized[MODULE_SETTING_WORKBUDDY_API_TOKEN] = wbToken;
  }
  normalized[MODULE_SETTING_WORKBUDDY_REGION] = normalizeWorkBuddyRegionForConfig(values?.[MODULE_SETTING_WORKBUDDY_REGION]);
  normalized[MODULE_SETTING_AUTO_PROVISION_ENABLED] = normalizeBoolean(values?.[MODULE_SETTING_AUTO_PROVISION_ENABLED]);
  const autoGateway = manualAddSetting(values, MODULE_SETTING_AUTO_PROVISION_GATEWAY_URL).replace(/\/+$/, '');
  if (autoGateway) {
    normalized[MODULE_SETTING_AUTO_PROVISION_GATEWAY_URL] = autoGateway;
  }
  const cardLine = manualAddSetting(values, MODULE_SETTING_AUTO_PROVISION_CARD_LINE);
  if (cardLine) {
    normalized[MODULE_SETTING_AUTO_PROVISION_CARD_LINE] = cardLine;
  }
  normalized[MODULE_SETTING_AUTO_PROVISION_VERIFY_ANTIGRAVITY] = normalizeBoolean(values?.[MODULE_SETTING_AUTO_PROVISION_VERIFY_ANTIGRAVITY]);
  normalized[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED] = normalizeBoolean(values?.[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]);
  normalized[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES] = normalizeKeepAliveDurationMinutes(
    values?.[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES],
  );
  normalized[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ALLOW_SMS] = normalizeBoolean(values?.[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ALLOW_SMS]);
  normalized[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH] = normalizeBoolean(
    values?.[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH],
  );
  normalized[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY] =
    typeof values?.[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY] === 'string' &&
    values[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY].trim() !== ''
      ? values[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY].trim().toLowerCase()
      : KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST;
  return normalized;
}

export function normalizeFamilySetupModuleConfig(
  values: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {
    [MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL]: normalizeBoolean(values?.[MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL]),
    [MODULE_SETTING_LOGIN_ALLOW_SMS]: normalizeBoolean(values?.[MODULE_SETTING_LOGIN_ALLOW_SMS]),
    [MODULE_SETTING_APPEAL_CONTACT_DOMAIN]: normalizeAppealContactDomain(values?.[MODULE_SETTING_APPEAL_CONTACT_DOMAIN]),
    [MODULE_SETTING_QR_SWITCH_HK_PROXY]: normalizeBoolean(values?.[MODULE_SETTING_QR_SWITCH_HK_PROXY]),
    [MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS]: familyMemberAccountsFromModuleConfig(values),
    [MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE]: familyJoinFailureModeFromModuleConfig(values),
  };
  const cardLine = familyPaymentCardFromModuleConfig(values);
  if (cardLine) {
    normalized[MODULE_SETTING_FAMILY_PAYMENT_CARD] = cardLine;
  }
  const targetRegion = normalizeISO2(manualAddSetting(values, MODULE_SETTING_FAMILY_TARGET_REGION));
  if (targetRegion) {
    normalized[MODULE_SETTING_FAMILY_TARGET_REGION] = targetRegion;
  }
  return normalized;
}

export function familyExecutionRange(config: TaskConfig): string {
  const raw = String(config.runtime?.executionRange ?? '').trim().toLowerCase();
  if (raw === FAMILY_EXECUTION_RANGE_MANAGER) return FAMILY_EXECUTION_RANGE_MANAGER;
  if (raw === FAMILY_EXECUTION_RANGE_MEMBER) return FAMILY_EXECUTION_RANGE_MEMBER;
  if (raw === FAMILY_EXECUTION_RANGE_REMOVE) return FAMILY_EXECUTION_RANGE_REMOVE;
  if (raw === FAMILY_EXECUTION_RANGE_DELETE) return FAMILY_EXECUTION_RANGE_DELETE;
  return 'full';
}

export function familyJoinFailureModeFromModuleConfig(values: Record<string, unknown> | undefined): string {
  const raw = values?.[MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE];
  if (typeof raw !== 'string') {
    return FAMILY_JOIN_FAILURE_MODE_OFF;
  }
  const low = raw.trim().toLowerCase();
  if (low === FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS) return FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS;
  if (low === FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY) return FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY;
  return FAMILY_JOIN_FAILURE_MODE_OFF;
}

export function familyPaymentCardFromModuleConfig(values: Record<string, unknown> | undefined): string {
  return manualAddSetting(values, MODULE_SETTING_FAMILY_PAYMENT_CARD);
}

function digitsOnly(value: string): string {
  return value.replace(/\D+/g, '');
}

export function parseFamilyPaymentCard(raw: string): FamilyPaymentCard {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new AmError('INVALID_CARD', '未配置付款国家变更所需的绑卡信息');
  }
  const parts = trimmed.split('----');
  if (parts.length < 3) {
    throw new AmError('INVALID_CARD', '绑卡信息格式无效，请使用 卡号----MM/YY----CVV');
  }
  const number = digitsOnly(parts[0]);
  if (number.length < 12 || number.length > 19) {
    throw new AmError('INVALID_CARD', '绑卡信息卡号长度无效');
  }
  const expDigits = digitsOnly(parts[1].trim());
  let expiry: string;
  if (expDigits.length === 4) {
    expiry = `${expDigits.slice(0, 2)}/${expDigits.slice(2)}`;
  } else if (expDigits.length === 6) {
    expiry = `${expDigits.slice(0, 2)}/${expDigits.slice(4)}`;
  } else {
    throw new AmError('INVALID_CARD', '绑卡信息有效期格式无效，应为 MM/YY');
  }
  const cvv = digitsOnly(parts[2]);
  if (cvv.length < 3 || cvv.length > 4) {
    throw new AmError('INVALID_CARD', '绑卡信息 CVV 格式无效');
  }
  return { number, expiry, cvv };
}

export function familyMemberAccountsFromModuleConfig(values: Record<string, unknown> | undefined): string[] {
  const raw = values?.[MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS];
  if (!raw) {
    return [];
  }
  let lines: string[] = [];
  if (Array.isArray(raw)) {
    lines = raw.filter((item): item is string => typeof item === 'string');
  } else if (typeof raw === 'string') {
    lines = raw.replace(/\r\n/g, '\n').split('\n');
  } else {
    return [];
  }
  const out: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed) out.push(trimmed);
  }
  return out;
}

export function normalizeGoogleEmail(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.split('@').length !== 2 || /[\s\t\r\n]/.test(trimmed)) {
    return '';
  }
  const at = trimmed.indexOf('@');
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (!local || !domain || !domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) {
    return '';
  }
  return trimmed;
}
