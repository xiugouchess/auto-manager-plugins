import type {
  AccountFieldDefinition,
  ModuleDefinition,
  RuntimeRequirements,
  TaskTypeDefinition,
} from '@am/sdk';
import {
  CAPABILITY,
  EXECUTION_RANGE_FULL,
  OBSERVATION_SOURCE,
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
  type TaskSettingSection,
} from '@am/compat';
import {
  ACCOUNT_FIELD_NEXBROWSER_ACTIVITY_CLAIMED,
  ACCOUNT_FIELD_NEXBROWSER_DEVICE_ID,
  ACCOUNT_FIELD_NEXBROWSER_DEVICE_NAME,
  ACCOUNT_FIELD_NEXBROWSER_LAST_EXTRACTED_AT,
  ACCOUNT_FIELD_NEXBROWSER_LAST_ORDER_ID,
  ACCOUNT_FIELD_NEXBROWSER_PASSWORD,
  ACCOUNT_FIELD_NEXBROWSER_QUOTA_TOTAL,
  ACCOUNT_FIELD_NEXBROWSER_QUOTA_USED,
  ACCOUNT_FIELD_NEXBROWSER_REGISTERED_AT,
  ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS,
  ACCOUNT_FIELD_NEXBROWSER_TEAM_ID,
  ACCOUNT_FIELD_NEXBROWSER_TOKEN,
  ACCOUNT_FIELD_NEXBROWSER_UID,
  ACCOUNT_FIELD_PROXYSCRAPE_NODE_FETCH_STATUS,
  ACCOUNT_FIELD_PROXYSCRAPE_PASSWORD,
  ACCOUNT_FIELD_PROXYSCRAPE_REGISTRATION_STATUS,
  DEFAULT_API_BASE_URL,
  DEFAULT_APP_VERSION,
  DEFAULT_COUNTRY_CODE,
  DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
  DEFAULT_NUM_PER_ACCOUNT,
  DEFAULT_ORDER_POLL_SECONDS,
  DEFAULT_ORDER_TIMEOUT_SECONDS,
  EXECUTION_RANGE_CLAIM_ONLY,
  EXECUTION_RANGE_EXTRACT_ONLY,
  EXECUTION_RANGE_REGISTER_AND_CLAIM,
  EXECUTION_RANGE_REGISTER_ONLY,
  MODULE_NODE_FETCH,
  MODULE_SETTING_API_BASE_URL,
  MODULE_SETTING_APP_VERSION,
  MODULE_SETTING_CAPTCHA_USE_REQUEST_PROXY,
  MODULE_SETTING_COUNTRY_CODE,
  MODULE_SETTING_NEXBROWSER_ACTIVITY_CLAIMED_FILTERS,
  MODULE_SETTING_NEXBROWSER_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_NUM_PER_ACCOUNT,
  MODULE_SETTING_ORDER_POLL_SECONDS,
  MODULE_SETTING_ORDER_TIMEOUT_SECONDS,
  MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_RESIN_PLATFORM_TOKEN,
  MODULE_SETTING_RESIN_PLATFORM_URL,
  MODULE_SETTING_STATUS_FILTER_MODE,
  NEXBROWSER_ACTIVITY_CLAIMED,
  NEXBROWSER_ACTIVITY_UNCLAIMED,
  NEXBROWSER_REGISTRATION_PENDING,
  NEXBROWSER_REGISTRATION_REGISTERED,
  NEXBROWSER_REGISTRATION_RISK,
  PROXYSCRAPE_NODE_FETCH_FETCHED,
  PROXYSCRAPE_NODE_FETCH_PENDING,
  PROXYSCRAPE_REGISTRATION_PENDING,
  PROXYSCRAPE_REGISTRATION_PENDING_VERIFICATION,
  PROXYSCRAPE_REGISTRATION_REGISTERED,
  TASK_TYPE_NODE_FETCH,
  WORKFLOW_PROXYSCRAPE_REGISTRATION,
  WORKFLOW_SHORT_IP,
} from './contract.ts';
import { nodeFetchWorkflowRegistrations } from './workflows.ts';

