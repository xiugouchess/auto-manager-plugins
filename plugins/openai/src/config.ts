import type {
  AccountFieldDefinition,
  ModuleDefinition,
  RuntimeRequirements,
  TaskTypeDefinition,
} from '@am/sdk';
import {
  ACCOUNT_STATUS,
  OPTIONS_SOURCE,
  POOL,
  SETTING_BLOCK,
  SETTING_CONTROL,
  SHARED_SCOPE,
  VISIBILITY_OP,
  accountField,
  getString,
  normalizeStringList,
  observation,
  settingsField,
  settingsSection,
  type SettingOption,
  type TaskConfig,
  type TaskSettingItem,
  type TaskSettingSection,
  type TaskVisibility,
  type TaskVisibilityCondition,
} from '@am/compat';
import { checkoutRegions } from './checkout.ts';
import {
  ACCOUNT_AUTHORIZATION_AUTHORIZED,
  ACCOUNT_AUTHORIZATION_FAILED,
  ACCOUNT_AUTHORIZATION_PENDING,
  ACCOUNT_DEACTIVATION_CHECK_BANNED,
  ACCOUNT_DEACTIVATION_CHECK_FAILED,
  ACCOUNT_DEACTIVATION_CHECK_NORMAL,
  ACCOUNT_DEACTIVATION_CHECK_UNCHECKED,
  ACCOUNT_FIELD_AT,
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_AUTHORIZED_WORKSPACES,
  ACCOUNT_FIELD_BOUND_PHONE,
  ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS,
  ACCOUNT_FIELD_FREE_REFRESH_DAYS,
  ACCOUNT_FIELD_JOINED_WORKSPACES,
  ACCOUNT_FIELD_PAYMENT_SHORT_LINK,
  ACCOUNT_FIELD_PERSONAL_WORKSPACE_ID,
  ACCOUNT_FIELD_PHONE_BINDING_STATUS,
  ACCOUNT_FIELD_REGISTRATION_COUNTRY,
  ACCOUNT_FIELD_REGISTRATION_IP,
  ACCOUNT_FIELD_REGISTRATION_IP_SOURCE,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_REGISTRATION_TIME,
  ACCOUNT_FIELD_ZERO_PRICE_PRO,
  ACCOUNT_FREE_REFRESH_DAYS_30D,
  ACCOUNT_FREE_REFRESH_DAYS_7D,
  ACCOUNT_FREE_REFRESH_DAYS_UNKNOWN,
  ACCOUNT_PHONE_BINDING_TEMPORARY,
  ACCOUNT_PHONE_BINDING_UNBOUND,
  ACCOUNT_PHONE_BINDING_UNKNOWN,
  ACCOUNT_REGISTRATION_BANNED,
  ACCOUNT_REGISTRATION_EMPTY_ACCOUNT,
  ACCOUNT_REGISTRATION_INVALID,
  ACCOUNT_REGISTRATION_MISSING_AC,
  ACCOUNT_REGISTRATION_NO_MAIL,
  ACCOUNT_REGISTRATION_PENDING,
  ACCOUNT_REGISTRATION_RATE_LIMITED,
  ACCOUNT_REGISTRATION_REGISTERED,
  ACCOUNT_ZERO_PRICE_PRO_FREE,
  ACCOUNT_ZERO_PRICE_PRO_PAID,
  ACCOUNT_ZERO_PRICE_PRO_UNKNOWN,
  MODULE_OPENAI,
  OPENAI_ACCOUNT_SOURCE_AUTHORIZATION_PLATFORM,
  OPENAI_ACCOUNT_SOURCE_K12_UNLINKED_PLATFORM,
  OPENAI_AT_LINK_PROXY_MODE_FIXED,
  OPENAI_AT_LINK_PROXY_MODE_ROTATE,
  OPENAI_AT_LINK_PROXY_SCOPE,
  OPENAI_AT_LINK_SETTING_ATTEMPTS,
  OPENAI_AT_LINK_SETTING_COUNTRY,
  OPENAI_AT_LINK_SETTING_PROXY_MODE,
  OPENAI_AT_SHORT_LINK_PAYMENT_PROXY_SCOPE,
  OPENAI_AT_SHORT_LINK_SETTING_PAYMENT_ENABLED,
  OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY,
  OPENAI_EXECUTION_RANGE_FULL,
  OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION,
  OPENAI_EXECUTION_RANGE_PAYPAL_FULL,
  OPENAI_EXECUTION_RANGE_PAYPAL_STRIPE_LINK,
  OPENAI_EXECUTION_RANGE_REGISTRATION_ONLY,
  OPENAI_EXECUTION_RANGE_REGISTRATION_PRO_PRICE,
  OPENAI_EXECUTION_RANGE_SHORT_LINK,
  OPENAI_EXECUTION_RANGE_TEAM_AUTHORIZATION,
  OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS,
  OPENAI_FILTER_MODE_EXCLUDE,
  OPENAI_FILTER_MODE_INCLUDE,
  OPENAI_LOGIN_MODE_EMAIL,
  OPENAI_LOGIN_MODE_SSO,
  OPENAI_PAYPAL_SETTING_CAPTCHA_API_KEY,
  OPENAI_PAYPAL_SETTING_CAPTCHA_API_URL,
  OPENAI_PAYPAL_SETTING_CARD_EXPIRATION,
  OPENAI_PAYPAL_SETTING_CARD_NUMBER,
  OPENAI_PAYPAL_SETTING_CARD_SECURITY_CODE,
  OPENAI_PAYPAL_SETTING_CARD_TYPE,
  OPENAI_PAYPAL_SETTING_PAYMENT_ENABLED,
  OPENAI_PLATFORM_ACCOUNT_FILTER_ABNORMAL,
  OPENAI_PLATFORM_ACCOUNT_FILTER_AT_ONLY,
  OPENAI_SSO_LOGIN_AUTH_CODE,
  OPENAI_SSO_LOGIN_PASSWORD,
  TASK_TYPE_OPENAI,
  WORKFLOW_OPENAI_AT_OPERATIONS,
  WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER,
  WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
  WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK,
  WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION,
  WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_BROWSER,
  WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_V2,
  openAIATShortLinkPaymentEnabled,
  openAIExecutionRangeIsPayPal,
  openAIExecutionRangeSpecFor,
  openAIPayPalPaymentEnabled,
  parseOpenAIWorkspaceMap,
  smsServiceCodes,
} from './contract.ts';

export const PLATFORM_CODEX2API = 'codex2api';
export const PLATFORM_SUB2API = 'sub2api';
export const PLATFORM_ACTION_DISABLE = 'disable';
export const PLATFORM_ACTION_MOVE_GROUP = 'move_group';
export const PLATFORM_ACTION_CLEAN_ABNORMAL = 'clean_abnormal';

export const DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS = 120;
export const DEFAULT_PROXY_COOLDOWN_MINUTES = 10;
export const DEFAULT_SMS_ACQUIRE_TIMEOUT_SECONDS = 120;

export function openAIAccountPools(): string[] {
  return [
    POOL.OUTLOOK,
    POOL.OUTLOOK_ALIAS,
    POOL.QQ,
    POOL.QQ_ALIAS,
    POOL.GOOGLE,
    POOL.CLOUDFLARE,
    POOL.ICLOUD,
    POOL.UMGC,
  ];
}

export function proxySourceValueLabels(): Record<string, string> {
  return {
    resin: 'Resin',
    resin_manual: 'Resin手选',
    manual: '手动',
    nex: 'Nex短效代理',
  };
}

export function proxySourceValueOrder(): string[] {
  return ['resin', 'resin_manual', 'manual', 'nex'];
}

export function mergeOpenAIWorkspaceMapField(current: string, incoming: string): string {
  const trimmedIncoming = incoming.trim();
  if (!trimmedIncoming) {
    return '';
  }
  const incomingMap = parseOpenAIWorkspaceMap(trimmedIncoming);
  const currentMap = parseOpenAIWorkspaceMap(current);
  const merged: Record<string, string> = { ...currentMap };
  for (const [id, name] of Object.entries(incomingMap)) {
    if (!id) continue;
    merged[id] = name;
  }
  if (Object.keys(merged).length === 0) {
    return '';
  }
  return JSON.stringify(merged);
}

export function mergeAccountField(req: {
  pluginId?: string;
  key?: string;
  current?: string;
  incoming?: string;
}): { value: string } {
  const key = String(req.key ?? '').trim();
  if (key === ACCOUNT_FIELD_JOINED_WORKSPACES || key === ACCOUNT_FIELD_AUTHORIZED_WORKSPACES) {
    return {
      value: mergeOpenAIWorkspaceMapField(String(req.current ?? ''), String(req.incoming ?? '')),
    };
  }
  return { value: String(req.incoming ?? '') };
}

