import type {
  AccountFieldDefinition,
  FlowTransition,
  KernelKind,
  NodeOutcomeSpec,
  ProxyNetworkFaultPolicy,
  TaskNodeRegistration,
  WorkflowExecutionKind,
} from '@am/sdk';

export const NODE_STATUS = {
  IDLE: 'idle',
  RUNNING: 'running',
  COMPLETE: 'complete',
  SKIPPED: 'skipped',
  FAILED: 'failed',
} as const;
export type NodeStatus = (typeof NODE_STATUS)[keyof typeof NODE_STATUS];

export const NODE_SIGNAL = {
  DEFAULT: 'default',
  FAILED: 'failed',
  COMPLETE: 'complete',
} as const;
export type StandardNodeSignal = (typeof NODE_SIGNAL)[keyof typeof NODE_SIGNAL];

export const NODE_RESULT = {
  SUCCESS: 'success',
  FAILURE: 'failure',
  EXCEPTION: 'exception',
  SECOND_FACTOR: 'second_factor',
} as const;

export const CAPABILITY = {
  ACCOUNT_POOL: 'account_pool',
  BROWSER: 'browser',
  EMULATOR: 'emulator',
  MAIL: 'mail',
  NEXBROWSER: 'nexbrowser',
  PROTOCOL: 'protocol',
  PROXY: 'proxy',
  SMS: 'sms',
  WEB_SESSION: 'web_session',
  WHATSAPP: 'whatsapp',
} as const;
export type CanonicalCapability = (typeof CAPABILITY)[keyof typeof CAPABILITY];

export const SHARED_SCOPE = {
  TASK: 'task',
  TASK_TYPE: 'task_type',
  WORKFLOW: 'workflow',
} as const;

export const ACCOUNT_LEASE = {
  TASK: SHARED_SCOPE.TASK,
  TASK_TYPE: SHARED_SCOPE.TASK_TYPE,
  WORKFLOW: SHARED_SCOPE.WORKFLOW,
} as const;

export const STATS_AGGREGATION_STRATEGY = {
  RESULT_CODE: 'result_code',
} as const;

export const PROGRESS_LOG_PROJECTION = {
  APPEND: 'append',
  REPLACE_BY_SLOT: 'replace_by_slot',
  SUPPRESS: 'suppress',
} as const;

export const PROGRESS_LOG_SCOPE = {
  TASK_RUN: 'task_run',
  NODE_RUN: 'node_run',
} as const;

export const EXECUTION_KIND: Record<string, WorkflowExecutionKind> = {
  BROWSER: 'browser',
  PROTOCOL: 'protocol',
  API: 'api',
  EMULATOR: 'emulator',
};

export const EXECUTION_RANGE_FULL = 'full';

export const OBSERVATION_SOURCE = {
  BROWSER_PAGE: 'browser_page',
  BROWSER_STATE: 'browser_state',
  EMULATOR_UI: 'emulator_ui',
  HTTP_RESPONSE: 'http_response',
  REMOTE_API: 'remote_api',
  DATABASE_STATE: 'database_state',
  INTERNAL_CALCULATION: 'internal_calculation',
  COMMAND_OUTPUT: 'command_output',
} as const;

export const SETTING_BLOCK = {
  ACCOUNT: 'account',
  PROXY: 'proxy',
  SMS: 'sms',
  EMULATOR: 'emulator',
} as const;

export const SETTING_CONTROL = {
  TEXT: 'text',
  INPUT: 'input',
  SECRET: 'secret',
  SELECT: 'select',
  MULTI_SELECT: 'multiSelect',
  NUMBER: 'number',
  SWITCH: 'switch',
  TEXTAREA: 'textarea',
} as const;

export const OPTIONS_SOURCE = {
  ACCOUNT_PLUGIN_FIELD: 'accountPluginField',
  ACCOUNT_STATUS: 'accountStatus',
  ACCOUNT_GROUP: 'accountGroup',
  CLOUDFLARE_DOMAIN: 'cloudflareDomain',
  COUNTRY: 'country',
  ICLOUD_MAIL_RECEIVER: 'icloudMailReceiver',
  RESIN_COUNTRY: 'resinCountry',
  EMULATOR_AGENT: 'emulatorAgent',
  EMULATOR_INSTANCE: 'emulatorInstance',
} as const;

