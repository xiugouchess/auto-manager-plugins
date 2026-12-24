import type {
  DescribeResponse,
  NodeOutcome,
  PluginDefinition,
} from '@am/sdk';
import { registerPlugin } from '@am/sdk';
import { type TaskSettingItem } from '@am/compat';
import {
  HANDLER_AGENTROUTER_CHECKIN,
  HANDLER_ANY_KEEPALIVE,
  HANDLER_ANY_KEEPALIVE_DONE,
  HANDLER_BORING_CLOUD_CHECK,
  HANDLER_BORING_CLOUD_COMPLETE,
  HANDLER_CASA_CHECKIN,
  HANDLER_CASA_COMPLETE,
  HANDLER_CHATFLOWS_CHECKIN,
  HANDLER_CHATFLOWS_COMPLETE,
  HANDLER_CHATFLOWS_INITIALIZE,
  HANDLER_CHECKIN,
  HANDLER_CIALLO_CHECKIN,
  HANDLER_COMPLETE,
  HANDLER_HOTARU_CHECKIN,
  HANDLER_INITIALIZE,
  HANDLER_KEYRUO_COMPLETE,
  HANDLER_KEYRUO_CREATE_API_KEYS,
  HANDLER_KEYRUO_INITIALIZE,
  HANDLER_KEYRUO_PERSIST,
  HANDLER_KEYRUO_PUSH_SUB2API,
  HANDLER_KEYRUO_REGISTER,
  HANDLER_NHH_CHECKIN,
  HANDLER_RUNANYTIME_CHECKIN,
  HANDLER_TELEAGENT_COMPLETE,
  HANDLER_TELEAGENT_INITIALIZE,
  HANDLER_TELEAGENT_KEEPALIVE,
  MODULE_PUBLIC_WELFARE_AUTOMATION,
} from './contract.ts';
import {
  accountPluginFieldDefinitions,
  defaultConfig,
  modules,
  normalizeConfig,
  runtimeRequirements,
  settingConfigValues,
  taskTypes,
  validateConfig,
} from './config.ts';
import { nodeDefinitions } from './definitions.ts';
import { settingOptions } from './setting_options.ts';
import { workflows } from './workflows.ts';
import { type ExecuteNodeRequest } from './runtime.ts';
import { boringCloudCheck, boringCloudCheckComplete } from './nodes/boring_cloud.ts';
import { casaCheckIn, casaCheckInComplete } from './nodes/casa_checkin.ts';
import {
  agentRouterCheckIn,
  anyRouterCheckIn,
  chatflowsCheckIn,
  chatflowsComplete,
  chatflowsInitialize,
  cialloCheckIn,
  hotaruCheckIn,
  nhhCheckIn,
  publicWelfareComplete,
  publicWelfareInitialize,
  runAnyTimeCheckIn,
} from './nodes/checkin_sites.ts';
import { anyKeepAlive, anyKeepAliveComplete } from './nodes/any_keepalive.ts';
import {
  teleAgentComplete,
  teleAgentInitialize,
  teleAgentKeepAlive,
} from './nodes/teleagent.ts';
import {
  keyruoComplete,
  keyruoCreateAPIKeys,
  keyruoInitialize,
  keyruoPersistRegistration,
  keyruoPushSub2API,
  keyruoRegisterAccount,
} from './nodes/keyruo.ts';

type NodeHandler = (req: ExecuteNodeRequest) => NodeOutcome;