export function accountPluginFieldDefinitions(): AccountFieldDefinition[] {
  const pools = openAIAccountPools();
  return [
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_REGISTRATION_STATUS,
      label: '账号状态',
      pools,
      defaultValue: ACCOUNT_REGISTRATION_PENDING,
      defaultVisible: true,
      valueLabels: {
        [ACCOUNT_REGISTRATION_PENDING]: '未注册',
        [ACCOUNT_REGISTRATION_REGISTERED]: '已注册',
        [ACCOUNT_REGISTRATION_EMPTY_ACCOUNT]: '空账号',
        [ACCOUNT_REGISTRATION_BANNED]: '封禁',
        [ACCOUNT_REGISTRATION_INVALID]: '失效',
        [ACCOUNT_REGISTRATION_RATE_LIMITED]: '限流',
        [ACCOUNT_REGISTRATION_MISSING_AC]: '缺失AC',
        [ACCOUNT_REGISTRATION_NO_MAIL]: '无法收件',
      },
      valueOrder: [
        ACCOUNT_REGISTRATION_PENDING,
        ACCOUNT_REGISTRATION_REGISTERED,
        ACCOUNT_REGISTRATION_EMPTY_ACCOUNT,
        ACCOUNT_REGISTRATION_RATE_LIMITED,
        ACCOUNT_REGISTRATION_MISSING_AC,
        ACCOUNT_REGISTRATION_NO_MAIL,
        ACCOUNT_REGISTRATION_INVALID,
        ACCOUNT_REGISTRATION_BANNED,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [ACCOUNT_REGISTRATION_PENDING]: 'muted',
          [ACCOUNT_REGISTRATION_REGISTERED]: 'success',
          [ACCOUNT_REGISTRATION_EMPTY_ACCOUNT]: 'warning',
          [ACCOUNT_REGISTRATION_RATE_LIMITED]: 'warning',
          [ACCOUNT_REGISTRATION_MISSING_AC]: 'warning',
          [ACCOUNT_REGISTRATION_NO_MAIL]: 'warning',
          [ACCOUNT_REGISTRATION_BANNED]: 'danger',
          [ACCOUNT_REGISTRATION_INVALID]: 'danger',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_AUTHORIZATION_STATUS,
      label: '授权状态',
      pools,
      defaultValue: ACCOUNT_AUTHORIZATION_PENDING,
      defaultVisible: true,
      valueLabels: {
        [ACCOUNT_AUTHORIZATION_PENDING]: '未授权',
        [ACCOUNT_AUTHORIZATION_AUTHORIZED]: '已授权',
        [ACCOUNT_AUTHORIZATION_FAILED]: '失败',
      },
      valueOrder: [
        ACCOUNT_AUTHORIZATION_PENDING,
        ACCOUNT_AUTHORIZATION_AUTHORIZED,
        ACCOUNT_AUTHORIZATION_FAILED,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [ACCOUNT_AUTHORIZATION_PENDING]: 'muted',
          [ACCOUNT_AUTHORIZATION_AUTHORIZED]: 'success',
          [ACCOUNT_AUTHORIZATION_FAILED]: 'danger',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_AT,
      label: 'AT',
      pools,
      defaultValue: '',
      defaultVisible: false,
      display: { type: 'password' },
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_PERSONAL_WORKSPACE_ID,
      label: '个人空间ID',
      pools,
      defaultValue: '',
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_BOUND_PHONE,
      label: '绑定号码',
      pools,
      defaultValue: '',
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_PHONE_BINDING_STATUS,
      label: '号码绑定状态',
      pools,
      defaultValue: ACCOUNT_PHONE_BINDING_UNBOUND,
      defaultVisible: true,
      valueLabels: {
        [ACCOUNT_PHONE_BINDING_UNBOUND]: '未绑定',
        [ACCOUNT_PHONE_BINDING_TEMPORARY]: '临时',
        [ACCOUNT_PHONE_BINDING_UNKNOWN]: '未知',
      },
      valueOrder: [
        ACCOUNT_PHONE_BINDING_UNBOUND,
        ACCOUNT_PHONE_BINDING_TEMPORARY,
        ACCOUNT_PHONE_BINDING_UNKNOWN,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [ACCOUNT_PHONE_BINDING_UNBOUND]: 'muted',
          [ACCOUNT_PHONE_BINDING_TEMPORARY]: 'success',
          [ACCOUNT_PHONE_BINDING_UNKNOWN]: 'warning',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_FREE_REFRESH_DAYS,
      label: 'Free刷新天数',
      pools,
      defaultValue: ACCOUNT_FREE_REFRESH_DAYS_UNKNOWN,
      defaultVisible: true,
      valueLabels: {
        [ACCOUNT_FREE_REFRESH_DAYS_UNKNOWN]: '未知',
        [ACCOUNT_FREE_REFRESH_DAYS_7D]: '7天',
        [ACCOUNT_FREE_REFRESH_DAYS_30D]: '30天',
      },
      valueOrder: [
        ACCOUNT_FREE_REFRESH_DAYS_UNKNOWN,
        ACCOUNT_FREE_REFRESH_DAYS_7D,
        ACCOUNT_FREE_REFRESH_DAYS_30D,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [ACCOUNT_FREE_REFRESH_DAYS_UNKNOWN]: 'muted',
          [ACCOUNT_FREE_REFRESH_DAYS_7D]: 'success',
          [ACCOUNT_FREE_REFRESH_DAYS_30D]: 'warning',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_ZERO_PRICE_PRO,
      label: '0元Pro',
      pools,
      defaultValue: ACCOUNT_ZERO_PRICE_PRO_UNKNOWN,
      defaultVisible: true,
      valueLabels: {
        [ACCOUNT_ZERO_PRICE_PRO_UNKNOWN]: '未知',
        [ACCOUNT_ZERO_PRICE_PRO_FREE]: '免费',
        [ACCOUNT_ZERO_PRICE_PRO_PAID]: '付费',
      },
      valueOrder: [
        ACCOUNT_ZERO_PRICE_PRO_UNKNOWN,
        ACCOUNT_ZERO_PRICE_PRO_FREE,
        ACCOUNT_ZERO_PRICE_PRO_PAID,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [ACCOUNT_ZERO_PRICE_PRO_UNKNOWN]: 'muted',
          [ACCOUNT_ZERO_PRICE_PRO_FREE]: 'success',
          [ACCOUNT_ZERO_PRICE_PRO_PAID]: 'warning',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_PAYMENT_SHORT_LINK,
      label: '支付短链',
      pools,
      defaultValue: '',
      defaultVisible: false,
      display: { type: 'url' },
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_REGISTRATION_IP,
      label: '注册IP',
      pools,
      defaultValue: '',
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_REGISTRATION_COUNTRY,
      label: '注册国家',
      pools,
      defaultValue: '',
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_REGISTRATION_IP_SOURCE,
      label: '注册IP来源',
      pools,
      defaultValue: '',
      defaultVisible: false,
      valueLabels: proxySourceValueLabels(),
      valueOrder: proxySourceValueOrder(),
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_REGISTRATION_TIME,
      label: '注册时间',
      pools,
      defaultValue: '',
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS,
      label: '禁用检测',
      pools,
      defaultValue: ACCOUNT_DEACTIVATION_CHECK_UNCHECKED,
      defaultVisible: true,
      valueLabels: {
        [ACCOUNT_DEACTIVATION_CHECK_UNCHECKED]: '未检测',
        [ACCOUNT_DEACTIVATION_CHECK_NORMAL]: '正常',
        [ACCOUNT_DEACTIVATION_CHECK_BANNED]: '封禁',
        [ACCOUNT_DEACTIVATION_CHECK_FAILED]: '检测失败',
      },
      valueOrder: [
        ACCOUNT_DEACTIVATION_CHECK_UNCHECKED,
        ACCOUNT_DEACTIVATION_CHECK_NORMAL,
        ACCOUNT_DEACTIVATION_CHECK_BANNED,
        ACCOUNT_DEACTIVATION_CHECK_FAILED,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [ACCOUNT_DEACTIVATION_CHECK_UNCHECKED]: 'muted',
          [ACCOUNT_DEACTIVATION_CHECK_NORMAL]: 'success',
          [ACCOUNT_DEACTIVATION_CHECK_BANNED]: 'danger',
          [ACCOUNT_DEACTIVATION_CHECK_FAILED]: 'warning',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_JOINED_WORKSPACES,
      label: '加入工作区',
      pools,
      defaultValue: '',
      defaultVisible: false,
      display: { type: 'workspace_map' },
      hasMerge: true,
    }),
    accountField({
      pluginId: TASK_TYPE_OPENAI,
      key: ACCOUNT_FIELD_AUTHORIZED_WORKSPACES,
      label: '授权工作区',
      pools,
      defaultValue: '',
      defaultVisible: false,
      display: { type: 'workspace_map' },
      hasMerge: true,
    }),
  ];
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_OPENAI,
    label: 'OpenAI',
    accountPluginId: TASK_TYPE_OPENAI,
    accountPluginPools: openAIAccountPools(),
    persistenceNamespace: TASK_TYPE_OPENAI,
    runtimePolicy: {
      smsServiceCodes: smsServiceCodes(),
      supportsConcurrency: true,
      sharedScopes: {
        accountLease: SHARED_SCOPE.TASK_TYPE,
      },
    },
    observations: [
      observation('http_response'),
      observation('remote_api'),
      observation('database_state'),
      observation('internal_calculation'),
    ],
  };
}

export function taskTypes(): TaskTypeDefinition[] {
  return [taskTypeDefinition()];
}

// --- Settings Schema Builders ---

function visibleWhen(key: string, op: string, ...values: string[]): TaskVisibilityCondition {
  return { key, op, values };
}

function allVisible(...conditions: TaskVisibilityCondition[]): TaskVisibility {
  return { all: conditions };
}

function anyVisible(...conditions: TaskVisibilityCondition[]): TaskVisibility {
  return { any: conditions };
}

function settingItem(
  key: string,
  label: string,
  flowLabel: string,
  controlType: string,
  optionsSource: string,
  capability: string,
  layout: string,
): TaskSettingItem {
  return settingsField({
    key,
    label,
    flowLabel,
    controlType,
    ...(optionsSource ? { optionsSource } : {}),
    ...(capability ? { capability } : {}),
    ...(layout ? { layout, width: layout } : {}),
  });
}

function settingOption(value: string, label: string, visibility?: TaskVisibility): SettingOption {
  return visibility ? { value, label, visibility } : { value, label };
}

function withVisibility(item: TaskSettingItem, visibility: TaskVisibility): TaskSettingItem {
  return { ...item, visibility };
}

function withOptions(item: TaskSettingItem, ...options: SettingOption[]): TaskSettingItem {
  return { ...item, options };
}

function withMeta(item: TaskSettingItem, meta: Record<string, unknown>): TaskSettingItem {
  return { ...item, meta };
}

function loginModeOptions(): SettingOption[] {
  return [
    settingOption(OPENAI_LOGIN_MODE_EMAIL, '邮箱登录'),
    settingOption(OPENAI_LOGIN_MODE_SSO, 'SSO授权'),
  ];
}

function registrationAuthorizationAccountSourceOptions(): SettingOption[] {
  return [
    settingOption('outlook', 'Outlook'),
    settingOption('outlook_alias', 'Outlook 别名'),
    settingOption('qq', 'QQ'),
    settingOption('qq_alias', 'QQ 别名'),
    settingOption('google', 'Google'),
    settingOption('cloudflare', 'Cloudflare'),
    settingOption('icloud', 'iCloud'),
    settingOption('manual', '手动填写'),
    settingOption(OPENAI_ACCOUNT_SOURCE_AUTHORIZATION_PLATFORM, '授权平台'),
  ];
}

function atOperationsAccountSourceOptions(): SettingOption[] {
  const options = registrationAuthorizationAccountSourceOptions().map((opt) =>
    opt.value === OPENAI_ACCOUNT_SOURCE_AUTHORIZATION_PLATFORM
      ? settingOption(
          opt.value,
          opt.label,
          anyVisible(
            visibleWhen(
              'runtime.executionRange',
              'in',
              OPENAI_EXECUTION_RANGE_FULL,
              OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION,
            ),
          ),
        )
      : opt,
  );
  options.push(
    settingOption(
      OPENAI_ACCOUNT_SOURCE_K12_UNLINKED_PLATFORM,
      '未授权至平台账号',
      anyVisible(visibleWhen('runtime.executionRange', 'in', OPENAI_EXECUTION_RANGE_FULL)),
    ),
  );
  return options;
}

function ssoLoginMethodOptions(): SettingOption[] {
  return [
    settingOption(OPENAI_SSO_LOGIN_PASSWORD, '密码'),
    settingOption(OPENAI_SSO_LOGIN_AUTH_CODE, '授权码'),
  ];
}

function workspaceModeOptions(): SettingOption[] {
  return [
    settingOption('direct_confirm', '直接确认'),
    settingOption('personal', '个人空间'),
    settingOption('all', '全部工作区'),
    settingOption('specified', '指定'),
  ];
}

function workspaceErrorActionOptions(): SettingOption[] {
  return [
    settingOption('direct_confirm', '直接确认'),
    settingOption('none', '无处理'),
  ];
}

function platformAccountActionOptions(): SettingOption[] {
  return [
    settingOption('none', '无操作'),
    settingOption(PLATFORM_ACTION_MOVE_GROUP, '分组'),
    settingOption(PLATFORM_ACTION_DISABLE, '禁用账号'),
    settingOption(PLATFORM_ACTION_CLEAN_ABNORMAL, '清理异常账号'),
  ];
}

function platformAccountStatusFilterOptions(): SettingOption[] {
  return [
    settingOption(OPENAI_PLATFORM_ACCOUNT_FILTER_ABNORMAL, '异常'),
    settingOption(OPENAI_PLATFORM_ACCOUNT_FILTER_AT_ONLY, '仅 AT'),
  ];
}

function filterModeOptions(): SettingOption[] {
  return [
    settingOption(OPENAI_FILTER_MODE_INCLUDE, '正向'),
    settingOption(OPENAI_FILTER_MODE_EXCLUDE, '反向'),
  ];
}

function k12CompareAccountPoolOptions(): SettingOption[] {
  return [
    settingOption('outlook', 'Outlook'),
    settingOption('outlook_alias', 'Outlook 别名'),
    settingOption('qq', 'QQ'),
    settingOption('qq_alias', 'QQ 别名'),
    settingOption('google', 'Google'),
    settingOption('cloudflare', 'Cloudflare'),
    settingOption('icloud', 'iCloud'),
  ];
}

function openAIAccountPluginFieldLabel(fieldKey: string): string {
  for (const field of accountPluginFieldDefinitions()) {
    if (field.pluginId === TASK_TYPE_OPENAI && field.key === fieldKey && field.label.trim()) {
      return field.label.trim();
    }
  }
  return fieldKey;
}

function openAIAccountPluginFilterSettingItem(
  key: string,
  fieldKey: string,
  displayCountLabel: string,
  placeholder: string,
): TaskSettingItem {
  const label = openAIAccountPluginFieldLabel(fieldKey);
  return withMeta(
    settingItem(key, label, label, SETTING_CONTROL.MULTI_SELECT, OPTIONS_SOURCE.ACCOUNT_PLUGIN_FIELD, 'account_pool', ''),
    {
      row: 1,
      pluginFieldKey: fieldKey,
      displayCountLabel,
      placeholder,
    },
  );
}

function openAIAccountStatusFilterSettingItem(key: string, fieldKey: string): TaskSettingItem {
  return openAIAccountPluginFilterSettingItem(key, fieldKey, '状态', '添加状态');
}

function filterModeSettingItem(key: string): TaskSettingItem {
  return withMeta(
    withOptions(
      settingItem(key, '筛选作用', '筛选作用', SETTING_CONTROL.SELECT, '', 'account_pool', ''),
      ...filterModeOptions(),
    ),
    { row: 1 },
  );
}

function openAIRegistrationAuthorizationAccountSettingItems(): TaskSettingItem[] {
  return [
    withMeta(
      withOptions(
        settingItem('module.loginMode', '登录方式', '登录方式', SETTING_CONTROL.SELECT, '', 'account_pool', ''),
        ...loginModeOptions(),
      ),
      { row: 1 },
    ),
    withMeta(
      withOptions(
        settingItem('account.source', '账号来源', '账号来源', SETTING_CONTROL.SELECT, '', 'account_pool', ''),
        ...registrationAuthorizationAccountSourceOptions(),
      ),
      { row: 1 },
    ),
    withVisibility(
      withMeta(
        withOptions(
          settingItem(
            'module.ssoLoginMethod',
            'SSO登录方式',
            'SSO登录方式',
            SETTING_CONTROL.SELECT,
            '',
            'account_pool',
            '',
          ),
          ...ssoLoginMethodOptions(),
        ),
        { row: 1 },
      ),
      allVisible(visibleWhen('module.loginMode', VISIBILITY_OP.IN, OPENAI_LOGIN_MODE_SSO)),
    ),
    withVisibility(
      withMeta(
        settingItem('module.ssoAuthCode', '授权码', '授权码', SETTING_CONTROL.SECRET, '', 'account_pool', 'medium'),
        { row: 1 },
      ),
      allVisible(
        visibleWhen('module.loginMode', VISIBILITY_OP.IN, OPENAI_LOGIN_MODE_SSO),
        visibleWhen('module.ssoLoginMethod', VISIBILITY_OP.IN, OPENAI_SSO_LOGIN_AUTH_CODE),
      ),
    ),
  ];
}

function openAIATOperationsAccountSettingItems(): TaskSettingItem[] {
  return [
    withMeta(
      withOptions(
        settingItem('account.source', '账号来源', '账号来源', SETTING_CONTROL.SELECT, '', 'account_pool', ''),
        ...atOperationsAccountSourceOptions(),
      ),
      { row: 1 },
    ),
  ];
}

function openAIStatusFilterSettingsSection(includeDeactivationCheck: boolean): TaskSettingSection {
  const items: TaskSettingItem[] = [
    filterModeSettingItem('module.statusFilterMode'),
    openAIAccountStatusFilterSettingItem('module.registrationStatusFilters', ACCOUNT_FIELD_REGISTRATION_STATUS),
    openAIAccountStatusFilterSettingItem('module.authorizationStatusFilters', ACCOUNT_FIELD_AUTHORIZATION_STATUS),
  ];
  if (includeDeactivationCheck) {
    items.push(
      openAIAccountStatusFilterSettingItem(
        'module.deactivationCheckStatusFilters',
        ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS,
      ),
    );
  }
  items.push(
    openAIAccountStatusFilterSettingItem('module.phoneBindingStatusFilters', ACCOUNT_FIELD_PHONE_BINDING_STATUS),
    openAIAccountPluginFilterSettingItem('module.freeRefreshDaysFilters', ACCOUNT_FIELD_FREE_REFRESH_DAYS, '天数', '添加天数'),
  );
  return settingsSection({
    id: 'status_filter',
    label: '状态筛选',
    layout: 'grouped-inline',
    visibility: allVisible(
      visibleWhen('account.source', VISIBILITY_OP.NOT_IN, 'manual'),
      visibleWhen('account.accountSelectionMode', VISIBILITY_OP.NOT_IN, 'generate'),
    ),
    items,
  });
}

function openAIAuthPlatformBaseItems(): TaskSettingItem[] {
  return [
    withOptions(
      settingItem('module.authPlatform', '授权平台', '授权平台', SETTING_CONTROL.SELECT, '', '', ''),
      settingOption(PLATFORM_CODEX2API, 'codex2api'),
      settingOption(PLATFORM_SUB2API, 'sub2api'),
    ),
    settingItem('module.authPlatformUrl', '授权平台地址', '授权平台地址', SETTING_CONTROL.INPUT, '', '', 'medium'),
    settingItem('module.authPlatformAdminKey', '授权平台管理密钥', '授权平台管理密钥', SETTING_CONTROL.SECRET, '', '', 'medium'),
  ];
}
function openAIPlatformAccountFilterSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'platform_account_filter',
    label: '平台账号筛选',
    layout: 'grouped-inline',
    visibility: allVisible(
      visibleWhen(
        'account.source',
        VISIBILITY_OP.IN,
        OPENAI_ACCOUNT_SOURCE_AUTHORIZATION_PLATFORM,
      ),
      visibleWhen(
        'account.accountSelectionMode',
        VISIBILITY_OP.NOT_IN,
        'generate',
      ),
    ),
    items: [
      filterModeSettingItem('module.authPlatformAccountFilterMode'),
      withMeta(
        withOptions(
          settingItem(
            'module.authPlatformAccountStatusFilters',
            '平台账号状态',
            '平台账号状态',
            SETTING_CONTROL.MULTI_SELECT,
            '',
            '',
            '',
          ),
          ...platformAccountStatusFilterOptions(),
        ),
        { row: 1, displayCountLabel: '状态', placeholder: '添加状态' },
      ),
      withMeta(
        settingItem(
          'module.authPlatformAccountGroupIds',
          '平台账号分组',
          '平台账号分组',
          SETTING_CONTROL.MULTI_SELECT,
          'openaiAuthPlatformAccountGroup',
          '',
          '142px',
        ),
        {
          row: 1,
          displayCountLabel: '分组',
          placeholder: '添加分组',
          searchable: true,
          searchPlaceholder: '搜索分组',
          optionsDependsOn: [
            'module.authPlatform',
            'module.authPlatformUrl',
            'module.authPlatformAdminKey',
          ],
        },
      ),
    ],
  });
}

function openAIProxySettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'proxy',
    label: '注册代理',
    block: SETTING_BLOCK.PROXY,
  });
}

function openAISMSSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'sms',
    label: '短信服务',
    block: SETTING_BLOCK.SMS,
  });
}

function openAIAuthorizationPlatformSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'registration_authorization',
    label: '授权平台',
    layout: 'grouped-inline',
    items: [
      ...openAIAuthPlatformBaseItems(),
      withMeta(
        withOptions(
          settingItem(
            'module.authPlatformBannedActions',
            '封禁账号处理',
            '封禁账号处理',
            'actionMultiSelect',
            '',
            '',
            '',
          ),
          ...platformAccountActionOptions(),
        ),
        { displayCountLabel: '操作', placeholder: '添加操作' },
      ),
      withVisibility(
        withMeta(
          settingItem(
            'module.authPlatformBannedGroupIds',
            '封禁分组',
            '封禁分组',
            SETTING_CONTROL.MULTI_SELECT,
            'openaiAuthPlatformAccountGroup',
            '',
            '142px',
          ),
          {
            displayCountLabel: '分组',
            placeholder: '添加分组',
            searchable: true,
            searchPlaceholder: '搜索分组',
            optionsDependsOn: [
              'module.authPlatform',
              'module.authPlatformUrl',
              'module.authPlatformAdminKey',
            ],
          },
        ),
        allVisible(
          visibleWhen(
            'module.authPlatformBannedActions',
            'contains',
            PLATFORM_ACTION_MOVE_GROUP,
          ),
        ),
      ),
      withMeta(
        withOptions(
          settingItem(
            'module.authPlatformAuthSuccessActions',
            '授权成功操作',
            '授权成功操作',
            'actionMultiSelect',
            '',
            '',
            '',
          ),
          ...platformAccountActionOptions(),
        ),
        { displayCountLabel: '操作', placeholder: '添加操作' },
      ),
      withVisibility(
        withMeta(
          settingItem(
            'module.authPlatformAuthSuccessGroupIds',
            '成功分组',
            '成功分组',
            SETTING_CONTROL.MULTI_SELECT,
            'openaiAuthPlatformAccountGroup',
            '',
            '142px',
          ),
          {
            displayCountLabel: '分组',
            placeholder: '添加分组',
            searchable: true,
            searchPlaceholder: '搜索分组',
            optionsDependsOn: [
              'module.authPlatform',
              'module.authPlatformUrl',
              'module.authPlatformAdminKey',
            ],
          },
        ),
        allVisible(
          visibleWhen(
            'module.authPlatformAuthSuccessActions',
            'contains',
            PLATFORM_ACTION_MOVE_GROUP,
          ),
        ),
      ),
    ],
  });
}

