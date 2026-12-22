import {
  AccountFieldDefinition,
  AmError,
  DescribeResponse,
  ModuleDefinition,
  RuntimeRequirements,
  TaskNodeRegistration,
  TaskTypeDefinition,
  WorkflowDefinition,
} from '@am/sdk';
import {
  ACCOUNT_STATUS,
  CAPABILITY,
  EXECUTION_KIND,
  EXECUTION_RANGE_FULL,
  OPTIONS_SOURCE,
  POOL,
  SETTING_BLOCK,
  SETTING_CONTROL,
  SettingOption,
  TaskConfig,
  TaskSettingSection,
  accountField,
  configHelpers,
  nodeDefinition,
  normalizeCommonConfig,
  settingsField,
  settingsSection,
  workflowTransitions,
} from '@am/compat';
import {
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_AUTHORIZED_AT,
  ACCOUNT_FIELD_REGION,
  ACCOUNT_FIELD_UID,
  ACCOUNT_PLUGIN_GROUP,
  ACCOUNT_PLUGIN_ID,
  AUTHORIZATION_STATUS_AUTHORIZED,
  AUTHORIZATION_STATUS_FAILED,
  AUTHORIZATION_STATUS_PENDING,
  AUTHORIZE_INPUT_FIELDS,
  DEFAULT_REGION,
  HANDLER_AUTHORIZE,
  HANDLER_COMPLETE,
  HANDLER_INITIALIZE,
  LOGIN_METHOD_GOOGLE,
  MODULE_SETTING_API_TOKEN,
  MODULE_SETTING_GATEWAY_URL,
  MODULE_SETTING_LOGIN_METHOD,
  MODULE_SETTING_REGION,
  MODULE_WORKBUDDY,
  NODE_AUTHORIZE_EXPORTED,
  NODE_AUTHORIZE_STEP,
  NODE_COMPLETE,
  NODE_INITIALIZE,
  PUBLIC_NODE_AUTHORIZE,
  SIGNAL_ALREADY_AUTHORIZED,
  SIGNAL_AUTHORIZED,
  SIGNAL_FAILED,
  SIGNAL_OK,
  SUPPORTED_ACCOUNT_POOLS,
  TASK_TYPE_WORKBUDDY,
  WORKFLOW_AUTHORIZE,
} from './contract.ts';
import {
  GatewayConfig,
  INTERNATIONAL_REGIONS,
  normalizeLoginMethod,
  normalizeRegionForConfig,
  parseGatewayConfig,
} from './gateway.ts';

function regionValueLabels(): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const item of INTERNATIONAL_REGIONS) {
    labels[item.code] = item.chineseName;
  }
  return labels;
}

function regionValueOrder(): string[] {
  return INTERNATIONAL_REGIONS.map((item) => item.code);
}

