import { AmError, type ModuleDefinition, type TaskTypeDefinition } from '@am/sdk';
import {
  ACCOUNT_STATUS,
  CAPABILITY,
  OBSERVATION_SOURCE,
  OPTIONS_SOURCE,
  POOL,
  SETTING_BLOCK,
  SETTING_CONTROL,
  getBool,
  getInt,
  getString,
  getStringList,
  normalizeCommonConfig,
  observation,
  settingsField,
  settingsSection,
  type SettingOption,
  type TaskConfig,
  type TaskProxyConfig,
  type TaskSettingItem,
  type TaskSettingSection,
  type TaskVisibility,
} from '@am/compat';
import {
  DEFAULT_GEMINI_EXPECT_AMOUNT,
  DEFAULT_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES,
  DEFAULT_WORK_ACCOUNT_COUNTRY,
  DEFAULT_WORK_ACCOUNT_WHOIS_DISTRICT,
  DEFAULT_WORK_ACCOUNT_WHOIS_PHONE_NUMBER,
  DEFAULT_WORK_ACCOUNT_WHOIS_POSTAL_CODE,
  DEFAULT_WORK_ACCOUNT_WHOIS_PROVINCE,
  DEFAULT_WORK_ACCOUNT_WHOIS_STREET_ADDRESS,
  FAMILY_EXECUTION_RANGE_MEMBER,
  FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS,
  FAMILY_JOIN_FAILURE_MODE_OFF,
  FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY,
  GEMINI_ROUTE_US289,
  KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL,
  KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST,
  MANUAL_ADD_OAUTH_MODE_AUTO,
  MANUAL_ADD_OAUTH_MODE_MANUAL,
  MANUAL_ADD_OAUTH_MODE_SELECT,
  MODULE_GOOGLE,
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
  MODULE_SETTING_GEMINI_CARDS,
  MODULE_SETTING_GEMINI_EXPECT_AMOUNT,
  MODULE_SETTING_GEMINI_ROUTE,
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
  MODULE_SETTING_WORK_ACCOUNT_COUNTRY,
  MODULE_SETTING_WORK_ACCOUNT_DOMAIN,
  MODULE_SETTING_WORK_ACCOUNT_DOMAIN_MODE,
  MODULE_SETTING_WORK_ACCOUNT_PASSWORD,
  MODULE_SETTING_WORK_ACCOUNT_USERNAME,
  MODULE_SETTING_WORK_ACCOUNT_WHOIS_DISTRICT,
  MODULE_SETTING_WORK_ACCOUNT_WHOIS_PHONE_NUMBER,
  MODULE_SETTING_WORK_ACCOUNT_WHOIS_POSTAL_CODE,
  MODULE_SETTING_WORK_ACCOUNT_WHOIS_PROVINCE,
  MODULE_SETTING_WORK_ACCOUNT_WHOIS_STREET_ADDRESS,
  OAUTH_CLIENT_OPTIONS_SOURCE,
  PASSWORD_CHANGE_MODE_AUTO,
  PASSWORD_CHANGE_MODE_MANUAL,
  PASSWORD_CHANGE_MODE_OFF,
  PROXY_SCOPE_QR,
  TASK_TYPE_GOOGLE,
  WORKFLOW_ANTIGRAVITY_APPEAL,
  WORKFLOW_BROWSER_LOGIN,
  WORKFLOW_FAMILY_PROTOCOL,
  WORKFLOW_FAMILY_SETUP,
  WORKFLOW_GEMINI,
  WORKFLOW_MUMU_LOGIN,
  WORKFLOW_PROTOCOL_LOGIN,
  WORKFLOW_WORK_ACCOUNT,
  WORK_ACCOUNT_DOMAIN_MODE_EXISTING,
  WORK_ACCOUNT_DOMAIN_MODE_NEW,
  smsServiceCodes,
} from '../contract.ts';
import { normalizeISO2 } from '../country.ts';
import { googleUSStates, normalizeGoogleUSStateCode } from '../us_states.ts';
import {
  defaultGeminiEmulatorConfig,
  geminiSettingsSchema,
  normalizeGeminiModuleConfig,
  validateGeminiModuleConfig,
} from './gemini.ts';
import {
  manualAddSetting,
  normalizeBoolean,
  normalizeBrowserLoginModuleConfig,
  normalizeFamilySetupModuleConfig,
} from './manual_add_account.ts';
import { WORKBUDDY_DEFAULT_REGION, workbuddyInternationalRegionSettingOptions } from './workbuddy.ts';

function moduleBoolVisibility(key: string, value: boolean): TaskVisibility {
  return {
    all: [{ key: `module.${key}`, op: 'in', values: [value ? 'true' : 'false'] }],
  };
}

function moduleBoolAndSettingVisibility(
  key: string,
  value: boolean,
  visibility?: TaskVisibility,
): TaskVisibility {
  const conditions = [
    { key: `module.${key}`, op: 'in', values: [value ? 'true' : 'false'] },
    ...(visibility?.all ?? []),
  ];
  return { all: conditions, any: visibility?.any };
}

function manualAddOAuthModeVisibility(...modes: string[]): TaskVisibility {
  return {
    all: [{ key: `module.${MODULE_SETTING_MANUAL_ADD_OAUTH_MODE}`, op: 'in', values: modes }],
  };
}

function manualAddTextSettingItem(
  field: string,
  label: string,
  secret: boolean,
  width: string,
  ...modes: string[]
): TaskSettingItem {
  return settingsField({
    key: `module.${field}`,
    label,
    flowLabel: label,
    controlType: secret ? SETTING_CONTROL.SECRET : SETTING_CONTROL.TEXT,
    layout: width,
    width,
    ...(modes.length > 0 ? { visibility: manualAddOAuthModeVisibility(...modes) } : {}),
  });
}

function googlePasswordChangeTextSettingItem(): TaskSettingItem {
  const item = manualAddTextSettingItem(MODULE_SETTING_NEW_PASSWORD, '新密码', true, 'medium');
  item.visibility = {
    all: [{ key: `module.${MODULE_SETTING_PASSWORD_CHANGE_MODE}`, op: 'in', values: [PASSWORD_CHANGE_MODE_MANUAL] }],
  };
  return item;
}

function googleUSStateSettingOptions(): SettingOption[] {
  return googleUSStates().map((state) => {
    const searchParts = [state.code, state.englishName, state.chineseName];
    if (state.searchAlias) searchParts.push(state.searchAlias);
    return {
      value: state.code,
      label: state.chineseName,
      searchText: searchParts.join(' '),
    };
  });
}

