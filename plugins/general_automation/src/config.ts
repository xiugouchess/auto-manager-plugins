import type {
  ModuleDefinition,
  TaskTypeDefinition,
} from '@am/sdk';
import {
  OBSERVATION_SOURCE,
  SETTING_BLOCK,
  SETTING_CONTROL,
  normalizeCommonConfig,
  observation,
  settingsField,
  settingsSection,
  type TaskConfig,
  type TaskSettingSection,
} from '@am/compat';
import {
  MODULE_GENERAL_AUTOMATION,
  MODULE_SETTING_RESIN_IPINFO_API_KEY,
  MODULE_SETTING_RESIN_IPINFO_BASE_URL,
  MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT,
  RESIN_IPINFO_DEFAULT_LEASE_LIMIT,
  TASK_TYPE_GENERAL_AUTOMATION,
  WORKFLOW_RESIN_IPINFO_COLLECTION,
} from './contract.ts';
import { generalAutomationWorkflowRegistrations } from './workflows.ts';

export function proxySettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
    }),
  ];
}

export function resinIPInfoCollectionSettingsSchema(): TaskSettingSection[] {
  return [
    ...proxySettingsSchema(),
    settingsSection({
      id: 'resin_ipinfo_collection',
      label: 'IP信息采集',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_RESIN_IPINFO_BASE_URL}`,
          label: 'Resin 地址',
          flowLabel: 'Resin 地址',
          controlType: SETTING_CONTROL.INPUT,
          layout: 'wide',
          width: 'wide',
          placeholder: 'https://resin.example.com',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_RESIN_IPINFO_API_KEY}`,
          label: '管理员令牌',
          flowLabel: 'Resin 管理员令牌',
          controlType: SETTING_CONTROL.SECRET,
          layout: 'wide',
          width: 'wide',
          placeholder: 'Resin 管理员令牌',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT}`,
          label: '领取数量',
          flowLabel: '一次领取IP数量',
          controlType: SETTING_CONTROL.NUMBER,
          layout: 'small',
          width: 'small',
          validation: { min: 1, max: 100 },
        }),
      ],
    }),
  ];
}

export function generalAutomationTaskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_GENERAL_AUTOMATION,
    label: '通用自动化',
    persistenceNamespace: TASK_TYPE_GENERAL_AUTOMATION,
    observations: [
      observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding', 'resin_ipinfo_collection']),
      observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime']),
    ],
  };
}

export function generalAutomationModuleDefinitions(): ModuleDefinition[] {
  const gaType = generalAutomationTaskTypeDefinition();
  return [
    {
      id: MODULE_GENERAL_AUTOMATION,
      name: '通用自动化',
      type: gaType.id,
      typeDefinition: gaType,
      defaultWorkflow: WORKFLOW_RESIN_IPINFO_COLLECTION,
      workflows: generalAutomationWorkflowRegistrations(),
    },
  ];
}

export function generalAutomationDefaultConfig(_moduleId = MODULE_GENERAL_AUTOMATION): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_RESIN_IPINFO_COLLECTION,
      executionRange: 'full',
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
    module: {
      [MODULE_SETTING_RESIN_IPINFO_BASE_URL]: '',
      [MODULE_SETTING_RESIN_IPINFO_API_KEY]: '',
      [MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT]: RESIN_IPINFO_DEFAULT_LEASE_LIMIT,
    },
  };
}

function normalizeRawText(input: unknown): string {
  if (typeof input === 'string') return input.trim();
  if (Array.isArray(input)) {
    return input
      .filter((v): v is string => typeof v === 'string')
      .join('\n')
      .trim();
  }
  return '';
}

function boundedInt(input: unknown, min: number, max: number, fallback: number): number {
  let n = Number.NaN;
  if (typeof input === 'number' && Number.isInteger(input)) {
    n = input;
  } else if (typeof input === 'string' && input.trim() !== '') {
    const parsed = Number.parseInt(input.trim(), 10);
    if (String(parsed) === input.trim()) {
      n = parsed;
    }
  }
  if (!Number.isFinite(n) || n < min || n > max) {
    return fallback;
  }
  return n;
}

export function generalAutomationNormalizeConfig(
  _moduleId: string,
  rawConfig: unknown,
): TaskConfig {
  const base = normalizeCommonConfig(rawConfig, {
    runtime: { workflow: WORKFLOW_RESIN_IPINFO_COLLECTION, executionRange: 'full' },
    proxy: { source: 'none', rotationInterval: 1 },
    module: {},
  });
  const mod = base.module ?? {};

  return {
    ...base,
    module: {
      [MODULE_SETTING_RESIN_IPINFO_BASE_URL]: String(
        mod[MODULE_SETTING_RESIN_IPINFO_BASE_URL] ?? '',
      ).trim(),
      [MODULE_SETTING_RESIN_IPINFO_API_KEY]: normalizeRawText(
        mod[MODULE_SETTING_RESIN_IPINFO_API_KEY],
      ),
      [MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT]: boundedInt(
        mod[MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT],
        1,
        100,
        RESIN_IPINFO_DEFAULT_LEASE_LIMIT,
      ),
    },
  };
}

export function generalAutomationSettingConfigValues(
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

export const ALL_GENERAL_AUTOMATION_WORKFLOWS = [WORKFLOW_RESIN_IPINFO_COLLECTION];
