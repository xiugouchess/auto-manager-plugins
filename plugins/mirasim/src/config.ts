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
  normalizeCommonConfig,
  observation,
  settingsField,
  settingsSection,
  type SettingOption,
  type TaskConfig,
  type TaskSettingItem,
  type TaskVisibility,
} from '@am/compat';
import {
  ACCOUNT_FIELD_ACCESS_TOKEN,
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_INVITED_COUNT,
  ACCOUNT_FIELD_INVITE_CODE,
  ACCOUNT_FIELD_INVITE_STATUS,
  ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN,
  ACCOUNT_FIELD_REFRESH_TOKEN,
  ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_TOKEN_UPDATED_AT,
  EXECUTION_RANGE_AUTHORIZATION,
  EXECUTION_RANGE_FULL,
  EXECUTION_RANGE_OWN_INVITE_CODE,
  EXECUTION_RANGE_TOKEN,
  MIRASIM_AUTHORIZATION_AUTHORIZED,
  MIRASIM_AUTHORIZATION_UNAUTHORIZED,
  MIRASIM_INVITE_FILLED,
  MIRASIM_INVITE_UNFILLED,
  MIRASIM_REGISTRATION_FAILED,
  MIRASIM_REGISTRATION_PENDING,
  MIRASIM_REGISTRATION_REGISTERED,
  MODULE_MIRASIM,
  MODULE_SETTING_AUTHORIZATION_STATUS_FILTERS,
  MODULE_SETTING_INVITE_CODE_FETCH_ENABLED,
  MODULE_SETTING_INVITE_ENABLED,
  MODULE_SETTING_INVITE_LIMIT,
  MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED,
  MODULE_SETTING_REGISTRATION_STATUS_FILTERS,
  PLATFORM_CODEX2API,
  TASK_TYPE_MIRASIM,
  WORKFLOW_REGISTRATION_AUTHORIZATION,
  WORKFLOW_REGISTRATION_NEW,
} from './contract.ts';

export const DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS = 90;