export function accountFieldDefinitions(): AccountFieldDefinition[] {
  const pools = [...SUPPORTED_ACCOUNT_POOLS];
  const specs: Array<{
    key: string;
    label: string;
    qualifiedLabel: string;
    defaultValue?: string;
    defaultVisible: boolean;
    valueLabels?: Record<string, string>;
    valueOrder?: string[];
    display?: unknown;
  }> = [
    {
      key: ACCOUNT_FIELD_AUTHORIZATION_STATUS,
      label: '授权状态',
      qualifiedLabel: 'WorkBuddy授权状态',
      defaultValue: AUTHORIZATION_STATUS_PENDING,
      defaultVisible: true,
      valueLabels: {
        [AUTHORIZATION_STATUS_PENDING]: '未授权',
        [AUTHORIZATION_STATUS_AUTHORIZED]: '已授权',
        [AUTHORIZATION_STATUS_FAILED]: '失败',
      },
      valueOrder: [
        AUTHORIZATION_STATUS_PENDING,
        AUTHORIZATION_STATUS_AUTHORIZED,
        AUTHORIZATION_STATUS_FAILED,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [AUTHORIZATION_STATUS_PENDING]: 'muted',
          [AUTHORIZATION_STATUS_AUTHORIZED]: 'success',
          [AUTHORIZATION_STATUS_FAILED]: 'danger',
        },
      },
    },
    {
      key: ACCOUNT_FIELD_UID,
      label: 'UID',
      qualifiedLabel: 'WorkBuddy UID',
      defaultVisible: false,
    },
    {
      key: ACCOUNT_FIELD_REGION,
      label: '注册地区',
      qualifiedLabel: 'WorkBuddy地区',
      defaultVisible: false,
      valueLabels: regionValueLabels(),
      valueOrder: regionValueOrder(),
    },
    {
      key: ACCOUNT_FIELD_AUTHORIZED_AT,
      label: '授权时间',
      qualifiedLabel: 'WorkBuddy授权时间',
      defaultVisible: false,
    },
  ];

  const defs: AccountFieldDefinition[] = [];
  for (const pool of pools) {
    for (const item of specs) {
      defs.push(
        accountField({
          pool,
          pools: [...pools],
          pluginId: ACCOUNT_PLUGIN_ID,
          key: item.key,
          label: item.label,
          qualifiedLabel: item.qualifiedLabel,
          group: ACCOUNT_PLUGIN_GROUP,
          type: 'badge',
          defaultValue: item.defaultValue,
          defaultVisible: item.defaultVisible,
          valueLabels: item.valueLabels,
          valueOrder: item.valueOrder,
          display: item.display,
        }),
      );
    }
  }
  return defs;
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_WORKBUDDY,
    name: 'WorkBuddy',
    label: 'WorkBuddy',
    description: 'WorkBuddy 授权（Google OAuth）',
    accountPluginId: ACCOUNT_PLUGIN_ID,
    accountPluginPools: [...SUPPORTED_ACCOUNT_POOLS],
    persistenceNamespace: TASK_TYPE_WORKBUDDY,
    runtimePolicy: { supportsConcurrency: true },
    accountPluginFields: accountFieldDefinitions(),
  };
}

export function taskTypes(): TaskTypeDefinition[] {
  return [taskTypeDefinition()];
}

export function authorizeSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      items: [
        settingsField({
          key: 'account.source',
          label: '账号来源',
          controlType: SETTING_CONTROL.SELECT,
          optionsSource: '',
        }),
        settingsField({
          key: 'account.statusFilters',
          label: '账号池状态',
          controlType: SETTING_CONTROL.MULTI_SELECT,
          optionsSource: OPTIONS_SOURCE.ACCOUNT_STATUS,
        }),
        settingsField({
          key: 'account.groupFilters',
          label: '分组筛选',
          controlType: SETTING_CONTROL.MULTI_SELECT,
          optionsSource: OPTIONS_SOURCE.ACCOUNT_GROUP,
        }),
      ],
    }),
    settingsSection({
      id: 'proxy',
      label: '代理服务',
      block: SETTING_BLOCK.PROXY,
    }),
    settingsSection({
      id: 'workbuddy_auth',
      label: 'WorkBuddy 授权',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_GATEWAY_URL}`,
          label: 'WorkBuddy 网关',
          controlType: SETTING_CONTROL.TEXT,
        }),
        settingsField({
          key: `module.${MODULE_SETTING_API_TOKEN}`,
          label: '访问令牌',
          controlType: SETTING_CONTROL.SECRET,
        }),
        settingsField({
          key: `module.${MODULE_SETTING_REGION}`,
          label: '注册地区',
          controlType: SETTING_CONTROL.SELECT,
          optionsSource: 'workbuddyRegions',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LOGIN_METHOD}`,
          label: '登录方式',
          controlType: SETTING_CONTROL.SELECT,
          optionsSource: 'workbuddyLoginMethods',
        }),
      ],
    }),
  ];
}