const HANDLERS: Record<string, NodeHandler> = {
  [HANDLER_INITIALIZE]: publicWelfareInitialize,
  [HANDLER_CHECKIN]: anyRouterCheckIn,
  [HANDLER_HOTARU_CHECKIN]: hotaruCheckIn,
  [HANDLER_NHH_CHECKIN]: nhhCheckIn,
  [HANDLER_CIALLO_CHECKIN]: cialloCheckIn,
  [HANDLER_RUNANYTIME_CHECKIN]: runAnyTimeCheckIn,
  [HANDLER_AGENTROUTER_CHECKIN]: agentRouterCheckIn,
  [HANDLER_COMPLETE]: publicWelfareComplete,
  [HANDLER_ANY_KEEPALIVE]: anyKeepAlive,
  [HANDLER_ANY_KEEPALIVE_DONE]: anyKeepAliveComplete,
  [HANDLER_TELEAGENT_INITIALIZE]: teleAgentInitialize,
  [HANDLER_TELEAGENT_KEEPALIVE]: teleAgentKeepAlive,
  [HANDLER_TELEAGENT_COMPLETE]: teleAgentComplete,
  [HANDLER_CHATFLOWS_INITIALIZE]: chatflowsInitialize,
  [HANDLER_CHATFLOWS_CHECKIN]: chatflowsCheckIn,
  [HANDLER_CHATFLOWS_COMPLETE]: chatflowsComplete,
  [HANDLER_KEYRUO_INITIALIZE]: keyruoInitialize,
  [HANDLER_KEYRUO_REGISTER]: keyruoRegisterAccount,
  [HANDLER_KEYRUO_CREATE_API_KEYS]: keyruoCreateAPIKeys,
  [HANDLER_KEYRUO_PERSIST]: keyruoPersistRegistration,
  [HANDLER_KEYRUO_PUSH_SUB2API]: keyruoPushSub2API,
  [HANDLER_KEYRUO_COMPLETE]: keyruoComplete,
  [HANDLER_BORING_CLOUD_CHECK]: boringCloudCheck,
  [HANDLER_BORING_CLOUD_COMPLETE]: boringCloudCheckComplete,
  [HANDLER_CASA_CHECKIN]: casaCheckIn,
  [HANDLER_CASA_COMPLETE]: casaCheckInComplete,
};

function requestPayload(req: unknown): {
  module?: string;
  config?: unknown;
  key?: string;
  item?: TaskSettingItem;
} {
  if (req && typeof req === 'object') {
    return req as {
      module?: string;
      config?: unknown;
      key?: string;
      item?: TaskSettingItem;
    };
  }
  return {};
}

export const publicWelfarePlugin: PluginDefinition = {
  describe(): DescribeResponse {
    return {
      taskTypes: taskTypes(),
      modules: modules(),
      workflows: workflows(),
      nodes: nodeDefinitions(),
      accountFields: accountPluginFieldDefinitions(),
      metadata: {
        runtime: 'js',
        pluginId: MODULE_PUBLIC_WELFARE_AUTOMATION,
        id: MODULE_PUBLIC_WELFARE_AUTOMATION,
      },
    };
  },

  defaultConfig() {
    return { config: defaultConfig() };
  },

  normalizeConfig(req) {
    const { config } = requestPayload(req);
    return { config: normalizeConfig(config as Parameters<typeof normalizeConfig>[0]) };
  },

  validateConfig(req) {
    const { config } = requestPayload(req);
    validateConfig(config as Parameters<typeof validateConfig>[0]);
    return {};
  },

  settingConfigValues(req) {
    const { config, key } = requestPayload(req);
    return settingConfigValues(
      config as Parameters<typeof settingConfigValues>[0],
      String(key ?? ''),
    );
  },

  runtimeRequirements(req) {
    const { config } = requestPayload(req);
    return runtimeRequirements(config as Parameters<typeof runtimeRequirements>[0]);
  },

  settingOptions(req) {
    const { module, config, item } = requestPayload(req);
    const normalized = normalizeConfig(config as Parameters<typeof normalizeConfig>[0]);
    return settingOptions(
      String(module ?? MODULE_PUBLIC_WELFARE_AUTOMATION),
      normalized,
      item ?? ({} as TaskSettingItem),
    );
  },

  executeNode(req) {
    const nodeReq = req as ExecuteNodeRequest;
    const handlerName = String(nodeReq.handler ?? '').trim();
    const handler = HANDLERS[handlerName];
    if (!handler) {
      return {
        status: 'failed',
        signal: 'failed',
        resultCode: 'failure',
        resultMessage: `未注册的公益自动化节点处理器: ${handlerName}`,
      };
    }
    return handler(nodeReq);
  },
};

registerPlugin(publicWelfarePlugin);

export * from './contract.ts';
export * from './keepalive_profile.ts';
export * from './config.ts';
export * from './workflows.ts';
export * from './definitions.ts';
export * from './setting_options.ts';
export * from './runtime.ts';
export default publicWelfarePlugin;