export function mirasimAccountPools(): string[] {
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

export function accountPluginFieldDefinitions(): AccountFieldDefinition[] {
  const secret = { type: 'password' };
  const pools = mirasimAccountPools();
  return [
    accountField({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_REGISTRATION_STATUS,
      label: '注册状态',
      qualifiedLabel: 'Mirasim注册状态',
      pools,
      defaultValue: MIRASIM_REGISTRATION_PENDING,
      defaultVisible: true,
      valueLabels: {
        [MIRASIM_REGISTRATION_PENDING]: '未注册',
        [MIRASIM_REGISTRATION_REGISTERED]: '已注册',
        [MIRASIM_REGISTRATION_FAILED]: '注册失败',
      },
      valueOrder: [
        MIRASIM_REGISTRATION_PENDING,
        MIRASIM_REGISTRATION_REGISTERED,
        MIRASIM_REGISTRATION_FAILED,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [MIRASIM_REGISTRATION_PENDING]: 'muted',
          [MIRASIM_REGISTRATION_REGISTERED]: 'success',
          [MIRASIM_REGISTRATION_FAILED]: 'danger',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_INVITE_STATUS,
      label: '邀请状态',
      qualifiedLabel: 'Mirasim邀请状态',
      pools,
      defaultValue: MIRASIM_INVITE_UNFILLED,
      defaultVisible: true,
      valueLabels: {
        [MIRASIM_INVITE_UNFILLED]: '未填写',
        [MIRASIM_INVITE_FILLED]: '已填写',
      },
      valueOrder: [MIRASIM_INVITE_UNFILLED, MIRASIM_INVITE_FILLED],
      display: {
        type: 'badge',
        valueTones: {
          [MIRASIM_INVITE_UNFILLED]: 'muted',
          [MIRASIM_INVITE_FILLED]: 'success',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_AUTHORIZATION_STATUS,
      label: '授权状态',
      qualifiedLabel: 'Mirasim授权状态',
      pools,
      defaultValue: MIRASIM_AUTHORIZATION_UNAUTHORIZED,
      defaultVisible: true,
      valueLabels: {
        [MIRASIM_AUTHORIZATION_UNAUTHORIZED]: '未授权',
        [MIRASIM_AUTHORIZATION_AUTHORIZED]: '已授权',
      },
      valueOrder: [MIRASIM_AUTHORIZATION_UNAUTHORIZED, MIRASIM_AUTHORIZATION_AUTHORIZED],
      display: {
        type: 'badge',
        valueTones: {
          [MIRASIM_AUTHORIZATION_UNAUTHORIZED]: 'muted',
          [MIRASIM_AUTHORIZATION_AUTHORIZED]: 'success',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_INVITED_COUNT,
      label: '已邀请人数',
      qualifiedLabel: 'Mirasim已邀请人数',
      pools,
      defaultValue: '0',
      defaultVisible: true,
      display: { type: 'number' },
    }),
    accountField({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI,
      label: '注册时间',
      qualifiedLabel: 'Mirasim注册时间',
      pools,
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_ACCESS_TOKEN,
      label: 'Access Token',
      qualifiedLabel: 'Mirasim Access Token',
      pools,
      defaultVisible: false,
      display: secret,
    }),
    accountField({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_REFRESH_TOKEN,
      label: 'Refresh Token',
      qualifiedLabel: 'Mirasim Refresh Token',
      pools,
      defaultVisible: false,
      display: secret,
    }),
    accountField({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_TOKEN_UPDATED_AT,
      label: '令牌更新时间',
      qualifiedLabel: 'Mirasim令牌更新时间',
      pools,
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_INVITE_CODE,
      label: '邀请码',
      qualifiedLabel: 'Mirasim邀请码',
      pools,
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_MIRASIM,
      key: ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN,
      label: '永久访问令牌',
      qualifiedLabel: 'Mirasim永久访问令牌',
      pools,
      defaultVisible: false,
      display: secret,
    }),
  ];
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_MIRASIM,
    label: 'Mirasim',
    accountPluginId: TASK_TYPE_MIRASIM,
    accountPluginPools: mirasimAccountPools(),
    persistenceNamespace: TASK_TYPE_MIRASIM,
    runtimePolicy: {
      supportsConcurrency: true,
      sharedScopes: {
        accountLease: SHARED_SCOPE.TASK_TYPE,
        proxyAllocation: SHARED_SCOPE.TASK_TYPE,
      },
    },
    observations: [
      observation('remote_api', ['mirasim_login', 'mirasim_auth', 'mirasim_invite']),
      observation('remote_api', ['mailbox']),
      observation('browser_state', ['mirasim_signin']),
      observation('database_state', ['account_plugin_data']),
      observation('internal_calculation', ['mirasim_runtime', 'mirasim_registration_new_runtime']),
    ],
  };
}

export function taskTypes(): TaskTypeDefinition[] {
  return [taskTypeDefinition()];
}

export function registrationAuthorizationRuntimeRequirements(): RuntimeRequirements {
  return {
    accountPool: true,
    platformAccount: true,
    mail: true,
    proxy: true,
    browser: true,
    protocol: true,
  };
}

export function registrationNewRuntimeRequirements(): RuntimeRequirements {
  return {
    accountPool: true,
    mail: true,
    proxy: true,
    protocol: true,
  };
}

export function modules(): ModuleDefinition[] {
  const tt = taskTypeDefinition();
  return [
    {
      id: MODULE_MIRASIM,
      name: 'Mirasim',
      type: tt.id,
      typeDefinition: tt,
      defaultWorkflow: WORKFLOW_REGISTRATION_AUTHORIZATION,
      workflows: [
        {
          id: WORKFLOW_REGISTRATION_AUTHORIZATION,
          label: '注册授权',
          runtimeRequirements: registrationAuthorizationRuntimeRequirements(),
          settingsSchema: registrationAuthorizationSettingsSchema(),
        },
        {
          id: WORKFLOW_REGISTRATION_NEW,
          label: '注册授权(协议)',
          runtimeRequirements: registrationNewRuntimeRequirements(),
          settingsSchema: registrationNewSettingsSchema(),
        },
      ],
    },
  ];
}

function settingItem(
  key: string,
  label: string,
  controlType: string,
  capability: string,
  width: string,
  extra?: Partial<TaskSettingItem>,
): TaskSettingItem {
  return settingsField({
    key,
    label,
    flowLabel: label,
    controlType,
    ...(capability ? { capability } : {}),
    ...(width ? { layout: width, width } : {}),
    ...extra,
  });
}

function mirasimAccountSourceOptions(): SettingOption[] {
  return [
    { value: POOL.OUTLOOK, label: 'Outlook' },
    { value: POOL.OUTLOOK_ALIAS, label: 'Outlook 别名' },
    { value: POOL.QQ, label: 'QQ' },
    { value: POOL.QQ_ALIAS, label: 'QQ 别名' },
    { value: POOL.GOOGLE, label: 'Google' },
    { value: POOL.CLOUDFLARE, label: 'Cloudflare' },
    { value: POOL.ICLOUD, label: 'iCloud' },
  ];
}

function inviteEnabledVisibility(): TaskVisibility {
  return {
    all: [{ key: `module.${MODULE_SETTING_INVITE_ENABLED}`, op: VISIBILITY_OP.IN, values: ['true'] }],
  };
}

function registrationRangeVisibility(): TaskVisibility {
  return {
    all: [
      {
        key: 'runtime.executionRange',
        op: VISIBILITY_OP.NOT_IN,
        values: [EXECUTION_RANGE_TOKEN, EXECUTION_RANGE_OWN_INVITE_CODE],
      },
    ],
  };
}

function registrationAuthorizationRangeVisibility(): TaskVisibility {
  return {
    all: [
      {
        key: 'runtime.executionRange',
        op: VISIBILITY_OP.IN,
        values: [EXECUTION_RANGE_FULL, EXECUTION_RANGE_AUTHORIZATION],
      },
    ],
  };
}

function authorizationRangeVisibility(): TaskVisibility {
  return {
    all: [{ key: 'runtime.executionRange', op: VISIBILITY_OP.IN, values: [EXECUTION_RANGE_AUTHORIZATION] }],
  };
}

function registrationNewStatusFilterSection() {
  return settingsSection({
    id: 'status_filter',
    label: '状态筛选',
    layout: 'grouped-inline',
    visibility: {
      all: [
        { key: 'account.source', op: VISIBILITY_OP.NOT_IN, values: ['manual'] },
        { key: 'account.accountSelectionMode', op: VISIBILITY_OP.NOT_IN, values: ['generate'] },
      ],
    },
    items: [
      settingItem(`module.${MODULE_SETTING_REGISTRATION_STATUS_FILTERS}`, '注册状态', SETTING_CONTROL.MULTI_SELECT, 'account_pool', '', {
        optionsSource: OPTIONS_SOURCE.ACCOUNT_PLUGIN_FIELD,
        meta: {
          row: 1,
          pluginFieldKey: ACCOUNT_FIELD_REGISTRATION_STATUS,
          displayCountLabel: '状态',
          placeholder: '添加状态',
        },
      }),
      settingItem(`module.${MODULE_SETTING_AUTHORIZATION_STATUS_FILTERS}`, '授权状态', SETTING_CONTROL.MULTI_SELECT, 'account_pool', '', {
        optionsSource: OPTIONS_SOURCE.ACCOUNT_PLUGIN_FIELD,
        meta: {
          row: 2,
          pluginFieldKey: ACCOUNT_FIELD_AUTHORIZATION_STATUS,
          displayCountLabel: '状态',
          placeholder: '添加状态',
        },
      }),
    ],
  });
}

function registrationNewSettingsSchema() {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'inline',
      items: [
        settingItem('account.source', '账号来源', SETTING_CONTROL.SELECT, 'account_pool', '', {
          options: mirasimAccountSourceOptions(),
        }),
      ],
    }),
    registrationNewStatusFilterSection(),
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
      items: [],
    }),
    settingsSection({
      id: 'authorization_platform',
      label: '平台设置',
      layout: 'inline',
      visibility: authorizationRangeVisibility(),
      items: [
        settingItem('authPlatform.url', '平台地址', SETTING_CONTROL.INPUT, 'platform_api', 'wide', {
          placeholder: 'https://platform.example.com',
        }),
        settingItem('authPlatform.adminKey', '管理员密钥', SETTING_CONTROL.SECRET, 'platform_api', 'medium'),
      ],
    }),
    settingsSection({
      id: 'invite',
      label: '邀请码设置',
      layout: 'inline',
      visibility: registrationRangeVisibility(),
      items: [
        settingItem(`module.${MODULE_SETTING_INVITE_ENABLED}`, '绑定邀请码', SETTING_CONTROL.SWITCH, '', 'small'),
        settingItem(`module.${MODULE_SETTING_INVITE_LIMIT}`, '人数限制', SETTING_CONTROL.NUMBER, '', 'small', {
          placeholder: '1',
          visibility: inviteEnabledVisibility(),
        }),
      ],
    }),
    settingsSection({
      id: 'own_invite_code',
      label: '自身邀请码',
      layout: 'inline',
      visibility: registrationRangeVisibility(),
      items: [
        settingItem(`module.${MODULE_SETTING_INVITE_CODE_FETCH_ENABLED}`, '获取自身邀请码', SETTING_CONTROL.SWITCH, '', 'small'),
      ],
    }),
    settingsSection({
      id: 'permanent_token',
      label: '永久访问令牌',
      layout: 'inline',
      items: [
        settingItem(`module.${MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED}`, '获取永久访问令牌', SETTING_CONTROL.SWITCH, '', 'small'),
      ],
    }),
  ];
}

