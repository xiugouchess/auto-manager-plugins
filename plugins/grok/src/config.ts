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
  type TaskSettingSection,
} from '@am/compat';
import {
  ACCOUNT_FIELD_PASSWORD,
  ACCOUNT_FIELD_REGISTRATION_COUNTRY,
  ACCOUNT_FIELD_REGISTRATION_IP,
  ACCOUNT_FIELD_REGISTRATION_IP_SOURCE,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_REGISTRATION_TIME,
  ACCOUNT_FIELD_SSO,
  ACCOUNT_REGISTRATION_FAILED,
  ACCOUNT_REGISTRATION_NO_MAIL,
  ACCOUNT_REGISTRATION_PENDING,
  ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
  ACCOUNT_REGISTRATION_REGISTERED,
  MODULE_GROK,
  MODULE_SETTING_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_STATUS_FILTER_MODE,
  MODULE_SETTING_TURNSTILE_CLICK_METHOD,
  MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS,
  MODULE_SETTING_VERIFICATION_TIMEOUT_SECONDS,
  PLATFORM_CODEX2API,
  PLATFORM_SUB2API,
  MODULE_SETTING_AUTH_PLATFORM,
  MODULE_SETTING_AUTH_PLATFORM_URL,
  MODULE_SETTING_AUTH_PLATFORM_ADMIN_KEY,
  TASK_TYPE_GROK,
  WORKFLOW_GROK_REGISTRATION,
  WORKFLOW_GROK_REGISTRATION_BROWSER,
  WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC,
} from './contract.ts';

export const DEFAULT_VERIFICATION_TIMEOUT = 180;
export const DEFAULT_TURNSTILE_TIMEOUT = 60;
export const DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS = 120;

export function grokAccountPools(): string[] {
  return [
    POOL.OUTLOOK,
    POOL.OUTLOOK_ALIAS,
    POOL.QQ,
    POOL.QQ_ALIAS,
    POOL.CLOUDFLARE,
    POOL.ICLOUD,
    POOL.UMGC,
  ];
}

export function proxySourceValueLabels(): Record<string, string> {
  return {
    none: '不使用',
    manual: '手动',
    resin: 'Resin',
    nex: 'Nex',
  };
}

export function proxySourceValueOrder(): string[] {
  return ['none', 'manual', 'resin', 'nex'];
}

export function accountPluginFieldDefinitions(): AccountFieldDefinition[] {
  const pools = grokAccountPools();
  return [
    accountField({
      pluginId: TASK_TYPE_GROK,
      key: ACCOUNT_FIELD_REGISTRATION_STATUS,
      label: '注册状态',
      pools,
      defaultValue: ACCOUNT_REGISTRATION_PENDING,
      defaultVisible: true,
      valueLabels: {
        [ACCOUNT_REGISTRATION_PENDING]: '未注册',
        [ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION]: '待授权',
        [ACCOUNT_REGISTRATION_REGISTERED]: '已注册',
        [ACCOUNT_REGISTRATION_FAILED]: '失败',
        [ACCOUNT_REGISTRATION_NO_MAIL]: '无法收件',
      },
      valueOrder: [
        ACCOUNT_REGISTRATION_PENDING,
        ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
        ACCOUNT_REGISTRATION_REGISTERED,
        ACCOUNT_REGISTRATION_NO_MAIL,
        ACCOUNT_REGISTRATION_FAILED,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [ACCOUNT_REGISTRATION_PENDING]: 'muted',
          [ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION]: 'warning',
          [ACCOUNT_REGISTRATION_REGISTERED]: 'success',
          [ACCOUNT_REGISTRATION_NO_MAIL]: 'warning',
          [ACCOUNT_REGISTRATION_FAILED]: 'danger',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_GROK,
      key: ACCOUNT_FIELD_REGISTRATION_IP,
      label: '注册IP',
      pools,
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_GROK,
      key: ACCOUNT_FIELD_REGISTRATION_COUNTRY,
      label: '注册国家',
      pools,
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_GROK,
      key: ACCOUNT_FIELD_REGISTRATION_IP_SOURCE,
      label: '注册IP来源',
      pools,
      defaultVisible: false,
      valueLabels: proxySourceValueLabels(),
      valueOrder: proxySourceValueOrder(),
    }),
    accountField({
      pluginId: TASK_TYPE_GROK,
      key: ACCOUNT_FIELD_REGISTRATION_TIME,
      label: '注册时间',
      pools,
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_GROK,
      key: ACCOUNT_FIELD_SSO,
      label: 'SSO',
      pools,
      defaultVisible: false,
      display: { type: 'password' },
    }),
    accountField({
      pluginId: TASK_TYPE_GROK,
      key: ACCOUNT_FIELD_PASSWORD,
      label: 'Grok密码',
      pools,
      defaultVisible: false,
      display: { type: 'password' },
    }),
  ];
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_GROK,
    label: 'Grok / xAI',
    accountPluginId: TASK_TYPE_GROK,
    accountPluginPools: grokAccountPools(),
    persistenceNamespace: TASK_TYPE_GROK,
    runtimePolicy: {
      supportsConcurrency: true,
      sharedScopes: {
        accountLease: SHARED_SCOPE.TASK_TYPE,
        proxyAllocation: SHARED_SCOPE.TASK_TYPE,
      },
    },
    observations: [
      observation('http_response', ['xai_signup', 'browser_page', 'protocol_response']),
      observation('remote_api', ['mailbox']),
      observation('database_state', ['account_status', 'web_session']),
      observation('internal_calculation', ['browser_context', 'turnstile_diagnostic']),
    ],
  };
}

