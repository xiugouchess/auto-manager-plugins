import type {
  ModuleDefinition,
  RuntimeRequirements,
  TaskTypeDefinition,
} from '@am/sdk';
import {
  OBSERVATION_SOURCE,
  observation,
  SETTING_BLOCK,
  SETTING_CONTROL,
  settingsField,
  settingsSection,
  VISIBILITY_OP,
  type SettingOption,
  type TaskConfig,
  type TaskSettingSection,
  type TaskVisibility,
} from '@am/compat';
import {
  AGENTROUTER_LOGIN_DISABLED,
  AGENTROUTER_LOGIN_PASSWORD,
  ANY_KEEPALIVE_SESSION_MODE_NEW,
  ANY_KEEPALIVE_SESSION_MODE_PERSISTENT,
  ANYROUTER_LOGIN_DISABLED,
  ANYROUTER_LOGIN_LINUXDO,
  ANYROUTER_LOGIN_MANUAL,
  ANYROUTER_LOGIN_PASSWORD,
  CHECKIN_TURNSTILE_DEFAULT_TIMEOUT_SECONDS,
  CIALLO_LOGIN_DISABLED,
  CIALLO_LOGIN_LINUXDO,
  HOTARU_LOGIN_DISABLED,
  HOTARU_LOGIN_LINUXDO,
  HOTARU_LOGIN_MANUAL,
  HOTARU_LOGIN_PASSWORD,
  LINUXDO_LOGIN_DISABLED,
  LINUXDO_LOGIN_MANUAL,
  LINUXDO_LOGIN_PASSWORD,
  MODULE_PUBLIC_WELFARE_AUTOMATION,
  MODULE_SETTING_AGENTROUTER_LOGIN_METHOD,
  MODULE_SETTING_AGENTROUTER_PASSWORD,
  MODULE_SETTING_AGENTROUTER_USERNAME,
  MODULE_SETTING_ANY_KEEPALIVE_AGENT,
  MODULE_SETTING_ANY_KEEPALIVE_API_KEY,
  MODULE_SETTING_ANY_KEEPALIVE_CLAUDE_1M_CONTEXT,
  MODULE_SETTING_ANY_KEEPALIVE_MESSAGES,
  MODULE_SETTING_ANY_KEEPALIVE_MODEL,
  MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL,
  MODULE_SETTING_ANY_KEEPALIVE_RANDOM_APPEND_TEXT,
  MODULE_SETTING_ANY_KEEPALIVE_RANDOM_MESSAGE,
  MODULE_SETTING_ANY_KEEPALIVE_SESSION_MODE,
  MODULE_SETTING_ANY_KEEPALIVE_TRY_UNTIL_SUCCESS,
  MODULE_SETTING_ANYROUTER_LOGIN_METHOD,
  MODULE_SETTING_ANYROUTER_PASSWORD,
  MODULE_SETTING_ANYROUTER_USERNAME,
  MODULE_SETTING_CASA_EMAIL,
  MODULE_SETTING_CASA_PASSWORD,
  MODULE_SETTING_CHATFLOWS_PASSWORD,
  MODULE_SETTING_CHATFLOWS_USERNAME,
  MODULE_SETTING_CHECKIN_PLAN_MODE,
  MODULE_SETTING_CIALLO_LOGIN_METHOD,
  MODULE_SETTING_CIALLO_TURNSTILE_TIMEOUT_SECONDS,
  MODULE_SETTING_HOTARU_LOGIN_METHOD,
  MODULE_SETTING_HOTARU_PASSWORD,
  MODULE_SETTING_HOTARU_USERNAME,
  MODULE_SETTING_LINUXDO_LOGIN_METHOD,
  MODULE_SETTING_LINUXDO_PASSWORD,
  MODULE_SETTING_LINUXDO_USERNAME,
  MODULE_SETTING_NHH_LOGIN_METHOD,
  MODULE_SETTING_NHH_PASSWORD,
  MODULE_SETTING_NHH_USERNAME,
  MODULE_SETTING_RUNANYTIME_LOGIN_METHOD,
  NHH_LOGIN_DISABLED,
  NHH_LOGIN_LINUXDO,
  NHH_LOGIN_MANUAL,
  NHH_LOGIN_PASSWORD,
  PERSISTENCE_NAMESPACE,
  RUNANYTIME_LOGIN_DISABLED,
  RUNANYTIME_LOGIN_LINUXDO,
  TASK_TYPE_PUBLIC_WELFARE_AUTOMATION,
  WORKFLOW_ANY_KEEPALIVE,
  WORKFLOW_CASA_CHECKIN,
  WORKFLOW_CHATFLOWS_CHECKIN,
  WORKFLOW_PUBLIC_WELFARE_CHECKIN,
} from './contract.ts';
import {
  CLIENT_CLAUDE_CODE,
  clientRuleSettingMeta,
  MODEL_OPTIONS_SOURCE,
  normalizeAgent,
} from './keepalive_profile.ts';

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_PUBLIC_WELFARE_AUTOMATION,
    label: '公益站签到',
    persistenceNamespace: PERSISTENCE_NAMESPACE,
    observations: [
      observation(OBSERVATION_SOURCE.REMOTE_API, [
        'proxy_binding',
        'api_platform_request',
        'casa_checkin',
      ]),
      observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['chatflows_checkin']),
      observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node', 'turnstile']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
        'automatic_login',
        'any_public_checkin',
        'chatflows_public_checkin',
        'hotaru_public_checkin',
        'nhh_public_checkin',
        'ciallo_public_checkin',
        'runanytime_public_checkin',
        'agentrouter_public_checkin',
        'finalize_runtime',
      ]),
    ],
  };
}

