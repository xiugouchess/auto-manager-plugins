import type { DescribeResponse, NodeOutcome, NodeRequest, PluginDefinition } from '@am/sdk';
import { registerPlugin } from '@am/sdk';
import type { TaskConfig, TaskSettingItem } from './config/types.ts';
import { accountPluginFieldDefinitions } from './config/account_fields.ts';
import {
  preflightBatchAccounts,
  shouldSkipBatchResumeOnIteration,
  shouldSkipFailureHTMLSnapshot,
} from './config/batch_preflight.ts';
import {
  defaultConfig,
  googleModuleDefinitions,
  googleWorkflowControlNodeCapacityUnits,
  googleWorkflowRequiresRecaptchaGPU,
  normalizeConfig,
  settingConfigValues,
  taskTypeDefinition,
  validateConfig,
} from './config/module.ts';
import { settingOptions } from './config/setting_options.ts';
import { MODULE_GOOGLE } from './contract.ts';
import { googleNodeDefinitions } from './nodes/definitions.ts';
import { googleNodeHandlers } from './nodes/handlers.ts';
import {
  dispatchWorkbenchAction,
  handleWorkbenchTaskFinished,
  handleWorkbenchTick,
} from './workbench/engine.ts';
import { googleWorkflowDefinitions } from './workflows/index.ts';

const NODE_HANDLERS = googleNodeHandlers();

function googleWorkbenchDescriptor() {
  return {
    title: '谷歌工作台',
    icon: 'google',
    pages: [
      {
        id: 'workbench',
        label: '账号工作台',
        entry: 'ui/index.html#workbench',
        hostSlot: {
          kind: 'accountPool' as const,
          pool: 'google',
          placement: 'below' as const,
        },
      },
      { id: 'intake', label: '上号管理', entry: 'ui/index.html#intake' },
      { id: 'families', label: '家庭管理', entry: 'ui/index.html#families' },
      { id: 'teams', label: 'Teams 管理', entry: 'ui/index.html#teams' },
      { id: 'logs', label: '操作日志', entry: 'ui/index.html#logs' },
    ],
  };
}

export const googlePlugin: PluginDefinition = {
  describe(): DescribeResponse {
    return {
      taskTypes: [taskTypeDefinition()],
      modules: googleModuleDefinitions(),
      workflows: googleWorkflowDefinitions(),
      nodes: googleNodeDefinitions(),
      accountFields: accountPluginFieldDefinitions(),
      workbench: googleWorkbenchDescriptor(),
      metadata: {
        pluginId: MODULE_GOOGLE,
        runtime: 'js',
      },
    };
  },

  defaultConfig() {
    return { config: defaultConfig() };
  },

  normalizeConfig(req) {
    const r = (req ?? {}) as { config?: unknown };
    return { config: normalizeConfig(r.config) };
  },

  validateConfig(req) {
    const r = (req ?? {}) as { config?: unknown };
    validateConfig(normalizeConfig(r.config));
    return {};
  },

  settingConfigValues(req) {
    const r = (req ?? {}) as { config?: TaskConfig; key?: string };
    return settingConfigValues((r.config ?? {}) as TaskConfig, String(r.key ?? ''));
  },

  runtimeRequirements(req) {
    const r = (req ?? {}) as { module?: string; moduleId?: string; config?: TaskConfig };
    const mods = googleModuleDefinitions();
    const targetModId = String(r.module ?? r.moduleId ?? MODULE_GOOGLE).trim() || MODULE_GOOGLE;
    const mod = mods.find((m) => m.id === targetModId);
    if (!mod || !Array.isArray(mod.workflows)) {
      return { requirements: {}, handled: false };
    }
    const normalized = normalizeConfig(r.config);
    const wfId = String(normalized.runtime?.workflow ?? '').trim() || mod.defaultWorkflow || '';
    for (const wf of mod.workflows) {
      if ((wf as { id?: string }).id === wfId) {
        const requirements = {
          ...((wf as { runtimeRequirements?: Record<string, unknown> }).runtimeRequirements ?? {}),
        };
        if (googleWorkflowRequiresRecaptchaGPU(wfId, normalized)) {
          requirements.recaptchaSolver = true;
        }
        const capacityUnits = googleWorkflowControlNodeCapacityUnits(wfId, normalized);
        if (capacityUnits > 1) {
          requirements.controlNodeCapacityUnits = capacityUnits;
        }
        return { requirements, handled: true };
      }
    }
    return { requirements: {}, handled: false };
  },

  settingOptions(req) {
    const r = (req ?? {}) as { config?: TaskConfig; item?: TaskSettingItem };
    return settingOptions((r.config ?? {}) as TaskConfig, (r.item ?? {}) as TaskSettingItem);
  },

  preflightBatchAccounts(req) {
    const r = (req ?? {}) as { config?: TaskConfig; rawLines?: string[] };
    return preflightBatchAccounts(
      (r.config ?? {}) as TaskConfig,
      Array.isArray(r.rawLines) ? r.rawLines : [],
    );
  },

  classifyBatchResume(req) {
    const r = (req ?? {}) as { iteration?: Record<string, unknown> };
    return { skip: shouldSkipBatchResumeOnIteration(r.iteration ?? {}) };
  },

  classifyFailureSnapshot(req) {
    const r = (req ?? {}) as { outcome?: { status?: string; resultMessage?: string } };
    return { skip: shouldSkipFailureHTMLSnapshot(r.outcome ?? {}) };
  },

  resetTaskState() {
    return {};
  },

  executeNode(req: NodeRequest): NodeOutcome {
    const handlerName = String(req.handler ?? '').trim();
    const handler = NODE_HANDLERS[handlerName];
    if (!handler) {
      return {
        status: 'failed',
        signal: 'failed',
        resultCode: 'failure',
        resultMessage: `未注册的 Google 节点处理器: ${handlerName}`,
      };
    }
    const rawTask =
      req.task && typeof req.task === 'object' ? (req.task as Record<string, unknown>) : {};
    return handler({
      ...req,
      task: {
        ...rawTask,
        runGeneration: req.runGeneration ?? rawTask.runGeneration,
        parentTaskId: req.parentTaskId ?? rawTask.parentTaskId,
        executionId: req.executionId ?? rawTask.executionId,
        runWorkerId: req.workerId ?? rawTask.runWorkerId,
        runIndex: req.runIndex ?? rawTask.runIndex,
        batchAccount: req.batchAccount ?? rawTask.batchAccount,
      },
    });
  },

  action(req) {
    return dispatchWorkbenchAction(req);
  },

  onTick() {
    return handleWorkbenchTick();
  },

  onTaskFinished(req) {
    handleWorkbenchTaskFinished(req);
    return {};
  },
};

registerPlugin(googlePlugin);

export * from './contract.ts';
export * from './country.ts';
export * from './us_states.ts';
export * from './runtime.ts';
export * from './config/module.ts';
export * from './config/account_fields.ts';
export * from './config/batch_preflight.ts';
export * from './config/gemini.ts';
export * from './config/manual_add_account.ts';
export * from './config/setting_options.ts';
export * from './workflows/index.ts';
export * from './nodes/definitions.ts';
export * from './nodes/handlers.ts';
export * from './workbench/types.ts';
export * from './workbench/engine.ts';
export default googlePlugin;
