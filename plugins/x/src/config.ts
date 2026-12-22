import {
  AccountFieldDefinition,
  AmError,
  DescribeResponse,
  ModuleDefinition,
  TaskNodeRegistration,
  TaskTypeDefinition,
  WorkflowDefinition,
} from '@am/sdk';
import {
  CAPABILITY,
  EXECUTION_KIND,
  OBSERVATION_SOURCE,
  OPTIONS_SOURCE,
  POOL,
  PROGRESS_LOG_PROJECTION,
  PROGRESS_LOG_SCOPE,
  SETTING_BLOCK,
  SETTING_CONTROL,
  SHARED_SCOPE,
  STATS_AGGREGATION_STRATEGY,
  TaskConfig,
  TaskSettingSection,
  TaskVisibility,
  accountField,
  configHelpers,
  nodeDefinition,
  normalizeCommonConfig,
  observation,
  settingsField,
  settingsSection,
  workflowTransitions,
} from '@am/compat';
import {
  ACCOUNT_FIELD_PASSWORD,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_USERNAME,
  ACCOUNT_FILTER_MODE_EXCLUDE,
  ACCOUNT_FILTER_MODE_INCLUDE,
  ACCOUNT_REGISTRATION_FAILED,
  ACCOUNT_REGISTRATION_PENDING,
  ACCOUNT_REGISTRATION_REGISTERED,
  ACCOUNT_REGISTRATION_RISK_CONTROL,
  ACCOUNT_SELECTION_AUTO,
  ACCOUNT_SELECTION_GENERATE,
  ACCOUNT_SOURCE_MANUAL,
  DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
  HANDLER_BIRTHDAY,
  HANDLER_CHECK_REGISTRATION,
  HANDLER_COMPLETE,
  HANDLER_CONFIRM_EMAIL,
  HANDLER_FILL_PROFILE,
  HANDLER_FINISH_ONBOARDING,
  HANDLER_INITIALIZE,
  HANDLER_OPEN_SIGNUP,
  HANDLER_PERSIST_ACCOUNT,
  HANDLER_PRIVACY_PREFERENCES,
  HANDLER_SUBMIT_EMAIL,
  HANDLER_VERIFY_EMAIL_CODE,
  MODULE_SETTING_PRIME_CLICK,
  MODULE_SETTING_PROBE_MODE,
  MODULE_SETTING_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_RUN_MODE,
  MODULE_SETTING_STATUS_FILTER_MODE,
  MODULE_SETTING_WORKBUDDY_HANDOFF,
  MODULE_X,
  NODE_BIRTHDAY,
  NODE_CHECK_REGISTRATION,
  NODE_COMPLETE,
  NODE_CONFIRM_EMAIL,
  NODE_FILL_PROFILE,
  NODE_FINISH_ONBOARDING,
  NODE_INITIALIZE,
  NODE_OPEN_SIGNUP,
  NODE_PERSIST_ACCOUNT,
  NODE_PRIVACY_PREFERENCES,
  NODE_SUBMIT_EMAIL,
  NODE_VERIFY_EMAIL_CODE,
  PROXY_SCOPE_PRIME,
  RUN_MODE_DUAL,
  RUN_MODE_ROTATE,
  RUN_MODE_SINGLE,
  SIGNAL_ALREADY_REGISTERED,
  SIGNAL_EMAIL_CODE_REQUIRED,
  SIGNAL_EMAIL_CONFIRMATION,
  SIGNAL_PROBE_RETRY,
  SIGNAL_PROFILE_REQUIRED,
  TASK_TYPE_X,
  WORKFLOW_REGISTRATION,
} from './contract.ts';

export const X_ACCOUNT_POOLS: string[] = [
  POOL.OUTLOOK,
  POOL.OUTLOOK_ALIAS,
  POOL.QQ,
  POOL.QQ_ALIAS,
  POOL.GOOGLE,
  POOL.CLOUDFLARE,
  POOL.ICLOUD,
  POOL.UMGC,
];