function registrationAuthorizationSettingsSchema() {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'inline',
      items: [
        settingItem('account.source', '账号来源', SETTING_CONTROL.SELECT, 'account_pool', '', {
          options: [...mirasimAccountSourceOptions(), { value: 'manual', label: '手动填写' }],
        }),
      ],
    }),
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
      items: [],
    }),
    settingsSection({
      id: 'authorization_platform',
      label: '平台设置',
      layout: 'inline',
      visibility: authorizationRangeVisibility(),
      items: [
        settingItem('authPlatform.url', '平台地址', SETTING_CONTROL.INPUT, 'platform_api', 'wide', {
          placeholder: 'https://platform.example.com',
        }),
        settingItem('authPlatform.adminKey', '管理员密钥', SETTING_CONTROL.SECRET, 'platform_api', 'medium'),
      ],
    }),
    settingsSection({
      id: 'invite',
      label: '邀请码设置',
      layout: 'inline',
      visibility: registrationAuthorizationRangeVisibility(),
      items: [
        settingItem(`module.${MODULE_SETTING_INVITE_ENABLED}`, '绑定邀请码', SETTING_CONTROL.SWITCH, '', 'small'),
        settingItem(`module.${MODULE_SETTING_INVITE_LIMIT}`, '人数限制', SETTING_CONTROL.NUMBER, '', 'small', {
          placeholder: '1',
          visibility: inviteEnabledVisibility(),
        }),
        settingItem(`module.${MODULE_SETTING_INVITE_CODE_FETCH_ENABLED}`, '获取自身邀请码', SETTING_CONTROL.SWITCH, '', 'small'),
      ],
    }),
    settingsSection({
      id: 'permanent_token',
      label: '永久访问令牌',
      layout: 'inline',
      visibility: registrationAuthorizationRangeVisibility(),
      items: [
        settingItem(`module.${MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED}`, '获取永久访问令牌', SETTING_CONTROL.SWITCH, '', 'small'),
      ],
    }),
  ];
}

