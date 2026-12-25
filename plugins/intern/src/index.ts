import {
  type DescribeResponse,
  type NodeOutcome,
  type NodeRequest,
  type PluginDefinition,
  registerPlugin,
} from '@am/sdk';
import {
  accountPluginFieldDefinitions,
  defaultConfig,
  modules,
  normalizeConfig,
  settingConfigValues,
  taskTypes,
  validateConfig,
} from './config.ts';
import { executeNodeHandler, nodeDefinitions } from './nodes/index.ts';
import { workflows } from './workflows.ts';

const internPlugin: PluginDefinition = {
  describe(): DescribeResponse {
    return {
      taskTypes: taskTypes(),
      modules: modules(),
      workflows: workflows(),
      nodes: nodeDefinitions(),
      accountFields: accountPluginFieldDefinitions(),
      metadata: { id: 'intern', name: 'Intern', version: '1.0.2' },
    };
  },

  defaultConfig() {
    return defaultConfig();
  },

  normalizeConfig(req) {
    return normalizeConfig((req as { config?: unknown })?.config);
  },

  validateConfig(req) {
    validateConfig((req as { config?: unknown })?.config);
  },

  settingConfigValues(req) {
    const r = (req ?? {}) as { config?: unknown; key?: string };
    return settingConfigValues(r.config, r.key ?? '');
  },

  executeNode(req: NodeRequest): NodeOutcome {
    return executeNodeHandler(req);
  },
};

registerPlugin(internPlugin);

export default internPlugin;