export const VISIBILITY_OP = {
  IN: 'in',
  NOT_IN: 'notIn',
  EQUALS: 'equals',
  NON_EMPTY: 'nonEmpty',
  EMPTY: 'empty',
} as const;

export const CONFIG_SCOPE = {
  RUNTIME: 'runtime',
  MODULE: 'module',
  ACCOUNT: 'account',
  PROXY: 'proxy',
  SMS: 'sms',
  EMULATOR: 'emulator',
  WEB_SESSION: 'webSession',
} as const;

export interface TaskObservationDefinition {
  source: string;
  states?: string[];
}

export interface TaskVisibilityCondition {
  key?: string;
  op: string;
  values?: string[];
  children?: TaskVisibilityCondition[];
}

export interface TaskVisibility {
  all?: TaskVisibilityCondition[];
  any?: TaskVisibilityCondition[];
}

export interface TaskValidation {
  required?: boolean;
  min?: number;
  max?: number;
  pattern?: string;
}

export interface SettingOption {
  value: string;
  label: string;
  searchText?: string;
  visibility?: TaskVisibility;
}

export interface TaskSettingItem {
  key: string;
  label: string;
  flowLabel?: string;
  controlType: string;
  optionsSource?: string;
  options?: SettingOption[];
  capability?: string;
  visibility?: TaskVisibility;
  validation?: TaskValidation;
  layout?: string;
  width?: string;
  placeholder?: string;
  meta?: Record<string, unknown>;
}

export interface TaskSettingQuickFill {
  id: string;
  label: string;
  title?: string;
  placeholder?: string;
  submitLabel?: string;
  visibility?: TaskVisibility;
  row?: number;
}

export interface TaskSettingSection {
  id: string;
  label: string;
  description?: string;
  block?: string;
  configScope?: string;
  proxySettingsMode?: string;
  visibility?: TaskVisibility;
  layout?: string;
  items: TaskSettingItem[];
  quickFills?: TaskSettingQuickFill[];
}

export type ProxyEgressMode = 'default' | 'node';
export type ProxyBridgeMode = 'off' | 'master' | 'resin';
export type ProxyPoolMode = 'manual' | 'single' | 'multiple';
export type PreferredAgentSource = '' | 'instabox' | 'colab' | 'kaggle' | 'external';

export interface TaskRuntimeConfig {
  workflow?: string;
  browserKernel?: KernelKind | string;
  executionRange?: string;
  executionMode?: string;
  autoErrorAction?: string;
  releaseScreenshot?: string;
  preferredAgentSource?: PreferredAgentSource | string;
  strictAgentSource?: boolean;
}

export interface TaskAccountConfig {
  source?: string;
  accountDomain?: string;
  mailReceiverId?: string;
  emailCodeTimeoutSeconds?: number;
  accountSelectionMode?: string;
  statusFilters?: string[];
  groupFilters?: string[];
  manualAccounts?: string[];
  batchResumeEnabled?: boolean;
}

export interface TaskProxyConfig {
  source?: string;
  egressMode?: ProxyEgressMode;
  bridgeMode?: ProxyBridgeMode;
  networkFaultPolicy?: ProxyNetworkFaultPolicy;
  poolMode?: ProxyPoolMode;
  poolNodeId?: string;
  manualMode?: string;
  manualProxy?: string;
  manualTimezone?: string;
  manualProxies?: string[];
  resinCountryCode?: string;
  resinRegionPlaceId?: number;
  resinCityPlaceId?: number;
  resinSubscriptionIds?: string[];
  resinResidentialOnly?: boolean;
  resinSelectedIp?: string;
  nexCountryCode?: string;
  rotationInterval?: number;
  cooldownMinutes?: number;
  stickyEnabled?: boolean;
}

export interface TaskSMSConfig {
  enabled?: boolean;
  provider?: string;
  country?: string;
  countryOrder?: string[];
  countryMode?: string;
  excludeVirtualNumbers?: boolean;
  effectiveOrder?: string[];
  minPrice?: string;
  maxPrice?: string;
  tier?: string;
  resendLimit?: number;
  timeoutSeconds?: number;
  pollInterval?: number;
  reuseLimit?: number;
  acquireLimit?: number;
  acquireTimeoutSeconds?: number;
}