export function taskTypes(): TaskTypeDefinition[] {
  return [taskTypeDefinition()];
}

export function grokRegistrationRuntimeRequirements(): RuntimeRequirements {
  return {
    accountPool: true,
    mail: true,
    proxy: true,
    protocol: true,
    browser: true,
  };
}

export function grokBrowserRegistrationRuntimeRequirements(): RuntimeRequirements {
  return {
    accountPool: true,
    mail: true,
    proxy: true,
    browser: true,
  };
}

export function turnstileDiagnosticRuntimeRequirements(): RuntimeRequirements {
  return {
    proxy: true,
    protocol: true,
    browser: true,
  };
}

export function modules(): ModuleDefinition[] {
  const tt = taskTypeDefinition();
  return [
    {
      id: MODULE_GROK,
      name: 'Grok / xAI',
      type: tt.id,
      typeDefinition: tt,
      defaultWorkflow: WORKFLOW_GROK_REGISTRATION,
      workflows: [
        {
          id: WORKFLOW_GROK_REGISTRATION,
          label: '注册',
          runtimeRequirements: grokRegistrationRuntimeRequirements(),
          settingsSchema: registrationSettingsSchema(),
        },
        {
          id: WORKFLOW_GROK_REGISTRATION_BROWSER,
          label: '注册(浏览器)',
          runtimeRequirements: grokBrowserRegistrationRuntimeRequirements(),
          settingsSchema: browserRegistrationSettingsSchema(),
        },
        {
          id: WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC,
          label: 'Turnstile协议Token诊断',
          runtimeRequirements: turnstileDiagnosticRuntimeRequirements(),
          settingsSchema: turnstileDiagnosticSettingsSchema(),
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

function grokStatusFilterSettingsSection(): TaskSettingSection {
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
      settingsField({
        key: `module.${MODULE_SETTING_STATUS_FILTER_MODE}`,
        label: '筛选作用',
        flowLabel: '筛选作用',
        controlType: SETTING_CONTROL.SELECT,
        capability: 'account_pool',
        options: [
          { value: 'include', label: '正向' },
          { value: 'exclude', label: '反向' },
        ],
        meta: { row: 1 },
      }),
      settingsField({
        key: `module.${MODULE_SETTING_REGISTRATION_STATUS_FILTERS}`,
        label: '注册状态',
        flowLabel: '注册状态',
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
  });
}

function registrationSettingsSchema(): TaskSettingSection[] {
  const accountOptions: SettingOption[] = [
    { value: POOL.OUTLOOK, label: 'Outlook' },
    { value: POOL.OUTLOOK_ALIAS, label: 'Outlook 别名' },
    { value: POOL.QQ, label: 'QQ' },
    { value: POOL.QQ_ALIAS, label: 'QQ 别名' },
    { value: POOL.CLOUDFLARE, label: 'Cloudflare' },
    { value: POOL.ICLOUD, label: 'iCloud' },
    { value: 'manual', label: '手动填写' },
  ];
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'inline',
      items: [
        settingItem('account.source', '账号来源', SETTING_CONTROL.SELECT, 'account_pool', '', {
          options: accountOptions,
        }),
      ],
    }),
    grokStatusFilterSettingsSection(),
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
      items: [],
    }),
    settingsSection({
      id: 'authorization_platform',
      label: '授权平台',
      layout: 'grouped-inline',
      items: [
        settingItem(`module.${MODULE_SETTING_AUTH_PLATFORM}`, '平台类型', SETTING_CONTROL.SELECT, '', 'medium', {
          options: [{ value: PLATFORM_CODEX2API, label: 'Codex2API' }, { value: PLATFORM_SUB2API, label: 'Sub2API' }],
        }),
        settingItem(`module.${MODULE_SETTING_AUTH_PLATFORM_URL}`, '平台地址', SETTING_CONTROL.INPUT, '', 'wide'),
        settingItem(`module.${MODULE_SETTING_AUTH_PLATFORM_ADMIN_KEY}`, '管理员密钥', SETTING_CONTROL.SECRET, '', 'medium'),
      ],
    }),
    settingsSection({
      id: 'verification',
      label: '浏览器注册提交',
      description: '借用浏览器完成注册表单，取得 SSO 后交回协议会话，再由授权平台创建 Grok OAuth 账号。',
      layout: 'inline',
      items: [
        settingItem(
          `module.${MODULE_SETTING_VERIFICATION_TIMEOUT_SECONDS}`,
          '验证等待（秒）',
          SETTING_CONTROL.NUMBER,
          '',
          '',
        ),
      ],
    }),
  ];
}

