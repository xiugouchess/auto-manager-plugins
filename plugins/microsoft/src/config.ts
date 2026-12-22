import type {
  AccountFieldDefinition,
  ModuleDefinition,
  RuntimeRequirements,
  TaskTypeDefinition,
} from '@am/sdk';
import {
  OBSERVATION_SOURCE,
  OPTIONS_SOURCE,
  POOL,
  SETTING_BLOCK,
  SETTING_CONTROL,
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
  ACCOUNT_FIELD_FIRST_LOGIN_IP,
  ACCOUNT_FIELD_LAST_LOGIN_IP,
  DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
  DEFAULT_TOKEN_EXPIRY_DAYS,
  DEFAULT_TOKEN_REFRESH_ADVANCE_DAYS,
  MAX_TOKEN_EXPIRY_DAYS,
  MAX_TOKEN_REFRESH_ADVANCE_DAYS,
  MODULE_MICROSOFT,
  MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN,
  MODULE_SETTING_TOKEN_EXPIRY_DAYS,
  MODULE_SETTING_TOKEN_REFRESH_ADVANCE_DAYS,
  TASK_TYPE_MICROSOFT,
  WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN,
  WORKFLOW_OUTLOOK_CREATE_ALIAS,
  WORKFLOW_OUTLOOK_REAUTHORIZE,
  WORKFLOW_OUTLOOK_TOKEN_CHECK,
} from './contract.ts';
import { microsoftWorkflowRegistrations } from './workflows.ts';

function selectSettingItem(key: string, label: string, options: SettingOption[]): TaskSettingItem {
  return settingsField({
    key,
    label,
    flowLabel: label,
    controlType: SETTING_CONTROL.SELECT,
    options,
  });
}

function numberSettingItem(key: string, label: string, min: number, max: number): TaskSettingItem {
  return settingsField({
    key,
    label,
    flowLabel: label,
    controlType: SETTING_CONTROL.NUMBER,
    layout: 'small',
    width: 'small',
    validation: { min, max },
  });
}

function outlookAliasRecoveryDomainSettingItem(): TaskSettingItem {
  return settingsField({
    key: `module.${MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN}`,
    label: '恢复邮箱域名',
    flowLabel: '恢复邮箱域名',
    controlType: SETTING_CONTROL.SELECT,
    capability: 'account_pool',
    optionsSource: OPTIONS_SOURCE.CLOUDFLARE_DOMAIN,
    meta: { searchable: true },
  });
}

export function outlookTokenRefreshSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'outlook_token_refresh',
      label: 'Outlook 令牌',
      layout: 'inline',
      items: [
        numberSettingItem(
          `module.${MODULE_SETTING_TOKEN_EXPIRY_DAYS}`,
          '过期天数',
          1,
          MAX_TOKEN_EXPIRY_DAYS,
        ),
        numberSettingItem(
          `module.${MODULE_SETTING_TOKEN_REFRESH_ADVANCE_DAYS}`,
          '触发刷新天数',
          1,
          MAX_TOKEN_REFRESH_ADVANCE_DAYS,
        ),
      ],
    }),
  ];
}

export function outlookCreateAliasSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'inline',
      items: [
        selectSettingItem('account.source', '账号来源', [
          { value: POOL.OUTLOOK, label: 'Outlook' },
          { value: 'manual', label: '手动填写' },
        ]),
      ],
    }),
    settingsSection({
      id: 'outlook_alias',
      label: 'Outlook 别名',
      layout: 'inline',
      items: [outlookAliasRecoveryDomainSettingItem()],
    }),
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
    }),
  ];
}

export function outlookReauthorizeSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'inline',
      items: [
        selectSettingItem('account.source', '账号来源', [
          { value: POOL.OUTLOOK, label: 'Outlook' },
          { value: 'manual', label: '手动填写' },
        ]),
      ],
    }),
    settingsSection({
      id: 'outlook_reauthorize_recovery',
      label: '恢复邮箱',
      layout: 'inline',
      items: [outlookAliasRecoveryDomainSettingItem()],
    }),
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
    }),
  ];
}

export function outlookTokenCheckSettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'inline',
      items: [
        selectSettingItem('account.source', '账号来源', [
          { value: POOL.OUTLOOK, label: 'Outlook' },
          { value: 'manual', label: '手动填写' },
        ]),
      ],
    }),
  ];
}