export function taskTypes(): TaskTypeDefinition[] {
  return [taskTypeDefinition()];
}

function opt(value: string, label: string): SettingOption {
  return { value, label };
}

function visibilityIn(key: string, ...values: string[]): TaskVisibility {
  return {
    all: [{ key, op: VISIBILITY_OP.IN, values }],
  };
}

function loginSettingsSection(
  id: string,
  label: string,
  methodKey: string,
  options: SettingOption[],
  usernameKey: string,
  passwordKey: string,
  passwordMethod: string,
): TaskSettingSection {
  const prefix = label.endsWith('设置') ? label.slice(0, -2) : label;
  return settingsSection({
    id,
    label,
    layout: 'inline',
    items: [
      settingsField({
        key: `module.${methodKey}`,
        label: '登录方式',
        flowLabel: label,
        controlType: SETTING_CONTROL.SELECT,
        options,
      }),
      settingsField({
        key: `module.${usernameKey}`,
        label: '账号',
        flowLabel: `${prefix}账号`,
        controlType: SETTING_CONTROL.INPUT,
        width: 'medium',
        visibility: visibilityIn(`module.${methodKey}`, passwordMethod),
      }),
      settingsField({
        key: `module.${passwordKey}`,
        label: '密码',
        flowLabel: `${prefix}密码`,
        controlType: SETTING_CONTROL.SECRET,
        width: 'medium',
        visibility: visibilityIn(`module.${methodKey}`, passwordMethod),
      }),
    ],
  });
}

function publicWelfareCheckInSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'plan_mode',
      label: '计划模式',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_CHECKIN_PLAN_MODE}`,
          label: '计划模式',
          flowLabel: '计划模式',
          controlType: SETTING_CONTROL.SWITCH,
        }),
      ],
    }),
    settingsSection({ id: 'proxy', label: '代理设置', block: SETTING_BLOCK.PROXY }),
    settingsSection({
      id: 'linuxdo_settings',
      label: 'LinuxDo设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_LINUXDO_LOGIN_METHOD}`,
          label: '登录方式',
          flowLabel: 'LinuxDo设置',
          controlType: SETTING_CONTROL.SELECT,
          options: [
            opt(LINUXDO_LOGIN_DISABLED, '关闭'),
            opt(LINUXDO_LOGIN_PASSWORD, '账号密码登录'),
            opt(LINUXDO_LOGIN_MANUAL, '手动登录'),
          ],
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LINUXDO_USERNAME}`,
          label: '账号',
          flowLabel: 'LinuxDo账号',
          controlType: SETTING_CONTROL.INPUT,
          width: 'medium',
          visibility: visibilityIn(`module.${MODULE_SETTING_LINUXDO_LOGIN_METHOD}`, LINUXDO_LOGIN_PASSWORD),
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LINUXDO_PASSWORD}`,
          label: '密码',
          flowLabel: 'LinuxDo密码',
          controlType: SETTING_CONTROL.SECRET,
          width: 'medium',
          visibility: visibilityIn(`module.${MODULE_SETTING_LINUXDO_LOGIN_METHOD}`, LINUXDO_LOGIN_PASSWORD),
        }),
      ],
    }),
    loginSettingsSection(
      'anyroute_settings',
      'AnyRoute设置',
      MODULE_SETTING_ANYROUTER_LOGIN_METHOD,
      [
        opt(ANYROUTER_LOGIN_DISABLED, '关闭'),
        opt(ANYROUTER_LOGIN_PASSWORD, '账号密码登录'),
        opt(ANYROUTER_LOGIN_LINUXDO, 'LinuxDo授权'),
        opt(ANYROUTER_LOGIN_MANUAL, '手动登录'),
      ],
      MODULE_SETTING_ANYROUTER_USERNAME,
      MODULE_SETTING_ANYROUTER_PASSWORD,
      ANYROUTER_LOGIN_PASSWORD,
    ),
    loginSettingsSection(
      'hotaru_settings',
      'Hotaru设置',
      MODULE_SETTING_HOTARU_LOGIN_METHOD,
      [
        opt(HOTARU_LOGIN_DISABLED, '关闭'),
        opt(HOTARU_LOGIN_PASSWORD, '账号密码登录'),
        opt(HOTARU_LOGIN_LINUXDO, 'LinuxDo授权'),
        opt(HOTARU_LOGIN_MANUAL, '手动登录'),
      ],
      MODULE_SETTING_HOTARU_USERNAME,
      MODULE_SETTING_HOTARU_PASSWORD,
      HOTARU_LOGIN_PASSWORD,
    ),
    loginSettingsSection(
      'nhh_settings',
      'NHH设置',
      MODULE_SETTING_NHH_LOGIN_METHOD,
      [
        opt(NHH_LOGIN_DISABLED, '关闭'),
        opt(NHH_LOGIN_PASSWORD, '账号密码登录'),
        opt(NHH_LOGIN_LINUXDO, 'LinuxDo授权'),
        opt(NHH_LOGIN_MANUAL, '手动登录'),
      ],
      MODULE_SETTING_NHH_USERNAME,
      MODULE_SETTING_NHH_PASSWORD,
      NHH_LOGIN_PASSWORD,
    ),
    settingsSection({
      id: 'ciallo_settings',
      label: 'Ciallo设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_CIALLO_LOGIN_METHOD}`,
          label: '登录方式',
          flowLabel: 'Ciallo设置',
          controlType: SETTING_CONTROL.SELECT,
          options: [
            opt(CIALLO_LOGIN_DISABLED, '关闭'),
            opt(CIALLO_LOGIN_LINUXDO, 'LinuxDo授权'),
          ],
        }),
        settingsField({
          key: `module.${MODULE_SETTING_CIALLO_TURNSTILE_TIMEOUT_SECONDS}`,
          label: '安全验证超时(秒)',
          flowLabel: 'Ciallo安全验证超时',
          controlType: SETTING_CONTROL.NUMBER,
          width: 'small',
          validation: { min: 1 },
          visibility: visibilityIn(`module.${MODULE_SETTING_CIALLO_LOGIN_METHOD}`, CIALLO_LOGIN_LINUXDO),
        }),
      ],
    }),
    settingsSection({
      id: 'runanytime_settings',
      label: '随时跑路公益设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_RUNANYTIME_LOGIN_METHOD}`,
          label: '登录方式',
          flowLabel: '随时跑路公益设置',
          controlType: SETTING_CONTROL.SELECT,
          options: [
            opt(RUNANYTIME_LOGIN_DISABLED, '关闭'),
            opt(RUNANYTIME_LOGIN_LINUXDO, 'LinuxDo授权'),
          ],
        }),
      ],
    }),
    loginSettingsSection(
      'agentrouter_settings',
      'AgentRouter设置',
      MODULE_SETTING_AGENTROUTER_LOGIN_METHOD,
      [
        opt(AGENTROUTER_LOGIN_DISABLED, '关闭'),
        opt(AGENTROUTER_LOGIN_PASSWORD, '账号密码登录'),
      ],
      MODULE_SETTING_AGENTROUTER_USERNAME,
      MODULE_SETTING_AGENTROUTER_PASSWORD,
      AGENTROUTER_LOGIN_PASSWORD,
    ),
  ];
}

function chatflowsCheckInSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'chatflows_account',
      label: '账号设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_CHATFLOWS_USERNAME}`,
          label: '账号',
          flowLabel: 'ChatFlows账号',
          controlType: SETTING_CONTROL.INPUT,
          width: 'medium',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_CHATFLOWS_PASSWORD}`,
          label: '密码',
          flowLabel: 'ChatFlows密码',
          controlType: SETTING_CONTROL.SECRET,
          width: 'medium',
        }),
      ],
    }),
  ];
}

function casaCheckInSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'casa_account',
      label: '账号设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_CASA_EMAIL}`,
          label: '邮箱',
          flowLabel: 'Casa邮箱',
          controlType: SETTING_CONTROL.INPUT,
          width: 'medium',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_CASA_PASSWORD}`,
          label: '密码',
          flowLabel: 'Casa密码',
          controlType: SETTING_CONTROL.SECRET,
          width: 'medium',
        }),
      ],
    }),
    settingsSection({ id: 'proxy', label: '代理设置', block: SETTING_BLOCK.PROXY }),
  ];
}

function anyKeepAliveSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'any_keepalive_settings',
      label: '保活设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_ANY_KEEPALIVE_SESSION_MODE}`,
          label: '会话模式',
          flowLabel: '会话模式',
          controlType: SETTING_CONTROL.SELECT,
          width: 'wide',
          options: [
            opt(ANY_KEEPALIVE_SESSION_MODE_NEW, '每次运行新会话'),
            opt(ANY_KEEPALIVE_SESSION_MODE_PERSISTENT, '单会话缓存（100K 自动轮换）'),
          ],
        }),
        settingsField({
          key: `module.${MODULE_SETTING_ANY_KEEPALIVE_RANDOM_MESSAGE}`,
          label: '随机信息',
          flowLabel: '随机信息',
          controlType: SETTING_CONTROL.SWITCH,
          options: [opt('false', '关闭'), opt('true', '开启')],
        }),
        settingsField({
          key: `module.${MODULE_SETTING_ANY_KEEPALIVE_TRY_UNTIL_SUCCESS}`,
          label: '尝试至正常',
          flowLabel: '尝试至正常',
          controlType: SETTING_CONTROL.SWITCH,
          options: [opt('false', '关闭'), opt('true', '开启')],
        }),
      ],
    }),
    settingsSection({ id: 'proxy', label: '代理设置', block: SETTING_BLOCK.PROXY }),
    settingsSection({
      id: 'api_platform',
      label: 'API平台',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL}`,
          label: '平台地址',
          flowLabel: '平台地址',
          controlType: SETTING_CONTROL.INPUT,
          width: 'wide',
          placeholder: 'https://anyrouter.top',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_ANY_KEEPALIVE_API_KEY}`,
          label: 'API Key',
          flowLabel: 'API Key',
          controlType: SETTING_CONTROL.SECRET,
          width: 'wide',
        }),
      ],
    }),
    settingsSection({
      id: 'any_keepalive_model',
      label: '模型设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_ANY_KEEPALIVE_MODEL}`,
          label: '模型',
          flowLabel: '模型',
          controlType: SETTING_CONTROL.SELECT,
          optionsSource: MODEL_OPTIONS_SOURCE,
          width: 'wide',
          meta: { searchable: true },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_ANY_KEEPALIVE_AGENT}`,
          label: '客户端 Agent',
          flowLabel: '客户端 Agent',
          controlType: SETTING_CONTROL.INPUT,
          width: 'wide',
          meta: {
            agentDefaults: {
              modelKey: `module.${MODULE_SETTING_ANY_KEEPALIVE_MODEL}`,
              clients: clientRuleSettingMeta(),
            },
          },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_ANY_KEEPALIVE_CLAUDE_1M_CONTEXT}`,
          label: '1M上下文支持',
          flowLabel: '1M上下文支持',
          controlType: SETTING_CONTROL.SWITCH,
          meta: {
            agentClientVisibility: {
              modelKey: `module.${MODULE_SETTING_ANY_KEEPALIVE_MODEL}`,
              client: CLIENT_CLAUDE_CODE,
              clients: clientRuleSettingMeta(),
            },
          },
        }),
      ],
    }),
    settingsSection({
      id: 'any_keepalive_payload',
      label: '保活内容',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_ANY_KEEPALIVE_MESSAGES}`,
          label: '测试信息',
          flowLabel: '测试信息',
          controlType: SETTING_CONTROL.TEXTAREA,
          width: 'wide',
          placeholder: '一行一条测试信息',
          meta: { splitMode: 'lines', editor: 'bulkText' },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_ANY_KEEPALIVE_RANDOM_APPEND_TEXT}`,
          label: '附加文本',
          flowLabel: '附加文本',
          controlType: SETTING_CONTROL.TEXTAREA,
          width: 'wide',
          meta: { splitMode: 'raw', editor: 'bulkText' },
        }),
      ],
    }),
  ];
}

