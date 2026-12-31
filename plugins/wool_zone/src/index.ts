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

const woolZonePlugin: PluginDefinition = {
  describe(): DescribeResponse {
    return {
      taskTypes: taskTypes(),
      modules: modules(),
      workflows: workflows(),
      nodes: nodeDefinitions(),
      accountFields: accountPluginFieldDefinitions(),
      metadata: { id: 'wool_zone', name: '羊毛专区', version: '1.0.0' },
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

registerPlugin(woolZonePlugin);

export { woolZonePlugin };
export default woolZonePlugin;