export function defaultModule(): Record<string, unknown> {
  return {
    [MODULE_SETTING_INVITE_ENABLED]: 'false',
    [MODULE_SETTING_INVITE_LIMIT]: '1',
    [MODULE_SETTING_INVITE_CODE_FETCH_ENABLED]: 'false',
    [MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED]: 'false',
  };
}

export function defaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_REGISTRATION_AUTHORIZATION,
      executionRange: EXECUTION_RANGE_FULL,
    },
    module: defaultModule(),
    account: {
      source: POOL.OUTLOOK,
      accountSelectionMode: 'auto',
      statusFilters: [ACCOUNT_STATUS.NORMAL],
      emailCodeTimeoutSeconds: DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
    },
    authPlatform: {
      platform: PLATFORM_CODEX2API,
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
  };
}

function normalizeBoolString(value: unknown): unknown {
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    return text === 'true' || text === '1' ? 'true' : 'false';
  }
  return value;
}

function normalizeIntegerString(value: unknown): unknown {
  if (typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value)) {
    return String(value);
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  return value;
}

function normalizeStatusFilterList(value: unknown): unknown {
  if (!Array.isArray(value)) {
    return value;
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      return value;
    }
    result.push(item.trim().toLowerCase());
  }
  return result;
}

function normalizeModule(input: unknown): Record<string, unknown> {
  const result = defaultModule();
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return result;
  }
  const raw = input as Record<string, unknown>;
  if (MODULE_SETTING_INVITE_ENABLED in raw && raw[MODULE_SETTING_INVITE_ENABLED] !== undefined) {
    result[MODULE_SETTING_INVITE_ENABLED] = normalizeBoolString(raw[MODULE_SETTING_INVITE_ENABLED]);
  }
  if (MODULE_SETTING_INVITE_LIMIT in raw && raw[MODULE_SETTING_INVITE_LIMIT] !== undefined) {
    result[MODULE_SETTING_INVITE_LIMIT] = normalizeIntegerString(raw[MODULE_SETTING_INVITE_LIMIT]);
  }
  if (
    MODULE_SETTING_INVITE_CODE_FETCH_ENABLED in raw &&
    raw[MODULE_SETTING_INVITE_CODE_FETCH_ENABLED] !== undefined
  ) {
    result[MODULE_SETTING_INVITE_CODE_FETCH_ENABLED] = normalizeBoolString(
      raw[MODULE_SETTING_INVITE_CODE_FETCH_ENABLED],
    );
  }
  if (
    MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED in raw &&
    raw[MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED] !== undefined
  ) {
    result[MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED] = normalizeBoolString(
      raw[MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED],
    );
  }
  return result;
}

