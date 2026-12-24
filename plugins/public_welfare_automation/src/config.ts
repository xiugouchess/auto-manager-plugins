import type {
  AccountFieldDefinition,
  ModuleDefinition,
  RuntimeRequirements,
  TaskTypeDefinition,
} from '@am/sdk';
import {
  accountField,
  CAPABILITY,
  OBSERVATION_SOURCE,
  observation,
  OPTIONS_SOURCE,
  SETTING_BLOCK,
  SETTING_CONTROL,
  settingsField,
  settingsSection,
  VISIBILITY_OP,
  type SettingOption,
  type TaskConfig,
  type TaskSettingItem,
  type TaskSettingSection,
  type TaskVisibility,
} from '@am/compat';
import {
  ACCOUNT_FIELD_PROXY_IDENTITY,
  ACCOUNT_FIELD_PROXY_SOURCE,
  ACCOUNT_SELECTION_AUTO,
  ACCOUNT_SELECTION_GENERATE,
  ACCOUNT_SOURCE_MANUAL,
  AGENTROUTER_LOGIN_DISABLED,
  AGENTROUTER_LOGIN_PASSWORD,
  ANY_KEEPALIVE_SESSION_MODE_NEW,
  ANY_KEEPALIVE_SESSION_MODE_PERSISTENT,
  ANYROUTER_LOGIN_DISABLED,
  ANYROUTER_LOGIN_LINUXDO,
  ANYROUTER_LOGIN_MANUAL,
  ANYROUTER_LOGIN_PASSWORD,
  BORING_CLOUD_DEFAULT_PANEL_URL,
  CHECKIN_TURNSTILE_DEFAULT_TIMEOUT_SECONDS,
  CIALLO_LOGIN_DISABLED,
  CIALLO_LOGIN_LINUXDO,
  DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
  HOTARU_LOGIN_DISABLED,
  HOTARU_LOGIN_LINUXDO,
  HOTARU_LOGIN_MANUAL,
  HOTARU_LOGIN_PASSWORD,
  KEYRUO_ACCOUNT_FIELD_CLAUDE_KEY,
  KEYRUO_ACCOUNT_FIELD_OPENAI_KEY,
  KEYRUO_ACCOUNT_FIELD_PASSWORD,
  KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS,
  KEYRUO_ACCOUNT_PLUGIN_ID,
  KEYRUO_REGISTRATION_FAILED,
  KEYRUO_REGISTRATION_PENDING,
  KEYRUO_REGISTRATION_REGISTERED,
  KEYRUO_SUB2API_PROXY_OPTIONS_SOURCE,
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
  MODULE_SETTING_BORING_CLOUD_ACCESS_HASH,
  MODULE_SETTING_BORING_CLOUD_PANEL_URL,
  MODULE_SETTING_BORING_CLOUD_SITE_DOMAIN,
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
  MODULE_SETTING_KEYRUO_PASSWORD,
  MODULE_SETTING_KEYRUO_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_KEYRUO_SUB2API_ENABLED,
  MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID,
  MODULE_SETTING_LINUXDO_LOGIN_METHOD,
  MODULE_SETTING_LINUXDO_PASSWORD,
  MODULE_SETTING_LINUXDO_USERNAME,
  MODULE_SETTING_NHH_LOGIN_METHOD,
  MODULE_SETTING_NHH_PASSWORD,
  MODULE_SETTING_NHH_USERNAME,
  MODULE_SETTING_RUNANYTIME_LOGIN_METHOD,
  MODULE_SETTING_TELEAGENT_PASSWORD,
  MODULE_SETTING_TELEAGENT_USERNAME,
  NHH_LOGIN_DISABLED,
  NHH_LOGIN_LINUXDO,
  NHH_LOGIN_MANUAL,
  NHH_LOGIN_PASSWORD,
  PERSISTENCE_NAMESPACE,
  PLATFORM_SUB2API,
  POOL_GOOGLE,
  RUNANYTIME_LOGIN_DISABLED,
  RUNANYTIME_LOGIN_LINUXDO,
  TASK_TYPE_PUBLIC_WELFARE_AUTOMATION,
  WORKFLOW_ANY_KEEPALIVE,
  WORKFLOW_BORING_CLOUD_CHECK,
  WORKFLOW_CASA_CHECKIN,
  WORKFLOW_CHATFLOWS_CHECKIN,
  WORKFLOW_KEYRUO_REGISTRATION,
  WORKFLOW_PUBLIC_WELFARE_CHECKIN,
  WORKFLOW_TELEAGENT_KEEPALIVE,
} from './contract.ts';
import {
  CLIENT_CLAUDE_CODE,
  clientRuleSettingMeta,
  MODEL_OPTIONS_SOURCE,
  normalizeAgent,
} from './keepalive_profile.ts';

