import { getString } from '@am/compat';
import {
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  MODULE_SETTING_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_STATUS_FILTER_MODE,
  TASK_TYPE_GROK,
} from '../contract.ts';
import { type TaskDescriptor, taskLeaseId } from '../runtime.ts';

function grokAccountFilterMode(task: TaskDescriptor): string {
  const mod = task.config?.module ?? {};
  if (!(MODULE_SETTING_STATUS_FILTER_MODE in mod)) {
    throw new Error('Grok status filter mode is required');
  }
  const value = mod[MODULE_SETTING_STATUS_FILTER_MODE];
  if (typeof value !== 'string') {
    throw new Error('Grok status filter mode must be a string');
  }
  if (value !== 'include' && value !== 'exclude') {
    throw new Error(`unsupported Grok status filter mode: ${value}`);
  }
  return value;
}

function grokAccountPluginDataFilters(task: TaskDescriptor): Array<Record<string, unknown>> | undefined {
  const mod = task.config?.module ?? {};
  if (!(MODULE_SETTING_REGISTRATION_STATUS_FILTERS in mod)) {
    throw new Error('Grok registration status filters are required');
  }
  const raw = mod[MODULE_SETTING_REGISTRATION_STATUS_FILTERS];
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string')) {
    throw new Error('Grok registration status filters must be a string list');
  }
  if (raw.length === 0) {
    return undefined;
  }
  return [
    {
      pluginId: TASK_TYPE_GROK,
      key: ACCOUNT_FIELD_REGISTRATION_STATUS,
      operator: 'equal',
      values: [...(raw as string[])],
    },
  ];
}

export function grokAccountPoolRequestForTask(task: TaskDescriptor): Record<string, unknown> {
  const acc = (task.config?.account ?? {}) as Record<string, unknown>;
  const source = getString(acc, 'source').toLowerCase();
  const selectionMode = getString(acc, 'accountSelectionMode', 'auto').toLowerCase();
  const statusFilters = Array.isArray(acc.statusFilters)
    ? acc.statusFilters.map((v) => String(v ?? '').trim().toLowerCase()).filter(Boolean)
    : [];
  const groupFilters = Array.isArray(acc.groupFilters)
    ? acc.groupFilters.map((v) => String(v ?? '').trim()).filter(Boolean)
    : [];

  const req: Record<string, unknown> = {
    taskType: task.moduleId,
    taskId: task.id,
    leaseScope: taskLeaseId(task),
    pool: source,
    accountDomain: getString(acc, 'accountDomain').toLowerCase(),
    accountSelectionMode: selectionMode,
    accountStatusFilters: statusFilters,
    accountGroupFilters: groupFilters,
  };

  if (source === 'manual') {
    const manualAccounts = Array.isArray(acc.manualAccounts)
      ? acc.manualAccounts.map((v) => String(v ?? '').trim()).filter(Boolean)
      : [];
    const runIndex = typeof task.runIndex === 'number' && task.runIndex > 0 ? task.runIndex : 1;
    req.pool = 'manual';
    req.includeUnavailableAccounts = true;
    req.manualAccountEmail = manualAccounts[runIndex - 1] ?? manualAccounts[0] ?? '';
    return req;
  }

  if (selectionMode !== 'generate') {
    req.filterMode = grokAccountFilterMode(task);
    const pluginFilters = grokAccountPluginDataFilters(task);
    if (pluginFilters) {
      req.pluginDataFilters = pluginFilters;
    }
  }
  return req;
}
