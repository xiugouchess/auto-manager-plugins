import type { NodeOutcome, NodeRequest, PluginDefinition } from '@am/sdk';
import { registerPlugin } from '@am/sdk';
import {
  HANDLER_RESIN_IPINFO_COMPLETE,
  HANDLER_RESIN_IPINFO_INIT,
  HANDLER_RESIN_IPINFO_RUN,
} from './contract.ts';
import {
  generalAutomationDefaultConfig,
  generalAutomationModuleDefinitions,
  generalAutomationNormalizeConfig,
  generalAutomationSettingConfigValues,
  generalAutomationTaskTypeDefinition,
} from './config.ts';
import { generalAutomationNodeDefinitions } from './nodes_def.ts';
import { allWorkflowRegistrations } from './workflows.ts';
import { executeCompleteNode } from './runtime.ts';
import { executeResinIPInfoCollection, executeResinIPInfoInitialize } from './resin_ipinfo.ts';

type NodeHandler = (req: NodeRequest) => NodeOutcome;

const HANDLERS: Record<string, NodeHandler> = {
  [HANDLER_RESIN_IPINFO_INIT]: executeResinIPInfoInitialize,
  [HANDLER_RESIN_IPINFO_RUN]: executeResinIPInfoCollection,
  [HANDLER_RESIN_IPINFO_COMPLETE]: executeCompleteNode,
};

export const generalAutomationPlugin: PluginDefinition = {
  describe() {
    return {
      taskTypes: [generalAutomationTaskTypeDefinition()],
      modules: generalAutomationModuleDefinitions(),
      workflows: allWorkflowRegistrations(),
      nodes: generalAutomationNodeDefinitions(),
    };
  },

  defaultConfig(req) {
    const r = (req ?? {}) as { module?: string; moduleId?: string };
    return { config: generalAutomationDefaultConfig(String(r.module ?? r.moduleId ?? '')) };
  },

  normalizeConfig(req) {
    const r = (req ?? {}) as { module?: string; moduleId?: string; config?: unknown };
    return {
      config: generalAutomationNormalizeConfig(
        String(r.module ?? r.moduleId ?? ''),
        r.config as Parameters<typeof generalAutomationNormalizeConfig>[1],
      ),
    };
  },

  settingConfigValues(req) {
    const r = (req ?? {}) as { config?: unknown; key?: string };
    return generalAutomationSettingConfigValues(
      (r.config ?? {}) as Parameters<typeof generalAutomationSettingConfigValues>[0],
      String(r.key ?? ''),
    );
  },

  executeNode(req) {
    const handlerName = req.handler ?? '';
    const handler = HANDLERS[handlerName];
    if (!handler) {
      return {
        status: 'failed',
        signal: 'failed',
        resultCode: 'failure',
        resultMessage: `未注册的 general_automation 节点处理器: ${handlerName}`,
      };
    }
    return handler(req);
  },
};

registerPlugin(generalAutomationPlugin);

export * from './contract.ts';
export * from './config.ts';
export * from './runtime.ts';
export * from './resin_ipinfo.ts';
export default generalAutomationPlugin;
