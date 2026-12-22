import {
  AmError,
  DescribeResponse,
  ModuleDefinition,
  RuntimeRequirements,
  TaskNodeRegistration,
  TaskTypeDefinition,
  WorkflowDefinition,
} from '@am/sdk';
import {
  CAPABILITY,
  EXECUTION_KIND,
  OBSERVATION_SOURCE,
  POOL,
  SETTING_BLOCK,
  SETTING_CONTROL,
  STATS_AGGREGATION_STRATEGY,
  SettingOption,
  TaskConfig,
  TaskSettingItem,
  TaskSettingSection,
  configHelpers,
  nodeDefinition,
  normalizeCommonConfig,
  observation,
  settingsField,
  settingsSection,
  workflowTransitions,
} from '@am/compat';
import {
  ACCOUNT_SELECTION_AUTO,
  ACCOUNT_SOURCE_MANUAL,
  DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
  HANDLER_CHECK_RESULT,
  HANDLER_CLOSE_PAYMENT,
  HANDLER_COMPLETE,
  HANDLER_FILL_ACCOUNT,
  HANDLER_FILL_ADDRESS,
  HANDLER_FILL_IDENTITY,
  HANDLER_FILL_PAYMENT,
  HANDLER_INITIALIZE,
  HANDLER_OPEN_PAYMENT,
  HANDLER_OPEN_SIGNUP,
  HANDLER_OPEN_VERIFICATION,
  HANDLER_READ_VERIFICATION,
  HANDLER_SELECT_HOME_REGION,
  HANDLER_SEND_VERIFICATION,
  HANDLER_SOLVE_CAPTCHA,
  HANDLER_SUBMIT_REGISTRATION,
  HANDLER_WAIT_FOR_INSPECTION,
  MODULE_ORACLE,
  MODULE_SETTING_ADDRESS1,
  MODULE_SETTING_BILLING_COUNTRY,
  MODULE_SETTING_CARD_CVN,
  MODULE_SETTING_CARD_NUMBER,
  MODULE_SETTING_CARD_TYPE,
  MODULE_SETTING_CITY,
  MODULE_SETTING_DEPARTMENT_NAME,
  MODULE_SETTING_EXPIRY_MONTH,
  MODULE_SETTING_EXPIRY_YEAR,
  MODULE_SETTING_FIRST_NAME,
  MODULE_SETTING_HOME_REGION,
  MODULE_SETTING_JOB_TITLE,
  MODULE_SETTING_LAST_NAME,
  MODULE_SETTING_PASSWORD,
  MODULE_SETTING_PHONE_NUMBER,
  MODULE_SETTING_POSTAL_CODE,
  MODULE_SETTING_PROVINCE,
  NODE_CHECK_RESULT,
  NODE_CLOSE_PAYMENT,
  NODE_COMPLETE,
  NODE_FILL_ACCOUNT,
  NODE_FILL_ADDRESS,
  NODE_FILL_IDENTITY,
  NODE_FILL_PAYMENT,
  NODE_INITIALIZE,
  NODE_OPEN_PAYMENT,
  NODE_OPEN_SIGNUP,
  NODE_OPEN_VERIFICATION,
  NODE_READ_VERIFICATION,
  NODE_SELECT_HOME_REGION,
  NODE_SEND_VERIFICATION,
  NODE_SOLVE_CAPTCHA,
  NODE_SUBMIT_REGISTRATION,
  NODE_WAIT_FOR_INSPECTION,
  SIGNAL_EMAIL_VERIFICATION_FAILED,
  SIGNAL_POSSIBLE_SUCCESS,
  SIGNAL_REGISTRATION_REJECTED,
  TASK_TYPE_ORACLE,
  WORKFLOW_REGISTRATION,
} from './contract.ts';
import { billingCountryOptions, homeRegionOptions } from './options.ts';

export const ORACLE_ACCOUNT_POOLS: string[] = [
  POOL.OUTLOOK,
  POOL.OUTLOOK_ALIAS,
  POOL.QQ,
  POOL.QQ_ALIAS,
  POOL.GOOGLE,
  POOL.CLOUDFLARE,
  POOL.ICLOUD,
];