export function modules(): ModuleDefinition[] {
  return [
    {
      id: MODULE_PUBLIC_WELFARE_AUTOMATION,
      name: '公益站签到',
      type: TASK_TYPE_PUBLIC_WELFARE_AUTOMATION,
      defaultWorkflow: WORKFLOW_PUBLIC_WELFARE_CHECKIN,
      workflows: [
        {
          id: WORKFLOW_PUBLIC_WELFARE_CHECKIN,
          label: '公益站签到',
          runtimeRequirements: {
            browser: true,
            proxy: true,
            hcaptchaSolver: true,
          },
          settingsSchema: publicWelfareCheckInSettingsSchema(),
        },
        {
          id: WORKFLOW_CHATFLOWS_CHECKIN,
          label: 'ChatFlows签到',
          runtimeRequirements: {
            browser: true,
          },
          settingsSchema: chatflowsCheckInSettingsSchema(),
        },
        {
          id: WORKFLOW_ANY_KEEPALIVE,
          label: 'any保活',
          runtimeRequirements: {
            proxy: true,
          },
          settingsSchema: anyKeepAliveSettingsSchema(),
        },
        {
          id: WORKFLOW_CASA_CHECKIN,
          label: 'Casa签到',
          runtimeRequirements: {
            proxy: true,
          },
          settingsSchema: casaCheckInSettingsSchema(),
        },
      ],
    },
  ];
}

export function defaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_PUBLIC_WELFARE_CHECKIN,
      executionRange: 'full',
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
    module: {
      [MODULE_SETTING_CHECKIN_PLAN_MODE]: true,
      [MODULE_SETTING_ANYROUTER_LOGIN_METHOD]: ANYROUTER_LOGIN_DISABLED,
      [MODULE_SETTING_HOTARU_LOGIN_METHOD]: HOTARU_LOGIN_DISABLED,
      [MODULE_SETTING_NHH_LOGIN_METHOD]: NHH_LOGIN_DISABLED,
      [MODULE_SETTING_CIALLO_LOGIN_METHOD]: CIALLO_LOGIN_DISABLED,
      [MODULE_SETTING_CIALLO_TURNSTILE_TIMEOUT_SECONDS]: CHECKIN_TURNSTILE_DEFAULT_TIMEOUT_SECONDS,
      [MODULE_SETTING_RUNANYTIME_LOGIN_METHOD]: RUNANYTIME_LOGIN_DISABLED,
      [MODULE_SETTING_AGENTROUTER_LOGIN_METHOD]: AGENTROUTER_LOGIN_DISABLED,
      [MODULE_SETTING_LINUXDO_LOGIN_METHOD]: LINUXDO_LOGIN_DISABLED,
      [MODULE_SETTING_CHATFLOWS_USERNAME]: '',
      [MODULE_SETTING_CHATFLOWS_PASSWORD]: '',
      [MODULE_SETTING_CASA_EMAIL]: '',
      [MODULE_SETTING_CASA_PASSWORD]: '',
      [MODULE_SETTING_ANY_KEEPALIVE_CLAUDE_1M_CONTEXT]: true,
      [MODULE_SETTING_ANY_KEEPALIVE_SESSION_MODE]: ANY_KEEPALIVE_SESSION_MODE_NEW,
    },
  };
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeSingleLineText(input: unknown): string {
  return typeof input === 'string' ? input.trim() : '';
}

export function normalizeRawText(input: unknown): string {
  if (typeof input === 'string') {
    return input.trim();
  }
  if (Array.isArray(input)) {
    const parts: string[] = [];
    for (const item of input) {
      if (typeof item === 'string') {
        parts.push(item);
      }
    }
    return parts.join('\n').trim();
  }
  return '';
}