function browserRegistrationSettingsSchema(): TaskSettingSection[] {
  return registrationSettingsSchema().map((section) =>
    section.id === 'verification'
      ? {
          ...section,
          label: '浏览器注册',
          description:
            '开页、邮箱、验证码、Turnstile 与注册资料提交全部由 AutoManager 浏览器完成；取得 SSO 后由授权平台创建 Grok OAuth 账号。',
        }
      : section,
  );
}

function turnstileDiagnosticSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
      items: [],
    }),
    settingsSection({
      id: 'turnstile_diagnostic',
      label: 'Turnstile协议Token诊断',
      layout: 'inline',
      items: [
        settingItem(
          `module.${MODULE_SETTING_TURNSTILE_CLICK_METHOD}`,
          '点击方式',
          SETTING_CONTROL.SELECT,
          '',
          'medium',
          {
            options: [
              { value: 'dom', label: 'DOM' },
              { value: 'native', label: '原生输入' },
              { value: 'human', label: '轨迹输入' },
              { value: 'vnc', label: 'VNC输入' },
            ],
          },
        ),
        settingItem(
          `module.${MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS}`,
          '超时秒数',
          SETTING_CONTROL.NUMBER,
          '',
          'small',
          { validation: { min: 20, max: 300 } },
        ),
      ],
    }),
  ];
}

export function defaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_GROK_REGISTRATION,
      executionRange: 'full',
    },
    module: {
      [MODULE_SETTING_AUTH_PLATFORM]: PLATFORM_CODEX2API,
      [MODULE_SETTING_AUTH_PLATFORM_URL]: '',
      [MODULE_SETTING_AUTH_PLATFORM_ADMIN_KEY]: '',
      [MODULE_SETTING_VERIFICATION_TIMEOUT_SECONDS]: DEFAULT_VERIFICATION_TIMEOUT,
      [MODULE_SETTING_STATUS_FILTER_MODE]: 'include',
      [MODULE_SETTING_REGISTRATION_STATUS_FILTERS]: [
        ACCOUNT_REGISTRATION_PENDING,
        ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
      ],
    },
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

