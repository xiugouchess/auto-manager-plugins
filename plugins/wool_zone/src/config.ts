import type {
  AccountFieldDefinition,
  ModuleDefinition,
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
  type TaskConfig,
} from '@am/compat';
import {
  ACCOUNT_FIELD_API_KEY,
  ACCOUNT_FIELD_JWT,
  ACCOUNT_FIELD_KEY_ID,
  ACCOUNT_FIELD_KEY_IDEMPOTENCY_KEY,
  ACCOUNT_FIELD_PASSWORD,
  ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_REGISTRATION_REQUESTED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_SSO_UID,
  ACCOUNT_FIELD_USERNAME,
  INTERN_REGISTRATION_FAILED,
  INTERN_REGISTRATION_PENDING,
  INTERN_REGISTRATION_PENDING_ACTIVATION,
  INTERN_REGISTRATION_PENDING_LOGIN,
  INTERN_REGISTRATION_REGISTERED,
  MODULE_SETTING_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_STATUS_FILTER_MODE,
  MODULE_WOOL_ZONE,
  TASK_TYPE_WOOL_ZONE,
  WORKFLOW_INTERN_REGISTRATION,
} from './contract.ts';

export const ACCOUNT_FILTER_MODE_INCLUDE = 'include';
export const ACCOUNT_FILTER_MODE_EXCLUDE = 'exclude';
export const DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS = 90;

export function internAccountPools(): string[] {
  return [
    POOL.OUTLOOK,
    POOL.OUTLOOK_ALIAS,
    POOL.QQ,
    POOL.QQ_ALIAS,
    POOL.GOOGLE,
    POOL.CLOUDFLARE,
    POOL.ICLOUD,
  ];
}

export function accountPluginFieldDefinitions(): AccountFieldDefinition[] {
  const secret = { type: 'password' };
  const pools = internAccountPools();
  return [
    accountField({
      pluginId: TASK_TYPE_WOOL_ZONE,
      group: 'Intern',
      key: ACCOUNT_FIELD_REGISTRATION_STATUS,
      label: '注册状态',
      qualifiedLabel: 'Intern注册状态',
      pools,
      defaultValue: INTERN_REGISTRATION_PENDING,
      defaultVisible: true,
      valueLabels: {
        [INTERN_REGISTRATION_PENDING]: '未注册',
        [INTERN_REGISTRATION_PENDING_ACTIVATION]: '待激活',
        [INTERN_REGISTRATION_PENDING_LOGIN]: '待登录',
        [INTERN_REGISTRATION_REGISTERED]: '已注册',
        [INTERN_REGISTRATION_FAILED]: '注册失败',
      },
      valueOrder: [
        INTERN_REGISTRATION_PENDING,
        INTERN_REGISTRATION_PENDING_ACTIVATION,
        INTERN_REGISTRATION_PENDING_LOGIN,
        INTERN_REGISTRATION_REGISTERED,
        INTERN_REGISTRATION_FAILED,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [INTERN_REGISTRATION_PENDING]: 'muted',
          [INTERN_REGISTRATION_PENDING_ACTIVATION]: 'info',
          [INTERN_REGISTRATION_PENDING_LOGIN]: 'warning',
          [INTERN_REGISTRATION_REGISTERED]: 'success',
          [INTERN_REGISTRATION_FAILED]: 'danger',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_WOOL_ZONE,
      group: 'Intern',
      key: ACCOUNT_FIELD_API_KEY,
      label: 'API Key',
      qualifiedLabel: 'Intern API Key',
      pools,
      defaultVisible: false,
      display: secret,
    }),
    accountField({
      pluginId: TASK_TYPE_WOOL_ZONE,
      group: 'Intern',
      key: ACCOUNT_FIELD_USERNAME,
      label: '用户名',
      qualifiedLabel: 'Intern用户名',
      pools,
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_WOOL_ZONE,
      group: 'Intern',
      key: ACCOUNT_FIELD_PASSWORD,
      label: '密码',
      qualifiedLabel: 'Intern密码',
      pools,
      defaultVisible: false,
      display: secret,
    }),
    accountField({
      pluginId: TASK_TYPE_WOOL_ZONE,
      group: 'Intern',
      key: ACCOUNT_FIELD_SSO_UID,
      label: 'SSO UID',
      qualifiedLabel: 'Intern SSO UID',
      pools,
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_WOOL_ZONE,
      group: 'Intern',
      key: ACCOUNT_FIELD_JWT,
      label: 'JWT',
      qualifiedLabel: 'Intern JWT',
      pools,
      defaultVisible: false,
      display: secret,
    }),
    accountField({
      pluginId: TASK_TYPE_WOOL_ZONE,
      group: 'Intern',
      key: ACCOUNT_FIELD_KEY_ID,
      label: 'Key ID',
      qualifiedLabel: 'Intern Key ID',
      pools,
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_WOOL_ZONE,
      group: 'Intern',
      key: ACCOUNT_FIELD_KEY_IDEMPOTENCY_KEY,
      label: 'Key 幂等键',
      qualifiedLabel: 'Intern Key 幂等键',
      pools,
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_WOOL_ZONE,
      group: 'Intern',
      key: ACCOUNT_FIELD_REGISTRATION_REQUESTED_AT_UNIX_MILLI,
      label: '注册提交时间',
      qualifiedLabel: 'Intern注册提交时间',
      pools,
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_WOOL_ZONE,
      group: 'Intern',
      key: ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI,
      label: '注册时间',
      qualifiedLabel: 'Intern注册时间',
      pools,
      defaultVisible: false,
    }),
  ];
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_WOOL_ZONE,
    label: '羊毛专区',
    accountPluginId: TASK_TYPE_WOOL_ZONE,
    accountPluginPools: internAccountPools(),
    persistenceNamespace: TASK_TYPE_WOOL_ZONE,
    runtimePolicy: {
      supportsConcurrency: true,
      sharedScopes: {
        accountLease: SHARED_SCOPE.TASK_TYPE,
        proxyAllocation: SHARED_SCOPE.TASK_TYPE,
      },
    },
    observations: [
      observation('remote_api', ['openxlab_sso', 'intern_discovery', 'mailbox', 'proxy_binding']),
      observation('browser_page', ['openxlab_login']),
      observation('browser_state', ['control_node', 'aliyun_captcha']),
      observation('database_state', ['account_plugin_data']),
      observation('internal_calculation', ['intern_runtime']),
    ],
  };
}