export function microsoftTaskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_MICROSOFT,
    label: 'Microsoft',
    persistenceNamespace: TASK_TYPE_MICROSOFT,
    accountPluginId: TASK_TYPE_MICROSOFT,
    accountPluginPools: [POOL.OUTLOOK],
    runtimePolicy: {
      supportsConcurrency: true,
    },
    observations: [
      observation(OBSERVATION_SOURCE.DATABASE_STATE, ['outlook_account_token']),
      observation(OBSERVATION_SOURCE.REMOTE_API, ['microsoft_oauth', 'outlook_mailbox']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
        'token_refresh_threshold',
        'outlook_token_refresh_summary',
      ]),
    ],
  };
}

export function microsoftAccountFields(): AccountFieldDefinition[] {
  return [
    accountField({
      pool: POOL.OUTLOOK,
      pluginId: TASK_TYPE_MICROSOFT,
      key: ACCOUNT_FIELD_FIRST_LOGIN_IP,
      label: '首次登录 IP',
      type: 'string',
      defaultVisible: false,
      display: {
        sortable: true,
        searchable: true,
      },
    }),
    accountField({
      pool: POOL.OUTLOOK,
      pluginId: TASK_TYPE_MICROSOFT,
      key: ACCOUNT_FIELD_LAST_LOGIN_IP,
      label: '最近登录 IP',
      type: 'string',
      defaultVisible: false,
      display: {
        sortable: true,
        searchable: true,
      },
    }),
  ];
}

export function microsoftModuleDefinitions(): ModuleDefinition[] {
  const taskType = microsoftTaskTypeDefinition();
  const workflowsByID = new Map(microsoftWorkflowRegistrations().map((w) => [w.id, w]));
  return [
    {
      id: MODULE_MICROSOFT,
      name: 'Microsoft',
      type: taskType.id,
      typeDefinition: taskType,
      defaultWorkflow: WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN,
      workflows: [
        workflowsByID.get(WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN)!,
        workflowsByID.get(WORKFLOW_OUTLOOK_CREATE_ALIAS)!,
        workflowsByID.get(WORKFLOW_OUTLOOK_REAUTHORIZE)!,
        workflowsByID.get(WORKFLOW_OUTLOOK_TOKEN_CHECK)!,
      ],
    },
  ];
}

export function microsoftDefaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN,
      executionRange: 'full',
    },
    module: {
      [MODULE_SETTING_TOKEN_EXPIRY_DAYS]: DEFAULT_TOKEN_EXPIRY_DAYS,
      [MODULE_SETTING_TOKEN_REFRESH_ADVANCE_DAYS]: DEFAULT_TOKEN_REFRESH_ADVANCE_DAYS,
    },
  };
}

function numericSettingValue(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return 0;
}