export function workflow(): WorkflowDefinition {
  return {
    id: WORKFLOW_AUTHORIZE,
    moduleId: MODULE_WORKBUDDY,
    name: 'WorkBuddy 授权',
    label: 'WorkBuddy 授权',
    executionKind: EXECUTION_KIND.BROWSER,
    runtimeRequirements: {
      capabilities: [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.PROXY],
      accountPool: true,
      browser: true,
      proxy: true,
      controlNodes: true,
    },
    settingsSchema: authorizeSettingsSchema(),
    nodes: [
      {
        id: NODE_INITIALIZE,
        nodeId: NODE_INITIALIZE,
        handler: HANDLER_INITIALIZE,
        inputMapping: {
          gatewayUrl: `config.module.${MODULE_SETTING_GATEWAY_URL}`,
          apiToken: `config.module.${MODULE_SETTING_API_TOKEN}`,
          region: `config.module.${MODULE_SETTING_REGION}`,
          loginMethod: `config.module.${MODULE_SETTING_LOGIN_METHOD}`,
        },
      },
      {
        id: NODE_AUTHORIZE_STEP,
        nodeId: NODE_AUTHORIZE_EXPORTED,
        handler: HANDLER_AUTHORIZE,
        inputMapping: {
          gatewayUrl: `config.module.${MODULE_SETTING_GATEWAY_URL}`,
          apiToken: `config.module.${MODULE_SETTING_API_TOKEN}`,
          region: `config.module.${MODULE_SETTING_REGION}`,
          loginMethod: `config.module.${MODULE_SETTING_LOGIN_METHOD}`,
          pool: `step.${NODE_INITIALIZE}.pool`,
          accountId: `step.${NODE_INITIALIZE}.accountId`,
          email: `step.${NODE_INITIALIZE}.email`,
          pluginData: `step.${NODE_INITIALIZE}.pluginData`,
        },
        outputPrefix: 'workbuddy_auth',
      },
      {
        id: NODE_COMPLETE,
        nodeId: NODE_COMPLETE,
        handler: HANDLER_COMPLETE,
      },
    ],
    transitions: workflowTransitions([
      { from: NODE_INITIALIZE, to: NODE_AUTHORIZE_STEP, signal: SIGNAL_OK, resultCode: 'success' },
      { from: NODE_INITIALIZE, to: NODE_COMPLETE, signal: SIGNAL_ALREADY_AUTHORIZED, resultCode: 'success' },
      { from: NODE_INITIALIZE, to: NODE_COMPLETE, signal: SIGNAL_FAILED, resultCode: 'failure' },

      { from: NODE_AUTHORIZE_STEP, to: NODE_COMPLETE, signal: SIGNAL_AUTHORIZED, resultCode: 'success' },
      { from: NODE_AUTHORIZE_STEP, to: NODE_COMPLETE, signal: SIGNAL_ALREADY_AUTHORIZED, resultCode: 'success' },
      { from: NODE_AUTHORIZE_STEP, to: NODE_COMPLETE, signal: SIGNAL_FAILED, resultCode: 'failure' },

      { from: NODE_COMPLETE, signal: SIGNAL_OK, intent: 'exit', endFlow: true },
      { from: NODE_COMPLETE, signal: SIGNAL_FAILED, intent: 'failed', endFlow: true, failFlow: true },
    ]),
    executionRanges: [
      { id: EXECUTION_RANGE_FULL, label: '完整流程', nodeIds: [NODE_AUTHORIZE_STEP] },
    ],
    runPolicy: { statsAggregationStrategy: 'result_code' },
  };
}

export function modules(): ModuleDefinition[] {
  const tt = taskTypeDefinition();
  const wf = workflow();
  return [
    {
      id: MODULE_WORKBUDDY,
      name: 'WorkBuddy',
      description: 'WorkBuddy 授权工作流',
      type: tt.id,
      typeDefinition: tt,
      defaultWorkflow: WORKFLOW_AUTHORIZE,
      workflows: [wf],
      taskTypes: [tt],
    },
  ];
}

