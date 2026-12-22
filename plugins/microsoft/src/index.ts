import type { NodeOutcome, NodeRequest, PluginDefinition } from '@am/sdk';
import { registerPlugin } from '@am/sdk';
import {
  HANDLER_OUTLOOK_ALIAS_COMPLETE,
  HANDLER_OUTLOOK_ALIAS_CREATE,
  HANDLER_OUTLOOK_ALIAS_INITIALIZE,
  HANDLER_OUTLOOK_ALIAS_OPEN_ADD_PAGE,
  HANDLER_OUTLOOK_ALIAS_SET_RECOVERY_EMAIL,
  HANDLER_OUTLOOK_ALIAS_SIGN_IN,
  HANDLER_OUTLOOK_REAUTHORIZE_CALLBACK,
  HANDLER_OUTLOOK_REAUTHORIZE_COMPLETE,
  HANDLER_OUTLOOK_REAUTHORIZE_CONSENT,
  HANDLER_OUTLOOK_REAUTHORIZE_EXCHANGE,
  HANDLER_OUTLOOK_REAUTHORIZE_FILL_EMAIL,
  HANDLER_OUTLOOK_REAUTHORIZE_FILL_PASSWORD,
  HANDLER_OUTLOOK_REAUTHORIZE_INITIALIZE,
  HANDLER_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN,
  HANDLER_OUTLOOK_REAUTHORIZE_OPEN_AUTHORIZE,
  HANDLER_OUTLOOK_REAUTHORIZE_VERIFY_IDENTITY,
  HANDLER_OUTLOOK_REFRESH_TOKEN,
  HANDLER_OUTLOOK_REFRESH_TOKEN_COMPLETE,
  HANDLER_OUTLOOK_TOKEN_CHECK,
  HANDLER_OUTLOOK_TOKEN_CHECK_COMPLETE,
} from './contract.ts';
import {
  microsoftAccountFields,
  microsoftDefaultConfig,
  microsoftModuleDefinitions,
  microsoftNormalizeConfig,
  microsoftRuntimeRequirements,
  microsoftSettingConfigValues,
  microsoftTaskTypeDefinition,
  microsoftValidateConfig,
} from './config.ts';
import { microsoftNodeDefinitions } from './nodes_def.ts';
import { microsoftWorkflowRegistrations } from './workflows.ts';
import {
  executeOutlookRefreshToken,
  executeOutlookRefreshTokenComplete,
} from './outlook_refresh_token.ts';
import { executeOutlookTokenCheck, executeOutlookTokenCheckComplete } from './outlook_token_check.ts';
import {
  executeOutlookAliasComplete,
  executeOutlookAliasCreate,
  executeOutlookAliasInitialize,
  executeOutlookAliasOpenAddPage,
  executeOutlookAliasSetRecoveryEmail,
  executeOutlookAliasSignIn,
} from './outlook_alias.ts';
import {
  executeOutlookReauthorizeCallback,
  executeOutlookReauthorizeComplete,
  executeOutlookReauthorizeConsent,
  executeOutlookReauthorizeExchange,
  executeOutlookReauthorizeFillEmail,
  executeOutlookReauthorizeFillPassword,
  executeOutlookReauthorizeInitialize,
  executeOutlookReauthorizeKeepSignedIn,
  executeOutlookReauthorizeOpenAuthorize,
  executeOutlookReauthorizeVerifyIdentity,
} from './outlook_reauthorize.ts';

type NodeHandler = (req: NodeRequest) => NodeOutcome;

const HANDLERS: Record<string, NodeHandler> = {
  [HANDLER_OUTLOOK_REFRESH_TOKEN]: executeOutlookRefreshToken,
  [HANDLER_OUTLOOK_REFRESH_TOKEN_COMPLETE]: executeOutlookRefreshTokenComplete,
  [HANDLER_OUTLOOK_ALIAS_INITIALIZE]: executeOutlookAliasInitialize,
  [HANDLER_OUTLOOK_ALIAS_OPEN_ADD_PAGE]: executeOutlookAliasOpenAddPage,
  [HANDLER_OUTLOOK_ALIAS_SIGN_IN]: executeOutlookAliasSignIn,
  [HANDLER_OUTLOOK_ALIAS_SET_RECOVERY_EMAIL]: executeOutlookAliasSetRecoveryEmail,
  [HANDLER_OUTLOOK_ALIAS_CREATE]: executeOutlookAliasCreate,
  [HANDLER_OUTLOOK_ALIAS_COMPLETE]: executeOutlookAliasComplete,
  [HANDLER_OUTLOOK_REAUTHORIZE_INITIALIZE]: executeOutlookReauthorizeInitialize,
  [HANDLER_OUTLOOK_REAUTHORIZE_OPEN_AUTHORIZE]: executeOutlookReauthorizeOpenAuthorize,
  [HANDLER_OUTLOOK_REAUTHORIZE_FILL_EMAIL]: executeOutlookReauthorizeFillEmail,
  [HANDLER_OUTLOOK_REAUTHORIZE_FILL_PASSWORD]: executeOutlookReauthorizeFillPassword,
  [HANDLER_OUTLOOK_REAUTHORIZE_VERIFY_IDENTITY]: executeOutlookReauthorizeVerifyIdentity,
  [HANDLER_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN]: executeOutlookReauthorizeKeepSignedIn,
  [HANDLER_OUTLOOK_REAUTHORIZE_CONSENT]: executeOutlookReauthorizeConsent,
  [HANDLER_OUTLOOK_REAUTHORIZE_CALLBACK]: executeOutlookReauthorizeCallback,
  [HANDLER_OUTLOOK_REAUTHORIZE_EXCHANGE]: executeOutlookReauthorizeExchange,
  [HANDLER_OUTLOOK_REAUTHORIZE_COMPLETE]: executeOutlookReauthorizeComplete,
  [HANDLER_OUTLOOK_TOKEN_CHECK]: executeOutlookTokenCheck,
  [HANDLER_OUTLOOK_TOKEN_CHECK_COMPLETE]: executeOutlookTokenCheckComplete,
};

export const microsoftPlugin: PluginDefinition = {
  describe() {
    return {
      taskTypes: [microsoftTaskTypeDefinition()],
      modules: microsoftModuleDefinitions(),
      workflows: microsoftWorkflowRegistrations(),
      nodes: microsoftNodeDefinitions(),
      accountFields: microsoftAccountFields(),
    };
  },

  defaultConfig() {
    return { config: microsoftDefaultConfig() };
  },

  normalizeConfig({ config }) {
    return { config: microsoftNormalizeConfig(config) };
  },

  validateConfig({ config }) {
    microsoftValidateConfig(config);
    return {};
  },

  settingConfigValues({ config, key }) {
    return microsoftSettingConfigValues(config, key);
  },

  runtimeRequirements({ config }) {
    return microsoftRuntimeRequirements(String(config?.runtime?.workflow ?? ''));
  },

  executeNode(req) {
    const handlerName = req.handler ?? '';
    const handler = HANDLERS[handlerName];
    if (!handler) {
      return {
        status: 'failed',
        signal: 'failed',
        resultCode: 'failure',
        resultMessage: `未注册的 Microsoft 节点处理器: ${handlerName}`,
      };
    }
    return handler(req);
  },
};

registerPlugin(microsoftPlugin);

export * from './contract.ts';
export * from './config.ts';
export * from './oauth.ts';
export * from './runtime.ts';
export * from './outlook_refresh_token.ts';
export * from './outlook_token_check.ts';
export * from './outlook_alias.ts';
export * from './outlook_reauthorize.ts';
export default microsoftPlugin;