export function normalizeTextList(input: unknown): string[] {
  let values: string[] = [];
  if (Array.isArray(input)) {
    values = input.filter((v): v is string => typeof v === 'string');
  } else if (typeof input === 'string') {
    values = input.split('\n');
  }
  const out: string[] = [];
  for (const v of values) {
    const trimmed = v.trim();
    if (trimmed !== '') {
      out.push(trimmed);
    }
  }
  return out;
}

export function normalizeBoolValue(input: unknown): boolean {
  if (typeof input === 'boolean') {
    return input;
  }
  if (typeof input === 'string') {
    const trimmed = input.trim().toLowerCase();
    return trimmed === 'true' || trimmed === '1';
  }
  return false;
}

function moduleValueText(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim();
}

function normalizeLoginMethod(input: unknown, fallback: string, ...supported: string[]): string {
  const value = moduleValueText(input).toLowerCase();
  if (value === '') {
    return fallback;
  }
  if (supported.includes(value)) {
    return value;
  }
  return value;
}

function normalizeCheckInTurnstileTimeoutSeconds(input: unknown): unknown {
  if (typeof input === 'number' && Number.isFinite(input) && Math.trunc(input) === input) {
    return input;
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^-?\d+$/.test(trimmed)) {
      return Number.parseInt(trimmed, 10);
    }
  }
  return input;
}

function normalizeAnyKeepAliveSessionMode(input: unknown): string {
  const mode = normalizeSingleLineText(input).toLowerCase();
  return mode === '' ? ANY_KEEPALIVE_SESSION_MODE_NEW : mode;
}

function normalizeAnyKeepAliveModuleConfig(input: Record<string, unknown>): Record<string, unknown> {
  const result = { ...input };
  result[MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL] = normalizeSingleLineText(
    result[MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL],
  );
  result[MODULE_SETTING_ANY_KEEPALIVE_API_KEY] = normalizeRawText(
    input[MODULE_SETTING_ANY_KEEPALIVE_API_KEY],
  );
  const model = normalizeSingleLineText(result[MODULE_SETTING_ANY_KEEPALIVE_MODEL]);
  result[MODULE_SETTING_ANY_KEEPALIVE_MODEL] = model;
  let agent = normalizeSingleLineText(result[MODULE_SETTING_ANY_KEEPALIVE_AGENT]);
  if (model !== '') {
    agent = normalizeAgent(model, agent);
  }
  result[MODULE_SETTING_ANY_KEEPALIVE_AGENT] = agent;
  result[MODULE_SETTING_ANY_KEEPALIVE_CLAUDE_1M_CONTEXT] = normalizeBoolValue(
    result[MODULE_SETTING_ANY_KEEPALIVE_CLAUDE_1M_CONTEXT],
  );
  result[MODULE_SETTING_ANY_KEEPALIVE_SESSION_MODE] = normalizeAnyKeepAliveSessionMode(
    result[MODULE_SETTING_ANY_KEEPALIVE_SESSION_MODE],
  );
  result[MODULE_SETTING_ANY_KEEPALIVE_MESSAGES] = normalizeTextList(
    result[MODULE_SETTING_ANY_KEEPALIVE_MESSAGES],
  );
  result[MODULE_SETTING_ANY_KEEPALIVE_RANDOM_MESSAGE] = normalizeBoolValue(
    result[MODULE_SETTING_ANY_KEEPALIVE_RANDOM_MESSAGE],
  );
  result[MODULE_SETTING_ANY_KEEPALIVE_TRY_UNTIL_SUCCESS] = normalizeBoolValue(
    result[MODULE_SETTING_ANY_KEEPALIVE_TRY_UNTIL_SUCCESS],
  );
  result[MODULE_SETTING_ANY_KEEPALIVE_RANDOM_APPEND_TEXT] = normalizeRawText(
    result[MODULE_SETTING_ANY_KEEPALIVE_RANDOM_APPEND_TEXT],
  );
  return result;
}

function normalizeChatflowsModuleConfig(input: Record<string, unknown>): Record<string, unknown> {
  return {
    [MODULE_SETTING_CHATFLOWS_USERNAME]: normalizeSingleLineText(
      input[MODULE_SETTING_CHATFLOWS_USERNAME],
    ),
    [MODULE_SETTING_CHATFLOWS_PASSWORD]: normalizeRawText(input[MODULE_SETTING_CHATFLOWS_PASSWORD]),
  };
}