function moduleInt(values: Record<string, unknown> | undefined, key: string): number {
  const raw = values?.[key];
  if (raw === undefined || raw === null) return 0;
  const parsed = Number.parseInt(String(raw).trim(), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeStatusFilterMode(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value.trim().toLowerCase();
}

function normalizeStatusFilterList(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return value;
    result.push(item.trim().toLowerCase());
  }
  return result;
}

function normalizeModule(input: unknown): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return result;
  }
  const raw = input as Record<string, unknown>;
  const rawTimeout = raw[MODULE_SETTING_VERIFICATION_TIMEOUT_SECONDS];
  let verificationTimeout: unknown = rawTimeout;
  if (rawTimeout === undefined || rawTimeout === null || (typeof rawTimeout === 'string' && rawTimeout.trim() === '')) {
    verificationTimeout = DEFAULT_VERIFICATION_TIMEOUT;
  } else if (typeof rawTimeout === 'number' && Number.isInteger(rawTimeout) && rawTimeout > 0) {
    verificationTimeout = rawTimeout;
  } else if (typeof rawTimeout === 'string' && /^\d+$/.test(rawTimeout.trim())) {
    const parsed = Number.parseInt(rawTimeout.trim(), 10);
    if (parsed > 0) {
      verificationTimeout = parsed;
    }
  }
  result[MODULE_SETTING_VERIFICATION_TIMEOUT_SECONDS] = verificationTimeout;
  const authPlatform = String(raw[MODULE_SETTING_AUTH_PLATFORM] ?? PLATFORM_CODEX2API).trim().toLowerCase();
  result[MODULE_SETTING_AUTH_PLATFORM] = authPlatform || PLATFORM_CODEX2API;
  result[MODULE_SETTING_AUTH_PLATFORM_URL] = String(raw[MODULE_SETTING_AUTH_PLATFORM_URL] ?? '').trim();
  result[MODULE_SETTING_AUTH_PLATFORM_ADMIN_KEY] = String(raw[MODULE_SETTING_AUTH_PLATFORM_ADMIN_KEY] ?? '').trim();
  if (MODULE_SETTING_STATUS_FILTER_MODE in raw) {
    result[MODULE_SETTING_STATUS_FILTER_MODE] = normalizeStatusFilterMode(
      raw[MODULE_SETTING_STATUS_FILTER_MODE],
    );
  }
  if (MODULE_SETTING_REGISTRATION_STATUS_FILTERS in raw) {
    result[MODULE_SETTING_REGISTRATION_STATUS_FILTERS] = normalizeStatusFilterList(
      raw[MODULE_SETTING_REGISTRATION_STATUS_FILTERS],
    );
  }
  return result;
}

function normalizeTurnstileDiagnosticModule(input: unknown): Record<string, unknown> {
  const raw =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  let method = String(raw[MODULE_SETTING_TURNSTILE_CLICK_METHOD] ?? '').trim().toLowerCase();
  if (!['dom', 'native', 'human', 'vnc'].includes(method)) {
    method = 'native';
  }
  let timeout = moduleInt(raw, MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS);
  if (timeout < 20 || timeout > 300) {
    timeout = DEFAULT_TURNSTILE_TIMEOUT;
  }
  return {
    [MODULE_SETTING_TURNSTILE_CLICK_METHOD]: method,
    [MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS]: timeout,
  };
}