export const NODE_FETCH_ACCOUNT_POOLS = [
  POOL.OUTLOOK,
  POOL.OUTLOOK_ALIAS,
  POOL.QQ,
  POOL.QQ_ALIAS,
  POOL.GOOGLE,
  POOL.CLOUDFLARE,
  POOL.ICLOUD,
];

function accountSourceItem() {
  return settingsField({
    key: 'account.source',
    label: '账号来源',
    controlType: SETTING_CONTROL.SELECT,
    capability: CAPABILITY.ACCOUNT_POOL,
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
  });
}

export function proxyScrapeRegistrationSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'inline',
      items: [accountSourceItem()],
    }),
    settingsSection({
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
          capability: CAPABILITY.ACCOUNT_POOL,
          options: [
            { value: 'include', label: '正向' },
            { value: 'exclude', label: '反向' },
          ],
          meta: { row: 1 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS}`,
          label: 'ProxyScrape注册状态',
          flowLabel: 'ProxyScrape注册状态',
          controlType: SETTING_CONTROL.MULTI_SELECT,
          optionsSource: OPTIONS_SOURCE.ACCOUNT_PLUGIN_FIELD,
          capability: CAPABILITY.ACCOUNT_POOL,
          meta: {
            row: 1,
            pluginFieldKey: ACCOUNT_FIELD_PROXYSCRAPE_REGISTRATION_STATUS,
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
    }),
    settingsSection({
      id: 'resin',
      label: 'Resin 设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_RESIN_PLATFORM_URL}`,
          label: '平台地址',
          controlType: SETTING_CONTROL.INPUT,
          width: 'wide',
          placeholder: 'http://127.0.0.1:8080',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_RESIN_PLATFORM_TOKEN}`,
          label: '平台Token',
          controlType: SETTING_CONTROL.SECRET,
          width: 'wide',
        }),
      ],
    }),
  ];
}

export function shortIPSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'inline',
      items: [accountSourceItem()],
    }),
    settingsSection({
      id: 'nexbrowser_status_filter',
      label: 'NexBrowser 状态筛选',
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
          capability: CAPABILITY.ACCOUNT_POOL,
          options: [
            { value: 'include', label: '正向' },
            { value: 'exclude', label: '反向' },
          ],
          meta: { row: 1 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_NEXBROWSER_REGISTRATION_STATUS_FILTERS}`,
          label: '注册状态',
          flowLabel: 'NexBrowser注册状态',
          controlType: SETTING_CONTROL.MULTI_SELECT,
          optionsSource: OPTIONS_SOURCE.ACCOUNT_PLUGIN_FIELD,
          capability: CAPABILITY.ACCOUNT_POOL,
          meta: {
            row: 1,
            pluginFieldKey: ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS,
            displayCountLabel: '状态',
            placeholder: '添加状态',
          },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_NEXBROWSER_ACTIVITY_CLAIMED_FILTERS}`,
          label: '领取状态',
          flowLabel: 'NexBrowser领取状态',
          controlType: SETTING_CONTROL.MULTI_SELECT,
          optionsSource: OPTIONS_SOURCE.ACCOUNT_PLUGIN_FIELD,
          capability: CAPABILITY.ACCOUNT_POOL,
          meta: {
            row: 1,
            pluginFieldKey: ACCOUNT_FIELD_NEXBROWSER_ACTIVITY_CLAIMED,
            displayCountLabel: '状态',
            placeholder: '添加状态',
          },
        }),
      ],
    }),
    settingsSection({
      id: 'nexbrowser',
      label: 'NexBrowser',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_API_BASE_URL}`,
          label: 'API 地址',
          controlType: SETTING_CONTROL.INPUT,
          width: 'wide',
          placeholder: DEFAULT_API_BASE_URL,
        }),
        settingsField({
          key: `module.${MODULE_SETTING_APP_VERSION}`,
          label: 'AppVersion',
          controlType: SETTING_CONTROL.INPUT,
          width: 'small',
          placeholder: DEFAULT_APP_VERSION,
        }),
      ],
    }),
    settingsSection({
      id: 'extract',
      label: '提取设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_COUNTRY_CODE}`,
          label: '国家设置',
          controlType: SETTING_CONTROL.SELECT,
          optionsSource: OPTIONS_SOURCE.COUNTRY,
          placeholder: DEFAULT_COUNTRY_CODE,
          meta: { searchable: true, searchPlaceholder: '搜索国家' },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_NUM_PER_ACCOUNT}`,
          label: '每号数量',
          controlType: SETTING_CONTROL.NUMBER,
          width: 'small',
          placeholder: String(DEFAULT_NUM_PER_ACCOUNT),
        }),
        settingsField({
          key: `module.${MODULE_SETTING_ORDER_TIMEOUT_SECONDS}`,
          label: '订单超时秒',
          controlType: SETTING_CONTROL.NUMBER,
          width: 'small',
          placeholder: String(DEFAULT_ORDER_TIMEOUT_SECONDS),
        }),
        settingsField({
          key: `module.${MODULE_SETTING_ORDER_POLL_SECONDS}`,
          label: '轮询间隔秒',
          controlType: SETTING_CONTROL.NUMBER,
          width: 'small',
          placeholder: String(DEFAULT_ORDER_POLL_SECONDS),
        }),
      ],
    }),
    settingsSection({
      id: 'proxy',
      label: '出站代理',
      block: SETTING_BLOCK.PROXY,
    }),
    settingsSection({
      id: 'captcha',
      label: 'CAPTCHA',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_CAPTCHA_USE_REQUEST_PROXY}`,
          label: '求解同代理',
          controlType: SETTING_CONTROL.SWITCH,
          width: 'small',
        }),
      ],
    }),
  ];
}