function normalizeCasaCheckInModuleConfig(
  input: Record<string, unknown>,
): Record<string, unknown> {
  return {
    [MODULE_SETTING_CASA_EMAIL]: normalizeSingleLineText(input[MODULE_SETTING_CASA_EMAIL]),
    [MODULE_SETTING_CASA_PASSWORD]: normalizeRawText(input[MODULE_SETTING_CASA_PASSWORD]),
  };
}

function normalizeCheckInModuleConfig(input: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {
    [MODULE_SETTING_CHECKIN_PLAN_MODE]: normalizeBoolValue(input[MODULE_SETTING_CHECKIN_PLAN_MODE]),
    [MODULE_SETTING_ANYROUTER_LOGIN_METHOD]: normalizeLoginMethod(
      input[MODULE_SETTING_ANYROUTER_LOGIN_METHOD],
      ANYROUTER_LOGIN_DISABLED,
      ANYROUTER_LOGIN_PASSWORD,
      ANYROUTER_LOGIN_MANUAL,
      ANYROUTER_LOGIN_LINUXDO,
    ),
    [MODULE_SETTING_HOTARU_LOGIN_METHOD]: normalizeLoginMethod(
      input[MODULE_SETTING_HOTARU_LOGIN_METHOD],
      HOTARU_LOGIN_DISABLED,
      HOTARU_LOGIN_PASSWORD,
      HOTARU_LOGIN_MANUAL,
      HOTARU_LOGIN_LINUXDO,
    ),
    [MODULE_SETTING_NHH_LOGIN_METHOD]: normalizeLoginMethod(
      input[MODULE_SETTING_NHH_LOGIN_METHOD],
      NHH_LOGIN_DISABLED,
      NHH_LOGIN_PASSWORD,
      NHH_LOGIN_MANUAL,
      NHH_LOGIN_LINUXDO,
    ),
    [MODULE_SETTING_CIALLO_LOGIN_METHOD]: normalizeLoginMethod(
      input[MODULE_SETTING_CIALLO_LOGIN_METHOD],
      CIALLO_LOGIN_DISABLED,
      CIALLO_LOGIN_LINUXDO,
    ),
    [MODULE_SETTING_RUNANYTIME_LOGIN_METHOD]: normalizeLoginMethod(
      input[MODULE_SETTING_RUNANYTIME_LOGIN_METHOD],
      RUNANYTIME_LOGIN_DISABLED,
      RUNANYTIME_LOGIN_LINUXDO,
    ),
    [MODULE_SETTING_AGENTROUTER_LOGIN_METHOD]: normalizeLoginMethod(
      input[MODULE_SETTING_AGENTROUTER_LOGIN_METHOD],
      AGENTROUTER_LOGIN_DISABLED,
      AGENTROUTER_LOGIN_PASSWORD,
    ),
    [MODULE_SETTING_LINUXDO_LOGIN_METHOD]: normalizeLoginMethod(
      input[MODULE_SETTING_LINUXDO_LOGIN_METHOD],
      LINUXDO_LOGIN_DISABLED,
      LINUXDO_LOGIN_PASSWORD,
      LINUXDO_LOGIN_MANUAL,
    ),
  };
  if (input[MODULE_SETTING_CIALLO_TURNSTILE_TIMEOUT_SECONDS] !== undefined) {
    result[MODULE_SETTING_CIALLO_TURNSTILE_TIMEOUT_SECONDS] =
      normalizeCheckInTurnstileTimeoutSeconds(
        input[MODULE_SETTING_CIALLO_TURNSTILE_TIMEOUT_SECONDS],
      );
  }
  for (const field of [
    MODULE_SETTING_ANYROUTER_USERNAME,
    MODULE_SETTING_HOTARU_USERNAME,
    MODULE_SETTING_NHH_USERNAME,
    MODULE_SETTING_AGENTROUTER_USERNAME,
    MODULE_SETTING_LINUXDO_USERNAME,
  ]) {
    const val = normalizeSingleLineText(input[field]);
    if (val !== '') {
      result[field] = val;
    }
  }
  for (const field of [
    MODULE_SETTING_ANYROUTER_PASSWORD,
    MODULE_SETTING_HOTARU_PASSWORD,
    MODULE_SETTING_NHH_PASSWORD,
    MODULE_SETTING_AGENTROUTER_PASSWORD,
    MODULE_SETTING_LINUXDO_PASSWORD,
  ]) {
    if (input[field] !== undefined) {
      result[field] = normalizeRawText(input[field]);
    }
  }
  return result;
}

