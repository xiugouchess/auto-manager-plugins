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
  SETTING_BLOCK,
  SETTING_CONTROL,
  TaskConfig,
  TaskSMSConfig,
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
  DEFAULT_BASE_URL,
  HANDLER_ACQUIRE_CODE,
  HANDLER_ACQUIRE_PHONE,
  HANDLER_COMPLETE,
  HANDLER_INITIALIZE,
  HANDLER_REQUEST_SMS,
  HANDLER_SUBMIT_CODE,
  HANDLER_SUBMIT_PHONE,
  HANDLER_VERIFY_LOGIN,
  MODULE_SETTING_BASE_URL,
  MODULE_SETTING_BASIC_AUTH_PASSWORD,
  MODULE_WHATSAPP,
  NODE_ACQUIRE_CODE,
  NODE_ACQUIRE_PHONE,
  NODE_COMPLETE,
  NODE_INITIALIZE,
  NODE_REQUEST_SMS,
  NODE_SUBMIT_CODE,
  NODE_SUBMIT_PHONE,
  NODE_VERIFY_LOGIN,
  SIGNAL_PHONE_REJECTED,
  TASK_TYPE_WHATSAPP,
  WORKFLOW_REGISTRATION,
  smsServiceCodes,
} from './contract.ts';

export interface WaClientConfig {
  baseUrl: string;
  basicAuthPassword: string;
  proxyUrl?: string;
}

export function normalizeClientConfig(cfg: Partial<WaClientConfig>): WaClientConfig {
  const out: WaClientConfig = {
    baseUrl: String(cfg.baseUrl ?? '').trim().replace(/\/+$/, ''),
    basicAuthPassword: String(cfg.basicAuthPassword ?? '').trim(),
  };
  const proxyUrl = String(cfg.proxyUrl ?? '').trim();
  if (proxyUrl) {
    out.proxyUrl = proxyUrl;
  }
  return out;
}

export function validateClientConfig(cfg: Partial<WaClientConfig>): void {
  const normalized = normalizeClientConfig(cfg);
  if (!normalized.baseUrl) {
    throw new AmError('INVALID_WA_APP_URL', `wa-app 地址无效: ${normalized.baseUrl}`);
  }
  if (normalized.baseUrl.includes('?') || normalized.baseUrl.includes('#')) {
    throw new AmError('INVALID_WA_APP_URL', 'wa-app 地址不能包含查询参数或片段');
  }
  let parsed: URL;
  try {
    parsed = new URL(normalized.baseUrl);
  } catch {
    throw new AmError('INVALID_WA_APP_URL', `wa-app 地址无效: ${normalized.baseUrl}`);
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') {
    throw new AmError('INVALID_WA_APP_URL', `wa-app 地址仅支持 http 或 https: ${normalized.baseUrl}`);
  }
  if (!parsed.host) {
    throw new AmError('INVALID_WA_APP_URL', `wa-app 地址无效: ${normalized.baseUrl}`);
  }
  if (parsed.username !== '' || parsed.password !== '' || /^https?:\/\/[^/]*@/.test(normalized.baseUrl)) {
    throw new AmError('INVALID_WA_APP_URL', 'wa-app 地址不能包含用户信息');
  }
}

export function clientConfigFromTaskConfig(cfg: Record<string, unknown> | undefined): WaClientConfig {
  const moduleCfg = (cfg?.module as Record<string, unknown> | undefined) ?? {};
  return normalizeClientConfig({
    baseUrl: configHelpers.getString(moduleCfg, MODULE_SETTING_BASE_URL),
    basicAuthPassword: configHelpers.getString(moduleCfg, MODULE_SETTING_BASIC_AUTH_PASSWORD),
  });
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_WHATSAPP,
    name: 'Whatsapp',
    label: 'Whatsapp',
    persistenceNamespace: TASK_TYPE_WHATSAPP,
    runtimePolicy: {
      smsServiceCodes: smsServiceCodes(),
      supportsConcurrency: true,
    },
    observations: [
      observation(OBSERVATION_SOURCE.REMOTE_API, ['wa_app']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['sms_runtime', 'finalize_runtime']),
    ],
  };
}

export function taskTypes(): TaskTypeDefinition[] {
  return [taskTypeDefinition()];
}