function oracleTaskObservations() {
  return [
    observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['oracle_signup']),
    observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node', 'hcaptcha']),
    observation(OBSERVATION_SOURCE.REMOTE_API, ['mailbox', 'proxy_binding']),
    observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['oracle_registration']),
  ];
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_ORACLE,
    label: 'Oracle',
    accountPluginId: TASK_TYPE_ORACLE,
    accountPluginPools: [...ORACLE_ACCOUNT_POOLS],
    persistenceNamespace: TASK_TYPE_ORACLE,
    observations: oracleTaskObservations(),
  };
}

function settingItem(
  key: string,
  label: string,
  controlType: string,
  width: string,
  row: number,
  options?: SettingOption[],
): TaskSettingItem {
  return settingsField({
    key: `module.${key}`,
    label,
    flowLabel: label,
    controlType,
    width,
    ...(options ? { options } : {}),
    meta: { row },
  });
}

export function registrationSettingsSchema(): TaskSettingSection[] {
  const billingCountry = settingItem(
    MODULE_SETTING_BILLING_COUNTRY,
    '账单国家/地区',
    SETTING_CONTROL.SELECT,
    'medium',
    1,
    billingCountryOptions(),
  );
  billingCountry.meta = {
    ...(billingCountry.meta ?? {}),
    searchable: true,
    searchPlaceholder: '搜索国家',
  };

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
            { value: ACCOUNT_SOURCE_MANUAL, label: '手动填写' },
          ],
        }),
      ],
    }),
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
    }),
    settingsSection({
      id: 'oracle_identity',
      label: '注册资料',
      layout: 'grouped-inline',
      items: [
        billingCountry,
        settingItem(MODULE_SETTING_FIRST_NAME, 'First Name', SETTING_CONTROL.INPUT, 'medium', 1),
        settingItem(MODULE_SETTING_LAST_NAME, 'Last Name', SETTING_CONTROL.INPUT, 'medium', 1),
        settingItem(MODULE_SETTING_PASSWORD, '注册密码', SETTING_CONTROL.SECRET, 'wide', 2),
        settingItem(MODULE_SETTING_HOME_REGION, '主区域', SETTING_CONTROL.SELECT, 'medium', 2, homeRegionOptions()),
        settingItem(MODULE_SETTING_DEPARTMENT_NAME, '部门名称（日本必填）', SETTING_CONTROL.INPUT, 'medium', 3),
        settingItem(MODULE_SETTING_JOB_TITLE, '职位（日本，可选）', SETTING_CONTROL.INPUT, 'medium', 3),
      ],
    }),
    settingsSection({
      id: 'oracle_address',
      label: '地址资料',
      layout: 'grouped-inline',
      items: [
        settingItem(MODULE_SETTING_ADDRESS1, '地址1', SETTING_CONTROL.INPUT, 'wide', 1),
        settingItem(MODULE_SETTING_CITY, '城市', SETTING_CONTROL.INPUT, 'medium', 2),
        settingItem(MODULE_SETTING_PROVINCE, '省份', SETTING_CONTROL.INPUT, 'medium', 2),
        settingItem(MODULE_SETTING_POSTAL_CODE, '邮编', SETTING_CONTROL.INPUT, 'medium', 2),
        settingItem(MODULE_SETTING_PHONE_NUMBER, '电话号码（不含国家区号）', SETTING_CONTROL.INPUT, 'medium', 3),
      ],
    }),
    settingsSection({
      id: 'oracle_payment',
      label: '支付资料',
      layout: 'grouped-inline',
      items: [
        settingItem(MODULE_SETTING_CARD_TYPE, '卡类型', SETTING_CONTROL.SELECT, 'medium', 1, [
          { value: 'visa', label: 'Visa' },
          { value: 'mastercard', label: 'Mastercard' },
          { value: 'amex', label: 'American Express' },
        ]),
        settingItem(MODULE_SETTING_CARD_NUMBER, '卡号', SETTING_CONTROL.SECRET, 'wide', 1),
        settingItem(MODULE_SETTING_EXPIRY_MONTH, '有效期月份', SETTING_CONTROL.INPUT, 'small', 2),
        settingItem(MODULE_SETTING_EXPIRY_YEAR, '有效期年份', SETTING_CONTROL.INPUT, 'small', 2),
        settingItem(MODULE_SETTING_CARD_CVN, 'CVN', SETTING_CONTROL.SECRET, 'small', 2),
      ],
    }),
  ];
}