function browserLoginAccountSettingsSection(): TaskSettingSection {
  const poolOnly: TaskVisibility = {
    all: [{ key: 'account.source', op: 'in', values: [POOL.GOOGLE] }],
  };
  return settingsSection({
    id: 'account',
    label: '账号',
    block: SETTING_BLOCK.ACCOUNT,
    layout: 'inline',
    items: [
      settingsField({
        key: 'account.source',
        label: '账号来源',
        flowLabel: '账号来源',
        controlType: SETTING_CONTROL.SELECT,
        capability: 'account_pool',
        options: [
          { value: POOL.GOOGLE, label: 'Google 账号池' },
          { value: 'manual', label: '手动填写' },
        ],
      }),
      settingsField({
        key: 'account.statusFilters',
        label: '账号池状态',
        flowLabel: '账号池状态',
        controlType: SETTING_CONTROL.MULTI_SELECT,
        optionsSource: OPTIONS_SOURCE.ACCOUNT_STATUS,
        capability: 'account_pool',
        visibility: poolOnly,
        meta: { row: 1, displayCountLabel: '状态', placeholder: '添加状态' },
      }),
      settingsField({
        key: 'account.groupFilters',
        label: '分组筛选',
        flowLabel: '分组筛选',
        controlType: SETTING_CONTROL.MULTI_SELECT,
        optionsSource: OPTIONS_SOURCE.ACCOUNT_GROUP,
        capability: 'account_pool',
        visibility: poolOnly,
        meta: { row: 1, displayCountLabel: '分组', placeholder: '添加分组', searchable: true, searchPlaceholder: '搜索分组' },
      }),
      settingsField({
        key: 'account.accountSelectionMode',
        label: '获取方式',
        flowLabel: '获取方式',
        controlType: SETTING_CONTROL.SELECT,
        options: [
          { value: 'auto', label: '自动获取' },
          {
            value: 'generate',
            label: '自动生成',
            visibility: {
              any: [{ key: 'account.source', op: 'in', values: [POOL.CLOUDFLARE, POOL.ICLOUD] }],
            },
          },
        ],
        visibility: poolOnly,
        meta: { row: 1 },
      }),
      settingsField({
        key: 'account.emailCodeTimeoutSeconds',
        label: '验证码超时',
        flowLabel: '验证码超时',
        controlType: SETTING_CONTROL.NUMBER,
        capability: 'mail',
        visibility: poolOnly,
        validation: { min: 1 },
        meta: { row: 1 },
      }),
    ],
  });
}

function googleBrowserCommonSettingsSections(): TaskSettingSection[] {
  return [
    browserLoginAccountSettingsSection(),
    settingsSection({ id: 'proxy', label: '代理服务', block: SETTING_BLOCK.PROXY }),
    settingsSection({ id: 'sms', label: '短信服务', block: SETTING_BLOCK.SMS }),
  ];
}

function googleAppealContactDomainSettingItem(): TaskSettingItem {
  return settingsField({
    key: `module.${MODULE_SETTING_APPEAL_CONTACT_DOMAIN}`,
    label: '申诉联系邮箱',
    flowLabel: '申诉联系邮箱',
    controlType: SETTING_CONTROL.SELECT,
    capability: 'account_pool',
    optionsSource: OPTIONS_SOURCE.CLOUDFLARE_DOMAIN,
    meta: { searchable: true, emptyOptionLabel: '关闭' },
  });
}

function googleLoginSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'google_login',
    label: '登录设置',
    layout: 'inline',
    items: [
      settingsField({ key: `module.${MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL}`, label: '需要原邮箱时重试登录', flowLabel: '原邮箱重试登录', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_LOGIN_ALLOW_SMS}`, label: '登录允许接码', flowLabel: '登录允许接码', controlType: SETTING_CONTROL.SWITCH }),
      googleAppealContactDomainSettingItem(),
      settingsField({ key: `module.${MODULE_SETTING_QR_SWITCH_HK_PROXY}`, label: '扫码切换临时代理', flowLabel: '扫码切代理', controlType: SETTING_CONTROL.SWITCH }),
    ],
  });
}

function googleQRProxySettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'qr_proxy',
    label: '扫码临时代理',
    description: '遇到仅扫码验证时临时切换的代理（独立于主任务代理，完成后自动切回）',
    block: SETTING_BLOCK.PROXY,
    configScope: PROXY_SCOPE_QR,
    visibility: moduleBoolVisibility(MODULE_SETTING_QR_SWITCH_HK_PROXY, true),
    items: [
      settingsField({
        key: `${PROXY_SCOPE_QR}.source`,
        label: '来源',
        flowLabel: '扫码临时代理来源',
        controlType: SETTING_CONTROL.SELECT,
        capability: CAPABILITY.PROXY,
        options: [
          { value: 'none', label: '默认（Resin 香港）' },
          { value: 'resin', label: 'Resin' },
          { value: 'resin_manual', label: 'Resin手选' },
          { value: 'manual', label: '手动填写' },
          { value: 'nex', label: 'Nex短效代理' },
        ],
      }),
    ],
  });
}

function googleLoginSettingsSections(): TaskSettingSection[] {
  return [googleLoginSettingsSection(), googleQRProxySettingsSection()];
}

function googleMuMuLoginSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'google_login',
    label: '登录设置',
    layout: 'inline',
    items: [
      settingsField({ key: `module.${MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL}`, label: '需要原邮箱时重试登录', flowLabel: '原邮箱重试登录', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_LOGIN_ALLOW_SMS}`, label: '登录允许接码', flowLabel: '登录允许接码', controlType: SETTING_CONTROL.SWITCH }),
    ],
  });
}

function googleRegionCheckSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'google_region_check',
    label: '地区查询',
    layout: 'inline',
    items: [
      settingsField({ key: `module.${MODULE_SETTING_CHECK_REGION_ENABLED}`, label: '查账号地区', flowLabel: '查账号地区', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_CHECK_PLAY_REGION_ENABLED}`, label: '查 Play 地区', flowLabel: '查 Play 地区', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA}`, label: '中国地区视为失败', flowLabel: '中国视为失败', controlType: SETTING_CONTROL.SWITCH }),
    ],
  });
}

function googleLanguageAndCountrySettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'google_language_country_change',
    label: '语言与国家变更',
    layout: 'inline',
    items: [
      settingsField({ key: `module.${MODULE_SETTING_CHANGE_LANGUAGE_ENABLED}`, label: '语言变更', flowLabel: '语言变更', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_CHANGE_COUNTRY_ENABLED}`, label: '国家变更', flowLabel: '国家变更', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({
        key: `module.${MODULE_SETTING_CHANGE_COUNTRY_CODE}`,
        label: '目标国家',
        flowLabel: '目标国家',
        controlType: SETTING_CONTROL.SELECT,
        layout: 'medium',
        width: 'medium',
        optionsSource: OPTIONS_SOURCE.COUNTRY,
        visibility: moduleBoolVisibility(MODULE_SETTING_CHANGE_COUNTRY_ENABLED, true),
        meta: { searchable: true, placeholder: '选择国家', searchPlaceholder: '搜索国家' },
      }),
      settingsField({
        key: `module.${MODULE_SETTING_CHANGE_COUNTRY_STATE}`,
        label: '美国州',
        flowLabel: '美国州',
        controlType: SETTING_CONTROL.SELECT,
        layout: 'medium',
        width: 'medium',
        options: googleUSStateSettingOptions(),
        visibility: {
          all: [
            { key: `module.${MODULE_SETTING_CHANGE_COUNTRY_ENABLED}`, op: 'in', values: ['true'] },
            { key: `module.${MODULE_SETTING_CHANGE_COUNTRY_CODE}`, op: 'in', values: ['US'] },
          ],
        },
        meta: { searchable: true, placeholder: '选择州', searchPlaceholder: '搜索州' },
      }),
    ],
  });
}

function googleFamilyCheckSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'google_family_check',
    label: '家庭与套餐查询',
    layout: 'inline',
    items: [
      settingsField({ key: `module.${MODULE_SETTING_CHECK_PERSONAL_PLAN_ENABLED}`, label: '查个人套餐', flowLabel: '查个人套餐', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_CHECK_FAMILY_COOLDOWN_ENABLED}`, label: '查家庭冷却', flowLabel: '查家庭冷却', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_CHECK_FAMILY_ENABLED}`, label: '查家庭信息', flowLabel: '查家庭信息', controlType: SETTING_CONTROL.SWITCH }),
    ],
  });
}

function googleAntigravitySettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'google_antigravity',
    label: '反重力与 GCP',
    layout: 'inline',
    items: [
      settingsField({ key: `module.${MODULE_SETTING_CHECK_ANTIGRAVITY_ENABLED}`, label: '检查反重力', flowLabel: '检查反重力', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_ANTIGRAVITY_BAN_APPEAL_ENABLED}`, label: '封禁申诉', flowLabel: '封禁申诉', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_CHECK_GCP_ENABLED}`, label: '查询 GCP', flowLabel: '查询 GCP', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_CHECK_GCP_ENABLE_PLUGIN}`, label: '启用插件', flowLabel: '启用插件', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED}`, label: '取 RT', flowLabel: '取 RT', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({
        key: `module.${MODULE_SETTING_ANTIGRAVITY_SKIP_ACCOUNT_VERIFICATION}`,
        label: '跳过账号验证',
        flowLabel: '跳过账号验证',
        controlType: SETTING_CONTROL.SWITCH,
        visibility: moduleBoolVisibility(MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED, true),
      }),
      settingsField({ key: `module.${MODULE_SETTING_COLAB_AUTH_ENABLED}`, label: 'Colab 授权', flowLabel: 'Colab 授权', controlType: SETTING_CONTROL.SWITCH }),
    ],
  });
}

function googleAccountCleanupSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'google_account_cleanup',
    label: '客户端与设备',
    layout: 'inline',
    items: [
      settingsField({ key: `module.${MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED}`, label: '消除安全警报', flowLabel: '消安全警报', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED}`, label: '反重力客户端下线', flowLabel: '反重力下线', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_SIGNOUT_MOBILE_DEVICES_ENABLED}`, label: '登出手机设备', flowLabel: '登出手机', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_SIGNOUT_BROWSER_SESSIONS_ENABLED}`, label: '登出浏览器会话', flowLabel: '登出浏览器', controlType: SETTING_CONTROL.SWITCH }),
    ],
  });
}

function googleTwoFactorChangeSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'google_two_factor_change',
    label: 'Google 2FA 修改',
    layout: 'inline',
    items: [
      settingsField({ key: `module.${MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED}`, label: '修改 2FA', flowLabel: '修改 2FA', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED}`, label: '检测 2FA 并启用', flowLabel: '检测并启用 2FA', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({ key: `module.${MODULE_SETTING_TWO_FACTOR_ALLOW_BIND_PHONE}`, label: '允许绑定手机', flowLabel: '2FA 允许绑定手机', controlType: SETTING_CONTROL.SWITCH }),
    ],
  });
}

function googlePasswordChangeSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'google_password_change',
    label: 'Google 密码修改',
    layout: 'inline',
    items: [
      settingsField({
        key: `module.${MODULE_SETTING_PASSWORD_CHANGE_MODE}`,
        label: '密码修改',
        flowLabel: '密码修改',
        controlType: SETTING_CONTROL.SELECT,
        options: [
          { value: PASSWORD_CHANGE_MODE_OFF, label: '关闭' },
          { value: PASSWORD_CHANGE_MODE_AUTO, label: '自动生成' },
          { value: PASSWORD_CHANGE_MODE_MANUAL, label: '手动输入' },
        ],
      }),
      googlePasswordChangeTextSettingItem(),
    ],
  });
}

function googleOAuthSettingsSection(): TaskSettingSection {
  const items: TaskSettingItem[] = [
    settingsField({ key: `module.${MODULE_SETTING_OAUTH_ENABLED}`, label: 'OAuth 授权', flowLabel: 'OAuth 授权', controlType: SETTING_CONTROL.SWITCH }),
    settingsField({
      key: `module.${MODULE_SETTING_MANUAL_ADD_OAUTH_MODE}`,
      label: 'OAuth 客户端',
      flowLabel: 'OAuth 客户端',
      controlType: SETTING_CONTROL.SELECT,
      options: [
        { value: MANUAL_ADD_OAUTH_MODE_AUTO, label: '自动获取' },
        { value: MANUAL_ADD_OAUTH_MODE_SELECT, label: '手动选择' },
        { value: MANUAL_ADD_OAUTH_MODE_MANUAL, label: '手动填写' },
      ],
      layout: 'medium',
      width: 'medium',
    }),
    settingsField({
      key: `module.${MODULE_SETTING_MANUAL_ADD_OAUTH_CLIENT}`,
      label: 'OAuth 客户端',
      flowLabel: 'OAuth 客户端',
      controlType: SETTING_CONTROL.SELECT,
      optionsSource: OAUTH_CLIENT_OPTIONS_SOURCE,
      visibility: manualAddOAuthModeVisibility(MANUAL_ADD_OAUTH_MODE_SELECT),
      layout: 'wide',
      width: 'wide',
    }),
    manualAddTextSettingItem(MODULE_SETTING_MANUAL_ADD_CLIENT_ID, 'client_id', false, 'wide', MANUAL_ADD_OAUTH_MODE_MANUAL),
    manualAddTextSettingItem(MODULE_SETTING_MANUAL_ADD_CLIENT_SECRET, 'client_secret', true, 'wide', MANUAL_ADD_OAUTH_MODE_MANUAL),
  ];
  for (let i = 1; i < items.length; i++) {
    items[i].visibility = moduleBoolAndSettingVisibility(MODULE_SETTING_OAUTH_ENABLED, true, items[i].visibility);
  }
  return settingsSection({ id: 'google_oauth', label: 'Google OAuth 授权', layout: 'inline', items });
}

function googleWorkBuddySettingsSection(): TaskSettingSection {
  const gateway = manualAddTextSettingItem(MODULE_SETTING_WORKBUDDY_GATEWAY_URL, 'WorkBuddy 网关', false, 'wide');
  gateway.visibility = moduleBoolVisibility(MODULE_SETTING_WORKBUDDY_AUTH_ENABLED, true);
  gateway.meta = { placeholder: 'https://wb.example.com' };

  const token = manualAddTextSettingItem(MODULE_SETTING_WORKBUDDY_API_TOKEN, '访问令牌', true, 'wide');
  token.visibility = moduleBoolVisibility(MODULE_SETTING_WORKBUDDY_AUTH_ENABLED, true);
  token.meta = { placeholder: 'wbt_...' };

  const region = settingsField({
    key: `module.${MODULE_SETTING_WORKBUDDY_REGION}`,
    label: '注册地区',
    flowLabel: 'WB 注册地区',
    controlType: SETTING_CONTROL.SELECT,
    layout: 'small',
    width: 'small',
    options: workbuddyInternationalRegionSettingOptions(),
    visibility: moduleBoolVisibility(MODULE_SETTING_WORKBUDDY_AUTH_ENABLED, true),
  });

  return settingsSection({
    id: 'google_workbuddy',
    label: 'WorkBuddy 授权',
    layout: 'inline',
    items: [
      settingsField({ key: `module.${MODULE_SETTING_WORKBUDDY_AUTH_ENABLED}`, label: 'WB 授权', flowLabel: 'WB 授权', controlType: SETTING_CONTROL.SWITCH }),
      gateway,
      token,
      region,
    ],
  });
}

function googleAutoProvisionSettingsSection(): TaskSettingSection {
  const gateway = manualAddTextSettingItem(MODULE_SETTING_AUTO_PROVISION_GATEWAY_URL, '开通网关地址', false, 'wide');
  gateway.visibility = moduleBoolVisibility(MODULE_SETTING_AUTO_PROVISION_ENABLED, true);
  gateway.meta = { placeholder: 'http://127.0.0.1:8765' };

  const cardLine = manualAddTextSettingItem(MODULE_SETTING_AUTO_PROVISION_CARD_LINE, '卡片信息', false, 'wide');
  cardLine.visibility = moduleBoolVisibility(MODULE_SETTING_AUTO_PROVISION_ENABLED, true);
  cardLine.meta = { placeholder: '卡号----有效期----cvc' };

  return settingsSection({
    id: 'google_auto_provision',
    label: '自动开通',
    layout: 'inline',
    items: [
      settingsField({ key: `module.${MODULE_SETTING_AUTO_PROVISION_ENABLED}`, label: '自动开通', flowLabel: '自动开通', controlType: SETTING_CONTROL.SWITCH }),
      gateway,
      cardLine,
      settingsField({
        key: `module.${MODULE_SETTING_AUTO_PROVISION_VERIFY_ANTIGRAVITY}`,
        label: '验证反重力',
        flowLabel: '验证反重力',
        controlType: SETTING_CONTROL.SWITCH,
        visibility: moduleBoolVisibility(MODULE_SETTING_AUTO_PROVISION_ENABLED, true),
      }),
    ],
  });
}

function googleKeepAliveSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'google_keep_alive',
    label: '保活设置',
    layout: 'inline',
    items: [
      settingsField({ key: `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED}`, label: '刷油管', flowLabel: '刷油管', controlType: SETTING_CONTROL.SWITCH }),
      settingsField({
        key: `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES}`,
        label: '时长（分钟）',
        flowLabel: '刷油管时长（分钟）',
        controlType: SETTING_CONTROL.NUMBER,
        layout: 'small',
        width: 'small',
        validation: { min: 1 },
        visibility: moduleBoolVisibility(MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED, true),
      }),
      settingsField({
        key: `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ALLOW_SMS}`,
        label: '允许接码',
        flowLabel: '保活允许接码',
        controlType: SETTING_CONTROL.SWITCH,
        visibility: moduleBoolVisibility(MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED, true),
      }),
      settingsField({
        key: `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH}`,
        label: '网络故障切换代理',
        flowLabel: '保活故障换代理',
        controlType: SETTING_CONTROL.SWITCH,
        visibility: moduleBoolVisibility(MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED, true),
      }),
      settingsField({
        key: `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY}`,
        label: '换代理后粘性IP',
        flowLabel: '保活粘性IP策略',
        controlType: SETTING_CONTROL.SELECT,
        layout: 'medium',
        width: 'medium',
        options: [
          { value: KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST, label: '更新为切换后最新 IP' },
          { value: KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL, label: '保留登录初始 IP' },
        ],
        visibility: {
          all: [{ key: `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED}`, op: 'in', values: ['true'] }],
          any: [
            { key: `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH}`, op: 'in', values: ['true'] },
            { key: 'proxy.networkFaultPolicy', op: 'in', values: ['auto_switch'] },
          ],
        },
      }),
    ],
  });
}

export function browserLoginSettingsSchema(): TaskSettingSection[] {
  return [
    ...googleBrowserCommonSettingsSections(),
    ...googleLoginSettingsSections(),
    googleRegionCheckSettingsSection(),
    googleLanguageAndCountrySettingsSection(),
    googleFamilyCheckSettingsSection(),
    googleAntigravitySettingsSection(),
    googleAccountCleanupSettingsSection(),
    googleTwoFactorChangeSettingsSection(),
    googlePasswordChangeSettingsSection(),
    googleOAuthSettingsSection(),
    googleWorkBuddySettingsSection(),
    googleAutoProvisionSettingsSection(),
    googleKeepAliveSettingsSection(),
  ];
}

export function mumuLoginSettingsSchema(): TaskSettingSection[] {
  return [
    browserLoginAccountSettingsSection(),
    settingsSection({ id: 'emulator', label: '模拟器设置', block: SETTING_BLOCK.EMULATOR, layout: 'inline' }),
    settingsSection({ id: 'proxy', label: '代理服务', block: SETTING_BLOCK.PROXY }),
    settingsSection({ id: 'sms', label: '短信服务', block: SETTING_BLOCK.SMS }),
    googleMuMuLoginSettingsSection(),
  ];
}

export function antigravityAppealSettingsSchema(): TaskSettingSection[] {
  return [...googleBrowserCommonSettingsSections(), ...googleLoginSettingsSections()];
}

function workAccountSettingsSection(): TaskSettingSection {
  const newDomainOnly: TaskVisibility = {
    all: [{ key: `module.${MODULE_SETTING_WORK_ACCOUNT_DOMAIN_MODE}`, op: 'in', values: [WORK_ACCOUNT_DOMAIN_MODE_NEW] }],
  };
  return settingsSection({
    id: 'google_work_account',
    label: '工作账号管理',
    layout: 'inline',
    items: [
      settingsField({
        key: `module.${MODULE_SETTING_WORK_ACCOUNT_DOMAIN_MODE}`,
        label: '域名方式',
        flowLabel: '域名方式',
        controlType: SETTING_CONTROL.SELECT,
        layout: 'small',
        width: 'small',
        options: [
          { value: WORK_ACCOUNT_DOMAIN_MODE_EXISTING, label: '现有域名' },
          { value: WORK_ACCOUNT_DOMAIN_MODE_NEW, label: '注册新域名' },
        ],
      }),
      settingsField({
        key: `module.${MODULE_SETTING_WORK_ACCOUNT_COUNTRY}`,
        label: '注册国家',
        flowLabel: '注册国家',
        controlType: SETTING_CONTROL.SELECT,
        placeholder: DEFAULT_WORK_ACCOUNT_COUNTRY,
        optionsSource: OPTIONS_SOURCE.COUNTRY,
        layout: 'small',
        width: 'small',
        meta: { searchable: true, searchPlaceholder: '搜索国家' },
      }),
      settingsField({ key: `module.${MODULE_SETTING_WORK_ACCOUNT_DOMAIN}`, label: '注册域名', flowLabel: '注册域名', controlType: SETTING_CONTROL.TEXT, layout: 'medium', width: 'medium', meta: { placeholder: 'example.com' } }),
      settingsField({ key: `module.${MODULE_SETTING_WORK_ACCOUNT_USERNAME}`, label: '管理员用户名', flowLabel: '管理员用户名', controlType: SETTING_CONTROL.TEXT, layout: 'medium', width: 'medium', meta: { placeholder: 'admin' } }),
      settingsField({ key: `module.${MODULE_SETTING_WORK_ACCOUNT_PASSWORD}`, label: '管理员密码', flowLabel: '管理员密码', controlType: SETTING_CONTROL.SECRET, layout: 'medium', width: 'medium' }),
      settingsField({ key: `module.${MODULE_SETTING_WORK_ACCOUNT_WHOIS_STREET_ADDRESS}`, label: 'WHOIS 街道地址', flowLabel: 'WHOIS 街道地址', controlType: SETTING_CONTROL.TEXT, layout: 'wide', width: 'wide', visibility: newDomainOnly, meta: { placeholder: DEFAULT_WORK_ACCOUNT_WHOIS_STREET_ADDRESS } }),
      settingsField({ key: `module.${MODULE_SETTING_WORK_ACCOUNT_WHOIS_POSTAL_CODE}`, label: 'WHOIS 邮编', flowLabel: 'WHOIS 邮编', controlType: SETTING_CONTROL.TEXT, layout: 'small', width: 'small', visibility: newDomainOnly, meta: { placeholder: DEFAULT_WORK_ACCOUNT_WHOIS_POSTAL_CODE } }),
      settingsField({ key: `module.${MODULE_SETTING_WORK_ACCOUNT_WHOIS_DISTRICT}`, label: 'WHOIS 区/城市', flowLabel: 'WHOIS 区/城市', controlType: SETTING_CONTROL.TEXT, layout: 'medium', width: 'medium', visibility: newDomainOnly, meta: { placeholder: DEFAULT_WORK_ACCOUNT_WHOIS_DISTRICT } }),
      settingsField({ key: `module.${MODULE_SETTING_WORK_ACCOUNT_WHOIS_PROVINCE}`, label: 'WHOIS 省/州', flowLabel: 'WHOIS 省/州', controlType: SETTING_CONTROL.TEXT, layout: 'medium', width: 'medium', visibility: newDomainOnly, meta: { placeholder: DEFAULT_WORK_ACCOUNT_WHOIS_PROVINCE } }),
      settingsField({ key: `module.${MODULE_SETTING_WORK_ACCOUNT_WHOIS_PHONE_NUMBER}`, label: 'WHOIS 手机号（不含区号）', flowLabel: 'WHOIS 手机号', controlType: SETTING_CONTROL.TEXT, layout: 'medium', width: 'medium', visibility: newDomainOnly, meta: { placeholder: DEFAULT_WORK_ACCOUNT_WHOIS_PHONE_NUMBER } }),
    ],
  });
}

export function workAccountSettingsSchema(): TaskSettingSection[] {
  return [...googleBrowserCommonSettingsSections(), workAccountSettingsSection()];
}

export function familySetupSettingsSchema(): TaskSettingSection[] {
  const memberJoinVisible: TaskVisibility = {
    all: [{ key: 'runtime.executionRange', op: 'in', values: ['full', FAMILY_EXECUTION_RANGE_MEMBER] }],
  };
  const paymentCardVisible: TaskVisibility = {
    all: [
      { key: 'runtime.executionRange', op: 'in', values: ['full', FAMILY_EXECUTION_RANGE_MEMBER] },
      { key: `module.${MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE}`, op: 'in', values: [FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY] },
    ],
  };
  const familySection = settingsSection({
    id: 'google_family_setup',
    label: '家庭管理',
    layout: 'inline',
    items: [
      settingsField({
        key: `module.${MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS}`,
        label: '子号列表',
        flowLabel: '子号列表',
        controlType: SETTING_CONTROL.TEXTAREA,
        layout: 'wide',
        width: 'wide',
        meta: {
          splitMode: 'lines',
          placeholder: '每行一个子号：邮箱 或 邮箱----密码----辅助邮箱----2FA（移除成员时留空则移除全部成员）',
        },
      }),
      settingsField({
        key: `module.${MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE}`,
        label: '子号加入失败处理',
        flowLabel: '失败处理',
        controlType: SETTING_CONTROL.SELECT,
        layout: 'medium',
        width: 'medium',
        visibility: memberJoinVisible,
        options: [
          { value: FAMILY_JOIN_FAILURE_MODE_OFF, label: '关闭' },
          { value: FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS, label: '删除付款资料重试' },
          { value: FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY, label: '付款国家变更（绑卡切区重试）' },
        ],
      }),
      settingsField({
        key: `module.${MODULE_SETTING_FAMILY_PAYMENT_CARD}`,
        label: '绑卡信息',
        flowLabel: '绑卡信息',
        controlType: SETTING_CONTROL.TEXT,
        layout: 'wide',
        width: 'wide',
        visibility: paymentCardVisible,
        meta: { placeholder: '卡号----MM/YY----CVV（美国邮编固定 19807，其他国家按地区表生成）' },
      }),
    ],
  });
  return [...googleBrowserCommonSettingsSections(), ...googleLoginSettingsSections(), familySection];
}

function normalizeWorkAccountText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeWorkAccountCountry(value: unknown): string {
  if (value === null || value === undefined) return DEFAULT_WORK_ACCOUNT_COUNTRY;
  const raw = normalizeWorkAccountText(value);
  if (!raw) return '';
  const code = normalizeISO2(raw);
  return code || raw.toUpperCase();
}

function normalizeWorkAccountDefaultText(value: unknown, fallback: string): string {
  if (value === null || value === undefined) return fallback;
  return normalizeWorkAccountText(value);
}

function normalizeWorkAccountDomainMode(value: unknown): string {
  return normalizeWorkAccountText(value).toLowerCase() === WORK_ACCOUNT_DOMAIN_MODE_NEW
    ? WORK_ACCOUNT_DOMAIN_MODE_NEW
    : WORK_ACCOUNT_DOMAIN_MODE_EXISTING;
}

function normalizeWorkAccountModuleConfig(values: Record<string, unknown> | undefined): Record<string, unknown> {
  return {
    [MODULE_SETTING_WORK_ACCOUNT_DOMAIN_MODE]: normalizeWorkAccountDomainMode(values?.[MODULE_SETTING_WORK_ACCOUNT_DOMAIN_MODE]),
    [MODULE_SETTING_WORK_ACCOUNT_COUNTRY]: normalizeWorkAccountCountry(values?.[MODULE_SETTING_WORK_ACCOUNT_COUNTRY]),
    [MODULE_SETTING_WORK_ACCOUNT_DOMAIN]: normalizeWorkAccountText(values?.[MODULE_SETTING_WORK_ACCOUNT_DOMAIN]),
    [MODULE_SETTING_WORK_ACCOUNT_USERNAME]: normalizeWorkAccountText(values?.[MODULE_SETTING_WORK_ACCOUNT_USERNAME]),
    [MODULE_SETTING_WORK_ACCOUNT_PASSWORD]: normalizeWorkAccountText(values?.[MODULE_SETTING_WORK_ACCOUNT_PASSWORD]),
    [MODULE_SETTING_WORK_ACCOUNT_WHOIS_STREET_ADDRESS]: normalizeWorkAccountDefaultText(values?.[MODULE_SETTING_WORK_ACCOUNT_WHOIS_STREET_ADDRESS], DEFAULT_WORK_ACCOUNT_WHOIS_STREET_ADDRESS),
    [MODULE_SETTING_WORK_ACCOUNT_WHOIS_POSTAL_CODE]: normalizeWorkAccountDefaultText(values?.[MODULE_SETTING_WORK_ACCOUNT_WHOIS_POSTAL_CODE], DEFAULT_WORK_ACCOUNT_WHOIS_POSTAL_CODE),
    [MODULE_SETTING_WORK_ACCOUNT_WHOIS_DISTRICT]: normalizeWorkAccountDefaultText(values?.[MODULE_SETTING_WORK_ACCOUNT_WHOIS_DISTRICT], DEFAULT_WORK_ACCOUNT_WHOIS_DISTRICT),
    [MODULE_SETTING_WORK_ACCOUNT_WHOIS_PROVINCE]: normalizeWorkAccountDefaultText(values?.[MODULE_SETTING_WORK_ACCOUNT_WHOIS_PROVINCE], DEFAULT_WORK_ACCOUNT_WHOIS_PROVINCE),
    [MODULE_SETTING_WORK_ACCOUNT_WHOIS_PHONE_NUMBER]: normalizeWorkAccountDefaultText(values?.[MODULE_SETTING_WORK_ACCOUNT_WHOIS_PHONE_NUMBER], DEFAULT_WORK_ACCOUNT_WHOIS_PHONE_NUMBER),
  };
}

function validateWorkAccountModuleConfig(values: Record<string, unknown> | undefined): void {
  const mode = normalizeWorkAccountText(values?.[MODULE_SETTING_WORK_ACCOUNT_DOMAIN_MODE]);
  if (mode !== WORK_ACCOUNT_DOMAIN_MODE_EXISTING && mode !== WORK_ACCOUNT_DOMAIN_MODE_NEW) {
    throw new AmError('INVALID_CONFIG', `Google 工作账号管理任务不支持域名方式: ${mode}`);
  }
  const code = normalizeWorkAccountText(values?.[MODULE_SETTING_WORK_ACCOUNT_COUNTRY]);
  if (code && !normalizeISO2(code)) {
    throw new AmError('INVALID_CONFIG', `Google 工作账号管理任务不支持注册国家: ${code}`);
  }
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_GOOGLE,
    label: 'Google',
    accountPluginId: TASK_TYPE_GOOGLE,
    accountPluginPools: [POOL.GOOGLE],
    persistenceNamespace: TASK_TYPE_GOOGLE,
    runtimePolicy: {
      smsServiceCodes: smsServiceCodes(),
      supportsConcurrency: true,
    },
    observations: [
      observation(OBSERVATION_SOURCE.BROWSER_STATE, ['google_browser_login']),
      observation(OBSERVATION_SOURCE.EMULATOR_UI, ['google_gemini_emulator']),
      observation(OBSERVATION_SOURCE.DATABASE_STATE, ['google_account_risk_status', 'web_session', 'google_account_pool']),
      observation(OBSERVATION_SOURCE.REMOTE_API, ['google_oauth', 'gmail_profile']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['google_oauth_state', 'google_oauth_callback']),
    ],
  };
}

export function googleWorkflowRequiresRecaptchaGPU(workflowID: string, config?: TaskConfig): boolean {
  if (workflowID !== WORKFLOW_PROTOCOL_LOGIN && workflowID !== WORKFLOW_BROWSER_LOGIN) {
    return false;
  }
  const moduleConfig = config?.module ?? {};
  const rawPasswordChangeMode = moduleConfig[MODULE_SETTING_PASSWORD_CHANGE_MODE];
  const passwordChangeMode =
    typeof rawPasswordChangeMode === 'string'
      ? rawPasswordChangeMode.trim().toLowerCase()
      : PASSWORD_CHANGE_MODE_OFF;
  return (
    passwordChangeMode === PASSWORD_CHANGE_MODE_AUTO ||
    passwordChangeMode === PASSWORD_CHANGE_MODE_MANUAL ||
    moduleConfig[MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED] === true ||
    moduleConfig[MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED] === true
  );
}

export function googleWorkflowControlNodeCapacityUnits(workflowID: string, config?: TaskConfig): number {
  if (workflowID !== WORKFLOW_PROTOCOL_LOGIN && workflowID !== WORKFLOW_BROWSER_LOGIN) {
    return 1;
  }
  return config?.module?.[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED] === true ? 2 : 1;
}

export function googleModuleDefinitions(): ModuleDefinition[] {
  const taskType = taskTypeDefinition();
  return [
    {
      id: MODULE_GOOGLE,
      name: 'Google',
      type: taskType.id,
      typeDefinition: taskType,
      defaultWorkflow: WORKFLOW_PROTOCOL_LOGIN,
      workflows: [
        {
          id: WORKFLOW_PROTOCOL_LOGIN,
          label: '谷歌账号管理',
          runtimeRequirements: {
            accountPool: true,
            browser: true,
            protocol: true,
            proxy: true,
            sms: true,
          },
          settingsSchema: browserLoginSettingsSchema(),
        },
        {
          id: WORKFLOW_MUMU_LOGIN,
          label: '谷歌管理(mumu)',
          runtimeRequirements: {
            accountPool: true,
            emulator: true,
            proxy: true,
            sms: true,
          },
          settingsSchema: mumuLoginSettingsSchema(),
        },
        {
          id: WORKFLOW_FAMILY_PROTOCOL,
          label: '家庭管理',
          runtimeRequirements: {
            accountPool: true,
            browser: true,
            protocol: true,
            proxy: true,
            sms: true,
          },
          settingsSchema: familySetupSettingsSchema(),
        },
        {
          id: WORKFLOW_ANTIGRAVITY_APPEAL,
          label: '反重力申诉',
          runtimeRequirements: {
            accountPool: true,
            browser: true,
            protocol: true,
            proxy: true,
            sms: true,
          },
          settingsSchema: antigravityAppealSettingsSchema(),
        },
        {
          id: WORKFLOW_BROWSER_LOGIN,
          label: '谷歌账号管理（弃用）',
          runtimeRequirements: {
            accountPool: true,
            browser: true,
            proxy: true,
            sms: true,
          },
          settingsSchema: browserLoginSettingsSchema(),
        },
        {
          id: WORKFLOW_FAMILY_SETUP,
          label: '家庭管理（弃用）',
          runtimeRequirements: {
            accountPool: true,
            browser: true,
            proxy: true,
            sms: true,
          },
          settingsSchema: familySetupSettingsSchema(),
        },
        {
          id: WORKFLOW_GEMINI,
          label: 'Gemini',
          runtimeRequirements: {
            accountPool: true,
            emulator: true,
            proxy: true,
          },
          settingsSchema: geminiSettingsSchema(),
        },
        {
          id: WORKFLOW_WORK_ACCOUNT,
          label: '工作账号管理',
          runtimeRequirements: {
            accountPool: true,
            browser: true,
            proxy: true,
            sms: true,
          },
          settingsSchema: workAccountSettingsSchema(),
        },
      ],
    },
  ];
}

export function defaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: '',
      executionRange: 'full',
    },
    account: {
      source: POOL.GOOGLE,
      accountSelectionMode: 'auto',
      emailCodeTimeoutSeconds: 120,
      statusFilters: [ACCOUNT_STATUS.NORMAL],
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
    [PROXY_SCOPE_QR]: {
      source: 'none',
      rotationInterval: 1,
    },
    sms: {
      enabled: false,
      provider: '',
      country: '',
      countryMode: 'normal',
      timeoutSeconds: 60,
      pollInterval: 2,
      resendLimit: 2,
      reuseLimit: 1,
      acquireLimit: 3,
      acquireTimeoutSeconds: 45,
    },
    emulator: defaultGeminiEmulatorConfig(),
    module: {
      [MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL]: false,
      [MODULE_SETTING_LOGIN_ALLOW_SMS]: false,
      [MODULE_SETTING_APPEAL_CONTACT_DOMAIN]: '',
      [MODULE_SETTING_QR_SWITCH_HK_PROXY]: false,
      [MODULE_SETTING_CHECK_REGION_ENABLED]: false,
      [MODULE_SETTING_CHECK_PLAY_REGION_ENABLED]: false,
      [MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA]: true,
      [MODULE_SETTING_CHANGE_LANGUAGE_ENABLED]: false,
      [MODULE_SETTING_CHANGE_COUNTRY_ENABLED]: false,
      [MODULE_SETTING_CHANGE_COUNTRY_CODE]: '',
      [MODULE_SETTING_CHANGE_COUNTRY_STATE]: '',
      [MODULE_SETTING_CHECK_PERSONAL_PLAN_ENABLED]: false,
      [MODULE_SETTING_CHECK_FAMILY_COOLDOWN_ENABLED]: false,
      [MODULE_SETTING_CHECK_FAMILY_ENABLED]: false,
      [MODULE_SETTING_CHECK_ANTIGRAVITY_ENABLED]: false,
      [MODULE_SETTING_ANTIGRAVITY_BAN_APPEAL_ENABLED]: false,
      [MODULE_SETTING_CHECK_GCP_ENABLED]: false,
      [MODULE_SETTING_CHECK_GCP_ENABLE_PLUGIN]: false,
      [MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED]: false,
      [MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED]: false,
      [MODULE_SETTING_SIGNOUT_MOBILE_DEVICES_ENABLED]: false,
      [MODULE_SETTING_SIGNOUT_BROWSER_SESSIONS_ENABLED]: false,
      [MODULE_SETTING_PASSWORD_CHANGE_MODE]: PASSWORD_CHANGE_MODE_OFF,
      [MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED]: false,
      [MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED]: false,
      [MODULE_SETTING_TWO_FACTOR_ALLOW_BIND_PHONE]: false,
      [MODULE_SETTING_OAUTH_ENABLED]: false,
      [MODULE_SETTING_MANUAL_ADD_OAUTH_MODE]: MANUAL_ADD_OAUTH_MODE_AUTO,
      [MODULE_SETTING_MANUAL_ADD_OAUTH_CLIENT]: '',
      [MODULE_SETTING_MANUAL_ADD_CLIENT_ID]: '',
      [MODULE_SETTING_MANUAL_ADD_CLIENT_SECRET]: '',
      [MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED]: false,
      [MODULE_SETTING_ANTIGRAVITY_SKIP_ACCOUNT_VERIFICATION]: false,
      [MODULE_SETTING_COLAB_AUTH_ENABLED]: false,
      [MODULE_SETTING_WORKBUDDY_AUTH_ENABLED]: false,
      [MODULE_SETTING_WORKBUDDY_GATEWAY_URL]: '',
      [MODULE_SETTING_WORKBUDDY_API_TOKEN]: '',
      [MODULE_SETTING_WORKBUDDY_REGION]: WORKBUDDY_DEFAULT_REGION,
      [MODULE_SETTING_AUTO_PROVISION_ENABLED]: false,
      [MODULE_SETTING_AUTO_PROVISION_VERIFY_ANTIGRAVITY]: false,
      [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]: false,
      [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES]: DEFAULT_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES,
      [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ALLOW_SMS]: false,
      [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH]: false,
      [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY]: KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST,
      [MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS]: [],
      [MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE]: FAMILY_JOIN_FAILURE_MODE_OFF,
      [MODULE_SETTING_GEMINI_ROUTE]: GEMINI_ROUTE_US289,
      [MODULE_SETTING_GEMINI_CARDS]: [],
      [MODULE_SETTING_GEMINI_EXPECT_AMOUNT]: DEFAULT_GEMINI_EXPECT_AMOUNT,
      [MODULE_SETTING_WORK_ACCOUNT_DOMAIN_MODE]: WORK_ACCOUNT_DOMAIN_MODE_EXISTING,
      [MODULE_SETTING_WORK_ACCOUNT_COUNTRY]: DEFAULT_WORK_ACCOUNT_COUNTRY,
      [MODULE_SETTING_WORK_ACCOUNT_DOMAIN]: '',
      [MODULE_SETTING_WORK_ACCOUNT_USERNAME]: '',
      [MODULE_SETTING_WORK_ACCOUNT_PASSWORD]: '',
      [MODULE_SETTING_WORK_ACCOUNT_WHOIS_STREET_ADDRESS]: DEFAULT_WORK_ACCOUNT_WHOIS_STREET_ADDRESS,
      [MODULE_SETTING_WORK_ACCOUNT_WHOIS_POSTAL_CODE]: DEFAULT_WORK_ACCOUNT_WHOIS_POSTAL_CODE,
      [MODULE_SETTING_WORK_ACCOUNT_WHOIS_DISTRICT]: DEFAULT_WORK_ACCOUNT_WHOIS_DISTRICT,
      [MODULE_SETTING_WORK_ACCOUNT_WHOIS_PROVINCE]: DEFAULT_WORK_ACCOUNT_WHOIS_PROVINCE,
      [MODULE_SETTING_WORK_ACCOUNT_WHOIS_PHONE_NUMBER]: DEFAULT_WORK_ACCOUNT_WHOIS_PHONE_NUMBER,
    },
  };
}

function normalizeGoogleBrowserAccountConfig(raw: TaskConfig['account']): TaskConfig['account'] {
  const timeoutRaw = Number(raw?.emailCodeTimeoutSeconds ?? 0);
  const emailCodeTimeoutSeconds = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? Math.trunc(timeoutRaw) : 120;
  const source = String(raw?.source ?? '').trim().toLowerCase();
  if (source === 'manual') {
    return {
      ...raw,
      emailCodeTimeoutSeconds,
    };
  }
  return {
    ...raw,
    source: POOL.GOOGLE,
    accountSelectionMode: 'auto',
    emailCodeTimeoutSeconds,
    accountDomain: '',
    manualAccounts: undefined,
    batchResumeEnabled: false,
  };
}

const QR_PROXY_ALLOWED_SOURCES = new Set(['none', 'resin', 'resin_manual', 'manual', 'nex']);

export function normalizeGoogleQRProxyConfig(raw: unknown): TaskProxyConfig {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const source = getString(obj, 'source').toLowerCase() || 'none';
  const rotationInterval = Math.max(1, getInt(obj, 'rotationInterval', 1));
  const isManual = source === 'manual';
  const isResinLike = source === 'resin' || source === 'resin_manual';
  const manualMode = isManual
    ? (getString(obj, 'manualMode').toLowerCase() === 'multiple' ? 'multiple' : 'single')
    : '';
  const rawResinCountry = isResinLike ? getString(obj, 'resinCountryCode') : '';
  const resinCountryCode = rawResinCountry
    ? (normalizeISO2(rawResinCountry) || rawResinCountry.toUpperCase())
    : '';
  const rawRegionId = isResinLike ? getInt(obj, 'resinRegionPlaceId', 0) : 0;
  const resinRegionPlaceId = resinCountryCode && rawRegionId > 0 ? rawRegionId : 0;
  const rawCityId = isResinLike ? getInt(obj, 'resinCityPlaceId', 0) : 0;
  const resinCityPlaceId = resinRegionPlaceId > 0 && rawCityId > 0 ? rawCityId : 0;
  const resinSubscriptionIds = isResinLike
    ? getStringList(obj, 'resinSubscriptionIds', { dedupe: true }).sort()
    : [];
  const resinResidentialOnly = isResinLike ? getBool(obj, 'resinResidentialOnly', false) : false;
  const resinSelectedIp = source === 'resin_manual' ? getString(obj, 'resinSelectedIp') : '';
  const nexCountryCode = source === 'nex' ? getString(obj, 'nexCountryCode').toUpperCase() : '';

  return {
    source,
    manualMode,
    manualProxy: isManual && manualMode === 'single' ? getString(obj, 'manualProxy') : '',
    manualProxies: isManual && manualMode === 'multiple'
      ? getStringList(obj, 'manualProxies', { dedupe: false })
      : [],
    manualTimezone: isManual ? getString(obj, 'manualTimezone') : '',
    resinCountryCode,
    resinRegionPlaceId,
    resinCityPlaceId,
    resinSubscriptionIds,
    resinResidentialOnly,
    resinSelectedIp,
    nexCountryCode,
    rotationInterval,
    stickyEnabled: false,
    ...(isManual ? { bridgeMode: 'off' as const } : {}),
  };
}

function validateGoogleQRProxyConfig(config: TaskConfig, mod: Record<string, unknown>): void {
  const qrProxy = normalizeGoogleQRProxyConfig(config[PROXY_SCOPE_QR]);
  const source = String(qrProxy.source ?? '').trim().toLowerCase();
  if (source !== '' && source !== 'none' && !QR_PROXY_ALLOWED_SOURCES.has(source)) {
    throw new AmError('INVALID_CONFIG', `扫码临时代理不支持来源: ${source}`);
  }
  if (!normalizeBoolean(mod[MODULE_SETTING_QR_SWITCH_HK_PROXY])) {
    return;
  }
  if (source === 'resin_manual' && !String(qrProxy.resinSelectedIp ?? '').trim()) {
    throw new AmError('INVALID_CONFIG', '扫码临时代理选择 Resin 手选时必须指定出口 IP');
  }
  if (source === 'manual') {
    if (qrProxy.manualMode === 'multiple') {
      if (!Array.isArray(qrProxy.manualProxies) || qrProxy.manualProxies.length === 0) {
        throw new AmError('INVALID_CONFIG', '扫码临时代理选择手动填写多条代理时必须填写代理列表');
      }
    } else if (!String(qrProxy.manualProxy ?? '').trim()) {
      throw new AmError('INVALID_CONFIG', '扫码临时代理选择手动填写时必须填写代理地址');
    }
  }
  if (source === 'nex' && !String(qrProxy.nexCountryCode ?? '').trim()) {
    throw new AmError('INVALID_CONFIG', '扫码临时代理选择 Nex 短效代理时必须选择国家');
  }
}

export function normalizeConfig(rawConfig: unknown): TaskConfig {
  const cfg = normalizeCommonConfig(rawConfig);
  const workflow = cfg.runtime?.workflow || '';
  const mod = cfg.module ?? {};

  switch (workflow) {
    case WORKFLOW_BROWSER_LOGIN:
    case WORKFLOW_PROTOCOL_LOGIN:
    case WORKFLOW_ANTIGRAVITY_APPEAL:
      cfg.account = normalizeGoogleBrowserAccountConfig(cfg.account);
      cfg.module = normalizeBrowserLoginModuleConfig(mod);
      cfg[PROXY_SCOPE_QR] = normalizeGoogleQRProxyConfig(cfg[PROXY_SCOPE_QR]);
      return cfg;
    case WORKFLOW_FAMILY_SETUP:
    case WORKFLOW_FAMILY_PROTOCOL:
      cfg.account = normalizeGoogleBrowserAccountConfig(cfg.account);
      cfg.module = normalizeFamilySetupModuleConfig(mod);
      cfg[PROXY_SCOPE_QR] = normalizeGoogleQRProxyConfig(cfg[PROXY_SCOPE_QR]);
      return cfg;
    case WORKFLOW_MUMU_LOGIN:
      cfg.account = normalizeGoogleBrowserAccountConfig(cfg.account);
      cfg.module = {
        [MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL]: normalizeBoolean(mod[MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL]),
        [MODULE_SETTING_LOGIN_ALLOW_SMS]: normalizeBoolean(mod[MODULE_SETTING_LOGIN_ALLOW_SMS]),
      };
      delete cfg[PROXY_SCOPE_QR];
      return cfg;
    case WORKFLOW_GEMINI:
      cfg.account = normalizeGoogleBrowserAccountConfig(cfg.account);
      cfg.module = normalizeGeminiModuleConfig(mod);
      cfg.emulator = { ...defaultGeminiEmulatorConfig(), ...(cfg.emulator ?? {}) };
      delete cfg[PROXY_SCOPE_QR];
      return cfg;
    case WORKFLOW_WORK_ACCOUNT:
      cfg.account = normalizeGoogleBrowserAccountConfig(cfg.account);
      cfg.module = normalizeWorkAccountModuleConfig(mod);
      delete cfg[PROXY_SCOPE_QR];
      return cfg;
    default:
      return cfg;
  }
}

export function validateConfig(config: TaskConfig): void {
  const workflow = String(config.runtime?.workflow ?? '').trim();
  const source = String(config.account?.source ?? '').trim().toLowerCase();
  const checkSource = (label: string) => {
    if (source !== POOL.GOOGLE && source !== 'manual') {
      throw new AmError('INVALID_CONFIG', `${label}不支持账号来源: ${config.account?.source ?? ''}`);
    }
  };
  const mod = config.module ?? {};

  switch (workflow) {
    case WORKFLOW_BROWSER_LOGIN:
    case WORKFLOW_PROTOCOL_LOGIN: {
      checkSource('谷歌账号管理任务');
      const pwdMode = mod[MODULE_SETTING_PASSWORD_CHANGE_MODE];
      if (
        pwdMode !== undefined &&
        pwdMode !== null &&
        pwdMode !== PASSWORD_CHANGE_MODE_OFF &&
        pwdMode !== PASSWORD_CHANGE_MODE_AUTO &&
        pwdMode !== PASSWORD_CHANGE_MODE_MANUAL
      ) {
        throw new AmError('INVALID_CONFIG', `Google 密码修改模式不受支持: ${String(pwdMode)}`);
      }
      if (mod[MODULE_SETTING_OAUTH_ENABLED] === true) {
        const oauthMode = manualAddSetting(mod, MODULE_SETTING_MANUAL_ADD_OAUTH_MODE);
        if (
          oauthMode !== MANUAL_ADD_OAUTH_MODE_AUTO &&
          oauthMode !== MANUAL_ADD_OAUTH_MODE_SELECT &&
          oauthMode !== MANUAL_ADD_OAUTH_MODE_MANUAL
        ) {
          throw new AmError('INVALID_CONFIG', `Google OAuth 客户端模式不受支持: ${oauthMode}`);
        }
      }
      if (mod[MODULE_SETTING_CHANGE_COUNTRY_ENABLED] === true) {
        const countryCode = normalizeISO2(manualAddSetting(mod, MODULE_SETTING_CHANGE_COUNTRY_CODE));
        if (!countryCode) {
          throw new AmError('INVALID_CONFIG', '启用国家变更时必须选择目标国家');
        }
        if (countryCode === 'US') {
          const stateCode = normalizeGoogleUSStateCode(manualAddSetting(mod, MODULE_SETTING_CHANGE_COUNTRY_STATE));
          if (!stateCode) {
            throw new AmError('INVALID_CONFIG', '目标国家为美国时必须选择美国州');
          }
        }
      }
      const rawKeepAliveStickyPolicy = mod[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY];
      const keepAliveStickyPolicy =
        typeof rawKeepAliveStickyPolicy === 'string'
          ? rawKeepAliveStickyPolicy.trim().toLowerCase()
          : rawKeepAliveStickyPolicy;
      if (
        keepAliveStickyPolicy !== undefined &&
        keepAliveStickyPolicy !== null &&
        keepAliveStickyPolicy !== '' &&
        keepAliveStickyPolicy !== KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST &&
        keepAliveStickyPolicy !== KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL
      ) {
        throw new AmError(
          'INVALID_CONFIG',
          `Google 油管保活换代理后粘性 IP 策略不受支持: ${String(rawKeepAliveStickyPolicy)}`,
        );
      }
      validateGoogleQRProxyConfig(config, mod);
      break;
    }
    case WORKFLOW_ANTIGRAVITY_APPEAL:
      checkSource('Google 反重力申诉任务');
      validateGoogleQRProxyConfig(config, mod);
      break;
    case WORKFLOW_FAMILY_SETUP:
    case WORKFLOW_FAMILY_PROTOCOL: {
      checkSource('Google 家庭管理任务');
      const mode = mod[MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE];
      if (
        mode !== undefined &&
        mode !== null &&
        mode !== '' &&
        mode !== FAMILY_JOIN_FAILURE_MODE_OFF &&
        mode !== FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS &&
        mode !== FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY
      ) {
        throw new AmError('INVALID_CONFIG', `Google 家庭管理子号失败处理模式不受支持: ${String(mode)}`);
      }
      validateGoogleQRProxyConfig(config, mod);
      break;
    }
    case WORKFLOW_MUMU_LOGIN:
      checkSource('谷歌管理(mumu)任务');
      break;
    case WORKFLOW_GEMINI:
      checkSource('Google Gemini 任务');
      validateGeminiModuleConfig(mod);
      break;
    case WORKFLOW_WORK_ACCOUNT:
      checkSource('Google 工作账号管理任务');
      validateWorkAccountModuleConfig(mod);
      break;
  }
}

export function settingConfigValues(
  config: TaskConfig,
  key: string,
): { values: string[]; handled: boolean } {
  const trimmed = key.trim();
  if (!trimmed.startsWith('module.')) {
    return { values: [], handled: false };
  }
  const fieldKey = trimmed.slice('module.'.length);
  const raw = config.module?.[fieldKey];
  if (raw === undefined || raw === null) {
    return { values: [], handled: true };
  }
  if (typeof raw === 'boolean') {
    return { values: [raw ? 'true' : 'false'], handled: true };
  }
  if (typeof raw === 'string') {
    const v = raw.trim();
    return { values: v ? [v] : [], handled: true };
  }
  if (typeof raw === 'number') {
    return { values: [String(raw)], handled: true };
  }
  if (Array.isArray(raw)) {
    return {
      values: raw.map((x) => String(x ?? '').trim()).filter((x) => x !== ''),
      handled: true,
    };
  }
  return { values: [], handled: true };
}