export function taskTypes(): TaskTypeDefinition[] {
  return [taskTypeDefinition()];
}

export function modules(): ModuleDefinition[] {
  const tt = taskTypeDefinition();
  return [
    {
      id: MODULE_WOOL_ZONE,
      name: '羊毛专区',
      type: tt.id,
      typeDefinition: tt,
      defaultWorkflow: WORKFLOW_INTERN_REGISTRATION,
      workflows: [
        {
          id: WORKFLOW_INTERN_REGISTRATION,
          name: 'intern注册',
          label: 'intern注册',
          runtimeRequirements: {
            accountPool: true,
            browser: true,
            mail: true,
            proxy: true,
          },
          settingsSchema: registrationSettingsSchema(),
        },
      ],
    },
  ];
}

function registrationSettingsSchema() {
  return [
    settingsSection({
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
            { value: POOL.OUTLOOK, label: 'Outlook' },
            { value: POOL.OUTLOOK_ALIAS, label: 'Outlook 别名' },
            { value: POOL.QQ, label: 'QQ' },
            { value: POOL.QQ_ALIAS, label: 'QQ 别名' },
            { value: POOL.GOOGLE, label: 'Google' },
            { value: POOL.CLOUDFLARE, label: 'Cloudflare' },
            { value: POOL.ICLOUD, label: 'iCloud' },
            { value: 'manual', label: '手动填写' },
          ],
        }),
      ],
    }),
    settingsSection({
      id: 'intern_status_filter',
      label: 'Intern 状态筛选',
      layout: 'grouped-inline',
      visibility: {
        all: [
          { key: 'account.source', op: VISIBILITY_OP.NOT_IN, values: ['manual'] },
          { key: 'account.accountSelectionMode', op: VISIBILITY_OP.NOT_IN, values: ['generate'] },
        ],
      },
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_STATUS_FILTER_MODE}`,
          label: '筛选作用',
          flowLabel: '筛选作用',
          controlType: SETTING_CONTROL.SELECT,
          capability: 'account_pool',
          options: [
            { value: ACCOUNT_FILTER_MODE_INCLUDE, label: '正向' },
            { value: ACCOUNT_FILTER_MODE_EXCLUDE, label: '反向' },
          ],
          meta: { row: 1 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_REGISTRATION_STATUS_FILTERS}`,
          label: '注册状态',
          flowLabel: 'Intern注册状态',
          controlType: SETTING_CONTROL.MULTI_SELECT,
          optionsSource: OPTIONS_SOURCE.ACCOUNT_PLUGIN_FIELD,
          capability: 'account_pool',
          meta: {
            row: 1,
            pluginFieldKey: ACCOUNT_FIELD_REGISTRATION_STATUS,
            displayCountLabel: '状态',
            placeholder: '添加状态',
          },
        }),
      ],
    }),
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
      items: [],
    }),
  ];
}