export function nodeFetchTaskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_NODE_FETCH,
    label: '获取节点',
    accountPluginId: TASK_TYPE_NODE_FETCH,
    accountPluginPools: [...NODE_FETCH_ACCOUNT_POOLS],
    persistenceNamespace: TASK_TYPE_NODE_FETCH,
    runtimePolicy: {
      supportsConcurrency: true,
      sharedScopes: {
        accountLease: SHARED_SCOPE.TASK_TYPE,
        proxyAllocation: SHARED_SCOPE.TASK_TYPE,
      },
    },
    observations: [
      observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['proxyscrape_sign_up', 'proxyscrape_verify']),
      observation(OBSERVATION_SOURCE.BROWSER_STATE, ['proxyscrape_turnstile', 'control_node']),
      observation(OBSERVATION_SOURCE.REMOTE_API, ['proxyscrape_auth', 'proxyscrape_services', 'resin']),
      observation(OBSERVATION_SOURCE.DATABASE_STATE, ['account_status']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['registration_runtime']),
    ],
  };
}

export function nodeFetchAccountFields(): AccountFieldDefinition[] {
  const fields: AccountFieldDefinition[] = [
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_PROXYSCRAPE_REGISTRATION_STATUS,
      label: 'ProxyScrape注册状态',
      group: '获取节点',
      defaultValue: PROXYSCRAPE_REGISTRATION_PENDING,
      defaultVisible: true,
      valueLabels: {
        [PROXYSCRAPE_REGISTRATION_PENDING]: '未注册',
        [PROXYSCRAPE_REGISTRATION_PENDING_VERIFICATION]: '待邮箱验证',
        [PROXYSCRAPE_REGISTRATION_REGISTERED]: '已注册',
      },
      valueOrder: [
        PROXYSCRAPE_REGISTRATION_PENDING,
        PROXYSCRAPE_REGISTRATION_PENDING_VERIFICATION,
        PROXYSCRAPE_REGISTRATION_REGISTERED,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [PROXYSCRAPE_REGISTRATION_PENDING]: 'muted',
          [PROXYSCRAPE_REGISTRATION_PENDING_VERIFICATION]: 'warning',
          [PROXYSCRAPE_REGISTRATION_REGISTERED]: 'success',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_PROXYSCRAPE_PASSWORD,
      label: 'ProxyScrape密码',
      group: '获取节点',
      defaultValue: '',
      defaultVisible: false,
      display: { type: 'password' },
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_PROXYSCRAPE_NODE_FETCH_STATUS,
      label: 'ProxyScrape节点获取状态',
      group: '获取节点',
      defaultValue: PROXYSCRAPE_NODE_FETCH_PENDING,
      defaultVisible: true,
      valueLabels: {
        [PROXYSCRAPE_NODE_FETCH_PENDING]: '未获取',
        [PROXYSCRAPE_NODE_FETCH_FETCHED]: '已获取',
      },
      valueOrder: [PROXYSCRAPE_NODE_FETCH_PENDING, PROXYSCRAPE_NODE_FETCH_FETCHED],
      display: {
        type: 'badge',
        valueTones: {
          [PROXYSCRAPE_NODE_FETCH_PENDING]: 'muted',
          [PROXYSCRAPE_NODE_FETCH_FETCHED]: 'success',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS,
      label: '注册状态',
      qualifiedLabel: 'NexBrowser注册状态',
      group: 'NexBrowser',
      defaultValue: NEXBROWSER_REGISTRATION_PENDING,
      defaultVisible: true,
      valueLabels: {
        [NEXBROWSER_REGISTRATION_PENDING]: '未注册',
        [NEXBROWSER_REGISTRATION_REGISTERED]: '已注册',
        [NEXBROWSER_REGISTRATION_RISK]: '风控',
      },
      valueOrder: [
        NEXBROWSER_REGISTRATION_PENDING,
        NEXBROWSER_REGISTRATION_REGISTERED,
        NEXBROWSER_REGISTRATION_RISK,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [NEXBROWSER_REGISTRATION_PENDING]: 'muted',
          [NEXBROWSER_REGISTRATION_REGISTERED]: 'success',
          [NEXBROWSER_REGISTRATION_RISK]: 'warning',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_PASSWORD,
      label: '密码',
      qualifiedLabel: 'NexBrowser密码',
      group: 'NexBrowser',
      defaultValue: '',
      defaultVisible: false,
      display: { type: 'password' },
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_TOKEN,
      label: 'Token',
      qualifiedLabel: 'NexBrowser Token',
      group: 'NexBrowser',
      defaultValue: '',
      defaultVisible: false,
      display: { type: 'password' },
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_UID,
      label: 'UID',
      qualifiedLabel: 'NexBrowser UID',
      group: 'NexBrowser',
      defaultValue: '',
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_TEAM_ID,
      label: 'TeamID',
      qualifiedLabel: 'NexBrowser TeamID',
      group: 'NexBrowser',
      defaultValue: '',
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_DEVICE_NAME,
      label: '设备名',
      qualifiedLabel: 'NexBrowser设备名',
      group: 'NexBrowser',
      defaultValue: '',
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_DEVICE_ID,
      label: '设备ID',
      qualifiedLabel: 'NexBrowser设备ID',
      group: 'NexBrowser',
      defaultValue: '',
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_ACTIVITY_CLAIMED,
      label: '领取状态',
      qualifiedLabel: 'NexBrowser领取状态',
      group: 'NexBrowser',
      defaultValue: NEXBROWSER_ACTIVITY_UNCLAIMED,
      defaultVisible: false,
      valueLabels: {
        [NEXBROWSER_ACTIVITY_CLAIMED]: '已领取',
        [NEXBROWSER_ACTIVITY_UNCLAIMED]: '未领取',
      },
      valueOrder: [NEXBROWSER_ACTIVITY_UNCLAIMED, NEXBROWSER_ACTIVITY_CLAIMED],
      display: {
        type: 'badge',
        valueTones: {
          [NEXBROWSER_ACTIVITY_CLAIMED]: 'success',
          [NEXBROWSER_ACTIVITY_UNCLAIMED]: 'muted',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_LAST_ORDER_ID,
      label: '订单ID',
      qualifiedLabel: 'NexBrowser订单ID',
      group: 'NexBrowser',
      defaultValue: '',
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_QUOTA_TOTAL,
      label: '订单总额度',
      qualifiedLabel: 'NexIP订单总额度',
      group: 'NexBrowser',
      defaultValue: '',
      defaultVisible: false,
      display: { type: 'number' },
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_QUOTA_USED,
      label: '已用额度',
      qualifiedLabel: 'NexIP已用额度',
      group: 'NexBrowser',
      defaultValue: '',
      defaultVisible: false,
      display: { type: 'number' },
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_REGISTERED_AT,
      label: '注册时间',
      qualifiedLabel: 'NexBrowser注册时间',
      group: 'NexBrowser',
      defaultValue: '',
      defaultVisible: false,
    }),
    accountField({
      pluginId: TASK_TYPE_NODE_FETCH,
      key: ACCOUNT_FIELD_NEXBROWSER_LAST_EXTRACTED_AT,
      label: '最近提取时间',
      qualifiedLabel: 'NexIP最近提取时间',
      group: 'NexBrowser',
      defaultValue: '',
      defaultVisible: false,
    }),
  ];
  return fields.map((f) => ({ ...f, pools: [...NODE_FETCH_ACCOUNT_POOLS] }));
}

export function nodeFetchModuleDefinitions(): ModuleDefinition[] {
  const taskType = nodeFetchTaskTypeDefinition();
  const workflows = nodeFetchWorkflowRegistrations();
  return [
    {
      id: MODULE_NODE_FETCH,
      name: '获取节点',
      type: taskType.id,
      typeDefinition: taskType,
      defaultWorkflow: WORKFLOW_PROXYSCRAPE_REGISTRATION,
      workflows,
    },
  ];
}

export function nodeFetchDefaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_PROXYSCRAPE_REGISTRATION,
      executionRange: EXECUTION_RANGE_FULL,
    },
    account: {
      source: POOL.OUTLOOK,
      accountSelectionMode: 'auto',
      statusFilters: ['normal'],
      emailCodeTimeoutSeconds: DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
    module: {
      [MODULE_SETTING_STATUS_FILTER_MODE]: 'include',
      [MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS]: [PROXYSCRAPE_REGISTRATION_PENDING],
      [MODULE_SETTING_RESIN_PLATFORM_URL]: '',
      [MODULE_SETTING_RESIN_PLATFORM_TOKEN]: '',
    },
  };
}

function defaultNexRegistrationFilters(rangeID: string): string[] {
  switch (rangeID.trim()) {
    case '':
    case EXECUTION_RANGE_FULL:
    case EXECUTION_RANGE_REGISTER_AND_CLAIM:
      return [NEXBROWSER_REGISTRATION_PENDING, NEXBROWSER_REGISTRATION_REGISTERED];
    case EXECUTION_RANGE_CLAIM_ONLY:
    case EXECUTION_RANGE_EXTRACT_ONLY:
      return [NEXBROWSER_REGISTRATION_REGISTERED];
    default:
      return [NEXBROWSER_REGISTRATION_PENDING];
  }
}

function defaultNexActivityClaimedFilters(rangeID: string): string[] {
  switch (rangeID.trim()) {
    case EXECUTION_RANGE_EXTRACT_ONLY:
      return [NEXBROWSER_ACTIVITY_CLAIMED];
    case '':
    case EXECUTION_RANGE_FULL:
    case EXECUTION_RANGE_CLAIM_ONLY:
    case EXECUTION_RANGE_REGISTER_AND_CLAIM:
      return [NEXBROWSER_ACTIVITY_UNCLAIMED];
    default:
      return [];
  }
}

function singleLineText(val: unknown): string {
  return typeof val === 'string' ? val.replace(/\n/g, ' ').trim() : '';
}

function singleLineTextWithDefault(
  mod: Record<string, unknown>,
  key: string,
  fallback: string,
  trimTrailingSlash = false,
): string {
  const val = mod[key];
  if (val === undefined || val === null) {
    return fallback;
  }
  const text = singleLineText(val);
  return trimTrailingSlash ? text.replace(/\/+$/, '') : text;
}

function normalizeIntWithDefault(
  mod: Record<string, unknown>,
  key: string,
  fallback: number,
): unknown {
  const val = mod[key];
  if (val === undefined || val === null) {
    return fallback;
  }
  if (typeof val === 'number' && Number.isInteger(val)) {
    return val;
  }
  if (typeof val === 'string') {
    const parsed = Number.parseInt(val.trim(), 10);
    if (String(parsed) === val.trim()) {
      return parsed;
    }
  }
  return val;
}

function normalizeBoolValue(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    return lower === '1' || lower === 'true' || lower === 'yes' || lower === 'on';
  }
  return false;
}

function normalizeTextList(input: unknown, lowercase = false): unknown {
  let items: string[] = [];
  if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item !== 'string') {
        return input;
      }
      items.push(item);
    }
  } else if (typeof input === 'string') {
    items = input.split('\n');
  } else {
    return [];
  }
  return items
    .map((v) => (lowercase ? v.trim().toLowerCase() : v.trim()))
    .filter((v) => v !== '');
}