export interface TaskConfig {
  runtime: TaskRuntimeConfig;
  module: Record<string, unknown>;
  account?: TaskAccountConfig;
  proxy?: TaskProxyConfig;
  sms?: TaskSMSConfig;
  emulator?: Record<string, unknown>;
  webSession?: Record<string, unknown>;
  [scope: string]: unknown;
}

export interface TaskNodeResultDefinition {
  code: string;
  label: string;
  description?: string;
}

export interface TaskNodeDataField {
  key: string;
  label: string;
  type?: string;
  description?: string;
}

export interface TaskNodeDataContract {
  resultCodes?: TaskNodeResultDefinition[];
  dataFields?: TaskNodeDataField[];
}

export interface TaskRuntimePolicy {
  smsServiceCodes?: Record<string, string>;
  supportsConcurrency?: boolean;
  sharedScopes?: {
    accountLease?: string;
    proxyAllocation?: string;
  };
}

export interface TaskRunPolicy {
  progressLogProjectionStrategy?: string;
  progressLogScope?: string;
  statsAggregationStrategy?: string;
}

export interface TaskRuntimeAction {
  id: string;
  signal?: string;
  nodeId?: string;
}

export function isUnsafeKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function cloneConfigValue<T>(value: T): T {
  if (Array.isArray(value)) {
    const out: unknown[] = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      if (i in value) {
        out[i] = cloneConfigValue(value[i]);
      }
    }
    return out as unknown as T;
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if (isUnsafeKey(key)) {
        continue;
      }
      out[key] = cloneConfigValue(value[key]);
    }
    return out as T;
  }
  return value;
}

/**
 * Construct a canonical `source`/`states` observation entry for taskTypes or nodes.
 */
export function observation(source: string, states?: string[]): TaskObservationDefinition {
  return states && states.length > 0 ? { source, states: [...states] } : { source };
}

/**
 * Construct a `TaskSettingSection` matching the canonical JSON schema (`label`, `items`, etc.).
 */
export function settingsSection(input: {
  id: string;
  label: string;
  description?: string;
  block?: string;
  configScope?: string;
  proxySettingsMode?: string;
  visibility?: TaskVisibility;
  layout?: string;
  items?: TaskSettingItem[];
  quickFills?: TaskSettingQuickFill[];
}): TaskSettingSection {
  const section: TaskSettingSection = {
    id: input.id,
    label: input.label,
    items: input.items ? cloneConfigValue(input.items) : [],
  };
  if (input.description !== undefined) section.description = input.description;
  if (input.block !== undefined) section.block = input.block;
  if (input.configScope !== undefined) section.configScope = input.configScope;
  if (input.proxySettingsMode !== undefined) section.proxySettingsMode = input.proxySettingsMode;
  if (input.visibility !== undefined) section.visibility = cloneConfigValue(input.visibility);
  if (input.layout !== undefined) section.layout = input.layout;
  if (input.quickFills !== undefined) section.quickFills = cloneConfigValue(input.quickFills);
  return section;
}

/**
 * Construct a `TaskSettingItem` matching the canonical JSON schema (`controlType`, etc.).
 */
export function settingsField(input: TaskSettingItem): TaskSettingItem {
  const item: TaskSettingItem = {
    key: input.key,
    label: input.label,
    controlType: input.controlType,
  };
  if (input.flowLabel !== undefined) item.flowLabel = input.flowLabel;
  if (input.optionsSource !== undefined) item.optionsSource = input.optionsSource;
  if (input.options !== undefined) item.options = cloneConfigValue(input.options);
  if (input.capability !== undefined) item.capability = input.capability;
  if (input.visibility !== undefined) item.visibility = cloneConfigValue(input.visibility);
  if (input.validation !== undefined) item.validation = cloneConfigValue(input.validation);
  if (input.layout !== undefined) item.layout = input.layout;
  if (input.width !== undefined) item.width = input.width;
  if (input.placeholder !== undefined) item.placeholder = input.placeholder;
  if (input.meta !== undefined) item.meta = cloneConfigValue(input.meta);
  return item;
}

