import type { DescribeResponse, NodeOutcome, PluginDefinition } from '@am/sdk';
import { registerPlugin } from '@am/sdk';
import { type TaskConfig } from '@am/compat';
import {
  HANDLER_ADD_TO_CART,
  HANDLER_AWAIT_SUBMISSION,
  HANDLER_COMPLETE,
  HANDLER_COMPLETE_PROFILE,
  HANDLER_CONFIRM_REVIEW,
  HANDLER_FETCH_IDENTITY,
  HANDLER_INITIALIZE,
  HANDLER_OPEN_FORWARDING_SETTINGS,
  HANDLER_PERSIST_APPLY,
  HANDLER_PERSIST_ENROLLED,
  HANDLER_PERSIST_FORWARDED,
  HANDLER_PROCESS_WELCOME_MAIL,
  HANDLER_REGISTER_CLASSES,
  HANDLER_RESOLVE_ENTRY,
  HANDLER_RESOLVE_OUTLOOK_ENTRY,
  HANDLER_RESOLVE_PORTAL_ENTRY,
  HANDLER_SEARCH_CLASSES,
  HANDLER_SELECT_COURSE_COMPLETE,
  HANDLER_SELECT_COURSE_INITIALIZE,
  HANDLER_SET_FORWARDING_COMPLETE,
  HANDLER_SET_FORWARDING_INITIALIZE,
  HANDLER_SETUP_AUTHENTICATOR,
  HANDLER_SIGN_IN,
  HANDLER_SUBMIT_APPLICATION,
  HANDLER_SUBMIT_EMPLOYER,
  HANDLER_SUBMIT_FORWARDING,
  HANDLER_SUBMIT_INTEREST,
  HANDLER_SUBMIT_LOCATION,
  HANDLER_SUBMIT_PERMANENT_ADDRESS,
  HANDLER_SUBMIT_PERSONAL_PROFILE,
  HANDLER_SUBMIT_STUDY_PLAN,
  HANDLER_SUBMIT_TUITION,
  HANDLER_UPDATE_STATUS_COMPLETE,
  HANDLER_UPDATE_STATUS_INITIALIZE,
  HANDLER_VERIFY_EMAIL_CODE,
  MODULE_UMGC,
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
import { workflows } from './workflows.ts';
import { type ExecuteNodeRequest, umgcNodeHandler } from './runtime.ts';
import {
  awaitSubmission,
  complete,
  confirmReview,
  fetchIdentity,
  initialize,
  persistApply,
  resolveEntry,
  submitApplication,
  submitEmployer,
  submitInterest,
  submitLocation,
  submitPermanentAddress,
  submitPersonalProfile,
  submitStudyPlan,
  submitTuition,
  verifyEmailCode,
} from './nodes/apply.ts';
import {
  processWelcomeMailQueue,
  updateStatusComplete,
  updateStatusInitialize,
} from './nodes/update_status.ts';
import {
  addToCart,
  completeProfile,
  persistEnrolled,
  registerClasses,
  resolvePortalEntry,
  searchClasses,
  selectCourseInitialize,
  setupAuthenticator,
  signIn,
} from './nodes/portal.ts';
import {
  openForwardingSettings,
  persistForwarded,
  resolveOutlookEntry,
  setForwardingInitialize,
  submitForwarding,
} from './nodes/forwarding.ts';

type NodeHandler = (req: ExecuteNodeRequest) => NodeOutcome;

const HANDLERS: Record<string, NodeHandler> = {
  [HANDLER_INITIALIZE]: umgcNodeHandler(initialize),
  [HANDLER_FETCH_IDENTITY]: umgcNodeHandler(fetchIdentity),
  [HANDLER_RESOLVE_ENTRY]: umgcNodeHandler(resolveEntry),
  [HANDLER_SUBMIT_INTEREST]: umgcNodeHandler(submitInterest),
  [HANDLER_VERIFY_EMAIL_CODE]: umgcNodeHandler(verifyEmailCode),
  [HANDLER_SUBMIT_LOCATION]: umgcNodeHandler(submitLocation),
  [HANDLER_SUBMIT_PERSONAL_PROFILE]: umgcNodeHandler(submitPersonalProfile),
  [HANDLER_SUBMIT_PERMANENT_ADDRESS]: umgcNodeHandler(submitPermanentAddress),
  [HANDLER_SUBMIT_EMPLOYER]: umgcNodeHandler(submitEmployer),
  [HANDLER_SUBMIT_STUDY_PLAN]: umgcNodeHandler(submitStudyPlan),
  [HANDLER_SUBMIT_TUITION]: umgcNodeHandler(submitTuition),
  [HANDLER_CONFIRM_REVIEW]: umgcNodeHandler(confirmReview),
  [HANDLER_SUBMIT_APPLICATION]: umgcNodeHandler(submitApplication),
  [HANDLER_AWAIT_SUBMISSION]: umgcNodeHandler(awaitSubmission),
  [HANDLER_PERSIST_APPLY]: umgcNodeHandler(persistApply),
  [HANDLER_COMPLETE]: complete,

  [HANDLER_UPDATE_STATUS_INITIALIZE]: updateStatusInitialize,
  [HANDLER_PROCESS_WELCOME_MAIL]: processWelcomeMailQueue,
  [HANDLER_UPDATE_STATUS_COMPLETE]: updateStatusComplete,

  [HANDLER_SELECT_COURSE_INITIALIZE]: umgcNodeHandler(selectCourseInitialize),
  [HANDLER_RESOLVE_PORTAL_ENTRY]: umgcNodeHandler(resolvePortalEntry),
  [HANDLER_SIGN_IN]: umgcNodeHandler(signIn),
  [HANDLER_SETUP_AUTHENTICATOR]: umgcNodeHandler(setupAuthenticator),
  [HANDLER_COMPLETE_PROFILE]: umgcNodeHandler(completeProfile),
  [HANDLER_SEARCH_CLASSES]: umgcNodeHandler(searchClasses),
  [HANDLER_ADD_TO_CART]: umgcNodeHandler(addToCart),
  [HANDLER_REGISTER_CLASSES]: umgcNodeHandler(registerClasses),
  [HANDLER_PERSIST_ENROLLED]: umgcNodeHandler(persistEnrolled),
  [HANDLER_SELECT_COURSE_COMPLETE]: complete,

  [HANDLER_SET_FORWARDING_INITIALIZE]: umgcNodeHandler(setForwardingInitialize),
  [HANDLER_RESOLVE_OUTLOOK_ENTRY]: umgcNodeHandler(resolveOutlookEntry),
  [HANDLER_OPEN_FORWARDING_SETTINGS]: umgcNodeHandler(openForwardingSettings),
  [HANDLER_SUBMIT_FORWARDING]: umgcNodeHandler(submitForwarding),
  [HANDLER_PERSIST_FORWARDED]: umgcNodeHandler(persistForwarded),
  [HANDLER_SET_FORWARDING_COMPLETE]: complete,
};

function requestPayload(req: unknown): {
  module?: string;
  config?: TaskConfig;
  key?: string;
} {
  if (req && typeof req === 'object') {
    return req as {
      module?: string;
      config?: TaskConfig;
      key?: string;
    };
  }
  return {};
}

export const umgcPlugin: PluginDefinition = {
  describe(): DescribeResponse {
    return {
      taskTypes: taskTypes(),
      modules: modules(),
      workflows: workflows(),
      nodes: nodeDefinitions(),
      accountFields: accountPluginFieldDefinitions(),
      metadata: {
        runtime: 'js',
        pluginId: MODULE_UMGC,
        id: MODULE_UMGC,
      },
    };
  },

  defaultConfig() {
    return { config: defaultConfig() };
  },

  normalizeConfig(req) {
    const { config } = requestPayload(req);
    return { config: normalizeConfig(config as TaskConfig) };
  },

  validateConfig(req) {
    const { config } = requestPayload(req);
    validateConfig(config as TaskConfig);
    return {};
  },

  settingConfigValues(req) {
    const { config, key } = requestPayload(req);
    return settingConfigValues(config as TaskConfig, String(key ?? ''));
  },

  runtimeRequirements(req) {
    const { config } = requestPayload(req);
    return runtimeRequirements(config as TaskConfig);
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
        resultMessage: `未注册的 UMGC 节点处理器: ${handlerName}`,
      };
    }
    return handler(nodeReq);
  },
};

registerPlugin(umgcPlugin);

export * from './contract.ts';
export * from './config.ts';
export * from './client.ts';
export * from './workflows.ts';
export * from './definitions.ts';
export * from './runtime.ts';
export default umgcPlugin;