const WORKFLOW_NODES = [
  { id: NODE_INITIALIZE, handler: HANDLER_INITIALIZE },
  { id: NODE_OPEN_SIGNUP, handler: HANDLER_OPEN_SIGNUP },
  { id: NODE_FILL_IDENTITY, handler: HANDLER_FILL_IDENTITY },
  { id: NODE_SOLVE_CAPTCHA, handler: HANDLER_SOLVE_CAPTCHA },
  { id: NODE_SEND_VERIFICATION, handler: HANDLER_SEND_VERIFICATION },
  { id: NODE_READ_VERIFICATION, handler: HANDLER_READ_VERIFICATION },
  { id: NODE_OPEN_VERIFICATION, handler: HANDLER_OPEN_VERIFICATION },
  { id: NODE_FILL_ACCOUNT, handler: HANDLER_FILL_ACCOUNT },
  { id: NODE_SELECT_HOME_REGION, handler: HANDLER_SELECT_HOME_REGION },
  { id: NODE_FILL_ADDRESS, handler: HANDLER_FILL_ADDRESS },
  { id: NODE_OPEN_PAYMENT, handler: HANDLER_OPEN_PAYMENT },
  { id: NODE_FILL_PAYMENT, handler: HANDLER_FILL_PAYMENT },
  { id: NODE_CLOSE_PAYMENT, handler: HANDLER_CLOSE_PAYMENT },
  { id: NODE_SUBMIT_REGISTRATION, handler: HANDLER_SUBMIT_REGISTRATION },
  { id: NODE_CHECK_RESULT, handler: HANDLER_CHECK_RESULT },
  { id: NODE_WAIT_FOR_INSPECTION, handler: HANDLER_WAIT_FOR_INSPECTION },
  { id: NODE_COMPLETE, handler: HANDLER_COMPLETE },
] as const;

function laterBusinessNodes(index: number): string[] {
  return WORKFLOW_NODES.slice(index + 1, WORKFLOW_NODES.length - 1).map((n) => n.id);
}