/**
 * Build a validated slice of `FlowTransition` edges.
 */
export function workflowTransitions(edges: FlowTransition[]): FlowTransition[] {
  return edges.map((edge) => {
    const out: FlowTransition = {
      from: edge.from,
      signal: edge.signal && edge.signal.trim() !== '' ? edge.signal.trim() : NODE_SIGNAL.DEFAULT,
    };
    if (edge.to !== undefined) out.to = edge.to;
    if (edge.resultCode !== undefined) out.resultCode = edge.resultCode;
    if (edge.intent !== undefined) out.intent = edge.intent;
    if (edge.skipNodeIds !== undefined) out.skipNodeIds = [...edge.skipNodeIds];
    if (edge.resetNodeIds !== undefined) out.resetNodeIds = [...edge.resetNodeIds];
    if (edge.endFlow !== undefined) out.endFlow = edge.endFlow;
    if (edge.failFlow !== undefined) out.failFlow = edge.failFlow;
    return out;
  });
}

/**
 * Build an `AccountFieldDefinition` matching the canonical plugin describe schema.
 */
export function accountField(input: AccountFieldDefinition): AccountFieldDefinition {
  const out: AccountFieldDefinition = {
    key: input.key,
    label: input.label,
  };
  if (input.pool !== undefined) out.pool = input.pool;
  if (input.pools !== undefined) out.pools = [...input.pools];
  if (input.pluginId !== undefined) out.pluginId = input.pluginId;
  if (input.qualifiedLabel !== undefined) out.qualifiedLabel = input.qualifiedLabel;
  if (input.group !== undefined) out.group = input.group;
  if (input.type !== undefined) out.type = input.type;
  if (input.defaultValue !== undefined) out.defaultValue = input.defaultValue;
  if (input.defaultVisible !== undefined) out.defaultVisible = input.defaultVisible;
  if (input.valueLabels !== undefined) out.valueLabels = cloneConfigValue(input.valueLabels);
  if (input.valueOrder !== undefined) out.valueOrder = [...input.valueOrder];
  if (input.display !== undefined) out.display = cloneConfigValue(input.display);
  if (input.hasMerge !== undefined) out.hasMerge = input.hasMerge;
  return out;
}

/**
 * Build a `TaskNodeRegistration` matching the canonical plugin describe schema.
 */
export function nodeDefinition(
  input: Omit<TaskNodeRegistration, 'observations' | 'dataContract' | 'outcomes'> & {
    observations?: TaskObservationDefinition[];
    dataContract?: TaskNodeDataContract;
    outcomes?: NodeOutcomeSpec[];
  },
): TaskNodeRegistration {
  const out: TaskNodeRegistration = {
    id: input.id,
    name: input.name,
  };
  if (input.taskType !== undefined) out.taskType = input.taskType;
  if (input.group !== undefined) out.group = input.group;
  if (input.handler !== undefined) out.handler = input.handler;
  if (input.capabilities !== undefined) out.capabilities = [...input.capabilities];
  if (input.observations !== undefined) out.observations = cloneConfigValue(input.observations);
  if (input.dataContract !== undefined) out.dataContract = cloneConfigValue(input.dataContract);
  if (input.exported !== undefined) out.exported = input.exported;
  if (input.publicId !== undefined) out.publicId = input.publicId;
  if (input.description !== undefined) out.description = input.description;
  if (input.inputFields !== undefined) out.inputFields = [...input.inputFields];
  if (input.outcomes !== undefined) out.outcomes = cloneConfigValue(input.outcomes);
  return out;
}

/**
 * Read a trimmed string value from a config/input map.
 */
export function getString(
  obj: Record<string, unknown> | null | undefined,
  key: string,
  fallback = '',
): string {
  if (!obj) {
    return fallback;
  }
  const raw = obj[key];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed === '' && fallback !== '' ? fallback : trimmed;
  }
  if (typeof raw === 'number' || typeof raw === 'boolean') {
    return String(raw);
  }
  return fallback;
}

/**
 * Read a boolean value from a config/input map (accepting `"true"` / `"false"` strings).
 */