function normalizeRegistrationNewModule(input: unknown): Record<string, unknown> {
  const result: Record<string, unknown> = {
    ...defaultModule(),
    [MODULE_SETTING_REGISTRATION_STATUS_FILTERS]: [],
    [MODULE_SETTING_AUTHORIZATION_STATUS_FILTERS]: [],
  };
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return result;
  }
  const raw = input as Record<string, unknown>;
  if (MODULE_SETTING_INVITE_ENABLED in raw && raw[MODULE_SETTING_INVITE_ENABLED] !== undefined) {
    result[MODULE_SETTING_INVITE_ENABLED] = normalizeBoolString(raw[MODULE_SETTING_INVITE_ENABLED]);
  }
  if (MODULE_SETTING_INVITE_LIMIT in raw && raw[MODULE_SETTING_INVITE_LIMIT] !== undefined) {
    result[MODULE_SETTING_INVITE_LIMIT] = normalizeIntegerString(raw[MODULE_SETTING_INVITE_LIMIT]);
  }
  if (
    MODULE_SETTING_INVITE_CODE_FETCH_ENABLED in raw &&
    raw[MODULE_SETTING_INVITE_CODE_FETCH_ENABLED] !== undefined
  ) {
    result[MODULE_SETTING_INVITE_CODE_FETCH_ENABLED] = normalizeBoolString(
      raw[MODULE_SETTING_INVITE_CODE_FETCH_ENABLED],
    );
  }
  if (
    MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED in raw &&
    raw[MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED] !== undefined
  ) {
    result[MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED] = normalizeBoolString(
      raw[MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED],
    );
  }
  if (
    MODULE_SETTING_REGISTRATION_STATUS_FILTERS in raw &&
    raw[MODULE_SETTING_REGISTRATION_STATUS_FILTERS] !== undefined
  ) {
    result[MODULE_SETTING_REGISTRATION_STATUS_FILTERS] = normalizeStatusFilterList(
      raw[MODULE_SETTING_REGISTRATION_STATUS_FILTERS],
    );
  }
  if (
    MODULE_SETTING_AUTHORIZATION_STATUS_FILTERS in raw &&
    raw[MODULE_SETTING_AUTHORIZATION_STATUS_FILTERS] !== undefined
  ) {
    result[MODULE_SETTING_AUTHORIZATION_STATUS_FILTERS] = normalizeStatusFilterList(
      raw[MODULE_SETTING_AUTHORIZATION_STATUS_FILTERS],
    );
  }
  return result;
}