export function normalizeConfig(rawConfig: unknown): TaskConfig {
  const rawObj =
    rawConfig && typeof rawConfig === 'object' && !Array.isArray(rawConfig)
      ? (rawConfig as Record<string, unknown>)
      : {};
  const cfg = normalizeCommonConfig(rawConfig, {
    runtime: { workflow: WORKFLOW_GROK_REGISTRATION, executionRange: 'full' },
  });
  if (!rawObj.account) {
    delete cfg.account;
  } else if (cfg.account) {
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
  if (!rawObj.proxy) {
    delete cfg.proxy;
  }
  if (String(cfg.runtime?.workflow ?? '').trim() === WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC) {
    cfg.module = normalizeTurnstileDiagnosticModule(rawObj.module ?? cfg.module);
  } else {
    cfg.module = normalizeModule(rawObj.module ?? cfg.module);
  }
  return cfg;
}

function validateGrokStatusFilterConfig(values: Record<string, unknown>): void {
  if (MODULE_SETTING_STATUS_FILTER_MODE in values) {
    const modeValue = values[MODULE_SETTING_STATUS_FILTER_MODE];
    if (typeof modeValue !== 'string') {
      throw new Error('Grok status filter mode must be a string');
    }
    if (modeValue !== 'include' && modeValue !== 'exclude') {
      throw new Error(`unsupported Grok status filter mode: ${modeValue.trim()}`);
    }
  }
  if (MODULE_SETTING_REGISTRATION_STATUS_FILTERS in values) {
    const filterValue = values[MODULE_SETTING_REGISTRATION_STATUS_FILTERS];
    if (!Array.isArray(filterValue) || filterValue.some((item) => typeof item !== 'string')) {
      throw new Error('Grok registration status filters must be a string list');
    }
    for (const value of filterValue as string[]) {
      if (
        value !== ACCOUNT_REGISTRATION_PENDING &&
        value !== ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION &&
        value !== ACCOUNT_REGISTRATION_REGISTERED &&
        value !== ACCOUNT_REGISTRATION_FAILED &&
        value !== ACCOUNT_REGISTRATION_NO_MAIL
      ) {
        throw new Error(`unsupported Grok registration status filter: ${value}`);
      }
    }
  }
}

function validateGrokVerificationTimeoutConfig(mod: Record<string, unknown>): void {
  const raw = mod[MODULE_SETTING_VERIFICATION_TIMEOUT_SECONDS];
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 600) {
    throw new Error('Grok 验证等待秒数必须是 1 到 600 之间的整数');
  }
}

function validateGrokAuthPlatformConfig(ap: Record<string, unknown>): void {
  const platform = String(ap[MODULE_SETTING_AUTH_PLATFORM] ?? '').trim();
  if (!platform) return;
  if (platform !== PLATFORM_CODEX2API && platform !== PLATFORM_SUB2API) {
    throw new Error(`unsupported authorization platform: ${platform}`);
  }
}

function validateTurnstileDiagnosticModule(mod: Record<string, unknown>): void {
  const method = String(mod[MODULE_SETTING_TURNSTILE_CLICK_METHOD] ?? '').trim();
  if (!['dom', 'native', 'human', 'vnc'].includes(method)) {
    throw new Error(`Turnstile 点击方式无效: ${method}`);
  }
  const timeout = moduleInt(mod, MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS);
  if (timeout < 20 || timeout > 300) {
    throw new Error('Turnstile 超时秒数必须在20到300之间');
  }
}

export function validateConfig(rawConfig: unknown): void {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    throw new Error('Grok 模块配置缺失');
  }
  const cfg = rawConfig as Record<string, unknown>;
  const mod = cfg.module;
  if (!mod || typeof mod !== 'object' || Array.isArray(mod)) {
    throw new Error('Grok 模块配置缺失');
  }
  const workflow = String(((cfg.runtime ?? {}) as Record<string, unknown>).workflow ?? '').trim();
  if (workflow === WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC) {
    validateTurnstileDiagnosticModule(mod as Record<string, unknown>);
    return;
  }
  validateGrokStatusFilterConfig(mod as Record<string, unknown>);
  validateGrokVerificationTimeoutConfig(mod as Record<string, unknown>);
  validateGrokAuthPlatformConfig(mod as Record<string, unknown>);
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