function keyruoAccountPools(): string[] {
  return [POOL_GOOGLE];
}

export function accountPluginFieldDefinitions(): AccountFieldDefinition[] {
  const pools = keyruoAccountPools();
  return [
    accountField({
      pluginId: KEYRUO_ACCOUNT_PLUGIN_ID,
      key: KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS,
      pools,
      label: '注册状态',
      qualifiedLabel: 'Keyruo注册状态',
      group: 'Keyruo',
      defaultValue: KEYRUO_REGISTRATION_PENDING,
      defaultVisible: true,
      valueLabels: {
        [KEYRUO_REGISTRATION_PENDING]: '未注册',
        [KEYRUO_REGISTRATION_REGISTERED]: '已注册',
        [KEYRUO_REGISTRATION_FAILED]: '失败',
      },
      valueOrder: [
        KEYRUO_REGISTRATION_PENDING,
        KEYRUO_REGISTRATION_REGISTERED,
        KEYRUO_REGISTRATION_FAILED,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [KEYRUO_REGISTRATION_PENDING]: 'muted',
          [KEYRUO_REGISTRATION_REGISTERED]: 'success',
          [KEYRUO_REGISTRATION_FAILED]: 'danger',
        },
      },
    }),
    accountField({
      pluginId: KEYRUO_ACCOUNT_PLUGIN_ID,
      key: KEYRUO_ACCOUNT_FIELD_PASSWORD,
      pools,
      label: '密码',
      qualifiedLabel: 'Keyruo密码',
      group: 'Keyruo',
      defaultVisible: true,
    }),
    accountField({
      pluginId: KEYRUO_ACCOUNT_PLUGIN_ID,
      key: KEYRUO_ACCOUNT_FIELD_OPENAI_KEY,
      pools,
      label: 'OpenAI Key',
      qualifiedLabel: 'Keyruo OpenAI Key',
      group: 'Keyruo',
      defaultVisible: true,
    }),
    accountField({
      pluginId: KEYRUO_ACCOUNT_PLUGIN_ID,
      key: KEYRUO_ACCOUNT_FIELD_CLAUDE_KEY,
      pools,
      label: 'Claude Key',
      qualifiedLabel: 'Keyruo Claude Key',
      group: 'Keyruo',
      defaultVisible: true,
    }),
    accountField({
      pluginId: KEYRUO_ACCOUNT_PLUGIN_ID,
      key: ACCOUNT_FIELD_PROXY_SOURCE,
      pools,
      label: '最后代理来源',
      qualifiedLabel: 'Keyruo最后代理来源',
      group: 'Keyruo',
      valueLabels: {
        none: '不使用代理',
        manual: '手动代理',
        resin: 'Resin',
        nex: 'Nex',
      },
      valueOrder: ['none', 'manual', 'resin', 'nex'],
    }),
    accountField({
      pluginId: KEYRUO_ACCOUNT_PLUGIN_ID,
      key: ACCOUNT_FIELD_PROXY_IDENTITY,
      pools,
      label: '最后代理标识',
      qualifiedLabel: 'Keyruo最后代理标识',
      group: 'Keyruo',
    }),
  ];
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_PUBLIC_WELFARE_AUTOMATION,
    label: '签到 & 保活',
    accountPluginId: KEYRUO_ACCOUNT_PLUGIN_ID,
    accountPluginPools: keyruoAccountPools(),
    persistenceNamespace: PERSISTENCE_NAMESPACE,
    observations: [
      observation(OBSERVATION_SOURCE.REMOTE_API, [
        'proxy_binding',
        'api_platform_request',
        'keyruo_api',
        'sub2api_admin',
        'boring_cloud_check',
        'casa_checkin',
      ]),
      observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['teleagent_keepalive']),
      observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node', 'turnstile']),
      observation(OBSERVATION_SOURCE.DATABASE_STATE, ['account_status']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
        'automatic_login',
        'any_public_checkin',
        'chatflows_public_checkin',
        'hotaru_public_checkin',
        'nhh_public_checkin',
        'ciallo_public_checkin',
        'runanytime_public_checkin',
        'agentrouter_public_checkin',
        'keyruo_registration',
        'teleagent_keepalive',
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

function teleAgentKeepAliveSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'teleagent_account',
      label: '账号设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_TELEAGENT_USERNAME}`,
          label: '账号',
          flowLabel: '星辰体电脑账号',
          controlType: SETTING_CONTROL.INPUT,
          width: 'medium',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_TELEAGENT_PASSWORD}`,
          label: '密码',
          flowLabel: '星辰体电脑密码',
          controlType: SETTING_CONTROL.SECRET,
          width: 'medium',
        }),
      ],
    }),
    settingsSection({ id: 'proxy', label: '代理设置', block: SETTING_BLOCK.PROXY }),
  ];
}

function boringCloudCheckSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'boring_cloud_settings',
      label: '无聊云设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_BORING_CLOUD_SITE_DOMAIN}`,
          label: '检测域名',
          flowLabel: '检测域名',
          controlType: SETTING_CONTROL.INPUT,
          width: 'wide',
          placeholder: 'https://example.com 或 example.com',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_BORING_CLOUD_ACCESS_HASH}`,
          label: '管理访问码',
          flowLabel: '管理访问码',
          controlType: SETTING_CONTROL.SECRET,
          width: 'wide',
          placeholder: '容器管理访问码',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_BORING_CLOUD_PANEL_URL}`,
          label: '控制台地址',
          flowLabel: '控制台地址',
          controlType: SETTING_CONTROL.INPUT,
          width: 'wide',
          placeholder: BORING_CLOUD_DEFAULT_PANEL_URL,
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