export function nodeFetchNormalizeConfig(rawConfig: unknown): TaskConfig {
  const base = normalizeCommonConfig(rawConfig, {
    runtime: { workflow: WORKFLOW_PROXYSCRAPE_REGISTRATION, executionRange: EXECUTION_RANGE_FULL },
    account: {
      source: POOL.OUTLOOK,
      accountSelectionMode: 'auto',
      statusFilters: ['normal'],
      emailCodeTimeoutSeconds: DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
    },
    proxy: { source: 'none', rotationInterval: 1 },
    module: {},
  });
  const mod = base.module ?? {};
  const workflow = base.runtime.workflow || WORKFLOW_PROXYSCRAPE_REGISTRATION;

  if (workflow === WORKFLOW_SHORT_IP) {
    const rangeID = base.runtime.executionRange || EXECUTION_RANGE_FULL;
    const country = singleLineTextWithDefault(mod, MODULE_SETTING_COUNTRY_CODE, DEFAULT_COUNTRY_CODE);
    const outMod: Record<string, unknown> = {
      [MODULE_SETTING_STATUS_FILTER_MODE]:
        MODULE_SETTING_STATUS_FILTER_MODE in mod
          ? singleLineText(mod[MODULE_SETTING_STATUS_FILTER_MODE])
          : 'include',
      [MODULE_SETTING_NEXBROWSER_REGISTRATION_STATUS_FILTERS]:
        MODULE_SETTING_NEXBROWSER_REGISTRATION_STATUS_FILTERS in mod
          ? normalizeTextList(mod[MODULE_SETTING_NEXBROWSER_REGISTRATION_STATUS_FILTERS])
          : defaultNexRegistrationFilters(rangeID),
      [MODULE_SETTING_NEXBROWSER_ACTIVITY_CLAIMED_FILTERS]:
        MODULE_SETTING_NEXBROWSER_ACTIVITY_CLAIMED_FILTERS in mod
          ? normalizeTextList(mod[MODULE_SETTING_NEXBROWSER_ACTIVITY_CLAIMED_FILTERS])
          : defaultNexActivityClaimedFilters(rangeID),
      [MODULE_SETTING_API_BASE_URL]: singleLineTextWithDefault(
        mod,
        MODULE_SETTING_API_BASE_URL,
        DEFAULT_API_BASE_URL,
        true,
      ),
      [MODULE_SETTING_APP_VERSION]: singleLineTextWithDefault(
        mod,
        MODULE_SETTING_APP_VERSION,
        DEFAULT_APP_VERSION,
      ),
      [MODULE_SETTING_COUNTRY_CODE]: country.toUpperCase(),
      [MODULE_SETTING_NUM_PER_ACCOUNT]: normalizeIntWithDefault(
        mod,
        MODULE_SETTING_NUM_PER_ACCOUNT,
        DEFAULT_NUM_PER_ACCOUNT,
      ),
      [MODULE_SETTING_ORDER_TIMEOUT_SECONDS]: normalizeIntWithDefault(
        mod,
        MODULE_SETTING_ORDER_TIMEOUT_SECONDS,
        DEFAULT_ORDER_TIMEOUT_SECONDS,
      ),
      [MODULE_SETTING_ORDER_POLL_SECONDS]: normalizeIntWithDefault(
        mod,
        MODULE_SETTING_ORDER_POLL_SECONDS,
        DEFAULT_ORDER_POLL_SECONDS,
      ),
      [MODULE_SETTING_CAPTCHA_USE_REQUEST_PROXY]: normalizeBoolValue(
        mod[MODULE_SETTING_CAPTCHA_USE_REQUEST_PROXY],
      ),
    };
    return { ...base, module: outMod };
  }

  const filterMode =
    typeof mod[MODULE_SETTING_STATUS_FILTER_MODE] === 'string'
      ? mod[MODULE_SETTING_STATUS_FILTER_MODE].trim().toLowerCase()
      : 'include';
  const regFilters =
    MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS in mod
      ? normalizeTextList(mod[MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS], true)
      : [PROXYSCRAPE_REGISTRATION_PENDING];

  return {
    ...base,
    module: {
      [MODULE_SETTING_STATUS_FILTER_MODE]: filterMode,
      [MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS]: regFilters,
      [MODULE_SETTING_RESIN_PLATFORM_URL]: String(mod[MODULE_SETTING_RESIN_PLATFORM_URL] ?? '')
        .trim()
        .replace(/\/+$/, ''),
      [MODULE_SETTING_RESIN_PLATFORM_TOKEN]: String(
        mod[MODULE_SETTING_RESIN_PLATFORM_TOKEN] ?? '',
      ).trim(),
    },
  };
}