export function registrationSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'wa_app',
      label: 'wa-app 服务',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_BASE_URL}`,
          label: '地址',
          flowLabel: 'wa-app 地址',
          controlType: SETTING_CONTROL.INPUT,
          layout: 'wide',
          width: 'wide',
          placeholder: DEFAULT_BASE_URL,
        }),
        settingsField({
          key: `module.${MODULE_SETTING_BASIC_AUTH_PASSWORD}`,
          label: 'Basic Auth 密码',
          flowLabel: 'Basic Auth 密码',
          controlType: SETTING_CONTROL.SECRET,
          layout: 'wide',
          width: 'wide',
        }),
      ],
    }),
    settingsSection({
      id: 'proxy',
      label: '代理服务',
      block: SETTING_BLOCK.PROXY,
    }),
    settingsSection({
      id: 'sms',
      label: '短信服务',
      block: SETTING_BLOCK.SMS,
    }),
  ];
}

export function registrationWorkflow(): WorkflowDefinition {
  const statistics = [
    { code: 'success', label: '成功', resultCodes: ['success'] },
    { code: 'failure', label: '失败', resultCodes: ['failure'] },
  ];
  return {
    id: WORKFLOW_REGISTRATION,
    moduleId: MODULE_WHATSAPP,
    name: '注册',
    label: '注册',
    executionKind: EXECUTION_KIND.API,
    runtimeRequirements: {
      sms: true,
      proxy: true,
      whatsapp: true,
    },
    settingsSchema: registrationSettingsSchema(),
    nodes: [
      { id: NODE_INITIALIZE, handler: HANDLER_INITIALIZE },
      { id: NODE_ACQUIRE_PHONE, handler: HANDLER_ACQUIRE_PHONE },
      { id: NODE_SUBMIT_PHONE, handler: HANDLER_SUBMIT_PHONE },
      { id: NODE_REQUEST_SMS, handler: HANDLER_REQUEST_SMS },
      { id: NODE_ACQUIRE_CODE, handler: HANDLER_ACQUIRE_CODE },
      { id: NODE_SUBMIT_CODE, handler: HANDLER_SUBMIT_CODE },
      { id: NODE_VERIFY_LOGIN, handler: HANDLER_VERIFY_LOGIN },
      { id: NODE_COMPLETE, handler: HANDLER_COMPLETE },
    ],
    lifecycle: {
      initializeNodeId: NODE_INITIALIZE,
      finalizeNodeId: NODE_COMPLETE,
    },
    transitions: workflowTransitions([
      { from: NODE_INITIALIZE, to: NODE_ACQUIRE_PHONE, signal: 'default' },
      {
        from: NODE_INITIALIZE,
        to: NODE_COMPLETE,
        signal: 'failed',
        skipNodeIds: [
          NODE_ACQUIRE_PHONE,
          NODE_SUBMIT_PHONE,
          NODE_REQUEST_SMS,
          NODE_ACQUIRE_CODE,
          NODE_SUBMIT_CODE,
          NODE_VERIFY_LOGIN,
        ],
        failFlow: true,
      },

      { from: NODE_ACQUIRE_PHONE, to: NODE_SUBMIT_PHONE, signal: 'default' },
      {
        from: NODE_ACQUIRE_PHONE,
        to: NODE_COMPLETE,
        signal: 'failed',
        skipNodeIds: [
          NODE_SUBMIT_PHONE,
          NODE_REQUEST_SMS,
          NODE_ACQUIRE_CODE,
          NODE_SUBMIT_CODE,
          NODE_VERIFY_LOGIN,
        ],
        failFlow: true,
      },

      { from: NODE_SUBMIT_PHONE, to: NODE_REQUEST_SMS, signal: 'default' },
      {
        from: NODE_SUBMIT_PHONE,
        to: NODE_ACQUIRE_PHONE,
        signal: SIGNAL_PHONE_REJECTED,
        intent: 'retry',
        resetNodeIds: [
          NODE_ACQUIRE_PHONE,
          NODE_SUBMIT_PHONE,
          NODE_REQUEST_SMS,
          NODE_ACQUIRE_CODE,
          NODE_SUBMIT_CODE,
          NODE_VERIFY_LOGIN,
        ],
      },
      {
        from: NODE_SUBMIT_PHONE,
        to: NODE_COMPLETE,
        signal: 'failed',
        skipNodeIds: [NODE_REQUEST_SMS, NODE_ACQUIRE_CODE, NODE_SUBMIT_CODE, NODE_VERIFY_LOGIN],
        failFlow: true,
      },

      { from: NODE_REQUEST_SMS, to: NODE_ACQUIRE_CODE, signal: 'default' },
      {
        from: NODE_REQUEST_SMS,
        to: NODE_ACQUIRE_PHONE,
        signal: SIGNAL_PHONE_REJECTED,
        intent: 'retry',
        resetNodeIds: [
          NODE_ACQUIRE_PHONE,
          NODE_SUBMIT_PHONE,
          NODE_REQUEST_SMS,
          NODE_ACQUIRE_CODE,
          NODE_SUBMIT_CODE,
          NODE_VERIFY_LOGIN,
        ],
      },
      {
        from: NODE_REQUEST_SMS,
        to: NODE_COMPLETE,
        signal: 'failed',
        skipNodeIds: [NODE_ACQUIRE_CODE, NODE_SUBMIT_CODE, NODE_VERIFY_LOGIN],
        failFlow: true,
      },

      { from: NODE_ACQUIRE_CODE, to: NODE_SUBMIT_CODE, signal: 'default' },
      {
        from: NODE_ACQUIRE_CODE,
        to: NODE_COMPLETE,
        signal: 'failed',
        skipNodeIds: [NODE_SUBMIT_CODE, NODE_VERIFY_LOGIN],
        failFlow: true,
      },

      { from: NODE_SUBMIT_CODE, to: NODE_VERIFY_LOGIN, signal: 'default' },
      {
        from: NODE_SUBMIT_CODE,
        to: NODE_COMPLETE,
        signal: 'failed',
        skipNodeIds: [NODE_VERIFY_LOGIN],
        failFlow: true,
      },

      { from: NODE_VERIFY_LOGIN, to: NODE_COMPLETE, signal: 'default' },
      {
        from: NODE_VERIFY_LOGIN,
        to: NODE_COMPLETE,
        signal: 'failed',
        failFlow: true,
      },

      { from: NODE_COMPLETE, signal: 'default', endFlow: true },
      { from: NODE_COMPLETE, signal: 'failed', endFlow: true, failFlow: true },
    ]),
    runStatistics: statistics,
    runInfo: statistics.map((s) => ({ code: s.code, label: s.label })),
    runPolicy: { statsAggregationStrategy: 'result_code' },
  };
}

export function modules(): ModuleDefinition[] {
  const tt = taskTypeDefinition();
  const wf = registrationWorkflow();
  return [
    {
      id: MODULE_WHATSAPP,
      name: 'Whatsapp',
      type: tt.id,
      typeDefinition: tt,
      defaultWorkflow: WORKFLOW_REGISTRATION,
      workflows: [wf],
      taskTypes: [tt],
    },
  ];
}

function waNodeDef(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  resultCodes: Array<{ code: string; label: string }>,
): TaskNodeRegistration {
  return nodeDefinition({
    taskType: TASK_TYPE_WHATSAPP,
    id,
    name,
    group: 'Whatsapp 注册',
    handler,
    capabilities,
    observations: [
      observation(OBSERVATION_SOURCE.REMOTE_API, ['wa_app']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['sms_runtime', 'finalize_runtime']),
    ],
    dataContract: { resultCodes },
  });
}

export function nodes(): TaskNodeRegistration[] {
  const failOnly = [{ code: 'failure', label: '失败' }];
  return [
    waNodeDef(NODE_INITIALIZE, '初始化', HANDLER_INITIALIZE, [CAPABILITY.WHATSAPP, CAPABILITY.PROXY], failOnly),
    waNodeDef(NODE_ACQUIRE_PHONE, '获取手机号', HANDLER_ACQUIRE_PHONE, [CAPABILITY.SMS], failOnly),
    waNodeDef(NODE_SUBMIT_PHONE, '提交手机号', HANDLER_SUBMIT_PHONE, [CAPABILITY.WHATSAPP, CAPABILITY.SMS], failOnly),
    waNodeDef(NODE_REQUEST_SMS, '请求 SMS 验证', HANDLER_REQUEST_SMS, [CAPABILITY.WHATSAPP, CAPABILITY.SMS], failOnly),
    waNodeDef(NODE_ACQUIRE_CODE, '获取手机验证码', HANDLER_ACQUIRE_CODE, [CAPABILITY.SMS], failOnly),
    waNodeDef(NODE_SUBMIT_CODE, '提交手机验证码', HANDLER_SUBMIT_CODE, [CAPABILITY.WHATSAPP], failOnly),
    waNodeDef(NODE_VERIFY_LOGIN, '验证登录态', HANDLER_VERIFY_LOGIN, [CAPABILITY.WHATSAPP], failOnly),
    waNodeDef(NODE_COMPLETE, '完成', HANDLER_COMPLETE, [CAPABILITY.SMS], [
      { code: 'success', label: '成功' },
      { code: 'failure', label: '失败' },
    ]),
  ];
}

export function describe(): DescribeResponse {
  return {
    taskTypes: taskTypes(),
    modules: modules(),
    workflows: [registrationWorkflow()],
    nodes: nodes(),
    metadata: {
      smsServiceCodes: smsServiceCodes(),
      defaultBaseUrl: DEFAULT_BASE_URL,
    },
  };
}

export function defaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_REGISTRATION,
      executionRange: 'full',
    },
    module: {
      [MODULE_SETTING_BASE_URL]: DEFAULT_BASE_URL,
      [MODULE_SETTING_BASIC_AUTH_PASSWORD]: '',
    },
    sms: {
      enabled: false,
      countryMode: 'normal',
      resendLimit: 3,
      timeoutSeconds: 120,
      pollInterval: 5,
      reuseLimit: 0,
      acquireLimit: 0,
      acquireTimeoutSeconds: 120,
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
  };
}

function normalizeSmsSettings(rawSms: TaskSMSConfig | undefined): TaskSMSConfig {
  const sms = rawSms ? { ...rawSms } : {};
  sms.provider = String(sms.provider ?? '').trim();
  sms.country = String(sms.country ?? '').trim();
  sms.countryMode = String(sms.countryMode ?? '').trim().toLowerCase() || 'normal';
  sms.minPrice = String(sms.minPrice ?? '').trim();
  sms.maxPrice = String(sms.maxPrice ?? '').trim();
  sms.tier = String(sms.tier ?? '').trim();
  if (!sms.timeoutSeconds || sms.timeoutSeconds <= 0) {
    sms.timeoutSeconds = 120;
  }
  if (!sms.pollInterval || sms.pollInterval <= 0) {
    sms.pollInterval = 5;
  }
  if (!sms.acquireTimeoutSeconds || sms.acquireTimeoutSeconds <= 0) {
    sms.acquireTimeoutSeconds = 120;
  }
  return sms;
}

export function normalizeConfig(rawCfg: unknown): TaskConfig {
  const cfg = normalizeCommonConfig(rawCfg, defaultConfig());
  cfg.sms = normalizeSmsSettings(cfg.sms);
  const rawModule = cfg.module ?? {};
  const baseUrl = configHelpers.getString(rawModule, MODULE_SETTING_BASE_URL).replace(/\/+$/, '') || DEFAULT_BASE_URL;
  const basicAuthPassword = configHelpers.getString(rawModule, MODULE_SETTING_BASIC_AUTH_PASSWORD);
  cfg.module = {
    ...rawModule,
    [MODULE_SETTING_BASE_URL]: baseUrl,
    [MODULE_SETTING_BASIC_AUTH_PASSWORD]: basicAuthPassword,
  };
  return cfg;
}

export function validateConfig(rawCfg: unknown): void {
  const cfg = normalizeCommonConfig(rawCfg, defaultConfig());
  const sms = (cfg.sms ?? {}) as Record<string, unknown>;
  const acquireLimit = configHelpers.getInt(sms, 'acquireLimit', 0);
  if (acquireLimit < 0) {
    throw new AmError('INVALID_SMS_CONFIG', `acquireLimit cannot be negative: ${acquireLimit}`);
  }
  const reuseLimit = configHelpers.getInt(sms, 'reuseLimit', 0);
  if (reuseLimit < 0) {
    throw new AmError('INVALID_SMS_CONFIG', `reuseLimit cannot be negative: ${reuseLimit}`);
  }
  const resendLimit = configHelpers.getInt(sms, 'resendLimit', 0);
  if (resendLimit < 0) {
    throw new AmError('INVALID_SMS_CONFIG', `resendLimit cannot be negative: ${resendLimit}`);
  }
  validateClientConfig(clientConfigFromTaskConfig(cfg));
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
    return { values: [], handled: true };
  }
  return { values: [String(raw).trim()], handled: true };
}

export function runtimeRequirements(): { requirements: RuntimeRequirements; handled: boolean } {
  return {
    requirements: {
      sms: true,
      proxy: true,
      whatsapp: true,
    },
    handled: true,
  };
}