export function defaultRegistrationStatusFilters(): string[] {
  return [
    INTERN_REGISTRATION_PENDING,
    INTERN_REGISTRATION_PENDING_ACTIVATION,
    INTERN_REGISTRATION_PENDING_LOGIN,
  ];
}

export function defaultModule(): Record<string, unknown> {
  return {
    [MODULE_SETTING_STATUS_FILTER_MODE]: ACCOUNT_FILTER_MODE_INCLUDE,
    [MODULE_SETTING_REGISTRATION_STATUS_FILTERS]: defaultRegistrationStatusFilters(),
  };
}

export function defaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_INTERN_REGISTRATION,
      executionRange: 'full',
    },
    module: defaultModule(),
    account: {
      source: POOL.OUTLOOK,
      accountSelectionMode: 'auto',
      statusFilters: [ACCOUNT_STATUS.NORMAL],
      emailCodeTimeoutSeconds: DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
  };
}

function normalizeStatusFilterMode(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  return value.trim().toLowerCase();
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

export function normalizeModule(input: unknown): Record<string, unknown> {
  const result = defaultModule();
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return result;
  }
  const raw = input as Record<string, unknown>;
  if (MODULE_SETTING_STATUS_FILTER_MODE in raw && raw[MODULE_SETTING_STATUS_FILTER_MODE] !== undefined) {
    result[MODULE_SETTING_STATUS_FILTER_MODE] = normalizeStatusFilterMode(
      raw[MODULE_SETTING_STATUS_FILTER_MODE],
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
  return result;
}

export function normalizeConfig(rawConfig: unknown): TaskConfig {
  const defaults = defaultConfig();
  const normalized = normalizeCommonConfig(rawConfig, defaults);
  normalized.module = normalizeModule(normalized.module);
  if (normalized.account) {
    if (!normalized.account.source) {
      normalized.account.source = POOL.OUTLOOK;
    }
    if (!normalized.account.accountSelectionMode) {
      normalized.account.accountSelectionMode = 'auto';
    }
    if (!normalized.account.statusFilters || normalized.account.statusFilters.length === 0) {
      normalized.account.statusFilters = [ACCOUNT_STATUS.NORMAL];
    }
    if (
      normalized.account.emailCodeTimeoutSeconds === undefined ||
      normalized.account.emailCodeTimeoutSeconds <= 0
    ) {
      normalized.account.emailCodeTimeoutSeconds = DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
    }
  }
  return normalized;
}

export function validateStatusFilterConfig(values: Record<string, unknown>): void {
  if (MODULE_SETTING_STATUS_FILTER_MODE in values) {
    const modeValue = values[MODULE_SETTING_STATUS_FILTER_MODE];
    if (typeof modeValue !== 'string') {
      throw new Error('Intern status filter mode must be a string');
    }
    if (modeValue !== ACCOUNT_FILTER_MODE_INCLUDE && modeValue !== ACCOUNT_FILTER_MODE_EXCLUDE) {
      throw new Error(`unsupported Intern status filter mode: ${modeValue.trim()}`);
    }
  }
  if (MODULE_SETTING_REGISTRATION_STATUS_FILTERS in values) {
    const filterValue = values[MODULE_SETTING_REGISTRATION_STATUS_FILTERS];
    if (!Array.isArray(filterValue) || filterValue.some((item) => typeof item !== 'string')) {
      throw new Error('Intern registration status filters must be a string list');
    }
    for (const value of filterValue as string[]) {
      if (
        value !== INTERN_REGISTRATION_PENDING &&
        value !== INTERN_REGISTRATION_PENDING_ACTIVATION &&
        value !== INTERN_REGISTRATION_PENDING_LOGIN &&
        value !== INTERN_REGISTRATION_REGISTERED &&
        value !== INTERN_REGISTRATION_FAILED
      ) {
        throw new Error(`unsupported Intern registration status filter: ${value}`);
      }
    }
  }
}

export function validateConfig(config: unknown): void {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('羊毛专区模块配置缺失');
  }
  const mod = (config as { module?: unknown }).module;
  if (!mod || typeof mod !== 'object' || Array.isArray(mod)) {
    throw new Error('羊毛专区模块配置缺失');
  }
  validateStatusFilterConfig(mod as Record<string, unknown>);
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
  if (Array.isArray(raw)) {
    return {
      values: raw.map((item) => String(item ?? '').trim()).filter(Boolean),
      handled: true,
    };
  }
  if (typeof raw === 'string') {
    const val = raw.trim();
    return { values: val ? [val] : [], handled: true };
  }
  return { values: [], handled: true };
}
