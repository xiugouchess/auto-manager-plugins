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
  mergeAccountField,
  modules,
  normalizeConfig,
  runtimeRequirementsForConfig,
  settingConfigValues,
  taskTypes,
  validateConfig,
} from './config.ts';
import { executeNodeHandler, nodeDefinitions, resetOpenAITaskState } from './nodes/index.ts';
import { workflows } from './workflows.ts';

const openaiPlugin: PluginDefinition = {
  describe(): DescribeResponse {
    return {
      taskTypes: taskTypes(),
      modules: modules(),
      workflows: workflows(),
      nodes: nodeDefinitions(),
      accountFields: accountPluginFieldDefinitions(),
      metadata: {
        id: 'openai',
        name: 'OpenAI',
        version: '1.0.0',
      },
    };
  },

  defaultConfig() {
    return defaultConfig();
  },

  normalizeConfig(req) {
    const raw = (req && typeof req === 'object' && 'config' in req ? (req as { config?: unknown }).config : req) as unknown;
    return normalizeConfig(raw);
  },

  validateConfig(req) {
    const raw = (req && typeof req === 'object' && 'config' in req ? (req as { config?: unknown }).config : req) as unknown;
    validateConfig(raw);
  },

  settingConfigValues(req) {
    const r = (req ?? {}) as { config?: unknown; key?: string };
    const res = settingConfigValues(r.config, r.key ?? '');
    return { values: res.values, handled: res.ok };
  },

  runtimeRequirements(req) {
    const raw = (req && typeof req === 'object' && 'config' in req ? (req as { config?: unknown }).config : req) as unknown;
    const reqs = runtimeRequirementsForConfig(raw);
    return reqs ? { requirements: reqs, handled: true } : { requirements: {}, handled: false };
  },

  mergeAccountField(req) {
    const r = (req ?? {}) as {
      pluginId?: string;
      key?: string;
      current?: string;
      incoming?: string;
    };
    return mergeAccountField(r);
  },

  resetTaskState(req) {
    return resetOpenAITaskState(req);
  },

  executeNode(req: NodeRequest): NodeOutcome {
    return executeNodeHandler(req);
  },
};

registerPlugin(openaiPlugin);

export default openaiPlugin;