export function registrationWorkflow(): WorkflowDefinition {
  const statistics = [{ code: 'failure', label: '失败', resultCodes: ['failure'] }];
  const transitionList: Array<Record<string, unknown>> = [];

  for (let i = 0; i < WORKFLOW_NODES.length; i += 1) {
    const node = WORKFLOW_NODES[i];
    if (node.id === NODE_COMPLETE) {
      transitionList.push({ from: node.id, signal: 'default', endFlow: true });
      transitionList.push({ from: node.id, signal: 'failed', endFlow: true, failFlow: true });
      continue;
    }
    const failureTransition = {
      from: node.id,
      to: NODE_COMPLETE,
      signal: 'failed',
      intent: 'failed',
      skipNodeIds: laterBusinessNodes(i),
      failFlow: true,
    };
    if (node.id === NODE_CHECK_RESULT) {
      transitionList.push(failureTransition);
      transitionList.push({ ...failureTransition, signal: 'default' });
      transitionList.push({ ...failureTransition, signal: SIGNAL_EMAIL_VERIFICATION_FAILED });
      transitionList.push({ ...failureTransition, signal: SIGNAL_REGISTRATION_REJECTED });
      transitionList.push({
        from: NODE_CHECK_RESULT,
        to: NODE_WAIT_FOR_INSPECTION,
        signal: SIGNAL_POSSIBLE_SUCCESS,
        intent: 'normal',
      });
      continue;
    }
    transitionList.push({ from: node.id, to: WORKFLOW_NODES[i + 1].id, signal: 'default' });
    transitionList.push(failureTransition);
  }

  return {
    id: WORKFLOW_REGISTRATION,
    moduleId: MODULE_ORACLE,
    name: '注册',
    label: '注册',
    executionKind: EXECUTION_KIND.BROWSER,
    webSessionPersistenceModes: ['task', 'account'],
    defaultWebSessionPersistenceMode: 'task',
    runtimeRequirements: {
      accountPool: true,
      browser: true,
      hcaptchaSolver: true,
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
    runInfo: statistics.map((stat) => ({ code: stat.code, label: stat.label })),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
  };
}

export function modules(): ModuleDefinition[] {
  const tt = taskTypeDefinition();
  return [
    {
      id: MODULE_ORACLE,
      name: 'Oracle',
      type: tt.id,
      typeDefinition: tt,
      defaultWorkflow: WORKFLOW_REGISTRATION,
      workflows: [registrationWorkflow()],
    },
  ];
}

function makeOracleNodeDef(id: string, name: string, handler: string): TaskNodeRegistration {
  let capabilities: string[] = [];
  const observations = [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['oracle_registration'])];

  if (id === NODE_INITIALIZE || id === NODE_COMPLETE) {
    capabilities = [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.PROXY, CAPABILITY.WEB_SESSION];
    observations.push(observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']));
  } else if (id === NODE_READ_VERIFICATION) {
    capabilities = [CAPABILITY.MAIL];
    observations.push(observation(OBSERVATION_SOURCE.REMOTE_API, ['mailbox']));
  } else {
    capabilities = [CAPABILITY.BROWSER];
    observations.push(observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['oracle_signup']));
  }

  return nodeDefinition({
    id,
    taskType: TASK_TYPE_ORACLE,
    name,
    group: 'Oracle 注册',
    handler,
    capabilities,
    observations,
    dataContract: {
      resultCodes: [{ code: 'failure', label: '失败' }],
    },
  });
}

export function nodes(): TaskNodeRegistration[] {
  return [
    makeOracleNodeDef(NODE_INITIALIZE, '初始化注册', HANDLER_INITIALIZE),
    makeOracleNodeDef(NODE_OPEN_SIGNUP, '打开注册页', HANDLER_OPEN_SIGNUP),
    makeOracleNodeDef(NODE_FILL_IDENTITY, '选择账单国家并填写姓名、邮箱', HANDLER_FILL_IDENTITY),
    makeOracleNodeDef(NODE_SOLVE_CAPTCHA, '完成 hCaptcha 验证', HANDLER_SOLVE_CAPTCHA),
    makeOracleNodeDef(NODE_SEND_VERIFICATION, '发送验证邮件', HANDLER_SEND_VERIFICATION),
    makeOracleNodeDef(NODE_READ_VERIFICATION, '读取 Oracle 验证邮件', HANDLER_READ_VERIFICATION),
    makeOracleNodeDef(NODE_OPEN_VERIFICATION, '打开邮箱验证链接', HANDLER_OPEN_VERIFICATION),
    makeOracleNodeDef(NODE_FILL_ACCOUNT, '填写英文全名、密码并选择个人客户', HANDLER_FILL_ACCOUNT),
    makeOracleNodeDef(NODE_SELECT_HOME_REGION, '选择主区域并确认继续', HANDLER_SELECT_HOME_REGION),
    makeOracleNodeDef(NODE_FILL_ADDRESS, '填写地址、电话并继续', HANDLER_FILL_ADDRESS),
    makeOracleNodeDef(NODE_OPEN_PAYMENT, '添加信用卡验证方式', HANDLER_OPEN_PAYMENT),
    makeOracleNodeDef(NODE_FILL_PAYMENT, '填写并提交信用卡验证', HANDLER_FILL_PAYMENT),
    makeOracleNodeDef(NODE_CLOSE_PAYMENT, '关闭支付验证浮窗', HANDLER_CLOSE_PAYMENT),
    makeOracleNodeDef(NODE_SUBMIT_REGISTRATION, '同意协议并开始免费试用', HANDLER_SUBMIT_REGISTRATION),
    makeOracleNodeDef(NODE_CHECK_RESULT, '检查邮箱验证失败、ABC 错误及注册结果', HANDLER_CHECK_RESULT),
    makeOracleNodeDef(NODE_WAIT_FOR_INSPECTION, '疑似成功，保留现场等待手动停止', HANDLER_WAIT_FOR_INSPECTION),
    makeOracleNodeDef(NODE_COMPLETE, '结束注册', HANDLER_COMPLETE),
  ];
}

