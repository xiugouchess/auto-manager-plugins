import type { NodeOutcome, NodeRequest, PluginDefinition } from '@am/sdk';
import { registerPlugin } from '@am/sdk';
import {
  HANDLER_COMPLETE,
  HANDLER_CREATE_RESIN_LOCAL_SUBSCRIPTION,
  HANDLER_FETCH_PROXYSCRAPE_NODES,
  HANDLER_INITIALIZE,
  HANDLER_NEX_COMPLETE,
  HANDLER_NEX_CONFIRM_REGISTER,
  HANDLER_NEX_EXTRACT_PROXIES,
  HANDLER_NEX_INITIALIZE,
  HANDLER_NEX_MARK_RISK,
  HANDLER_NEX_PREPARE_SESSION,
  HANDLER_NEX_PUBLISH_RESULT,
  HANDLER_NEX_READ_CAPTCHA,
  HANDLER_NEX_RELEASE_CAPTCHA,
  HANDLER_NEX_SAVE_REGISTER,
  HANDLER_NEX_SOLVE_CAPTCHA,
  HANDLER_NEX_SUBMIT_REGISTER,
  HANDLER_NEX_SYNC_ENTITLEMENT,
  HANDLER_PERSIST_REGISTRATION,
  HANDLER_REGISTER_PROXYSCRAPE,
  HANDLER_VERIFY_PROXYSCRAPE_EMAIL,
} from './contract.ts';
import {
  nodeFetchAccountFields,
  nodeFetchDefaultConfig,
  nodeFetchModuleDefinitions,
  nodeFetchNormalizeConfig,
  nodeFetchRuntimeRequirements,
  nodeFetchSettingConfigValues,
  nodeFetchTaskTypeDefinition,
  nodeFetchValidateConfig,
} from './config.ts';
import { nodeFetchNodeDefinitions } from './nodes_def.ts';
import { nodeFetchWorkflowRegistrations } from './workflows.ts';
import {
  executeCreateResinLocalSubscription,
  executePersistRegistration,
  executeProxyScrapeComplete,
  executeProxyScrapeFetchNodes,
  executeProxyScrapeInitialize,
  executeProxyScrapeRegister,
  executeProxyScrapeVerifyEmail,
} from './proxyscrape.ts';
import {
  executeNexComplete,
  executeNexConfirmRegister,
  executeNexExtractProxies,
  executeNexInitialize,
  executeNexMarkRisk,
  executeNexPrepareSession,
  executeNexPublishResult,
  executeNexReadCaptcha,
  executeNexReleaseCaptcha,
  executeNexSaveRegister,
  executeNexSolveCaptcha,
  executeNexSubmitRegister,
  executeNexSyncEntitlement,
} from './nexbrowser.ts';

type NodeHandler = (req: NodeRequest) => NodeOutcome;

const HANDLERS: Record<string, NodeHandler> = {
  [HANDLER_INITIALIZE]: executeProxyScrapeInitialize,
  [HANDLER_REGISTER_PROXYSCRAPE]: executeProxyScrapeRegister,
  [HANDLER_VERIFY_PROXYSCRAPE_EMAIL]: executeProxyScrapeVerifyEmail,
  [HANDLER_FETCH_PROXYSCRAPE_NODES]: executeProxyScrapeFetchNodes,
  [HANDLER_CREATE_RESIN_LOCAL_SUBSCRIPTION]: executeCreateResinLocalSubscription,
  [HANDLER_PERSIST_REGISTRATION]: executePersistRegistration,
  [HANDLER_COMPLETE]: executeProxyScrapeComplete,

  [HANDLER_NEX_INITIALIZE]: executeNexInitialize,
  [HANDLER_NEX_SUBMIT_REGISTER]: executeNexSubmitRegister,
  [HANDLER_NEX_READ_CAPTCHA]: executeNexReadCaptcha,
  [HANDLER_NEX_SOLVE_CAPTCHA]: executeNexSolveCaptcha,
  [HANDLER_NEX_CONFIRM_REGISTER]: executeNexConfirmRegister,
  [HANDLER_NEX_SAVE_REGISTER]: executeNexSaveRegister,
  [HANDLER_NEX_RELEASE_CAPTCHA]: executeNexReleaseCaptcha,
  [HANDLER_NEX_PREPARE_SESSION]: executeNexPrepareSession,
  [HANDLER_NEX_SYNC_ENTITLEMENT]: executeNexSyncEntitlement,
  [HANDLER_NEX_EXTRACT_PROXIES]: executeNexExtractProxies,
  [HANDLER_NEX_PUBLISH_RESULT]: executeNexPublishResult,
  [HANDLER_NEX_MARK_RISK]: executeNexMarkRisk,
  [HANDLER_NEX_COMPLETE]: executeNexComplete,
};

export const nodeFetchPlugin: PluginDefinition = {
  describe() {
    return {
      taskTypes: [nodeFetchTaskTypeDefinition()],
      modules: nodeFetchModuleDefinitions(),
      workflows: nodeFetchWorkflowRegistrations(),
      nodes: nodeFetchNodeDefinitions(),
      accountFields: nodeFetchAccountFields(),
    };
  },

  defaultConfig() {
    return { config: nodeFetchDefaultConfig() };
  },

  normalizeConfig({ config }) {
    return { config: nodeFetchNormalizeConfig(config) };
  },

  validateConfig({ config }) {
    nodeFetchValidateConfig(config);
    return {};
  },

  settingConfigValues({ config, key }) {
    return nodeFetchSettingConfigValues(config, key);
  },

  runtimeRequirements({ config }) {
    return nodeFetchRuntimeRequirements(config);
  },

  executeNode(req) {
    const handlerName = req.handler ?? '';
    const handler = HANDLERS[handlerName];
    if (!handler) {
      return {
        status: 'failed',
        signal: 'failed',
        resultCode: 'failure',
        resultMessage: `未注册的 node_fetch 节点处理器: ${handlerName}`,
      };
    }
    return handler(req);
  },
};

registerPlugin(nodeFetchPlugin);

export * from './contract.ts';
export * from './config.ts';
export * from './runtime.ts';
export * from './resin.ts';
export * from './proxyscrape.ts';
export * from './nexbrowser.ts';
export default nodeFetchPlugin;