export function getBool(
  obj: Record<string, unknown> | null | undefined,
  key: string,
  fallback = false,
): boolean {
  if (!obj) {
    return fallback;
  }
  const raw = obj[key];
  if (typeof raw === 'boolean') {
    return raw;
  }
  if (typeof raw === 'string') {
    const norm = raw.trim().toLowerCase();
    if (norm === 'true' || norm === '1' || norm === 'yes') return true;
    if (norm === 'false' || norm === '0' || norm === 'no') return false;
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw !== 0 : fallback;
  }
  return fallback;
}

/**
 * Read an integer value from a config/input map.
 */
export function getInt(
  obj: Record<string, unknown> | null | undefined,
  key: string,
  fallback = 0,
): number {
  if (!obj) {
    return fallback;
  }
  const raw = obj[key];
  if (typeof raw === 'number') {
    if (Number.isFinite(raw)) {
      const truncated = Math.trunc(raw);
      if (Number.isSafeInteger(truncated)) {
        return truncated;
      }
    }
    return fallback;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^[+-]?\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed)) {
        return parsed;
      }
    }
    return fallback;
  }
  return fallback;
}

/**
 * Normalize an array or newline/comma-separated string into a clean string array.
 */
export function normalizeStringList(
  value: unknown,
  options?: { lowercase?: boolean; dedupe?: boolean },
): string[] {
  let items: string[];
  if (Array.isArray(value)) {
    items = [];
    for (let i = 0; i < value.length; i++) {
      if (!(i in value)) continue;
      items.push(String(value[i] ?? '').trim());
    }
  } else if (typeof value === 'string') {
    items = value.split(/[\r\n,]+/).map((item) => item.trim());
  } else {
    return [];
  }

  const lowercase = options?.lowercase ?? false;
  const dedupe = options?.dedupe ?? true;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const item = lowercase ? raw.toLowerCase() : raw;
    if (item === '') continue;
    if (dedupe && seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/**
 * Read a string list from a config/input map.
 */
export function getStringList(
  obj: Record<string, unknown> | null | undefined,
  key: string,
  options?: { lowercase?: boolean; dedupe?: boolean },
): string[] {
  if (!obj) {
    return [];
  }
  return normalizeStringList(obj[key], options);
}

/**
 * Deep-merge default objects with incoming overrides without mutating inputs.
 */
export function mergeDefaults<T extends Record<string, unknown>>(
  defaults: T,
  incoming?: Record<string, unknown> | null,
): T & Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(defaults)) {
    if (isUnsafeKey(key)) {
      continue;
    }
    result[key] = cloneConfigValue(defaults[key]);
  }
  if (!incoming) {
    return result as T & Record<string, unknown>;
  }
  for (const key of Object.keys(incoming)) {
    if (isUnsafeKey(key)) {
      continue;
    }
    const inVal = incoming[key];
    if (inVal === undefined) {
      continue;
    }
    const baseVal = result[key];
    if (isPlainRecord(baseVal) && isPlainRecord(inVal)) {
      result[key] = mergeDefaults(baseVal, inVal);
    } else {
      result[key] = cloneConfigValue(inVal);
    }
  }
  return result as T & Record<string, unknown>;
}

export const configHelpers = {
  getString,
  getBool,
  getInt,
  getStringList,
  normalizeStringList,
  mergeDefaults,
} as const;

/**
 * Normalize common `TaskConfig` scopes (`runtime`, `account`, `proxy`, `sms`, `module`)
 * while preserving unknown plugin scopes and fields cleanly.
 */