export function normalizeConfig(rawConfig: unknown): TaskConfig {
  const defaults = defaultConfig();
  const cfg = normalizeCommonConfig(rawConfig, defaults);
  if (cfg.account) {
    if (!cfg.account.source) cfg.account.source = POOL.OUTLOOK;
    if (!cfg.account.accountSelectionMode) cfg.account.accountSelectionMode = 'auto';
    if (!cfg.account.statusFilters || cfg.account.statusFilters.length === 0) {
      cfg.account.statusFilters = [ACCOUNT_STATUS.NORMAL];
    }
    if (
      cfg.account.emailCodeTimeoutSeconds === undefined ||
      cfg.account.emailCodeTimeoutSeconds <= 0
    ) {
      cfg.account.emailCodeTimeoutSeconds = DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
    }
  }
  const wf = String(cfg.runtime?.workflow ?? '').trim();
  if (wf === WORKFLOW_REGISTRATION_AUTHORIZATION || wf === WORKFLOW_REGISTRATION_NEW) {
    const ap = (cfg.authPlatform ?? {}) as Record<string, unknown>;
    cfg.authPlatform = {
      ...ap,
      platform: PLATFORM_CODEX2API,
      url: String(ap.url ?? '').trim().replace(/\/+$/, ''),
      adminKey: String(ap.adminKey ?? '').trim(),
    };
  }
  if (wf === WORKFLOW_REGISTRATION_AUTHORIZATION) {
    cfg.module = normalizeModule(cfg.module);
  } else if (wf === WORKFLOW_REGISTRATION_NEW) {
    cfg.module = normalizeRegistrationNewModule(cfg.module);
  }
  return cfg;
}

export function executionRangeFromConfig(config: Record<string, unknown> | undefined): string {
  const runtime = (config?.runtime ?? {}) as Record<string, unknown>;
  const range = String(runtime.executionRange ?? '').trim().toLowerCase();
  if (range === EXECUTION_RANGE_TOKEN) return EXECUTION_RANGE_TOKEN;
  if (range === EXECUTION_RANGE_AUTHORIZATION) return EXECUTION_RANGE_AUTHORIZATION;
  if (range === EXECUTION_RANGE_OWN_INVITE_CODE) return EXECUTION_RANGE_OWN_INVITE_CODE;
  return EXECUTION_RANGE_FULL;
}