export function describe(): DescribeResponse {
  return {
    modules: modules(),
    taskTypes: [taskTypeDefinition()],
    workflows: [registrationWorkflow()],
    nodes: nodes(),
  };
}

export function defaultModule(): Record<string, string> {
  return {
    [MODULE_SETTING_BILLING_COUNTRY]: 'Japan',
    [MODULE_SETTING_FIRST_NAME]: '',
    [MODULE_SETTING_LAST_NAME]: '',
    [MODULE_SETTING_PASSWORD]: '',
    [MODULE_SETTING_DEPARTMENT_NAME]: '',
    [MODULE_SETTING_JOB_TITLE]: '',
    [MODULE_SETTING_HOME_REGION]: '',
    [MODULE_SETTING_ADDRESS1]: '',
    [MODULE_SETTING_CITY]: '',
    [MODULE_SETTING_PROVINCE]: '',
    [MODULE_SETTING_POSTAL_CODE]: '',
    [MODULE_SETTING_PHONE_NUMBER]: '',
    [MODULE_SETTING_CARD_TYPE]: '',
    [MODULE_SETTING_CARD_NUMBER]: '',
    [MODULE_SETTING_EXPIRY_MONTH]: '',
    [MODULE_SETTING_EXPIRY_YEAR]: '',
    [MODULE_SETTING_CARD_CVN]: '',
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
    webSession: {
      persistenceMode: 'task',
    },
    module: defaultModule(),
  };
}

export function normalizeConfig(rawCfg: unknown): TaskConfig {
  const rawObj =
    rawCfg && typeof rawCfg === 'object' && !Array.isArray(rawCfg) ? (rawCfg as Record<string, unknown>) : {};
  const rawMod =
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
  const persistenceMode = configHelpers.getString(webSessionRaw, 'persistenceMode', 'task').toLowerCase() || 'task';
  cfg.webSession = {
    ...webSessionRaw,
    persistenceMode,
  };

  const moduleOut: Record<string, unknown> = defaultModule();
  for (const key of Object.keys(moduleOut)) {
    if (rawMod[key] !== undefined) {
      const v = rawMod[key];
      moduleOut[key] = typeof v === 'string' ? v.trim() : v;
    }
  }
  cfg.module = moduleOut;
  return cfg;
}

export function validateConfig(rawCfg: unknown): void {
  const cfg = normalizeCommonConfig(rawCfg, defaultConfig());
  if (!cfg.module || typeof cfg.module !== 'object') {
    throw new AmError('MISSING_MODULE_CONFIG', 'Oracle 模块配置缺失');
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

export function runtimeRequirements(rawCfg?: unknown): { requirements: RuntimeRequirements; handled: boolean } {
  const cfg =
    rawCfg && typeof rawCfg === 'object' && !Array.isArray(rawCfg) ? (rawCfg as Record<string, unknown>) : {};
  const ws = (cfg.webSession as Record<string, unknown> | undefined) ?? {};
  const mode = String(ws.persistenceMode ?? 'task').trim().toLowerCase() || 'task';
  return {
    requirements: {
      accountPool: true,
      browser: true,
      hcaptchaSolver: true,
      mail: true,
      proxy: true,
      ...(mode !== 'temporary' ? { webSession: true } : {}),
    },
    handled: true,
  };
}