function openAIATOperationsAuthorizationPlatformSettingsSection(): TaskSettingSection {
  const sec = openAIAuthorizationPlatformSettingsSection();
  sec.visibility = allVisible(
    visibleWhen(
      'runtime.executionRange',
      'in',
      OPENAI_EXECUTION_RANGE_FULL,
      OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION,
      OPENAI_EXECUTION_RANGE_TEAM_AUTHORIZATION,
    ),
  );
  return sec;
}

function openAIWorkspaceSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'workspace',
    label: '工作区',
    visibility: allVisible(
      visibleWhen(
        'runtime.executionRange',
        'in',
        OPENAI_EXECUTION_RANGE_FULL,
        OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY,
      ),
    ),
    layout: 'inline',
    items: [
      withVisibility(
        withOptions(
          settingItem('module.workspaceMode', '工作区模式', '工作区模式', SETTING_CONTROL.SELECT, '', '', ''),
          ...workspaceModeOptions(),
        ),
        allVisible(
          visibleWhen(
            'runtime.executionRange',
            'in',
            OPENAI_EXECUTION_RANGE_FULL,
            OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY,
          ),
        ),
      ),
      withVisibility(
        settingItem('module.authWorkspace', '指定工作区', '指定工作区', SETTING_CONTROL.INPUT, '', '', 'medium'),
        allVisible(
          visibleWhen(
            'runtime.executionRange',
            'in',
            OPENAI_EXECUTION_RANGE_FULL,
            OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY,
          ),
          visibleWhen('module.workspaceMode', 'in', 'specified'),
        ),
      ),
      withVisibility(
        withOptions(
          settingItem('module.workspaceOnError', '工作区异常', '工作区异常', SETTING_CONTROL.SELECT, '', '', ''),
          ...workspaceErrorActionOptions(),
        ),
        allVisible(
          visibleWhen(
            'runtime.executionRange',
            'in',
            OPENAI_EXECUTION_RANGE_FULL,
            OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY,
          ),
          visibleWhen('module.workspaceMode', 'in', 'specified'),
        ),
      ),
    ],
  });
}

function openAITargetWorkspaceSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'target_workspace',
    label: '指定工作区',
    visibility: allVisible(
      visibleWhen(
        'runtime.executionRange',
        'in',
        OPENAI_EXECUTION_RANGE_FULL,
        OPENAI_EXECUTION_RANGE_TEAM_AUTHORIZATION,
      ),
    ),
    layout: 'grouped-inline',
    items: [
      settingItem('module.targetWorkspaceId', '指定工作区ID', '指定工作区ID', SETTING_CONTROL.INPUT, '', '', 'medium'),
      withVisibility(
        withMeta(
          withOptions(
            settingItem(
              'module.k12CompareAccountPools',
              '比对账号池',
              '比对账号池',
              SETTING_CONTROL.MULTI_SELECT,
              '',
              'account_pool',
              '',
            ),
            ...k12CompareAccountPoolOptions(),
          ),
          { displayCountLabel: '账号池', placeholder: '添加账号池' },
        ),
        allVisible(
          visibleWhen('runtime.executionRange', 'in', OPENAI_EXECUTION_RANGE_FULL),
          visibleWhen('account.source', 'in', OPENAI_ACCOUNT_SOURCE_K12_UNLINKED_PLATFORM),
        ),
      ),
    ],
  });
}

function openAIATShortLinkPaymentSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'short_link_payment',
    label: '支付设置',
    visibility: allVisible(visibleWhen('runtime.executionRange', 'in', OPENAI_EXECUTION_RANGE_SHORT_LINK)),
    layout: 'grouped-inline',
    items: [
      settingItem(
        `module.${OPENAI_AT_SHORT_LINK_SETTING_PAYMENT_ENABLED}`,
        '是否开启支付',
        '是否开启支付',
        SETTING_CONTROL.SWITCH,
        '',
        '',
        'small',
      ),
    ],
  });
}

function openAIATShortLinkPaymentProxySettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'short_link_payment_proxy',
    label: '支付代理',
    block: SETTING_BLOCK.PROXY,
    configScope: OPENAI_AT_SHORT_LINK_PAYMENT_PROXY_SCOPE,
    proxySettingsMode: 'selection',
    visibility: allVisible(
      visibleWhen('runtime.executionRange', 'in', OPENAI_EXECUTION_RANGE_SHORT_LINK),
      visibleWhen(`module.${OPENAI_AT_SHORT_LINK_SETTING_PAYMENT_ENABLED}`, 'in', 'true'),
    ),
  });
}

function openAIATLinkSettingsSections(): TaskSettingSection[] {
  const country = withOptions(
    settingItem(
      `module.${OPENAI_AT_LINK_SETTING_COUNTRY}`,
      'Checkout 国家',
      'Checkout 国家',
      SETTING_CONTROL.SELECT,
      '',
      '',
      'medium',
    ),
    ...checkoutRegions().map((r) => settingOption(r.country, r.label)),
  );
  const attempts = withMeta(
    settingItem(
      `module.${OPENAI_AT_LINK_SETTING_ATTEMPTS}`,
      '提链重试次数',
      '提链重试次数',
      SETTING_CONTROL.NUMBER,
      '',
      '',
      'small',
    ),
    { noNumberSpinner: true, preserveRawNumber: true },
  );
  const proxyMode = withOptions(
    settingItem(
      `module.${OPENAI_AT_LINK_SETTING_PROXY_MODE}`,
      '代理模式',
      '代理模式',
      SETTING_CONTROL.SELECT,
      '',
      '',
      'small',
    ),
    settingOption(OPENAI_AT_LINK_PROXY_MODE_FIXED, '固定'),
    settingOption(OPENAI_AT_LINK_PROXY_MODE_ROTATE, '轮询'),
  );
  const linkVisibility = allVisible(
    visibleWhen(
      'runtime.executionRange',
      'in',
      OPENAI_EXECUTION_RANGE_PAYPAL_STRIPE_LINK,
      OPENAI_EXECUTION_RANGE_PAYPAL_FULL,
      OPENAI_EXECUTION_RANGE_SHORT_LINK,
    ),
  );
  return [
    settingsSection({
      id: 'link',
      label: '提链设置',
      visibility: linkVisibility,
      layout: 'grouped-inline',
      items: [country, attempts, proxyMode],
    }),
    settingsSection({
      id: 'link_proxy',
      label: '提链代理',
      block: SETTING_BLOCK.PROXY,
      configScope: OPENAI_AT_LINK_PROXY_SCOPE,
      proxySettingsMode: 'selection',
      visibility: linkVisibility,
    }),
  ];
}

function openAIPayPalSettingsSections(): TaskSettingSection[] {
  const paymentEnabled = settingItem(
    `module.${OPENAI_PAYPAL_SETTING_PAYMENT_ENABLED}`,
    '支付开关',
    '支付开关',
    SETTING_CONTROL.SWITCH,
    '',
    '',
    'small',
  );
  const paymentVisibility = allVisible(
    visibleWhen('runtime.executionRange', 'in', OPENAI_EXECUTION_RANGE_PAYPAL_FULL),
    visibleWhen(`module.${OPENAI_PAYPAL_SETTING_PAYMENT_ENABLED}`, 'in', 'true'),
  );
  const paymentOnly = (item: TaskSettingItem) => withVisibility(item, paymentVisibility);
  const cardNumber = paymentOnly(
    settingItem(`module.${OPENAI_PAYPAL_SETTING_CARD_NUMBER}`, '银行卡号', '银行卡号', SETTING_CONTROL.TEXT, '', '', 'medium'),
  );
  const cardExpiration = paymentOnly(
    settingItem(
      `module.${OPENAI_PAYPAL_SETTING_CARD_EXPIRATION}`,
      '有效期 MM/YYYY',
      '有效期',
      SETTING_CONTROL.TEXT,
      '',
      '',
      'small',
    ),
  );
  const cardSecurityCode = paymentOnly(
    settingItem(
      `module.${OPENAI_PAYPAL_SETTING_CARD_SECURITY_CODE}`,
      '安全码',
      '安全码',
      'password',
      '',
      '',
      'small',
    ),
  );
  const cardType = paymentOnly(
    withOptions(
      settingItem(`module.${OPENAI_PAYPAL_SETTING_CARD_TYPE}`, '卡类型', '卡类型', SETTING_CONTROL.SELECT, '', '', 'small'),
      settingOption('VISA', 'Visa'),
      settingOption('MASTER_CARD', 'Mastercard'),
      settingOption('AMERICAN_EXPRESS', 'American Express'),
    ),
  );
  const captchaAPIURL = paymentOnly(
    settingItem(
      `module.${OPENAI_PAYPAL_SETTING_CAPTCHA_API_URL}`,
      '验证码 API',
      '验证码 API',
      SETTING_CONTROL.TEXT,
      '',
      '',
      'medium',
    ),
  );
  const captchaAPIKey = paymentOnly(
    settingItem(
      `module.${OPENAI_PAYPAL_SETTING_CAPTCHA_API_KEY}`,
      '验证码 Key',
      '验证码 Key',
      'password',
      '',
      '',
      'medium',
    ),
  );
  const smsSection = {
    ...openAISMSSettingsSection(),
    visibility: paymentVisibility,
  };
  return [
    settingsSection({
      id: 'paypal_checkout',
      label: 'PayPal 支付设置',
      visibility: allVisible(visibleWhen('runtime.executionRange', 'in', OPENAI_EXECUTION_RANGE_PAYPAL_FULL)),
      layout: 'grouped-inline',
      items: [
        paymentEnabled,
        cardNumber,
        cardExpiration,
        cardSecurityCode,
        cardType,
        captchaAPIURL,
        captchaAPIKey,
      ],
    }),
    smsSection,
  ];
}

export function protocolRegistrationAuthorizationSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'grouped-inline',
      items: openAIRegistrationAuthorizationAccountSettingItems(),
    }),
    openAIStatusFilterSettingsSection(false),
    openAIPlatformAccountFilterSettingsSection(),
    openAIProxySettingsSection(),
    openAISMSSettingsSection(),
    openAIAuthorizationPlatformSettingsSection(),
    openAIWorkspaceSettingsSection(),
  ];
}

export function browserRegistrationAuthorizationSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'grouped-inline',
      items: openAIRegistrationAuthorizationAccountSettingItems(),
    }),
    openAIStatusFilterSettingsSection(false),
    openAIPlatformAccountFilterSettingsSection(),
    openAIProxySettingsSection(),
    openAISMSSettingsSection(),
    openAIAuthorizationPlatformSettingsSection(),
    openAIWorkspaceSettingsSection(),
  ];
}

export function protocolATOperationsSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'grouped-inline',
      items: openAIATOperationsAccountSettingItems(),
    }),
    openAIStatusFilterSettingsSection(false),
    openAIPlatformAccountFilterSettingsSection(),
    openAIProxySettingsSection(),
    openAIATOperationsAuthorizationPlatformSettingsSection(),
    openAITargetWorkspaceSettingsSection(),
    openAIATShortLinkPaymentSettingsSection(),
    openAIATShortLinkPaymentProxySettingsSection(),
    ...openAIATLinkSettingsSections(),
    ...openAIPayPalSettingsSections(),
  ];
}

export function browserATOperationsSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'grouped-inline',
      items: openAIATOperationsAccountSettingItems(),
    }),
    openAIStatusFilterSettingsSection(false),
    openAIPlatformAccountFilterSettingsSection(),
    openAIProxySettingsSection(),
    openAIATOperationsAuthorizationPlatformSettingsSection(),
    openAITargetWorkspaceSettingsSection(),
    openAIATShortLinkPaymentSettingsSection(),
    openAIATShortLinkPaymentProxySettingsSection(),
    ...openAIATLinkSettingsSections(),
  ];
}

export function deactivatedAccountCheckSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'grouped-inline',
      items: [
        withMeta(
          withOptions(
            settingItem('account.source', '账号来源', '账号来源', SETTING_CONTROL.SELECT, '', 'account_pool', ''),
            settingOption('outlook', 'Outlook'),
            settingOption('outlook_alias', 'Outlook 别名'),
            settingOption('qq', 'QQ'),
            settingOption('qq_alias', 'QQ 别名'),
            settingOption('google', 'Google'),
            settingOption('cloudflare', 'Cloudflare'),
            settingOption('icloud', 'iCloud'),
          ),
          { row: 1 },
        ),
      ],
    }),
    openAIStatusFilterSettingsSection(true),
  ];
}

export function cleanPlatformAbnormalAccountsSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'registration_authorization',
      label: '授权平台',
      layout: 'grouped-inline',
      items: openAIAuthPlatformBaseItems(),
    }),
  ];
}

// --- Requirements ---

export function protocolRegistrationAuthorizationRequirements(): RuntimeRequirements {
  return {
    accountPool: true,
    mail: true,
    sms: true,
    proxy: true,
    protocol: true,
  };
}

export function browserRegistrationAuthorizationRequirements(): RuntimeRequirements {
  return {
    accountPool: true,
    mail: true,
    sms: true,
    proxy: true,
    browser: true,
  };
}

export function protocolATOperationsBaseRequirements(): RuntimeRequirements {
  return {
    accountPool: true,
    mail: true,
    proxy: true,
    protocol: true,
  };
}

export function browserATOperationsBaseRequirements(): RuntimeRequirements {
  return {
    accountPool: true,
    mail: true,
    proxy: true,
    browser: true,
  };
}

export function openAIATOperationsRequiresPlatform(executionRange: string): boolean {
  const normalized = executionRange.trim().toLowerCase();
  return (
    normalized !== OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS &&
    normalized !== OPENAI_EXECUTION_RANGE_SHORT_LINK &&
    !openAIExecutionRangeIsPayPal(normalized)
  );
}

export function protocolATOperationsRequirementsForConfig(config: TaskConfig): RuntimeRequirements {
  const executionRange = String(config.runtime?.executionRange ?? '');
  return {
    ...protocolATOperationsBaseRequirements(),
    sms:
      executionRange.trim().toLowerCase() === OPENAI_EXECUTION_RANGE_PAYPAL_FULL &&
      openAIPayPalPaymentEnabled(config.module),
  };
}

export function browserATOperationsRequirementsForConfig(config: TaskConfig): RuntimeRequirements {
  const executionRange = String(config.runtime?.executionRange ?? '').trim().toLowerCase();
  return {
    ...browserATOperationsBaseRequirements(),
    protocol:
      executionRange === OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION ||
      executionRange === OPENAI_EXECUTION_RANGE_SHORT_LINK,
  };
}

export function deactivatedCheckRequirements(): RuntimeRequirements {
  return {
    accountPool: true,
    mail: true,
  };
}

export function cleanPlatformAbnormalRequirements(): RuntimeRequirements {
  return {
    accountPool: true,
  };
}

export function modules(): ModuleDefinition[] {
  const tt = taskTypeDefinition();
  return [
    {
      id: MODULE_OPENAI,
      name: 'OpenAI',
      type: tt.id,
      typeDefinition: tt,
      defaultWorkflow: WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION,
      workflows: [
        {
          id: WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION,
          label: '注册授权',
          runtimeRequirements: protocolRegistrationAuthorizationRequirements(),
          settingsSchema: protocolRegistrationAuthorizationSettingsSchema(),
        },
        {
          id: WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_V2,
          label: '注册授权(协议V2)',
          runtimeRequirements: protocolRegistrationAuthorizationRequirements(),
          settingsSchema: protocolRegistrationAuthorizationSettingsSchema(),
        },
        {
          id: WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_BROWSER,
          label: '注册授权(浏览器)',
          runtimeRequirements: browserRegistrationAuthorizationRequirements(),
          settingsSchema: browserRegistrationAuthorizationSettingsSchema(),
        },
        {
          id: WORKFLOW_OPENAI_AT_OPERATIONS,
          label: 'AT操作',
          runtimeRequirements: protocolATOperationsBaseRequirements(),
          settingsSchema: protocolATOperationsSettingsSchema(),
        },
        {
          id: WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER,
          label: 'AT操作(浏览器)',
          runtimeRequirements: browserATOperationsBaseRequirements(),
          settingsSchema: browserATOperationsSettingsSchema(),
        },
        {
          id: WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK,
          label: '检查禁用账号',
          runtimeRequirements: deactivatedCheckRequirements(),
          settingsSchema: deactivatedAccountCheckSettingsSchema(),
        },
        {
          id: WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
          label: '清理平台异常账号',
          runtimeRequirements: cleanPlatformAbnormalRequirements(),
          settingsSchema: cleanPlatformAbnormalAccountsSettingsSchema(),
        },
      ],
    },
  ];
}

// --- Config Normalization & Validation ---