export function normalizeCommonConfig(
  rawConfig: unknown,
  defaults?: Partial<TaskConfig>,
): TaskConfig {
  const raw = isPlainRecord(rawConfig) ? rawConfig : {};
  const merged = mergeDefaults(
    {
      runtime: {
        workflow: '',
        executionRange: EXECUTION_RANGE_FULL,
        ...(defaults?.runtime ?? {}),
      },
      module: {
        ...(defaults?.module ?? {}),
      },
      ...(defaults ?? {}),
    } as Record<string, unknown>,
    raw,
  );

  const runtimeRaw = isPlainRecord(merged.runtime) ? merged.runtime : {};
  const runtime: TaskRuntimeConfig = {
    ...runtimeRaw,
    workflow: getString(runtimeRaw, 'workflow'),
    executionRange: getString(runtimeRaw, 'executionRange', EXECUTION_RANGE_FULL).toLowerCase() || EXECUTION_RANGE_FULL,
  };
  if (runtimeRaw.browserKernel !== undefined) {
    runtime.browserKernel = getString(runtimeRaw, 'browserKernel').toLowerCase();
  }
  if (runtimeRaw.executionMode !== undefined) {
    runtime.executionMode = getString(runtimeRaw, 'executionMode').toLowerCase();
  }
  if (runtimeRaw.autoErrorAction !== undefined) {
    runtime.autoErrorAction = getString(runtimeRaw, 'autoErrorAction').toLowerCase();
  }
  if (runtimeRaw.releaseScreenshot !== undefined) {
    runtime.releaseScreenshot = getString(runtimeRaw, 'releaseScreenshot').toLowerCase();
  }
  const rawPreferredAgentSource =
    runtimeRaw.preferredAgentSource !== undefined
      ? getString(runtimeRaw, 'preferredAgentSource').toLowerCase()
      : '';
  const effectivePreferredAgentSource =
    rawPreferredAgentSource === 'default' ? '' : rawPreferredAgentSource;
  if (runtimeRaw.preferredAgentSource !== undefined) {
    runtime.preferredAgentSource = effectivePreferredAgentSource;
  }
  if (runtimeRaw.strictAgentSource !== undefined) {
    runtime.strictAgentSource =
      effectivePreferredAgentSource !== '' && getBool(runtimeRaw, 'strictAgentSource', false);
  }

  const moduleCfg = isPlainRecord(merged.module) ? merged.module : {};
  const result: TaskConfig = {
    ...merged,
    runtime,
    module: moduleCfg,
  };

  if (isPlainRecord(merged.account)) {
    const acc = merged.account;
    result.account = {
      ...acc,
      source: getString(acc, 'source').toLowerCase(),
      accountDomain: getString(acc, 'accountDomain').toLowerCase(),
      mailReceiverId: getString(acc, 'mailReceiverId'),
      accountSelectionMode: getString(acc, 'accountSelectionMode', 'auto').toLowerCase(),
      statusFilters: getStringList(acc, 'statusFilters', { lowercase: true }),
      groupFilters: getStringList(acc, 'groupFilters'),
      manualAccounts: getStringList(acc, 'manualAccounts', { dedupe: false }),
    };
  }

  if (isPlainRecord(merged.proxy)) {
    const prx = merged.proxy;
    const source = getString(prx, 'source', 'none').toLowerCase() || 'none';
    const interval = getInt(prx, 'rotationInterval', 1);
    const normalizedProxy: Record<string, unknown> = {
      ...prx,
      source,
      rotationInterval: interval < 1 ? 1 : interval,
    };
    if (prx.egressMode !== undefined) {
      normalizedProxy.egressMode = source === 'none' ? getString(prx, 'egressMode').toLowerCase() : '';
    }
    if (prx.bridgeMode !== undefined) {
      const mode = getString(prx, 'bridgeMode').toLowerCase();
      normalizedProxy.bridgeMode =
        source === 'manual' || source === 'pool' ? (mode || 'off') : '';
    }
    if (prx.networkFaultPolicy !== undefined) {
      normalizedProxy.networkFaultPolicy = getString(prx, 'networkFaultPolicy').toLowerCase();
    }
    if (prx.poolMode !== undefined) {
      normalizedProxy.poolMode = getString(prx, 'poolMode').toLowerCase();
    }
    if (prx.poolNodeId !== undefined) {
      normalizedProxy.poolNodeId = getString(prx, 'poolNodeId');
    }
    result.proxy = normalizedProxy as TaskProxyConfig;
  }

  if (isPlainRecord(merged.sms)) {
    const sms = merged.sms;
    result.sms = {
      ...sms,
      provider: getString(sms, 'provider'),
      country: getString(sms, 'country'),
      countryMode: getString(sms, 'countryMode', 'normal').toLowerCase() || 'normal',
      minPrice: getString(sms, 'minPrice'),
      maxPrice: getString(sms, 'maxPrice'),
      tier: getString(sms, 'tier'),
    };
  }

  return result;
}