export function nodes(): TaskNodeRegistration[] {
  return [
    nodeDefinition({
      taskType: TASK_TYPE_WORKBUDDY,
      id: NODE_INITIALIZE,
      name: '初始化 WorkBuddy 授权环境',
      group: 'WorkBuddy 授权',
      handler: HANDLER_INITIALIZE,
      capabilities: [CAPABILITY.ACCOUNT_POOL, CAPABILITY.PROXY],
      description: '从 Google 账号池挑选待授权账号并初始化运行上下文。',
      inputFields: ['gatewayUrl', 'apiToken', 'region', 'loginMethod'],
      outcomes: [
        {
          signal: SIGNAL_OK,
          label: '就绪',
          resultCodes: ['success'],
          outputFields: ['pool', 'accountId', 'email', 'pluginData'],
        },
        {
          signal: SIGNAL_ALREADY_AUTHORIZED,
          label: '已授权跳过',
          resultCodes: ['success'],
        },
        {
          signal: SIGNAL_FAILED,
          label: '失败',
          resultCodes: ['failure'],
        },
      ],
    }),
    nodeDefinition({
      taskType: TASK_TYPE_WORKBUDDY,
      id: NODE_AUTHORIZE_EXPORTED,
      name: 'WorkBuddy 授权',
      group: ACCOUNT_PLUGIN_GROUP,
      handler: HANDLER_AUTHORIZE,
      capabilities: [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.PROXY, CAPABILITY.WEB_SESSION],
      exported: true,
      publicId: PUBLIC_NODE_AUTHORIZE,
      description: '通过浏览器与 WorkBuddy 网关完成账号 OAuth 授权。',
      inputFields: [...AUTHORIZE_INPUT_FIELDS],
      outcomes: [
        {
          signal: SIGNAL_AUTHORIZED,
          label: '授权完成',
          description: '浏览器授权与网关轮询成功，账号侧载字段已写入为已授权。',
          resultCodes: ['success'],
          outputFields: ['uid', 'region', 'nickname', 'regionNote'],
        },
        {
          signal: SIGNAL_ALREADY_AUTHORIZED,
          label: '已授权跳过',
          description: '账号侧载数据已为 authorized，无需重复授权。',
          resultCodes: ['success'],
          outputFields: ['uid', 'region'],
        },
        {
          signal: SIGNAL_FAILED,
          label: '授权失败',
          description: '网关鉴权失败、授权页异常或轮询返回失败状态，账号被标记为未授权。',
          resultCodes: ['failure'],
          outputFields: ['error'],
        },
      ],
    }),
    nodeDefinition({
      taskType: TASK_TYPE_WORKBUDDY,
      id: NODE_COMPLETE,
      name: '完成',
      group: 'WorkBuddy 授权',
      handler: HANDLER_COMPLETE,
      capabilities: [CAPABILITY.ACCOUNT_POOL],
      description: '收尾 WorkBuddy 授权运行记录并释放资源。',
      outcomes: [
        { signal: SIGNAL_OK, label: '成功', resultCodes: ['success'] },
        { signal: SIGNAL_FAILED, label: '失败', resultCodes: ['failure'] },
      ],
    }),
  ];
}

export function describe(): DescribeResponse {
  return {
    taskTypes: taskTypes(),
    modules: modules(),
    workflows: [workflow()],
    nodes: nodes(),
    accountFields: accountFieldDefinitions(),
    metadata: {
      runtime: 'js',
      pluginId: ACCOUNT_PLUGIN_ID,
      exportedNode: PUBLIC_NODE_AUTHORIZE,
    },
  };
}

export function defaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_AUTHORIZE,
      executionRange: EXECUTION_RANGE_FULL,
    },
    module: {
      [MODULE_SETTING_GATEWAY_URL]: '',
      [MODULE_SETTING_API_TOKEN]: '',
      [MODULE_SETTING_REGION]: DEFAULT_REGION,
      [MODULE_SETTING_LOGIN_METHOD]: LOGIN_METHOD_GOOGLE,
    },
    account: {
      source: POOL.GOOGLE,
      accountSelectionMode: 'auto',
      statusFilters: [ACCOUNT_STATUS.NORMAL],
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
  };
}