export function accountFields(): AccountFieldDefinition[] {
  return [
    accountField({
      pluginId: TASK_TYPE_X,
      key: ACCOUNT_FIELD_REGISTRATION_STATUS,
      label: '注册状态',
      qualifiedLabel: 'X注册状态',
      defaultValue: ACCOUNT_REGISTRATION_PENDING,
      defaultVisible: true,
      pools: [...X_ACCOUNT_POOLS],
      valueLabels: {
        [ACCOUNT_REGISTRATION_PENDING]: '未注册',
        [ACCOUNT_REGISTRATION_REGISTERED]: '已注册',
        [ACCOUNT_REGISTRATION_FAILED]: '注册失败',
        [ACCOUNT_REGISTRATION_RISK_CONTROL]: '风控',
      },
      valueOrder: [
        ACCOUNT_REGISTRATION_PENDING,
        ACCOUNT_REGISTRATION_REGISTERED,
        ACCOUNT_REGISTRATION_FAILED,
        ACCOUNT_REGISTRATION_RISK_CONTROL,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [ACCOUNT_REGISTRATION_PENDING]: 'muted',
          [ACCOUNT_REGISTRATION_REGISTERED]: 'success',
          [ACCOUNT_REGISTRATION_FAILED]: 'danger',
          [ACCOUNT_REGISTRATION_RISK_CONTROL]: 'warning',
        },
      },
    }),
    accountField({
      pluginId: TASK_TYPE_X,
      key: ACCOUNT_FIELD_USERNAME,
      label: '用户名',
      qualifiedLabel: 'X用户名',
      defaultVisible: true,
      pools: [...X_ACCOUNT_POOLS],
    }),
    accountField({
      pluginId: TASK_TYPE_X,
      key: ACCOUNT_FIELD_PASSWORD,
      label: '密码',
      qualifiedLabel: 'X密码',
      defaultVisible: false,
      pools: [...X_ACCOUNT_POOLS],
      display: {
        type: 'password',
      },
    }),
  ];
}

function xObservations() {
  return [
    observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['x_signup']),
    observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
    observation(OBSERVATION_SOURCE.REMOTE_API, ['mailbox', 'proxy_binding']),
    observation(OBSERVATION_SOURCE.DATABASE_STATE, ['account_status']),
    observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['registration_runtime']),
  ];
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_X,
    label: 'X',
    accountPluginId: TASK_TYPE_X,
    accountPluginPools: [...X_ACCOUNT_POOLS],
    accountPluginFields: accountFields(),
    persistenceNamespace: TASK_TYPE_X,
    runtimePolicy: {
      supportsConcurrency: true,
      sharedScopes: {
        accountLease: SHARED_SCOPE.TASK_TYPE,
        proxyAllocation: SHARED_SCOPE.TASK_TYPE,
      },
    },
    observations: xObservations(),
  };
}

function dualRunModeVisibility(): TaskVisibility {
  return {
    all: [
      {
        key: `module.${MODULE_SETTING_RUN_MODE}`,
        op: 'in',
        values: [RUN_MODE_DUAL],
      },
    ],
  };
}

function xStatusFilterSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'status_filter',
    label: '状态筛选',
    layout: 'grouped-inline',
    visibility: {
      all: [
        { key: 'account.source', op: 'notIn', values: [ACCOUNT_SOURCE_MANUAL] },
        { key: 'account.accountSelectionMode', op: 'notIn', values: [ACCOUNT_SELECTION_GENERATE] },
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
          { value: ACCOUNT_FILTER_MODE_INCLUDE, label: '正向' },
          { value: ACCOUNT_FILTER_MODE_EXCLUDE, label: '反向' },
        ],
        meta: { row: 1 },
      }),
      settingsField({
        key: `module.${MODULE_SETTING_REGISTRATION_STATUS_FILTERS}`,
        label: '注册状态',
        flowLabel: 'X注册状态',
        controlType: SETTING_CONTROL.MULTI_SELECT,
        optionsSource: OPTIONS_SOURCE.ACCOUNT_PLUGIN_FIELD,
        capability: CAPABILITY.ACCOUNT_POOL,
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

export function registrationSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'run_mode',
      label: '运行模式',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_RUN_MODE}`,
          label: '运行模式',
          flowLabel: '运行模式',
          controlType: SETTING_CONTROL.SELECT,
          capability: CAPABILITY.PROXY,
          options: [
            { value: RUN_MODE_SINGLE, label: '单代理' },
            { value: RUN_MODE_ROTATE, label: '轮询代理' },
            { value: RUN_MODE_DUAL, label: '双代理' },
          ],
        }),
        settingsField({
          key: `module.${MODULE_SETTING_PRIME_CLICK}`,
          label: '预热时也点击',
          flowLabel: '预热点击',
          controlType: SETTING_CONTROL.SWITCH,
          capability: CAPABILITY.PROXY,
          visibility: dualRunModeVisibility(),
        }),
        settingsField({
          key: `module.${MODULE_SETTING_WORKBUDDY_HANDOFF}`,
          label: '接 WorkBuddy',
          flowLabel: '接 WorkBuddy',
          controlType: SETTING_CONTROL.SWITCH,
          capability: CAPABILITY.PROXY,
        }),
      ],
    }),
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
          capability: CAPABILITY.ACCOUNT_POOL,
          options: [
            { value: POOL.OUTLOOK, label: 'Outlook' },
            { value: POOL.OUTLOOK_ALIAS, label: 'Outlook 别名' },
            { value: POOL.QQ, label: 'QQ' },
            { value: POOL.QQ_ALIAS, label: 'QQ 别名' },
            { value: POOL.GOOGLE, label: 'Google' },
            { value: POOL.CLOUDFLARE, label: 'Cloudflare' },
            { value: POOL.ICLOUD, label: 'iCloud' },
            { value: POOL.UMGC, label: 'UMGC' },
            { value: ACCOUNT_SOURCE_MANUAL, label: '手动填写' },
          ],
        }),
      ],
    }),
    xStatusFilterSettingsSection(),
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
    }),
    settingsSection({
      id: 'prime_proxy',
      label: '预热代理',
      block: SETTING_BLOCK.PROXY,
      configScope: PROXY_SCOPE_PRIME,
      visibility: dualRunModeVisibility(),
    }),
  ];
}

const WORKFLOW_NODES = [
  { id: NODE_INITIALIZE, handler: HANDLER_INITIALIZE },
  { id: NODE_OPEN_SIGNUP, handler: HANDLER_OPEN_SIGNUP },
  { id: NODE_SUBMIT_EMAIL, handler: HANDLER_SUBMIT_EMAIL },
  { id: NODE_CONFIRM_EMAIL, handler: HANDLER_CONFIRM_EMAIL },
  { id: NODE_VERIFY_EMAIL_CODE, handler: HANDLER_VERIFY_EMAIL_CODE },
  { id: NODE_BIRTHDAY, handler: HANDLER_BIRTHDAY },
  { id: NODE_FILL_PROFILE, handler: HANDLER_FILL_PROFILE },
  { id: NODE_PRIVACY_PREFERENCES, handler: HANDLER_PRIVACY_PREFERENCES },
  { id: NODE_FINISH_ONBOARDING, handler: HANDLER_FINISH_ONBOARDING },
  { id: NODE_CHECK_REGISTRATION, handler: HANDLER_CHECK_REGISTRATION },
  { id: NODE_PERSIST_ACCOUNT, handler: HANDLER_PERSIST_ACCOUNT },
  { id: NODE_COMPLETE, handler: HANDLER_COMPLETE },
] as const;

function laterBusinessNodes(index: number): string[] {
  return WORKFLOW_NODES.slice(index + 1, WORKFLOW_NODES.length - 1).map((n) => n.id);
}

export function registrationWorkflow(): WorkflowDefinition {
  const statistics = [
    { code: 'success', label: '成功', resultCodes: ['success'] },
    { code: 'failure', label: '失败', resultCodes: ['failure'] },
  ];

  const transitionList: Array<Record<string, unknown>> = [];
  for (let i = 0; i < WORKFLOW_NODES.length; i += 1) {
    const node = WORKFLOW_NODES[i];
    if (i === WORKFLOW_NODES.length - 1) {
      transitionList.push({ from: node.id, signal: 'default', endFlow: true });
      transitionList.push({ from: node.id, signal: 'failed', endFlow: true, failFlow: true });
      continue;
    }
    transitionList.push({ from: node.id, to: WORKFLOW_NODES[i + 1].id, signal: 'default' });
    transitionList.push({
      from: node.id,
      to: NODE_COMPLETE,
      signal: 'failed',
      intent: 'failed',
      skipNodeIds: laterBusinessNodes(i),
      failFlow: true,
    });
  }

  transitionList.push(
    {
      from: NODE_INITIALIZE,
      to: NODE_COMPLETE,
      signal: SIGNAL_ALREADY_REGISTERED,
      intent: 'exit',
      skipNodeIds: laterBusinessNodes(0),
    },
    {
      from: NODE_SUBMIT_EMAIL,
      to: NODE_PERSIST_ACCOUNT,
      signal: SIGNAL_ALREADY_REGISTERED,
      intent: 'jump',
      skipNodeIds: [
        NODE_CONFIRM_EMAIL,
        NODE_VERIFY_EMAIL_CODE,
        NODE_BIRTHDAY,
        NODE_FILL_PROFILE,
        NODE_PRIVACY_PREFERENCES,
        NODE_FINISH_ONBOARDING,
        NODE_CHECK_REGISTRATION,
      ],
    },
    {
      from: NODE_SUBMIT_EMAIL,
      to: NODE_CONFIRM_EMAIL,
      signal: SIGNAL_EMAIL_CONFIRMATION,
      intent: 'normal',
      skipNodeIds: [],
    },
    {
      from: NODE_SUBMIT_EMAIL,
      to: NODE_VERIFY_EMAIL_CODE,
      signal: SIGNAL_EMAIL_CODE_REQUIRED,
      intent: 'jump',
      skipNodeIds: [NODE_CONFIRM_EMAIL],
    },
    {
      from: NODE_SUBMIT_EMAIL,
      to: NODE_FILL_PROFILE,
      signal: SIGNAL_PROFILE_REQUIRED,
      intent: 'jump',
      skipNodeIds: [NODE_CONFIRM_EMAIL, NODE_VERIFY_EMAIL_CODE, NODE_BIRTHDAY],
    },
    {
      from: NODE_SUBMIT_EMAIL,
      to: NODE_OPEN_SIGNUP,
      signal: SIGNAL_PROBE_RETRY,
      intent: 'jump',
      skipNodeIds: [
        NODE_CONFIRM_EMAIL,
        NODE_VERIFY_EMAIL_CODE,
        NODE_BIRTHDAY,
        NODE_FILL_PROFILE,
        NODE_PRIVACY_PREFERENCES,
        NODE_FINISH_ONBOARDING,
        NODE_CHECK_REGISTRATION,
        NODE_PERSIST_ACCOUNT,
      ],
    },
    {
      from: NODE_CONFIRM_EMAIL,
      to: NODE_PERSIST_ACCOUNT,
      signal: SIGNAL_ALREADY_REGISTERED,
      intent: 'jump',
      skipNodeIds: [
        NODE_VERIFY_EMAIL_CODE,
        NODE_BIRTHDAY,
        NODE_FILL_PROFILE,
        NODE_PRIVACY_PREFERENCES,
        NODE_FINISH_ONBOARDING,
        NODE_CHECK_REGISTRATION,
      ],
    },
    {
      from: NODE_CONFIRM_EMAIL,
      to: NODE_VERIFY_EMAIL_CODE,
      signal: SIGNAL_EMAIL_CODE_REQUIRED,
      intent: 'normal',
    },
    {
      from: NODE_CONFIRM_EMAIL,
      to: NODE_FILL_PROFILE,
      signal: SIGNAL_PROFILE_REQUIRED,
      intent: 'jump',
      skipNodeIds: [NODE_VERIFY_EMAIL_CODE, NODE_BIRTHDAY],
    },
    {
      from: NODE_VERIFY_EMAIL_CODE,
      to: NODE_FILL_PROFILE,
      signal: SIGNAL_PROFILE_REQUIRED,
      intent: 'jump',
      skipNodeIds: [NODE_BIRTHDAY],
    },
  );

  return {
    id: WORKFLOW_REGISTRATION,
    moduleId: MODULE_X,
    name: '注册',
    label: '注册',
    executionKind: EXECUTION_KIND.BROWSER,
    webSessionPersistenceModes: ['account', 'task'],
    defaultWebSessionPersistenceMode: 'temporary',
    runtimeRequirements: {
      accountPool: true,
      browser: true,
      mail: true,
      proxy: true,
    },
    settingsSchema: registrationSettingsSchema(),
    nodes: WORKFLOW_NODES.map((n) => ({ id: n.id, handler: n.handler })),
    lifecycle: {
      initializeNodeId: NODE_INITIALIZE,
      finalizeNodeId: NODE_COMPLETE,
    },
    transitions: workflowTransitions(transitionList as never),
    runStatistics: statistics,
    runInfo: statistics.map((stat) => ({
      code: stat.code,
      label: stat.label,
    })),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.APPEND,
      progressLogScope: PROGRESS_LOG_SCOPE.TASK_RUN,
    },
  };
}

export function modules(): ModuleDefinition[] {
  const wf = registrationWorkflow();
  const taskType = taskTypeDefinition();
  return [
    {
      id: MODULE_X,
      name: 'X',
      type: taskType.id,
      typeDefinition: taskType,
      defaultWorkflow: WORKFLOW_REGISTRATION,
      workflows: [wf],
    },
  ];
}

function makeNodeDef(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
): TaskNodeRegistration {
  const resultCodes =
    id === NODE_COMPLETE || id === NODE_CHECK_REGISTRATION
      ? [
          { code: 'success', label: '成功' },
          { code: 'failure', label: '失败' },
        ]
      : [{ code: 'failure', label: '失败' }];
  return nodeDefinition({
    id,
    taskType: TASK_TYPE_X,
    name,
    group: 'X 注册',
    handler,
    capabilities,
    observations: xObservations(),
    dataContract: { resultCodes },
  });
}

export function nodes(): TaskNodeRegistration[] {
  return [
    makeNodeDef(NODE_INITIALIZE, '初始化：取号、代理与浏览器', HANDLER_INITIALIZE, [
      CAPABILITY.ACCOUNT_POOL,
      CAPABILITY.BROWSER,
      CAPABILITY.PROXY,
      CAPABILITY.WEB_SESSION,
    ]),
    makeNodeDef(NODE_OPEN_SIGNUP, '打开 X 注册页', HANDLER_OPEN_SIGNUP, [CAPABILITY.BROWSER]),
    makeNodeDef(NODE_SUBMIT_EMAIL, '提交注册邮箱', HANDLER_SUBMIT_EMAIL, [CAPABILITY.BROWSER]),
    makeNodeDef(NODE_CONFIRM_EMAIL, '确认注册邮箱', HANDLER_CONFIRM_EMAIL, [CAPABILITY.BROWSER]),
    makeNodeDef(NODE_VERIFY_EMAIL_CODE, '填写邮箱验证码', HANDLER_VERIFY_EMAIL_CODE, [
      CAPABILITY.BROWSER,
      CAPABILITY.MAIL,
    ]),
    makeNodeDef(NODE_BIRTHDAY, '填写生日', HANDLER_BIRTHDAY, [CAPABILITY.BROWSER]),
    makeNodeDef(NODE_FILL_PROFILE, '填写姓名、用户名与密码', HANDLER_FILL_PROFILE, [CAPABILITY.BROWSER]),
    makeNodeDef(NODE_PRIVACY_PREFERENCES, '确认隐私偏好', HANDLER_PRIVACY_PREFERENCES, [CAPABILITY.BROWSER]),
    makeNodeDef(NODE_FINISH_ONBOARDING, '跳过引导页', HANDLER_FINISH_ONBOARDING, [CAPABILITY.BROWSER]),
    makeNodeDef(NODE_CHECK_REGISTRATION, '确认注册结果', HANDLER_CHECK_REGISTRATION, [CAPABILITY.BROWSER]),
    makeNodeDef(NODE_PERSIST_ACCOUNT, '保存注册资料', HANDLER_PERSIST_ACCOUNT, [
      CAPABILITY.ACCOUNT_POOL,
      CAPABILITY.BROWSER,
    ]),
    makeNodeDef(NODE_COMPLETE, '注册完成', HANDLER_COMPLETE, [
      CAPABILITY.ACCOUNT_POOL,
      CAPABILITY.BROWSER,
      CAPABILITY.PROXY,
      CAPABILITY.WEB_SESSION,
    ]),
  ];
}

export function describe(): DescribeResponse {
  return {
    modules: modules(),
    taskTypes: [taskTypeDefinition()],
    workflows: [registrationWorkflow()],
    nodes: nodes(),
    accountFields: accountFields(),
  };
}

export function defaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_REGISTRATION,
      executionRange: 'full',
    },
    account: {
      source: POOL.OUTLOOK,
      accountSelectionMode: ACCOUNT_SELECTION_AUTO,
      statusFilters: ['normal'],
      emailCodeTimeoutSeconds: DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
    [PROXY_SCOPE_PRIME]: {
      source: 'none',
      rotationInterval: 1,
    },
    webSession: {
      persistenceMode: 'temporary',
    },
    module: {
      [MODULE_SETTING_STATUS_FILTER_MODE]: ACCOUNT_FILTER_MODE_INCLUDE,
      [MODULE_SETTING_REGISTRATION_STATUS_FILTERS]: [ACCOUNT_REGISTRATION_PENDING],
      [MODULE_SETTING_RUN_MODE]: RUN_MODE_SINGLE,
      [MODULE_SETTING_PRIME_CLICK]: true,
      [MODULE_SETTING_WORKBUDDY_HANDOFF]: false,
    },
  };
}

export function normalizeBoolValue(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    return trimmed === 'true' || trimmed === '1';
  }
  if (value === undefined || value === null) {
    return fallback;
  }
  return false;
}

export function normalizeRunMode(values: Record<string, unknown>): string {
  const rawProbe = values[MODULE_SETTING_PROBE_MODE];
  const legacyRotate =
    (typeof rawProbe === 'boolean' && rawProbe) ||
    (typeof rawProbe === 'string' && normalizeBoolValue(rawProbe));

  const rawRunMode = values[MODULE_SETTING_RUN_MODE];
  if (typeof rawRunMode === 'string') {
    const lower = rawRunMode.trim().toLowerCase();
    if (lower === RUN_MODE_SINGLE) {
      return legacyRotate ? RUN_MODE_ROTATE : RUN_MODE_SINGLE;
    }
    if (lower === RUN_MODE_ROTATE) {
      return RUN_MODE_ROTATE;
    }
    if (lower === RUN_MODE_DUAL) {
      return RUN_MODE_DUAL;
    }
  }
  return legacyRotate ? RUN_MODE_ROTATE : RUN_MODE_SINGLE;
}

function normalizeStatusFilterValues(value: unknown): unknown {
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) {
      if (typeof item !== 'string') {
        return value;
      }
      out.push(item.trim().toLowerCase());
    }
    return out;
  }
  if (typeof value === 'string') {
    return configHelpers.normalizeStringList(value, { lowercase: true, dedupe: false });
  }
  return value;
}

function normalizeProxyScopeConfig(raw: unknown): Record<string, unknown> {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
  const source = configHelpers.getString(obj, 'source', 'none').toLowerCase() || 'none';
  const interval = configHelpers.getInt(obj, 'rotationInterval', 1);
  return {
    ...obj,
    source,
    rotationInterval: interval < 1 ? 1 : interval,
  };
}

export function normalizeConfig(rawCfg: unknown): TaskConfig {
  const rawObj =
    rawCfg && typeof rawCfg === 'object' && !Array.isArray(rawCfg) ? (rawCfg as Record<string, unknown>) : {};
  const rawModuleInput =
    rawObj.module && typeof rawObj.module === 'object' && !Array.isArray(rawObj.module)
      ? (rawObj.module as Record<string, unknown>)
      : {};

  const cfg = normalizeCommonConfig(rawCfg, defaultConfig());
  const acc = (cfg.account ?? {}) as Record<string, unknown>;
  const timeout = configHelpers.getInt(acc, 'emailCodeTimeoutSeconds', 0);
  cfg.account = {
    ...acc,
    emailCodeTimeoutSeconds: timeout <= 0 ? DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS : timeout,
  };

  const webSessionRaw =
    rawObj.webSession && typeof rawObj.webSession === 'object' && !Array.isArray(rawObj.webSession)
      ? (rawObj.webSession as Record<string, unknown>)
      : {};
  const persistenceMode = configHelpers.getString(webSessionRaw, 'persistenceMode', 'temporary').toLowerCase() || 'temporary';
  cfg.webSession = {
    ...webSessionRaw,
    persistenceMode,
  };

  const moduleOut: Record<string, unknown> = {
    [MODULE_SETTING_STATUS_FILTER_MODE]:
      rawModuleInput[MODULE_SETTING_STATUS_FILTER_MODE] !== undefined
        ? typeof rawModuleInput[MODULE_SETTING_STATUS_FILTER_MODE] === 'string'
          ? rawModuleInput[MODULE_SETTING_STATUS_FILTER_MODE].trim().toLowerCase()
          : rawModuleInput[MODULE_SETTING_STATUS_FILTER_MODE]
        : ACCOUNT_FILTER_MODE_INCLUDE,
    [MODULE_SETTING_REGISTRATION_STATUS_FILTERS]:
      rawModuleInput[MODULE_SETTING_REGISTRATION_STATUS_FILTERS] !== undefined
        ? normalizeStatusFilterValues(rawModuleInput[MODULE_SETTING_REGISTRATION_STATUS_FILTERS])
        : [ACCOUNT_REGISTRATION_PENDING],
    [MODULE_SETTING_RUN_MODE]: normalizeRunMode(rawModuleInput),
    [MODULE_SETTING_PRIME_CLICK]:
      rawModuleInput[MODULE_SETTING_PRIME_CLICK] !== undefined
        ? normalizeBoolValue(rawModuleInput[MODULE_SETTING_PRIME_CLICK], false)
        : true,
    [MODULE_SETTING_WORKBUDDY_HANDOFF]:
      rawModuleInput[MODULE_SETTING_WORKBUDDY_HANDOFF] !== undefined
        ? normalizeBoolValue(rawModuleInput[MODULE_SETTING_WORKBUDDY_HANDOFF], false)
        : false,
  };
  cfg.module = moduleOut;
  cfg[PROXY_SCOPE_PRIME] = normalizeProxyScopeConfig(rawObj[PROXY_SCOPE_PRIME]);
  return cfg;
}

function validateProxySource(sourceRaw: unknown): void {
  const source = String(sourceRaw ?? '').trim().toLowerCase();
  if (!['', 'none', 'manual', 'resin', 'nex'].includes(source)) {
    throw new AmError('INVALID_PROXY_SOURCE', `unsupported proxy source: ${String(sourceRaw ?? '')}`);
  }
}

export function validateConfig(rawCfg: unknown): void {
  const cfg = normalizeCommonConfig(rawCfg, defaultConfig());
  const rawObj =
    rawCfg && typeof rawCfg === 'object' && !Array.isArray(rawCfg) ? (rawCfg as Record<string, unknown>) : {};
  const moduleCfg =
    rawObj.module && typeof rawObj.module === 'object' && !Array.isArray(rawObj.module)
      ? (rawObj.module as Record<string, unknown>)
      : cfg.module;
  if (!moduleCfg || typeof moduleCfg !== 'object') {
    throw new AmError('MISSING_MODULE_CONFIG', 'X 模块配置缺失');
  }

  if (moduleCfg[MODULE_SETTING_RUN_MODE] !== undefined) {
    const mode = moduleCfg[MODULE_SETTING_RUN_MODE];
    if (typeof mode !== 'string') {
      throw new AmError('INVALID_RUN_MODE', 'X run mode must be a string');
    }
    if (mode !== RUN_MODE_SINGLE && mode !== RUN_MODE_ROTATE && mode !== RUN_MODE_DUAL) {
      throw new AmError('INVALID_RUN_MODE', `unsupported X run mode: ${mode}`);
    }
  }
  if (moduleCfg[MODULE_SETTING_PRIME_CLICK] !== undefined && typeof moduleCfg[MODULE_SETTING_PRIME_CLICK] !== 'boolean') {
    throw new AmError('INVALID_PRIME_CLICK', 'X prime click must be a boolean');
  }
  if (
    moduleCfg[MODULE_SETTING_WORKBUDDY_HANDOFF] !== undefined &&
    typeof moduleCfg[MODULE_SETTING_WORKBUDDY_HANDOFF] !== 'boolean'
  ) {
    throw new AmError('INVALID_WORKBUDDY_HANDOFF', 'X workbuddy handoff must be a boolean');
  }

  const primeProxy = rawObj[PROXY_SCOPE_PRIME];
  if (primeProxy && typeof primeProxy === 'object' && !Array.isArray(primeProxy) && Object.keys(primeProxy).length > 0) {
    validateProxySource((primeProxy as Record<string, unknown>).source);
  }

  if (moduleCfg[MODULE_SETTING_STATUS_FILTER_MODE] !== undefined) {
    const mode = moduleCfg[MODULE_SETTING_STATUS_FILTER_MODE];
    if (typeof mode !== 'string') {
      throw new AmError('INVALID_STATUS_FILTER_MODE', 'X status filter mode must be a string');
    }
    if (mode !== ACCOUNT_FILTER_MODE_INCLUDE && mode !== ACCOUNT_FILTER_MODE_EXCLUDE) {
      throw new AmError('INVALID_STATUS_FILTER_MODE', `unsupported X status filter mode: ${mode.trim()}`);
    }
  }

  if (moduleCfg[MODULE_SETTING_REGISTRATION_STATUS_FILTERS] !== undefined) {
    const rawFilters = moduleCfg[MODULE_SETTING_REGISTRATION_STATUS_FILTERS];
    if (!Array.isArray(rawFilters)) {
      throw new AmError('INVALID_STATUS_FILTERS', 'X registration status filters must be a string list');
    }
    for (const item of rawFilters) {
      if (typeof item !== 'string') {
        throw new AmError('INVALID_STATUS_FILTERS', 'X registration status filters must be a string list');
      }
      if (
        ![
          ACCOUNT_REGISTRATION_PENDING,
          ACCOUNT_REGISTRATION_REGISTERED,
          ACCOUNT_REGISTRATION_FAILED,
          ACCOUNT_REGISTRATION_RISK_CONTROL,
        ].includes(item)
      ) {
        throw new AmError('INVALID_STATUS_FILTER', `unsupported X registration status filter: ${item}`);
      }
    }
  }
}

export function settingConfigValues(
  cfg: Record<string, unknown>,
  key: string,
): { values: string[]; handled: boolean } {
  const trimmed = String(key ?? '').trim();
  if (!trimmed.startsWith('module.')) {
    return { values: [], handled: false };
  }
  const moduleCfg = (cfg?.module as Record<string, unknown> | undefined) ?? {};
  const fieldKey = trimmed.slice('module.'.length);
  const raw = moduleCfg[fieldKey];
  if (raw === undefined || raw === null) {
    return { values: [], handled: true };
  }
  return { values: [String(raw).trim()], handled: true };
}