function normalizeProxySettings(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  const cfg = raw ? { ...raw } : {};
  const source = typeof cfg.source === 'string' ? cfg.source.trim().toLowerCase() : '';
  cfg.source = source || 'none';
  const interval = typeof cfg.rotationInterval === 'number' ? Math.trunc(cfg.rotationInterval) : 0;
  cfg.rotationInterval = interval <= 0 ? 1 : interval;
  if (typeof cfg.manualProxy === 'string') cfg.manualProxy = cfg.manualProxy.trim();
  if (typeof cfg.resinCountryCode === 'string') {
    cfg.resinCountryCode = cfg.resinCountryCode.trim().toUpperCase();
  }
  if (typeof cfg.nexCountryCode === 'string') {
    cfg.nexCountryCode = cfg.nexCountryCode.trim().toUpperCase();
  }
  return cfg;
}

export function normalizeConfig(rawConfig: TaskConfig): TaskConfig {
  const runtimeRaw = isPlainRecord(rawConfig?.runtime) ? { ...rawConfig.runtime } : {};
  const workflow =
    typeof runtimeRaw.workflow === 'string' ? runtimeRaw.workflow.trim() : '';
  const moduleRaw = isPlainRecord(rawConfig?.module) ? { ...rawConfig.module } : {};

  const out: TaskConfig = {
    ...(isPlainRecord(rawConfig) ? rawConfig : {}),
    runtime: {
      ...runtimeRaw,
      workflow,
      executionRange:
        typeof runtimeRaw.executionRange === 'string' && runtimeRaw.executionRange.trim() !== ''
          ? runtimeRaw.executionRange.trim().toLowerCase()
          : 'full',
    },
    proxy: normalizeProxySettings(isPlainRecord(rawConfig?.proxy) ? rawConfig.proxy : undefined),
    module: moduleRaw,
  };

  switch (workflow) {
    case WORKFLOW_ANY_KEEPALIVE:
      out.module = normalizeAnyKeepAliveModuleConfig(moduleRaw);
      break;
    case WORKFLOW_CHATFLOWS_CHECKIN:
      out.module = normalizeChatflowsModuleConfig(moduleRaw);
      break;
    case WORKFLOW_CASA_CHECKIN:
      out.module = normalizeCasaCheckInModuleConfig(moduleRaw);
      break;
    default:
      out.module = normalizeCheckInModuleConfig(moduleRaw);
      break;
  }

  return out;
}

export function validateConfig(_rawConfig: TaskConfig): void {
  // All retained workflows validate inputs at node execution time.
}

export function settingConfigValues(
  config: TaskConfig,
  key: string,
): { values: string[]; handled: boolean } {
  const trimmed = String(key ?? '').trim();
  if (!trimmed.startsWith('module.')) {
    return { values: [], handled: false };
  }
  const field = trimmed.slice('module.'.length);
  const moduleCfg = isPlainRecord(config?.module) ? config.module : {};
  const raw = moduleCfg[field];
  if (raw === undefined || raw === null) {
    return { values: [], handled: true };
  }
  if (typeof raw === 'boolean') {
    return { values: [raw ? 'true' : 'false'], handled: true };
  }
  if (Array.isArray(raw)) {
    return {
      values: raw.map((v) => String(v ?? '').trim()).filter((v) => v !== ''),
      handled: true,
    };
  }
  const text = String(raw).trim();
  return { values: text === '' ? [] : [text], handled: true };
}

export function runtimeRequirements(
  config: TaskConfig,
): { requirements: RuntimeRequirements; handled: boolean } {
  const workflow =
    isPlainRecord(config?.runtime) && typeof config.runtime.workflow === 'string'
      ? config.runtime.workflow.trim()
      : '';
  const mod = modules()[0];
  for (const wf of mod.workflows ?? []) {
    if (workflow === '' || wf.id === workflow) {
      return {
        requirements: { ...(wf.runtimeRequirements ?? {}) },
        handled: true,
      };
    }
  }
  return { requirements: {}, handled: false };
}

export function moduleString(values: Record<string, unknown> | undefined, key: string): string {
  if (!values) return '';
  return moduleValueText(values[key]);
}