function normalizedDomain(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function normalizeManualAndPoolAccount(config: TaskConfig, defaultStatuses?: string[]): Record<string, unknown> {
  const acc = (config.account ?? {}) as Record<string, unknown>;
  const rawSource = typeof acc.source === 'string' ? acc.source.trim().toLowerCase() : '';
  const source = rawSource === 'manual' ? 'manual' : POOL.OUTLOOK;
  const out: Record<string, unknown> = {
    ...acc,
    source,
  };
  if (defaultStatuses && acc.statusFilters === undefined) {
    out.statusFilters = defaultStatuses;
  }
  return out;
}

function normalizeProxyScope(config: TaskConfig): Record<string, unknown> {
  const proxy = (config.proxy ?? {}) as Record<string, unknown>;
  const source = typeof proxy.source === 'string' && proxy.source.trim() !== '' ? proxy.source.trim().toLowerCase() : 'none';
  const rawInterval = typeof proxy.rotationInterval === 'number' ? proxy.rotationInterval : Number(proxy.rotationInterval ?? 0);
  const rotationInterval = Number.isFinite(rawInterval) && rawInterval > 0 ? Math.trunc(rawInterval) : 1;
  return {
    ...proxy,
    source,
    rotationInterval,
  };
}

export function microsoftNormalizeConfig(rawConfig: unknown): TaskConfig {
  const base = normalizeCommonConfig(rawConfig, {
    runtime: { workflow: WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN, executionRange: 'full' },
    module: {},
  });
  const workflow = base.runtime.workflow || WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN;
  const rawModule = base.module ?? {};

  switch (workflow) {
    case WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN:
      return {
        ...base,
        module: {
          [MODULE_SETTING_TOKEN_EXPIRY_DAYS]: numericSettingValue(rawModule[MODULE_SETTING_TOKEN_EXPIRY_DAYS]),
          [MODULE_SETTING_TOKEN_REFRESH_ADVANCE_DAYS]: numericSettingValue(
            rawModule[MODULE_SETTING_TOKEN_REFRESH_ADVANCE_DAYS],
          ),
        },
      };
    case WORKFLOW_OUTLOOK_CREATE_ALIAS: {
      const account = normalizeManualAndPoolAccount(base);
      const rawTimeout = Number(account.emailCodeTimeoutSeconds ?? 0);
      account.emailCodeTimeoutSeconds =
        Number.isFinite(rawTimeout) && rawTimeout > 0
          ? Math.trunc(rawTimeout)
          : DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
      return normalizeCommonConfig(
        {
          ...base,
          account,
          proxy: normalizeProxyScope(base),
          module: {
            [MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN]: normalizedDomain(
              rawModule[MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN],
            ),
          },
        },
        { runtime: { workflow, executionRange: 'full' } },
      );
    }
    case WORKFLOW_OUTLOOK_REAUTHORIZE: {
      const account = normalizeManualAndPoolAccount(base, ['invalid']);
      return normalizeCommonConfig(
        {
          ...base,
          account,
          proxy: normalizeProxyScope(base),
          module: {
            [MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN]: normalizedDomain(
              rawModule[MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN],
            ),
          },
        },
        { runtime: { workflow, executionRange: 'full' } },
      );
    }
    case WORKFLOW_OUTLOOK_TOKEN_CHECK: {
      const account = normalizeManualAndPoolAccount(base);
      return normalizeCommonConfig(
        {
          ...base,
          account,
          module: {},
        },
        { runtime: { workflow, executionRange: 'full' } },
      );
    }
    default:
      return base;
  }
}

export function microsoftValidateConfig(config: TaskConfig): void {
  const workflow = config.runtime?.workflow || WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN;
  const source = (config.account?.source ?? '').trim().toLowerCase();
  const allowed = source === POOL.OUTLOOK || source === 'manual';
  switch (workflow) {
    case WORKFLOW_OUTLOOK_CREATE_ALIAS:
      if (!allowed) {
        throw new Error('建立 Outlook 别名仅支持 Outlook 母账号池');
      }
      break;
    case WORKFLOW_OUTLOOK_REAUTHORIZE:
      if (!allowed) {
        throw new Error('Outlook 重新授权仅支持 Outlook 母账号池');
      }
      break;
    case WORKFLOW_OUTLOOK_TOKEN_CHECK:
      if (!allowed) {
        throw new Error('检测令牌有效性仅支持 Outlook 母账号池');
      }
      break;
  }
}

export function microsoftSettingConfigValues(
  config: TaskConfig,
  key: string,
): { values: string[]; handled: boolean } {
  const trimmedKey = key.trim();
  if (trimmedKey === 'account.source') {
    return { values: [String(config.account?.source ?? '')], handled: true };
  }
  if (!trimmedKey.startsWith('module.')) {
    return { values: [], handled: false };
  }
  const modKey = trimmedKey.slice('module.'.length);
  if (!config.module || !(modKey in config.module)) {
    return { values: [], handled: false };
  }
  return { values: [String(config.module[modKey] ?? '').trim()], handled: true };
}

export function microsoftRuntimeRequirements(workflow: string): {
  requirements: RuntimeRequirements;
  handled: boolean;
} {
  switch (workflow) {
    case WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN:
    case WORKFLOW_OUTLOOK_TOKEN_CHECK:
      return { requirements: { accountPool: true, mail: true }, handled: true };
    case WORKFLOW_OUTLOOK_CREATE_ALIAS:
    case WORKFLOW_OUTLOOK_REAUTHORIZE:
      return {
        requirements: { accountPool: true, mail: true, browser: true, proxy: true },
        handled: true,
      };
    default:
      return { requirements: {}, handled: false };
  }
}