function normalizeModuleConfig(values: Record<string, unknown> | undefined): Record<string, unknown> {
  const gatewayRaw = configHelpers.getString(values, MODULE_SETTING_GATEWAY_URL).replace(/\/+$/, '');
  const tokenRaw = configHelpers.getString(values, MODULE_SETTING_API_TOKEN);
  const methodRaw = configHelpers.getString(values, MODULE_SETTING_LOGIN_METHOD).toLowerCase();
  return {
    [MODULE_SETTING_REGION]: normalizeRegionForConfig(values?.[MODULE_SETTING_REGION]),
    [MODULE_SETTING_LOGIN_METHOD]: methodRaw || LOGIN_METHOD_GOOGLE,
    [MODULE_SETTING_GATEWAY_URL]: gatewayRaw,
    [MODULE_SETTING_API_TOKEN]: tokenRaw,
  };
}

export function normalizeConfig(rawCfg: unknown): TaskConfig {
  const cfg = normalizeCommonConfig(rawCfg, defaultConfig());
  cfg.account = {
    ...(cfg.account ?? {}),
    source: POOL.GOOGLE,
    accountSelectionMode: 'auto',
    accountDomain: '',
    manualAccounts: [],
    batchResumeEnabled: false,
  };
  cfg.module = normalizeModuleConfig(cfg.module);
  return cfg;
}

export function validateConfig(rawCfg: unknown): void {
  const cfg = normalizeCommonConfig(rawCfg, defaultConfig());
  const source = configHelpers.getString(cfg.account as Record<string, unknown> | undefined, 'source').toLowerCase();
  if (source !== POOL.GOOGLE) {
    throw new AmError('UNSUPPORTED_ACCOUNT_POOL', `WorkBuddy 授权当前仅支持 Google 账号池，不支持来源: ${source}`);
  }
  const method = configHelpers.getString(cfg.module, MODULE_SETTING_LOGIN_METHOD);
  normalizeLoginMethod(method);
}

export function settingConfigValues(cfg: Record<string, unknown>, key: string): { values: string[]; handled: boolean } {
  const trimmed = String(key ?? '').trim();
  if (!trimmed.startsWith('module.')) {
    return { values: [], handled: false };
  }
  const moduleCfg = (cfg?.module as Record<string, unknown> | undefined) ?? {};
  const fieldKey = trimmed.slice('module.'.length);
  const raw = moduleCfg[fieldKey];
  if (raw === undefined || raw === null) {
    return { values: [''], handled: true };
  }
  if (typeof raw === 'string') {
    return { values: [raw.trim()], handled: true };
  }
  if (typeof raw === 'boolean') {
    return { values: [raw ? 'true' : 'false'], handled: true };
  }
  return { values: [String(raw)], handled: true };
}

export function settingOptions(optionsSource: string): { options: SettingOption[]; handled: boolean } {
  const source = String(optionsSource ?? '').trim();
  if (source === 'workbuddyRegions') {
    return {
      options: INTERNATIONAL_REGIONS.map((region) => ({
        value: region.code,
        label: `${region.chineseName} (${region.code})`,
      })),
      handled: true,
    };
  }
  if (source === 'workbuddyLoginMethods') {
    return {
      options: [{ value: LOGIN_METHOD_GOOGLE, label: 'Google OAuth' }],
      handled: true,
    };
  }
  return { options: [], handled: false };
}

export function runtimeRequirements(): { requirements: RuntimeRequirements; handled: boolean } {
  return {
    requirements: {
      capabilities: [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.PROXY],
      accountPool: true,
      browser: true,
      proxy: true,
      controlNodes: true,
    },
    handled: true,
  };
}

export function gatewayConfigFromModuleConfig(values: Record<string, unknown>): GatewayConfig {
  return parseGatewayConfig(
    configHelpers.getString(values, MODULE_SETTING_GATEWAY_URL),
    configHelpers.getString(values, MODULE_SETTING_API_TOKEN),
    configHelpers.getString(values, MODULE_SETTING_REGION),
  );
}

export function loginMethodFromModuleConfig(values: Record<string, unknown>): string {
  return normalizeLoginMethod(configHelpers.getString(values, MODULE_SETTING_LOGIN_METHOD));
}