export function platformAPIOrigin(rawURL: string): string {
  let parsed: URL;
  try {
    parsed = new URL(String(rawURL ?? '').trim());
  } catch {
    throw new Error('platform address is invalid');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.host) {
    throw new Error('platform address is invalid');
  }
  return parsed.origin;
}

export function validatePositiveIntString(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error('Mirasim 邀请人数限制必须是大于0的整数');
  }
  const val = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(val) || val <= 0) {
    throw new Error('Mirasim 邀请人数限制必须是大于0的整数');
  }
  return val;
}

function validateMirasimPlatform(config: Record<string, unknown>): void {
  const ap = (config.authPlatform ?? {}) as Record<string, unknown>;
  const platform = String(ap.platform ?? '').trim().toLowerCase();
  if (platform !== '' && platform !== PLATFORM_CODEX2API) {
    throw new Error('Mirasim 授权平台只支持 codex2api');
  }
}

function validatePlatformEndpoint(config: Record<string, unknown>): void {
  const ap = (config.authPlatform ?? {}) as Record<string, unknown>;
  const urlStr = String(ap.url ?? '').trim();
  const adminKey = String(ap.adminKey ?? '').trim();
  if (!urlStr) {
    throw new Error('Mirasim 平台地址为空');
  }
  try {
    platformAPIOrigin(urlStr);
  } catch (err) {
    throw new Error(`Mirasim 平台地址无效: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!adminKey) {
    throw new Error('Mirasim 平台管理员密钥为空');
  }
}

function validateRegistrationNewStatusFilters(values: Record<string, unknown>): void {
  const checks = [
    {
      key: MODULE_SETTING_REGISTRATION_STATUS_FILTERS,
      label: '注册状态',
      allowed: new Set([
        MIRASIM_REGISTRATION_PENDING,
        MIRASIM_REGISTRATION_REGISTERED,
        MIRASIM_REGISTRATION_FAILED,
      ]),
    },
    {
      key: MODULE_SETTING_AUTHORIZATION_STATUS_FILTERS,
      label: '授权状态',
      allowed: new Set([MIRASIM_AUTHORIZATION_UNAUTHORIZED, MIRASIM_AUTHORIZATION_AUTHORIZED]),
    },
  ];
  for (const check of checks) {
    if (!(check.key in values)) {
      continue;
    }
    const normalized = normalizeStatusFilterList(values[check.key]);
    if (!Array.isArray(normalized) || normalized.some((v) => typeof v !== 'string')) {
      throw new Error(`Mirasim ${check.label}筛选必须是字符串列表`);
    }
    for (const val of normalized as string[]) {
      if (!check.allowed.has(val)) {
        throw new Error(`Mirasim 不支持的${check.label}筛选: ${val}`);
      }
    }
  }
}

function usesGeneratedSelection(config: Record<string, unknown>): boolean {
  const acc = (config.account ?? {}) as Record<string, unknown>;
  return String(acc.accountSelectionMode ?? '').trim().toLowerCase() === 'generate';
}

export function validateConfig(rawConfig: unknown): void {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    return;
  }
  const config = rawConfig as Record<string, unknown>;
  const runtime = (config.runtime ?? {}) as Record<string, unknown>;
  const workflow = String(runtime.workflow ?? '').trim();
  const mod = config.module;
  const executionRange = executionRangeFromConfig(config);

  if (workflow === WORKFLOW_REGISTRATION_AUTHORIZATION) {
    if (!mod || typeof mod !== 'object' || Array.isArray(mod)) {
      throw new Error('Mirasim 模块配置缺失');
    }
    const modObj = mod as Record<string, unknown>;
    if (executionRange === EXECUTION_RANGE_AUTHORIZATION) {
      validateMirasimPlatform(config);
      validatePlatformEndpoint(config);
    }
    if (
      (executionRange === EXECUTION_RANGE_TOKEN || executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) &&
      usesGeneratedSelection(config)
    ) {
      throw new Error('Mirasim 该执行范围只能选择已有账号，不能自动生成账号');
    }
    if (
      (executionRange === EXECUTION_RANGE_FULL || executionRange === EXECUTION_RANGE_AUTHORIZATION) &&
      String(modObj[MODULE_SETTING_INVITE_ENABLED] ?? '').trim() === 'true'
    ) {
      validatePositiveIntString(String(modObj[MODULE_SETTING_INVITE_LIMIT] ?? ''));
    }
  } else if (workflow === WORKFLOW_REGISTRATION_NEW) {
    if (!mod || typeof mod !== 'object' || Array.isArray(mod)) {
      throw new Error('Mirasim 注册授权(协议)模块配置缺失');
    }
    const modObj = mod as Record<string, unknown>;
    validateMirasimPlatform(config);
    if (
      (executionRange === EXECUTION_RANGE_FULL || executionRange === EXECUTION_RANGE_AUTHORIZATION) &&
      String(modObj[MODULE_SETTING_INVITE_ENABLED] ?? '').trim() === 'true'
    ) {
      validatePositiveIntString(String(modObj[MODULE_SETTING_INVITE_LIMIT] ?? ''));
    }
    if (
      (executionRange === EXECUTION_RANGE_TOKEN || executionRange === EXECUTION_RANGE_OWN_INVITE_CODE) &&
      usesGeneratedSelection(config)
    ) {
      throw new Error('Mirasim 该执行范围只能选择已有账号，不能自动生成账号');
    }
    if (executionRange === EXECUTION_RANGE_AUTHORIZATION) {
      validatePlatformEndpoint(config);
    }
    validateRegistrationNewStatusFilters(modObj);
  }
}

export function settingConfigValues(
  config: unknown,
  key: string,
): { values: string[]; handled: boolean } {
  const trimmed = String(key ?? '').trim();
  if (!trimmed.startsWith('module.')) {
    return { values: [], handled: false };
  }
  const subKey = trimmed.slice('module.'.length);
  const mod =
    config && typeof config === 'object' && !Array.isArray(config)
      ? ((config as { module?: Record<string, unknown> }).module ?? {})
      : {};
  const raw = mod[subKey];
  if (raw === undefined || raw === null) {
    return { values: [], handled: true };
  }
  if (Array.isArray(raw)) {
    return { values: raw.map((item) => String(item ?? '').trim()).filter(Boolean), handled: true };
  }
  return { values: [String(raw).trim()], handled: true };
}

export function runtimeRequirements(
  moduleId: string,
  rawConfig: unknown,
): { requirements: RuntimeRequirements; handled: boolean } {
  if (moduleId && moduleId !== MODULE_MIRASIM) {
    return { requirements: {}, handled: false };
  }
  const config =
    rawConfig && typeof rawConfig === 'object' && !Array.isArray(rawConfig)
      ? (rawConfig as Record<string, unknown>)
      : {};
  const workflow = String(((config.runtime ?? {}) as Record<string, unknown>).workflow ?? '').trim();
  const executionRange = executionRangeFromConfig(config);
  if (workflow === WORKFLOW_REGISTRATION_AUTHORIZATION) {
    const req = registrationAuthorizationRuntimeRequirements();
    if (executionRange !== EXECUTION_RANGE_AUTHORIZATION) {
      req.platformAccount = false;
    }
    return { requirements: req, handled: true };
  }
  if (workflow === WORKFLOW_REGISTRATION_NEW) {
    const req = registrationNewRuntimeRequirements();
    if (executionRange === EXECUTION_RANGE_AUTHORIZATION) {
      req.platformAccount = true;
    }
    return { requirements: req, handled: true };
  }
  return { requirements: {}, handled: false };
}