function keyruoRegistrationSettingsSchema(): TaskSettingSection[] {
  const password = settingsField({
    key: `module.${MODULE_SETTING_KEYRUO_PASSWORD}`,
    label: '注册密码',
    flowLabel: 'Keyruo注册密码',
    controlType: SETTING_CONTROL.SECRET,
    width: 'medium',
    placeholder: '留空自动随机生成，填写需至少6位',
  });
  const selectionMode = settingsField({
    key: 'account.accountSelectionMode',
    label: '获取方式',
    flowLabel: '获取方式',
    controlType: SETTING_CONTROL.SELECT,
    capability: CAPABILITY.ACCOUNT_POOL,
    options: [
      opt(ACCOUNT_SELECTION_AUTO, '自动获取'),
      opt(ACCOUNT_SELECTION_GENERATE, '随机生成'),
    ],
    visibility: {
      all: [{ key: 'account.source', op: VISIBILITY_OP.NOT_IN, values: [ACCOUNT_SOURCE_MANUAL] }],
    },
    meta: { row: 1 },
  });
  const sub2APIEnabled = settingsField({
    key: `module.${MODULE_SETTING_KEYRUO_SUB2API_ENABLED}`,
    label: '添加到Sub2API',
    flowLabel: '添加到Sub2API',
    controlType: SETTING_CONTROL.SWITCH,
    width: 'small',
    visibility: {
      all: [
        {
          key: 'account.accountSelectionMode',
          op: VISIBILITY_OP.NOT_IN,
          values: [ACCOUNT_SELECTION_GENERATE],
        },
      ],
    },
  });
  const sub2APIFieldsVisibility: TaskVisibility = {
    any: [
      { key: 'account.accountSelectionMode', op: VISIBILITY_OP.IN, values: [ACCOUNT_SELECTION_GENERATE] },
      { key: `module.${MODULE_SETTING_KEYRUO_SUB2API_ENABLED}`, op: VISIBILITY_OP.IN, values: ['true'] },
    ],
  };
  const sub2APIURL = settingsField({
    key: 'authPlatform.url',
    label: '平台地址',
    flowLabel: 'Sub2API平台地址',
    controlType: SETTING_CONTROL.INPUT,
    capability: CAPABILITY.PLATFORM_API,
    width: 'wide',
    placeholder: 'https://sub2api.example.com',
    visibility: sub2APIFieldsVisibility,
  });
  const sub2APIAdminKey = settingsField({
    key: 'authPlatform.adminKey',
    label: '管理员密钥',
    flowLabel: 'Sub2API管理员密钥',
    controlType: SETTING_CONTROL.SECRET,
    capability: CAPABILITY.PLATFORM_API,
    width: 'medium',
    visibility: sub2APIFieldsVisibility,
  });
  const sub2APIProxy = settingsField({
    key: `module.${MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID}`,
    label: '代理池',
    flowLabel: 'Sub2API代理池',
    controlType: SETTING_CONTROL.SELECT,
    optionsSource: KEYRUO_SUB2API_PROXY_OPTIONS_SOURCE,
    capability: CAPABILITY.PLATFORM_API,
    width: 'medium',
    placeholder: '不使用代理',
    visibility: sub2APIFieldsVisibility,
    meta: { searchable: true },
  });
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'grouped-inline',
      items: [
        settingsField({
          key: 'account.source',
          label: '账号来源',
          flowLabel: '账号来源',
          controlType: SETTING_CONTROL.SELECT,
          capability: CAPABILITY.ACCOUNT_POOL,
          options: [
            opt(POOL_GOOGLE, 'Google'),
            opt(ACCOUNT_SOURCE_MANUAL, '手动填写'),
          ],
          meta: { row: 1 },
        }),
        selectionMode,
      ],
    }),
    settingsSection({
      id: 'status_filter',
      label: '状态筛选',
      layout: 'grouped-inline',
      visibility: {
        all: [
          { key: 'account.source', op: VISIBILITY_OP.NOT_IN, values: [ACCOUNT_SOURCE_MANUAL] },
          {
            key: 'account.accountSelectionMode',
            op: VISIBILITY_OP.NOT_IN,
            values: [ACCOUNT_SELECTION_GENERATE],
          },
        ],
      },
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_KEYRUO_REGISTRATION_STATUS_FILTERS}`,
          label: '注册状态',
          flowLabel: 'Keyruo注册状态',
          controlType: SETTING_CONTROL.MULTI_SELECT,
          optionsSource: OPTIONS_SOURCE.ACCOUNT_PLUGIN_FIELD,
          capability: CAPABILITY.ACCOUNT_POOL,
          meta: {
            row: 1,
            pluginFieldKey: KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS,
            displayCountLabel: '状态',
            placeholder: '添加状态',
          },
        }),
      ],
    }),
    settingsSection({ id: 'proxy', label: '代理设置', block: SETTING_BLOCK.PROXY }),
    settingsSection({ id: 'keyruo', label: 'Keyruo设置', layout: 'inline', items: [password] }),
    settingsSection({
      id: 'sub2api',
      label: 'Sub2API设置',
      layout: 'inline',
      items: [sub2APIEnabled, sub2APIURL, sub2APIAdminKey, sub2APIProxy],
    }),
  ];
}

export function modules(): ModuleDefinition[] {
  return [
    {
      id: MODULE_PUBLIC_WELFARE_AUTOMATION,
      name: '签到 & 保活',
      type: TASK_TYPE_PUBLIC_WELFARE_AUTOMATION,
      defaultWorkflow: WORKFLOW_PUBLIC_WELFARE_CHECKIN,
      workflows: [
        {
          id: WORKFLOW_PUBLIC_WELFARE_CHECKIN,
          label: '公益站签到',
          runtimeRequirements: {
            browser: true,
            protocol: true,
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
          id: WORKFLOW_TELEAGENT_KEEPALIVE,
          label: '星辰体电脑保活',
          runtimeRequirements: {
            browser: true,
            proxy: true,
          },
          settingsSchema: teleAgentKeepAliveSettingsSchema(),
        },
        {
          id: WORKFLOW_KEYRUO_REGISTRATION,
          label: 'Keyruo注册',
          runtimePolicy: { supportsConcurrency: true },
          runtimeRequirements: {
            accountPool: true,
            protocol: true,
            proxy: true,
          },
          settingsSchema: keyruoRegistrationSettingsSchema(),
        },
        {
          id: WORKFLOW_BORING_CLOUD_CHECK,
          label: '无聊云检测',
          runtimeRequirements: {
            proxy: true,
          },
          settingsSchema: boringCloudCheckSettingsSchema(),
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
    account: {
      source: POOL_GOOGLE,
      accountSelectionMode: ACCOUNT_SELECTION_AUTO,
      statusFilters: [],
      groupFilters: [],
      emailCodeTimeoutSeconds: DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
    },
    authPlatform: {
      platform: PLATFORM_SUB2API,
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
      [MODULE_SETTING_TELEAGENT_USERNAME]: '',
      [MODULE_SETTING_TELEAGENT_PASSWORD]: '',
      [MODULE_SETTING_ANY_KEEPALIVE_CLAUDE_1M_CONTEXT]: true,
      [MODULE_SETTING_ANY_KEEPALIVE_SESSION_MODE]: ANY_KEEPALIVE_SESSION_MODE_NEW,
      [MODULE_SETTING_KEYRUO_PASSWORD]: '',
      [MODULE_SETTING_KEYRUO_REGISTRATION_STATUS_FILTERS]: [KEYRUO_REGISTRATION_PENDING],
      [MODULE_SETTING_KEYRUO_SUB2API_ENABLED]: false,
      [MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID]: '',
      [MODULE_SETTING_BORING_CLOUD_SITE_DOMAIN]: '',
      [MODULE_SETTING_BORING_CLOUD_PANEL_URL]: BORING_CLOUD_DEFAULT_PANEL_URL,
      [MODULE_SETTING_BORING_CLOUD_ACCESS_HASH]: '',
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

export function normalizeKeyruoRegistrationStatusFilters(input: unknown): unknown {
  if (input === null || input === undefined) {
    return [];
  }
  if (!Array.isArray(input)) {
    return input;
  }
  const raw: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string') {
      return input;
    }
    raw.push(item);
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const value = item.trim().toLowerCase();
    if (value === '' || seen.has(value)) {
      continue;
    }
    seen.add(value);
    result.push(value);
  }
  return result;
}

function validateKeyruoRegistrationStatusFilters(values: Record<string, unknown>): void {
  const raw = values[MODULE_SETTING_KEYRUO_REGISTRATION_STATUS_FILTERS];
  if (raw === undefined || raw === null) {
    return;
  }
  const normalized = normalizeKeyruoRegistrationStatusFilters(raw);
  if (!Array.isArray(normalized)) {
    throw new Error('Keyruo注册状态筛选必须是字符串列表');
  }
  for (const value of normalized) {
    if (
      value !== KEYRUO_REGISTRATION_PENDING &&
      value !== KEYRUO_REGISTRATION_REGISTERED &&
      value !== KEYRUO_REGISTRATION_FAILED
    ) {
      throw new Error(`不支持的Keyruo注册状态筛选: ${value}`);
    }
  }
}

function normalizeKeyruoModuleConfig(input: Record<string, unknown>): Record<string, unknown> {
  return {
    [MODULE_SETTING_KEYRUO_PASSWORD]: normalizeRawText(input[MODULE_SETTING_KEYRUO_PASSWORD]),
    [MODULE_SETTING_KEYRUO_REGISTRATION_STATUS_FILTERS]: normalizeKeyruoRegistrationStatusFilters(
      input[MODULE_SETTING_KEYRUO_REGISTRATION_STATUS_FILTERS],
    ),
    [MODULE_SETTING_KEYRUO_SUB2API_ENABLED]: normalizeBoolValue(
      input[MODULE_SETTING_KEYRUO_SUB2API_ENABLED],
    ),
    [MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID]: normalizeSingleLineText(
      input[MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID],
    ),
  };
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

function normalizeTeleAgentKeepAliveModuleConfig(
  input: Record<string, unknown>,
): Record<string, unknown> {
  return {
    [MODULE_SETTING_TELEAGENT_USERNAME]: normalizeSingleLineText(
      input[MODULE_SETTING_TELEAGENT_USERNAME],
    ),
    [MODULE_SETTING_TELEAGENT_PASSWORD]: normalizeRawText(input[MODULE_SETTING_TELEAGENT_PASSWORD]),
  };
}

function normalizeBoringCloudCheckModuleConfig(
  input: Record<string, unknown>,
): Record<string, unknown> {
  let panelURL = normalizeSingleLineText(input[MODULE_SETTING_BORING_CLOUD_PANEL_URL]);
  if (panelURL === '') {
    panelURL = BORING_CLOUD_DEFAULT_PANEL_URL;
  }
  return {
    [MODULE_SETTING_BORING_CLOUD_SITE_DOMAIN]: normalizeSingleLineText(
      input[MODULE_SETTING_BORING_CLOUD_SITE_DOMAIN],
    ),
    [MODULE_SETTING_BORING_CLOUD_PANEL_URL]: panelURL,
    [MODULE_SETTING_BORING_CLOUD_ACCESS_HASH]: normalizeSingleLineText(
      input[MODULE_SETTING_BORING_CLOUD_ACCESS_HASH],
    ),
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

function normalizePoolName(pool: string): string {
  const p = pool.trim().toLowerCase();
  if (p === 'hotmail') return 'outlook';
  if (p === 'gmail') return 'google';
  return p;
}

function normalizeAccountSelectionMode(raw: unknown): string {
  const m = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return m === ACCOUNT_SELECTION_GENERATE ? ACCOUNT_SELECTION_GENERATE : ACCOUNT_SELECTION_AUTO;
}

function normalizeStringArrayLower(input: unknown): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    const trimmed = String(item ?? '').trim().toLowerCase();
    if (trimmed !== '' && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function normalizeStringArray(input: unknown): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    const trimmed = String(item ?? '').trim();
    if (trimmed !== '' && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function normalizeKeyruoAccountSettings(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  const account = raw ? { ...raw } : {};
  let source = typeof account.source === 'string' ? account.source.trim().toLowerCase() : '';
  if (source === '') {
    source = POOL_GOOGLE;
  } else if (source !== ACCOUNT_SOURCE_MANUAL) {
    source = normalizePoolName(source);
  }
  account.source = source;
  const mode = normalizeAccountSelectionMode(account.accountSelectionMode);
  account.accountSelectionMode = mode;
  if (source === POOL_GOOGLE) {
    if (mode === ACCOUNT_SELECTION_AUTO && !Array.isArray(account.statusFilters)) {
      account.statusFilters = [];
    }
    if (mode === ACCOUNT_SELECTION_GENERATE) {
      delete account.statusFilters;
      delete account.groupFilters;
    }
    account.accountDomain = '';
    account.mailReceiverId = '';
    delete account.manualAccounts;
    account.batchResumeEnabled = false;
  }
  if (Array.isArray(account.statusFilters)) {
    account.statusFilters = normalizeStringArrayLower(account.statusFilters) ?? [];
  }
  if (Array.isArray(account.groupFilters)) {
    account.groupFilters = normalizeStringArray(account.groupFilters) ?? [];
  }
  const timeout =
    typeof account.emailCodeTimeoutSeconds === 'number'
      ? Math.trunc(account.emailCodeTimeoutSeconds)
      : 0;
  account.emailCodeTimeoutSeconds = timeout > 0 ? timeout : DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
  return account;
}

function normalizeKeyruoAuthPlatformSettings(
  raw: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const platform = raw ? { ...raw } : {};
  platform.platform = PLATFORM_SUB2API;
  platform.url =
    typeof platform.url === 'string' ? platform.url.trim().replace(/\/+$/, '') : '';
  platform.adminKey = typeof platform.adminKey === 'string' ? platform.adminKey.trim() : '';
  return platform;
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
    case WORKFLOW_TELEAGENT_KEEPALIVE:
      out.module = normalizeTeleAgentKeepAliveModuleConfig(moduleRaw);
      break;
    case WORKFLOW_KEYRUO_REGISTRATION:
      out.account = normalizeKeyruoAccountSettings(
        isPlainRecord(rawConfig?.account) ? rawConfig.account : undefined,
      );
      out.authPlatform = normalizeKeyruoAuthPlatformSettings(
        isPlainRecord(rawConfig?.authPlatform) ? rawConfig.authPlatform : undefined,
      );
      out.module = normalizeKeyruoModuleConfig(moduleRaw);
      break;
    case WORKFLOW_CHATFLOWS_CHECKIN:
      out.module = normalizeChatflowsModuleConfig(moduleRaw);
      break;
    case WORKFLOW_BORING_CLOUD_CHECK:
      out.module = normalizeBoringCloudCheckModuleConfig(moduleRaw);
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

export function validateConfig(rawConfig: TaskConfig): void {
  const workflow =
    isPlainRecord(rawConfig?.runtime) && typeof rawConfig.runtime.workflow === 'string'
      ? rawConfig.runtime.workflow.trim()
      : '';
  if (workflow !== WORKFLOW_KEYRUO_REGISTRATION) {
    return;
  }
  const account = isPlainRecord(rawConfig.account) ? rawConfig.account : {};
  const source = typeof account.source === 'string' ? account.source.trim().toLowerCase() : '';
  if (source !== ACCOUNT_SOURCE_MANUAL && !keyruoAccountPools().includes(source)) {
    throw new Error(`Keyruo注册当前仅支持 Google 账号池或手动填写，不支持来源: ${source}`);
  }
  const authPlatform = isPlainRecord(rawConfig.authPlatform) ? rawConfig.authPlatform : {};
  const platform = typeof authPlatform.platform === 'string' ? authPlatform.platform.trim() : '';
  if (platform !== '' && platform !== PLATFORM_SUB2API) {
    throw new Error(`Keyruo注册当前仅支持 Sub2API 平台，不支持: ${platform}`);
  }
  const moduleCfg = isPlainRecord(rawConfig.module) ? rawConfig.module : {};
  validateKeyruoRegistrationStatusFilters(moduleCfg);
  const proxyID = normalizeSingleLineText(moduleCfg[MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID]);
  if (proxyID !== '') {
    if (!/^\d+$/.test(proxyID) || Number.parseInt(proxyID, 10) <= 0) {
      throw new Error(`Sub2API 代理池 ID 无效: ${proxyID}`);
    }
  }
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
  if (workflow === WORKFLOW_KEYRUO_REGISTRATION) {
    const account = isPlainRecord(config.account) ? config.account : {};
    const generated =
      normalizeAccountSelectionMode(account.accountSelectionMode) === ACCOUNT_SELECTION_GENERATE;
    const moduleCfg = isPlainRecord(config.module) ? config.module : {};
    const sub2APIEnabled =
      generated || normalizeBoolValue(moduleCfg[MODULE_SETTING_KEYRUO_SUB2API_ENABLED]);
    return {
      requirements: {
        accountPool: !generated,
        platformAccount: sub2APIEnabled,
        protocol: true,
        proxy: true,
      },
      handled: true,
    };
  }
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