export function nodeFetchValidateConfig(config: TaskConfig): void {
  if (!config.module) {
    throw new Error('获取节点模块配置缺失');
  }
  if (config.runtime?.workflow === WORKFLOW_SHORT_IP) {
    return;
  }
  const mod = config.module;
  if (MODULE_SETTING_STATUS_FILTER_MODE in mod) {
    const mode = mod[MODULE_SETTING_STATUS_FILTER_MODE];
    if (typeof mode !== 'string') {
      throw new Error('NodeFetch status filter mode must be a string');
    }
    if (mode !== 'include' && mode !== 'exclude') {
      throw new Error(`unsupported NodeFetch status filter mode: ${mode.trim()}`);
    }
  }
  if (MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS in mod) {
    const raw = mod[MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS];
    if (!Array.isArray(raw) || raw.some((v) => typeof v !== 'string')) {
      throw new Error('ProxyScrape registration status filters must be a string list');
    }
    for (const v of raw) {
      if (
        v !== PROXYSCRAPE_REGISTRATION_PENDING &&
        v !== PROXYSCRAPE_REGISTRATION_PENDING_VERIFICATION &&
        v !== PROXYSCRAPE_REGISTRATION_REGISTERED
      ) {
        throw new Error(`unsupported ProxyScrape registration status filter: ${v}`);
      }
    }
  }
}