export interface AuthPlatformConfig {
  [key: string]: unknown;
  platform: string;
  url: string;
  adminKey: string;
  accountFilterMode: string;
  accountStatusFilters: string[];
  accountGroupIds: string[];
  bannedActions: string[];
  bannedGroupIds: string[];
  authSuccessActions: string[];
  authSuccessGroupIds: string[];
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function strVal(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function normalizeEnumValue(value: string): string {
  return value.trim().toLowerCase();
}

function normalizeFilterMode(value: unknown): string {
  const mode = normalizeEnumValue(strVal(value));
  if (!mode) return OPENAI_FILTER_MODE_INCLUDE;
  return mode;
}

function defaultRegistrationStatusFilters(): string[] {
  return [ACCOUNT_REGISTRATION_PENDING];
}

function normalizeStatusFilterList(value: unknown, present: boolean, defaults: string[] | null): string[] {
  const values = normalizeStringList(value);
  if (values.length === 0) {
    if (present || !defaults) return [];
    return [...defaults];
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const item = normalizeEnumValue(raw);
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function normalizePlatformStatusFilterList(
  value: unknown,
  present: boolean,
): string[] {
  const values = normalizeStringList(value);
  if (values.length === 0) {
    if (present) return [];
    return [OPENAI_PLATFORM_ACCOUNT_FILTER_ABNORMAL];
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const item = normalizeEnumValue(raw);
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function normalizePoolList(value: unknown): string[] {
  const values = normalizeStringList(value);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const item = normalizeEnumValue(raw);
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function normalizeActionList(value: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of normalizeStringList(value)) {
    const item = raw.trim().toLowerCase();
    if (!item || item === 'none' || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function defaultOpenAIModuleConfig(): Record<string, unknown> {
  return {
    loginMode: OPENAI_LOGIN_MODE_EMAIL,
    ssoLoginMethod: OPENAI_SSO_LOGIN_PASSWORD,
    ssoAuthCode: '',
    statusFilterMode: OPENAI_FILTER_MODE_INCLUDE,
    workspaceMode: 'direct_confirm',
    authWorkspace: '',
    workspaceOnError: 'direct_confirm',
    targetWorkspaceId: '',
    registrationStatusFilters: defaultRegistrationStatusFilters(),
    authorizationStatusFilters: [],
    phoneBindingStatusFilters: [],
    freeRefreshDaysFilters: [],
    k12CompareAccountPools: [],
    authPlatform: PLATFORM_CODEX2API,
    authPlatformUrl: '',
    authPlatformAdminKey: '',
    authPlatformAccountFilterMode: OPENAI_FILTER_MODE_INCLUDE,
    authPlatformAccountStatusFilters: [OPENAI_PLATFORM_ACCOUNT_FILTER_ABNORMAL],
    authPlatformAccountGroupIds: [],
    authPlatformBannedActions: [],
    authPlatformBannedGroupIds: [],
    authPlatformAuthSuccessActions: [],
    authPlatformAuthSuccessGroupIds: [],
    [OPENAI_AT_SHORT_LINK_SETTING_PAYMENT_ENABLED]: false,
    [OPENAI_AT_LINK_SETTING_PROXY_MODE]: OPENAI_AT_LINK_PROXY_MODE_FIXED,
    [OPENAI_PAYPAL_SETTING_PAYMENT_ENABLED]: false,
  };
}

export function normalizeOpenAIAuthPlatformConfig(raw: unknown): AuthPlatformConfig {
  const input = asRecord(raw);
  const rawStatuses = normalizeStringList(input.accountStatusFilters);
  return {
    platform: normalizeEnumValue(strVal(input.platform)),
    url: strVal(input.url),
    adminKey: strVal(input.adminKey),
    accountFilterMode: normalizeFilterMode(input.accountFilterMode),
    accountStatusFilters: normalizePlatformStatusFilterList(input.accountStatusFilters, rawStatuses.length > 0),
    accountGroupIds: normalizeStringList(input.accountGroupIds),
    bannedActions: normalizeActionList(input.bannedActions),
    bannedGroupIds: normalizeStringList(input.bannedGroupIds),
    authSuccessActions: normalizeActionList(input.authSuccessActions),
    authSuccessGroupIds: normalizeStringList(input.authSuccessGroupIds),
  };
}

function normalizeManualAccountEmails(values: unknown): string[] | undefined {
  const rawList = normalizeStringList(values, { dedupe: false });
  if (rawList.length === 0) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawList) {
    const trimmed = raw.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out.length > 0 ? out : undefined;
}

function normalizeAccountSettings(raw: unknown): Record<string, unknown> {
  const cfg = { ...asRecord(raw) };
  cfg.source = strVal(cfg.source);
  cfg.accountSelectionMode = strVal(cfg.accountSelectionMode) || 'auto';
  cfg.accountDomain = strVal(cfg.accountDomain);
  cfg.manualAccountEmail = strVal(cfg.manualAccountEmail);
  const manualEmails = normalizeManualAccountEmails(cfg.manualAccountEmails);
  if (manualEmails) {
    cfg.manualAccountEmails = manualEmails;
  } else {
    delete cfg.manualAccountEmails;
  }
  cfg.generatedAccountName = strVal(cfg.generatedAccountName);
  cfg.generatedMailReceiverId = strVal(cfg.generatedMailReceiverId);
  const emailTimeout = Number(cfg.emailCodeTimeoutSeconds ?? 0);
  if (!Number.isFinite(emailTimeout) || emailTimeout <= 0) {
    cfg.emailCodeTimeoutSeconds = DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
  }
  return cfg;
}

function normalizeProxySettings(raw: unknown, defaultSourceNone = false): Record<string, unknown> {
  const cfg = { ...asRecord(raw) };
  let src = strVal(cfg.source).toLowerCase();
  if (!src && defaultSourceNone) {
    src = 'none';
  }
  if (!src) {
    src = 'none';
  }
  cfg.source = src;
  const rot = Number(cfg.rotationInterval ?? 0);
  if (!Number.isFinite(rot) || rot < 1) {
    cfg.rotationInterval = 1;
  } else {
    cfg.rotationInterval = Math.trunc(rot);
  }
  const cd = Number(cfg.cooldownMinutes ?? 0);
  if (!Number.isFinite(cd) || cd <= 0) {
    cfg.cooldownMinutes = DEFAULT_PROXY_COOLDOWN_MINUTES;
  } else {
    cfg.cooldownMinutes = Math.trunc(cd);
  }
  return cfg;
}

function normalizeSMSSettings(raw: unknown): Record<string, unknown> {
  const cfg = { ...asRecord(raw) };
  cfg.provider = strVal(cfg.provider);
  cfg.country = strVal(cfg.country);
  cfg.countryMode = strVal(cfg.countryMode).toLowerCase() || 'normal';
  const timeout = Number(cfg.timeoutSeconds ?? 0);
  if (!Number.isFinite(timeout) || timeout <= 0) {
    cfg.timeoutSeconds = 120;
  }
  const poll = Number(cfg.pollInterval ?? 0);
  if (!Number.isFinite(poll) || poll <= 0) {
    cfg.pollInterval = 5;
  }
  const acqTimeout = Number(cfg.acquireTimeoutSeconds ?? 0);
  if (!Number.isFinite(acqTimeout) || acqTimeout <= 0) {
    cfg.acquireTimeoutSeconds = DEFAULT_SMS_ACQUIRE_TIMEOUT_SECONDS;
  }
  return cfg;
}

export function normalizeOpenAIPayPalModuleConfig(values: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {
    [OPENAI_PAYPAL_SETTING_PAYMENT_ENABLED]: openAIPayPalPaymentEnabled(values),
    [OPENAI_PAYPAL_SETTING_CARD_NUMBER]: strVal(values[OPENAI_PAYPAL_SETTING_CARD_NUMBER]).replace(/\s+/g, ''),
    [OPENAI_PAYPAL_SETTING_CARD_EXPIRATION]: strVal(values[OPENAI_PAYPAL_SETTING_CARD_EXPIRATION]),
    [OPENAI_PAYPAL_SETTING_CARD_SECURITY_CODE]: strVal(values[OPENAI_PAYPAL_SETTING_CARD_SECURITY_CODE]),
    [OPENAI_PAYPAL_SETTING_CARD_TYPE]: strVal(values[OPENAI_PAYPAL_SETTING_CARD_TYPE]).toUpperCase(),
    [OPENAI_PAYPAL_SETTING_CAPTCHA_API_URL]: strVal(values[OPENAI_PAYPAL_SETTING_CAPTCHA_API_URL]).replace(/\/+$/, ''),
    [OPENAI_PAYPAL_SETTING_CAPTCHA_API_KEY]: strVal(values[OPENAI_PAYPAL_SETTING_CAPTCHA_API_KEY]),
    [OPENAI_AT_LINK_SETTING_COUNTRY]: strVal(values[OPENAI_AT_LINK_SETTING_COUNTRY]).toUpperCase(),
    [OPENAI_AT_LINK_SETTING_PROXY_MODE]: normalizeATLinkProxyMode(values[OPENAI_AT_LINK_SETTING_PROXY_MODE]),
  };
  if (Object.prototype.hasOwnProperty.call(values, OPENAI_AT_LINK_SETTING_ATTEMPTS) && values[OPENAI_AT_LINK_SETTING_ATTEMPTS] !== undefined) {
    result[OPENAI_AT_LINK_SETTING_ATTEMPTS] = normalizeATLinkAttempts(values[OPENAI_AT_LINK_SETTING_ATTEMPTS]);
  }
  return result;
}

function normalizeATLinkProxyMode(value: unknown): string {
  const mode = strVal(value).toLowerCase();
  if (!mode) return OPENAI_AT_LINK_PROXY_MODE_FIXED;
  if (mode === OPENAI_AT_LINK_PROXY_MODE_FIXED) return OPENAI_AT_LINK_PROXY_MODE_FIXED;
  if (mode === OPENAI_AT_LINK_PROXY_MODE_ROTATE) return OPENAI_AT_LINK_PROXY_MODE_ROTATE;
  return mode;
}

function normalizeATLinkAttempts(value: unknown): unknown {
  if (typeof value === 'number') {
    return value;
  }
  const s = strVal(value);
  if (/^[+-]?\d+$/.test(s)) {
    const parsed = Number.parseInt(s, 10);
    if (Number.isSafeInteger(parsed)) {
      return parsed;
    }
  }
  return value;
}

function normalizeAuthPlatformBaseModuleConfig(values: Record<string, unknown>): Record<string, unknown> {
  return {
    authPlatform: Object.prototype.hasOwnProperty.call(values, 'authPlatform')
      ? normalizeEnumValue(strVal(values.authPlatform))
      : PLATFORM_CODEX2API,
    authPlatformUrl: strVal(values.authPlatformUrl).replace(/\/+$/, ''),
    authPlatformAdminKey: strVal(values.authPlatformAdminKey),
  };
}

function normalizeAuthPlatformModuleConfig(values: Record<string, unknown>, baseOnly = false): Record<string, unknown> {
  const base = normalizeAuthPlatformBaseModuleConfig(values);
  if (baseOnly) return base;
  return {
    ...base,
    authPlatformAccountFilterMode: normalizeFilterMode(values.authPlatformAccountFilterMode),
    authPlatformAccountStatusFilters: normalizePlatformStatusFilterList(
      values.authPlatformAccountStatusFilters,
      Object.prototype.hasOwnProperty.call(values, 'authPlatformAccountStatusFilters'),
    ),
    authPlatformAccountGroupIds: normalizeStringList(values.authPlatformAccountGroupIds),
    authPlatformBannedActions: normalizeActionList(values.authPlatformBannedActions),
    authPlatformBannedGroupIds: normalizeStringList(values.authPlatformBannedGroupIds),
    authPlatformAuthSuccessActions: normalizeActionList(values.authPlatformAuthSuccessActions),
    authPlatformAuthSuccessGroupIds: normalizeStringList(values.authPlatformAuthSuccessGroupIds),
  };
}

function normalizeRegistrationAuthorizationSharedModuleConfig(values: Record<string, unknown>): Record<string, unknown> {
  return {
    statusFilterMode: normalizeFilterMode(values.statusFilterMode),
    registrationStatusFilters: normalizeStatusFilterList(
      values.registrationStatusFilters,
      Object.prototype.hasOwnProperty.call(values, 'registrationStatusFilters'),
      defaultRegistrationStatusFilters(),
    ),
    authorizationStatusFilters: normalizeStatusFilterList(
      values.authorizationStatusFilters,
      Object.prototype.hasOwnProperty.call(values, 'authorizationStatusFilters'),
      null,
    ),
    phoneBindingStatusFilters: normalizeStatusFilterList(
      values.phoneBindingStatusFilters,
      Object.prototype.hasOwnProperty.call(values, 'phoneBindingStatusFilters'),
      null,
    ),
    freeRefreshDaysFilters: normalizeStatusFilterList(
      values.freeRefreshDaysFilters,
      Object.prototype.hasOwnProperty.call(values, 'freeRefreshDaysFilters'),
      null,
    ),
  };
}

function normalizeRegistrationAuthorizationLoginWorkspaceModuleConfig(values: Record<string, unknown>): Record<string, unknown> {
  return {
    ...normalizeRegistrationAuthorizationSharedModuleConfig(values),
    loginMode: normalizeEnumValue(strVal(values.loginMode)),
    ssoLoginMethod: normalizeEnumValue(strVal(values.ssoLoginMethod)),
    ssoAuthCode: strVal(values.ssoAuthCode),
    workspaceMode: normalizeEnumValue(strVal(values.workspaceMode)),
    authWorkspace: strVal(values.authWorkspace),
    workspaceOnError: normalizeEnumValue(strVal(values.workspaceOnError)),
  };
}

function normalizeATOperationsModuleConfig(values: Record<string, unknown>): Record<string, unknown> {
  return {
    ...normalizeRegistrationAuthorizationSharedModuleConfig(values),
    targetWorkspaceId: strVal(values.targetWorkspaceId),
    k12CompareAccountPools: normalizePoolList(values.k12CompareAccountPools),
    [OPENAI_AT_SHORT_LINK_SETTING_PAYMENT_ENABLED]: openAIATShortLinkPaymentEnabled(values),
    ...normalizeOpenAIPayPalModuleConfig(values),
  };
}

function normalizeDeactivatedAccountCheckModuleConfig(values: Record<string, unknown>): Record<string, unknown> {
  return {
    statusFilterMode: normalizeFilterMode(values.statusFilterMode),
    registrationStatusFilters: normalizeStatusFilterList(
      values.registrationStatusFilters,
      Object.prototype.hasOwnProperty.call(values, 'registrationStatusFilters'),
      defaultRegistrationStatusFilters(),
    ),
    authorizationStatusFilters: normalizeStatusFilterList(
      values.authorizationStatusFilters,
      Object.prototype.hasOwnProperty.call(values, 'authorizationStatusFilters'),
      null,
    ),
    deactivationCheckStatusFilters: normalizeStatusFilterList(
      values.deactivationCheckStatusFilters,
      Object.prototype.hasOwnProperty.call(values, 'deactivationCheckStatusFilters'),
      null,
    ),
    phoneBindingStatusFilters: normalizeStatusFilterList(
      values.phoneBindingStatusFilters,
      Object.prototype.hasOwnProperty.call(values, 'phoneBindingStatusFilters'),
      null,
    ),
    freeRefreshDaysFilters: normalizeStatusFilterList(
      values.freeRefreshDaysFilters,
      Object.prototype.hasOwnProperty.call(values, 'freeRefreshDaysFilters'),
      null,
    ),
  };
}

function normalizeOpenAIModuleConfigForWorkflow(
  workflow: string,
  values: Record<string, unknown>,
): Record<string, unknown> {
  switch (workflow) {
    case WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION:
    case WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_V2:
    case WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_BROWSER:
      return { ...normalizeRegistrationAuthorizationLoginWorkspaceModuleConfig(values), ...normalizeAuthPlatformModuleConfig(values) };
    case WORKFLOW_OPENAI_AT_OPERATIONS:
    case WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER:
      return { ...normalizeATOperationsModuleConfig(values), ...normalizeAuthPlatformModuleConfig(values) };
    case WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK:
      return normalizeDeactivatedAccountCheckModuleConfig(values);
    case WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS:
      return normalizeAuthPlatformModuleConfig(values, true);
    default:
      return values;
  }
}

function normalizeAccountConfigForWorkflow(
  workflow: string,
  executionRange: string,
  accountConfig: Record<string, unknown>,
): Record<string, unknown> {
  let source = strVal(accountConfig.source);
  let virtualSource = source.toLowerCase() === OPENAI_ACCOUNT_SOURCE_AUTHORIZATION_PLATFORM;
  if (workflow === WORKFLOW_OPENAI_AT_OPERATIONS || workflow === WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER) {
    const er = executionRange.trim().toLowerCase();
    const identityRange = er === OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION;
    const withoutPlatformRange =
      er === OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS ||
      er === OPENAI_EXECUTION_RANGE_SHORT_LINK ||
      openAIExecutionRangeIsPayPal(er);
    if (
      (identityRange && source.toLowerCase() === OPENAI_ACCOUNT_SOURCE_K12_UNLINKED_PLATFORM) ||
      (withoutPlatformRange &&
        (source.toLowerCase() === OPENAI_ACCOUNT_SOURCE_K12_UNLINKED_PLATFORM ||
          source.toLowerCase() === OPENAI_ACCOUNT_SOURCE_AUTHORIZATION_PLATFORM))
    ) {
      accountConfig.source = POOL.OUTLOOK;
      source = POOL.OUTLOOK;
    }
    virtualSource = virtualSource || source.toLowerCase() === OPENAI_ACCOUNT_SOURCE_K12_UNLINKED_PLATFORM;
  }
  if (virtualSource) {
    accountConfig.accountDomain = '';
    accountConfig.accountSelectionMode = 'auto';
    delete accountConfig.manualAccounts;
  }
  return accountConfig;
}

function declaredScopesForWorkflow(workflow: string): Set<string> {
  let schema: TaskSettingSection[];
  switch (workflow) {
    case WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION:
    case WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_V2:
      schema = protocolRegistrationAuthorizationSettingsSchema();
      break;
    case WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_BROWSER:
      schema = browserRegistrationAuthorizationSettingsSchema();
      break;
    case WORKFLOW_OPENAI_AT_OPERATIONS:
      schema = protocolATOperationsSettingsSchema();
      break;
    case WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER:
      schema = browserATOperationsSettingsSchema();
      break;
    case WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK:
      schema = deactivatedAccountCheckSettingsSchema();
      break;
    case WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS:
      schema = cleanPlatformAbnormalAccountsSettingsSchema();
      break;
    default:
      schema = [];
  }
  const result = new Set<string>();
  const blockToScope: Record<string, string> = {
    [SETTING_BLOCK.ACCOUNT]: 'account',
    [SETTING_BLOCK.PROXY]: 'proxy',
    [SETTING_BLOCK.SMS]: 'sms',
  };
  for (const section of schema) {
    if (section.configScope?.trim()) {
      result.add(section.configScope.trim());
    } else if (section.block && blockToScope[section.block]) {
      result.add(blockToScope[section.block]);
    }
    for (const item of section.items ?? []) {
      const dot = item.key.indexOf('.');
      if (dot > 0) {
        const scope = item.key.slice(0, dot).trim();
        if (scope && scope !== 'runtime' && scope !== 'module') {
          result.add(scope);
        }
      }
    }
  }
  return result;
}

export function defaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION,
      executionRange: OPENAI_EXECUTION_RANGE_FULL,
    },
    module: defaultOpenAIModuleConfig(),
    account: {
      source: POOL.OUTLOOK,
      accountSelectionMode: 'auto',
      statusFilters: [ACCOUNT_STATUS.NORMAL],
      emailCodeTimeoutSeconds: DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
    },
    sms: {
      countryMode: 'normal',
      resendLimit: 3,
      timeoutSeconds: 60,
      pollInterval: 5,
      reuseLimit: 0,
      acquireLimit: 0,
      acquireTimeoutSeconds: DEFAULT_SMS_ACQUIRE_TIMEOUT_SECONDS,
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
  };
}

export function normalizeConfig(rawConfig: unknown): TaskConfig {
  const base = asRecord(rawConfig);
  const runtimeRaw = asRecord(base.runtime);
  const workflow = getString(runtimeRaw, 'workflow') || WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION;
  const executionRange = getString(runtimeRaw, 'executionRange', OPENAI_EXECUTION_RANGE_FULL);
  const config: TaskConfig = {
    ...base,
    runtime: {
      ...runtimeRaw,
      workflow,
      executionRange,
    },
    module: { ...asRecord(base.module) },
  };
  const declaredScopes = declaredScopesForWorkflow(workflow);
  if (declaredScopes.has('account')) {
    let accCfg = normalizeAccountSettings(base.account);
    accCfg = normalizeAccountConfigForWorkflow(workflow, executionRange, accCfg);
    config.account = accCfg;
  }
  if (declaredScopes.has('sms')) {
    config.sms = normalizeSMSSettings(base.sms);
  }
  if (declaredScopes.has('proxy')) {
    config.proxy = normalizeProxySettings(base.proxy);
  }
  if (declaredScopes.has(OPENAI_AT_LINK_PROXY_SCOPE)) {
    config[OPENAI_AT_LINK_PROXY_SCOPE] = normalizeProxySettings(base[OPENAI_AT_LINK_PROXY_SCOPE], true);
  }
  if (declaredScopes.has(OPENAI_AT_SHORT_LINK_PAYMENT_PROXY_SCOPE)) {
    config[OPENAI_AT_SHORT_LINK_PAYMENT_PROXY_SCOPE] = normalizeProxySettings(
      base[OPENAI_AT_SHORT_LINK_PAYMENT_PROXY_SCOPE],
      true,
    );
  }
  config.module = normalizeOpenAIModuleConfigForWorkflow(workflow, config.module);
  if (workflow === WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK && declaredScopes.has('account') && config.account) {
    config.account.accountSelectionMode = 'auto';
    delete config.account.manualAccounts;
  }
  return config;
}

// --- Validation ---

function validateFilterMode(label: string, value: string): void {
  const norm = normalizeEnumValue(value);
  if (norm !== OPENAI_FILTER_MODE_INCLUDE && norm !== OPENAI_FILTER_MODE_EXCLUDE) {
    throw new Error(`unsupported ${label}: ${value.trim()}`);
  }
}

function validateStatusFilterList(fieldKey: string, values: string[]): void {
  let label = fieldKey;
  const allowed = new Set<string>();
  for (const field of accountPluginFieldDefinitions()) {
    if (field.pluginId === TASK_TYPE_OPENAI && field.key === fieldKey) {
      if (field.label.trim()) label = field.label.trim();
      for (const v of Object.keys(field.valueLabels ?? {})) {
        allowed.add(v.trim());
      }
      break;
    }
  }
  for (const raw of values) {
    const v = raw.trim();
    if (!v) continue;
    if (!allowed.has(v)) {
      throw new Error(`unsupported ${label} filter: ${v}`);
    }
  }
}

function validatePlatformAccountStatusFilterList(values: string[]): void {
  const allowed = new Set([
    OPENAI_PLATFORM_ACCOUNT_FILTER_ABNORMAL,
    OPENAI_PLATFORM_ACCOUNT_FILTER_AT_ONLY,
  ]);
  for (const raw of values) {
    const v = normalizeEnumValue(raw);
    if (!v) continue;
    if (!allowed.has(v)) {
      throw new Error(`unsupported platform account status filter: ${v}`);
    }
  }
}

function validateAccountPoolList(label: string, values: string[]): void {
  const allowed = new Set([
    'outlook',
    'outlook_alias',
    'qq',
    'qq_alias',
    'google',
    'cloudflare',
    'icloud',
  ]);
  for (const raw of values) {
    const v = normalizeEnumValue(raw);
    if (!v) continue;
    if (!allowed.has(v)) {
      throw new Error(`unsupported ${label}: ${v}`);
    }
  }
}

function validateGroupIDList(label: string, values: string[]): void {
  for (const raw of values) {
    const v = raw.trim();
    if (!v) continue;
    if (!/^\d+$/.test(v) || Number.parseInt(v, 10) <= 0) {
      throw new Error(`unsupported ${label}: ${v}`);
    }
  }
}

function validateActionList(label: string, values: string[]): void {
  const allowed = new Set([
    PLATFORM_ACTION_DISABLE,
    PLATFORM_ACTION_MOVE_GROUP,
    PLATFORM_ACTION_CLEAN_ABNORMAL,
  ]);
  for (const raw of values) {
    const item = raw.trim().toLowerCase();
    if (!item || item === 'none') continue;
    if (!allowed.has(item)) {
      throw new Error(`unsupported ${label}: ${item}`);
    }
  }
}

function actionListContains(values: string[], target: string): boolean {
  const t = target.trim().toLowerCase();
  if (!t) return false;
  return normalizeActionList(values).includes(t);
}

export function normalizeGroupIDs(value: unknown): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const raw of normalizeStringList(value)) {
    if (!/^\d+$/.test(raw)) continue;
    const id = Number.parseInt(raw, 10);
    if (id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function validateOpenAIAuthPlatformConfig(cfg: AuthPlatformConfig): void {
  const platform = cfg.platform.trim();
  if (!platform) {
    throw new Error('authorization platform is required');
  }
  if (platform !== PLATFORM_CODEX2API && platform !== PLATFORM_SUB2API) {
    throw new Error(`unsupported authorization platform: ${platform}`);
  }
  validateActionList('authorization success actions', cfg.authSuccessActions);
  validateActionList('banned account actions', cfg.bannedActions);
  if (cfg.accountFilterMode.trim()) {
    validateFilterMode('platform account filter mode', cfg.accountFilterMode);
  }
  validatePlatformAccountStatusFilterList(cfg.accountStatusFilters);
  validateGroupIDList('platform account group ids', cfg.accountGroupIds);
  validateGroupIDList('authorization success group ids', cfg.authSuccessGroupIds);
  validateGroupIDList('banned account group ids', cfg.bannedGroupIds);
  if (
    actionListContains(cfg.authSuccessActions, PLATFORM_ACTION_MOVE_GROUP) &&
    normalizeGroupIDs(cfg.authSuccessGroupIds).length === 0
  ) {
    throw new Error('authorization success move group action requires group ids');
  }
  if (
    actionListContains(cfg.bannedActions, PLATFORM_ACTION_MOVE_GROUP) &&
    normalizeGroupIDs(cfg.bannedGroupIds).length === 0
  ) {
    throw new Error('banned account move group action requires group ids');
  }
}

function validateRegistrationAuthorizationSharedModuleConfig(values: Record<string, unknown>): void {
  validateFilterMode('status filter mode', strVal(values.statusFilterMode));
  validateStatusFilterList(ACCOUNT_FIELD_REGISTRATION_STATUS, normalizeStringList(values.registrationStatusFilters));
  validateStatusFilterList(ACCOUNT_FIELD_AUTHORIZATION_STATUS, normalizeStringList(values.authorizationStatusFilters));
  validateStatusFilterList(ACCOUNT_FIELD_PHONE_BINDING_STATUS, normalizeStringList(values.phoneBindingStatusFilters));
  validateStatusFilterList(ACCOUNT_FIELD_FREE_REFRESH_DAYS, normalizeStringList(values.freeRefreshDaysFilters));
}

function validateRegistrationAuthorizationLoginWorkspaceModuleConfig(values: Record<string, unknown>): void {
  validateRegistrationAuthorizationSharedModuleConfig(values);
  const loginMode = strVal(values.loginMode);
  if (!loginMode) {
    throw new Error('login mode is required');
  }
  if (loginMode !== OPENAI_LOGIN_MODE_EMAIL && loginMode !== OPENAI_LOGIN_MODE_SSO) {
    throw new Error(`unsupported login mode: ${loginMode}`);
  }
  const ssoLoginMethod = strVal(values.ssoLoginMethod);
  if (!ssoLoginMethod) {
    throw new Error('SSO login method is required');
  }
  if (ssoLoginMethod !== OPENAI_SSO_LOGIN_PASSWORD && ssoLoginMethod !== OPENAI_SSO_LOGIN_AUTH_CODE) {
    throw new Error(`unsupported SSO login method: ${ssoLoginMethod}`);
  }
  const workspaceMode = strVal(values.workspaceMode);
  if (!workspaceMode) {
    throw new Error('workspace mode is required');
  }
  if (!['direct_confirm', 'personal', 'all', 'specified'].includes(workspaceMode)) {
    throw new Error(`unsupported workspace mode: ${workspaceMode}`);
  }
  const workspaceOnError = strVal(values.workspaceOnError);
  if (!workspaceOnError) {
    throw new Error('workspace error action is required');
  }
  if (workspaceOnError !== 'direct_confirm' && workspaceOnError !== 'none') {
    throw new Error(`unsupported workspace error action: ${workspaceOnError}`);
  }
}

function validateRegistrationAuthorizationExecutionRange(
  executionRange: string,
  moduleConfig: Record<string, unknown>,
  validateModule: (values: Record<string, unknown>) => void,
): void {
  const spec = openAIExecutionRangeSpecFor(executionRange);
  if (!spec) {
    throw new Error(`unsupported execution range: ${executionRange.trim()}`);
  }
  if (spec.rejectSSO && strVal(moduleConfig.loginMode) === OPENAI_LOGIN_MODE_SSO) {
    throw new Error(`${spec.id} execution range does not support SSO login mode`);
  }
  validateModule(moduleConfig);
}

function validateATOperationsExecutionRange(executionRange: string, moduleConfig: Record<string, unknown>): void {
  const normalized = executionRange.trim().toLowerCase();
  switch (normalized) {
    case '':
    case OPENAI_EXECUTION_RANGE_FULL:
      validateRegistrationAuthorizationSharedModuleConfig(moduleConfig);
      validateAccountPoolList('K12 compare account pools', normalizeStringList(moduleConfig.k12CompareAccountPools));
      return;
    case OPENAI_EXECUTION_RANGE_TEAM_AUTHORIZATION:
    case OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION:
    case OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS:
    case OPENAI_EXECUTION_RANGE_SHORT_LINK:
    case OPENAI_EXECUTION_RANGE_PAYPAL_STRIPE_LINK:
    case OPENAI_EXECUTION_RANGE_PAYPAL_FULL:
      validateRegistrationAuthorizationSharedModuleConfig(moduleConfig);
      return;
    default:
      throw new Error(`unsupported execution range: ${executionRange.trim()}`);
  }
}

function validateDeactivatedAccountCheckModuleConfig(values: Record<string, unknown>): void {
  validateFilterMode('status filter mode', strVal(values.statusFilterMode));
  validateStatusFilterList(ACCOUNT_FIELD_REGISTRATION_STATUS, normalizeStringList(values.registrationStatusFilters));
  validateStatusFilterList(ACCOUNT_FIELD_AUTHORIZATION_STATUS, normalizeStringList(values.authorizationStatusFilters));
  validateStatusFilterList(
    ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS,
    normalizeStringList(values.deactivationCheckStatusFilters),
  );
  validateStatusFilterList(ACCOUNT_FIELD_PHONE_BINDING_STATUS, normalizeStringList(values.phoneBindingStatusFilters));
  validateStatusFilterList(ACCOUNT_FIELD_FREE_REFRESH_DAYS, normalizeStringList(values.freeRefreshDaysFilters));
}

export function validateConfig(rawConfig: unknown): void {
  const config = asRecord(rawConfig) as unknown as TaskConfig;
  const workflow = strVal(config.runtime?.workflow);
  const executionRange = strVal(config.runtime?.executionRange);
  const moduleCfg = asRecord(config.module);
  const authCfg = normalizeOpenAIAuthPlatformConfig({
    platform: moduleCfg.authPlatform,
    url: moduleCfg.authPlatformUrl,
    adminKey: moduleCfg.authPlatformAdminKey,
    accountFilterMode: moduleCfg.authPlatformAccountFilterMode,
    accountStatusFilters: moduleCfg.authPlatformAccountStatusFilters,
    accountGroupIds: moduleCfg.authPlatformAccountGroupIds,
    bannedActions: moduleCfg.authPlatformBannedActions,
    bannedGroupIds: moduleCfg.authPlatformBannedGroupIds,
    authSuccessActions: moduleCfg.authPlatformAuthSuccessActions,
    authSuccessGroupIds: moduleCfg.authPlatformAuthSuccessGroupIds,
  });
  switch (workflow) {
    case WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION:
    case WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_V2:
      validateOpenAIAuthPlatformConfig(authCfg);
      validateRegistrationAuthorizationExecutionRange(
        executionRange,
        moduleCfg,
        validateRegistrationAuthorizationLoginWorkspaceModuleConfig,
      );
      return;
    case WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_BROWSER:
      validateOpenAIAuthPlatformConfig(authCfg);
      validateRegistrationAuthorizationExecutionRange(
        executionRange,
        moduleCfg,
        validateRegistrationAuthorizationLoginWorkspaceModuleConfig,
      );
      return;
    case WORKFLOW_OPENAI_AT_OPERATIONS:
    case WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER:
      if (openAIATOperationsRequiresPlatform(executionRange)) {
        validateOpenAIAuthPlatformConfig(authCfg);
      }
      validateATOperationsExecutionRange(executionRange, moduleCfg);
      return;
    case WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK:
      validateDeactivatedAccountCheckModuleConfig(moduleCfg);
      return;
    case WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS:
      validateOpenAIAuthPlatformConfig(
        normalizeOpenAIAuthPlatformConfig({
          platform: moduleCfg.authPlatform,
          url: moduleCfg.authPlatformUrl,
          adminKey: moduleCfg.authPlatformAdminKey,
        }),
      );
      return;
    default:
      return;
  }
}

export function settingConfigValues(rawConfig: unknown, key: string): { values: string[]; ok: boolean } {
  const config = asRecord(rawConfig) as unknown as TaskConfig;
  const acc = asRecord(config.account);
  const moduleCfg = asRecord(config.module);
  const trimmedKey = key.trim();
  const extractModule = (k: string): string[] => {
    const raw = moduleCfg[k];
    if (raw === null || raw === undefined) return [];
    if (typeof raw === 'string') return raw.trim() ? [raw.trim()] : [];
    if (Array.isArray(raw)) return raw.map((x) => String(x ?? '').trim()).filter(Boolean);
    const s = String(raw).trim();
    return s ? [s] : [];
  };
  switch (trimmedKey) {
    case 'module.loginMode':
      return { values: extractModule('loginMode'), ok: true };
    case 'module.ssoLoginMethod':
      return { values: extractModule('ssoLoginMethod'), ok: true };
    case 'account.source':
      return { values: [strVal(acc.source)], ok: true };
    case 'account.accountSelectionMode':
      return { values: [strVal(acc.accountSelectionMode)], ok: true };
    default:
      if (trimmedKey.startsWith('module.')) {
        return { values: extractModule(trimmedKey.slice('module.'.length)), ok: true };
      }
      return { values: [], ok: false };
  }
}

export function runtimeRequirementsForConfig(rawConfig: unknown): RuntimeRequirements | undefined {
  const config = asRecord(rawConfig) as unknown as TaskConfig;
  const workflow = strVal(config.runtime?.workflow);
  if (workflow === WORKFLOW_OPENAI_AT_OPERATIONS) {
    return protocolATOperationsRequirementsForConfig(config);
  }
  if (workflow === WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER) {
    return browserATOperationsRequirementsForConfig(config);
  }
  return undefined;
}