export function nodeFetchSettingConfigValues(
  config: TaskConfig,
  key: string,
): { values: string[]; handled: boolean } {
  const trimmed = key.trim();
  if (!trimmed.startsWith('module.')) {
    return { values: [], handled: false };
  }
  const modKey = trimmed.slice('module.'.length);
  const val = config.module?.[modKey];
  if (val === undefined || val === null) {
    return { values: [], handled: true };
  }
  if (Array.isArray(val)) {
    return { values: val.map((v) => String(v).trim()).filter(Boolean), handled: true };
  }
  if (typeof val === 'boolean') {
    return { values: [val ? 'true' : 'false'], handled: true };
  }
  const text = String(val).trim();
  return { values: text ? [text] : [], handled: true };
}

export function nodeFetchRuntimeRequirements(config: TaskConfig): {
  requirements: RuntimeRequirements;
  handled: boolean;
} {
  if (config.runtime?.workflow === WORKFLOW_SHORT_IP) {
    const rangeID = (config.runtime.executionRange ?? '').trim();
    const needsReg =
      rangeID === '' ||
      rangeID === EXECUTION_RANGE_FULL ||
      rangeID === EXECUTION_RANGE_REGISTER_ONLY ||
      rangeID === EXECUTION_RANGE_REGISTER_AND_CLAIM;
    return {
      requirements: {
        accountPool: true,
        proxy: true,
        ...(needsReg ? { browser: true, recaptchaSolver: true } : {}),
      },
      handled: true,
    };
  }
  return { requirements: {}, handled: false };
}
