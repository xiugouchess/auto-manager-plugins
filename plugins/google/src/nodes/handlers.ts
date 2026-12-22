import type { NodeOutcome, NodeRequest } from '@am/sdk';
type NodeHandler = (req: NodeRequest) => NodeOutcome;
import {
  HANDLER_ANTIGRAVITY_AUTHORIZE,
  HANDLER_AUTO_PROVISION,
  HANDLER_CHANGE_COUNTRY,
  HANDLER_CHANGE_LANGUAGE,
  HANDLER_CHANGE_PASSWORD,
  HANDLER_CHANGE_TWO_FACTOR,
  HANDLER_CHECK_ANTIGRAVITY,
  HANDLER_CHECK_FAMILY,
  HANDLER_CHECK_GCP,
  HANDLER_CHECK_REGION,
  HANDLER_CLEAR_SECURITY_ALERTS,
  HANDLER_COLAB_AUTHORIZE,
  HANDLER_COMPLETE,
  HANDLER_ENSURE_TWO_FACTOR_ENABLED,
  HANDLER_FAMILY_MANAGER_DELETE,
  HANDLER_FAMILY_MANAGER_REMOVE,
  HANDLER_FAMILY_MANAGER_SETUP,
  HANDLER_FAMILY_MEMBER_ACCEPT,
  HANDLER_FAMILY_MEMBERS_JOIN,
  HANDLER_FILL_IDENTIFIER,
  HANDLER_FILL_PASSWORD,
  HANDLER_GEMINI_ACTIVATE,
  HANDLER_GEMINI_COMPLETE,
  HANDLER_GEMINI_INITIALIZE,
  HANDLER_GEMINI_INSTALL_APP,
  HANDLER_GEMINI_SETUP_DEVICE,
  HANDLER_GEMINI_SIGN_IN,
  HANDLER_HANDLE_TWO_FACTOR,
  HANDLER_INITIALIZE,
  HANDLER_KEEP_ALIVE,
  HANDLER_LOGIN_SUCCESS,
  HANDLER_MUMU_COMPLETE,
  HANDLER_MUMU_FILL_IDENTIFIER,
  HANDLER_MUMU_FILL_PASSWORD,
  HANDLER_MUMU_HANDLE_TWO_FACTOR,
  HANDLER_MUMU_INITIALIZE,
  HANDLER_MUMU_LOGIN_SUCCESS,
  HANDLER_MUMU_OPEN_LOGIN_PAGE,
  HANDLER_OAUTH_CALLBACK,
  HANDLER_OAUTH_CHOOSE_ACCOUNT,
  HANDLER_OAUTH_CONSENT,
  HANDLER_OAUTH_EXCHANGE,
  HANDLER_OAUTH_OPEN_AUTHORIZATION,
  HANDLER_OAUTH_SAVE,
  HANDLER_OAUTH_WARNING,
  HANDLER_OPEN_LOGIN_PAGE,
  HANDLER_PROTOCOL_ANTIGRAVITY_APPEAL,
  HANDLER_PROTOCOL_ANTIGRAVITY_AUTHORIZE,
  HANDLER_PROTOCOL_CHANGE_COUNTRY,
  HANDLER_PROTOCOL_CHANGE_LANGUAGE,
  HANDLER_PROTOCOL_CHANGE_PASSWORD,
  HANDLER_PROTOCOL_CHANGE_TWO_FACTOR,
  HANDLER_PROTOCOL_CHECK_ANTIGRAVITY,
  HANDLER_PROTOCOL_CHECK_FAMILY,
  HANDLER_PROTOCOL_CHECK_GCP,
  HANDLER_PROTOCOL_CHECK_REGION,
  HANDLER_PROTOCOL_CLEAR_SECURITY_ALERTS,
  HANDLER_PROTOCOL_COLAB_AUTHORIZE,
  HANDLER_PROTOCOL_COMPLETE,
  HANDLER_PROTOCOL_ENSURE_TWO_FACTOR_ENABLED,
  HANDLER_PROTOCOL_FAMILY_MANAGER_DELETE,
  HANDLER_PROTOCOL_FAMILY_MANAGER_REMOVE,
  HANDLER_PROTOCOL_FAMILY_MANAGER_SETUP,
  HANDLER_PROTOCOL_FAMILY_MEMBER_ACCEPT,
  HANDLER_PROTOCOL_FAMILY_MEMBERS_JOIN,
  HANDLER_PROTOCOL_FILL_IDENTIFIER,
  HANDLER_PROTOCOL_FILL_PASSWORD,
  HANDLER_PROTOCOL_HANDLE_TWO_FACTOR,
  HANDLER_PROTOCOL_INITIALIZE,
  HANDLER_PROTOCOL_KEEP_ALIVE,
  HANDLER_PROTOCOL_LOGIN_SUCCESS,
  HANDLER_PROTOCOL_OAUTH_CALLBACK,
  HANDLER_PROTOCOL_OAUTH_CHOOSE_ACCOUNT,
  HANDLER_PROTOCOL_OAUTH_CONSENT,
  HANDLER_PROTOCOL_OAUTH_OPEN_AUTHORIZATION,
  HANDLER_PROTOCOL_OAUTH_WARNING,
  HANDLER_PROTOCOL_OPEN_LOGIN_PAGE,
  HANDLER_PROTOCOL_REVOKE_ANTIGRAVITY,
  HANDLER_PROTOCOL_SIGNOUT_MOBILE_DEVICES,
  HANDLER_REVOKE_ANTIGRAVITY,
  HANDLER_SIGNOUT_MOBILE_DEVICES,
  HANDLER_WORK_ACCOUNT_CHOOSE_DOMAIN,
  HANDLER_WORK_ACCOUNT_COMPLETE,
  HANDLER_WORK_ACCOUNT_CREATE_ADMIN,
  HANDLER_WORK_ACCOUNT_INITIALIZE,
  HANDLER_WORK_ACCOUNT_SIGNUP_INFO,
} from '../contract.ts';
import { executeAntigravityAuthorize } from './antigravity_login.ts';
import { executeAutoProvision } from './auto_provision.ts';
import { executeChangeCountry, executeProtocolChangeCountry } from './change_country.ts';
import { executeChangeLanguage, executeProtocolChangeLanguage } from './change_language.ts';
import { executeChangePassword } from './change_password.ts';
import { executeChangeTwoFactor, executeEnsureTwoFactorEnabled } from './change_two_factor.ts';
import { executeCheckFamily, executeProtocolCheckFamily } from './check_family.ts';
import { executeCheckGCP } from './check_gcp.ts';
import { executeCheckRegion } from './check_region.ts';
import { executeClearSecurityAlerts, executeProtocolClearSecurityAlerts } from './clear_security_alerts.ts';
import { executeColabAuthorize } from './colab_authorize.ts';
import { executeComplete } from './complete.ts';
import {
  executeFamilyManagerDelete,
  executeProtocolFamilyManagerDelete,
} from './family_delete.ts';
import { executeFamilyManagerRemove } from './family_remove.ts';
import {
  executeFamilyManagerSetup,
  executeFamilyMemberAccept,
  executeFamilyMembersJoin,
} from './family_setup.ts';
import { executeFillIdentifier } from './fill_identifier.ts';
import { executeFillPassword } from './fill_password.ts';
import {
  executeGeminiActivate,
  executeGeminiComplete,
  executeGeminiInitialize,
  executeGeminiInstallApp,
  executeGeminiSetupDevice,
  executeGeminiSignIn,
} from './gemini.ts';
import { executeExternalGoogleAuthNode, isExternalGoogleAuthRequest } from './googleauth_compat.ts';
import { executeHandleTwoFactor } from './handle_two_factor.ts';
import { executeInitialize } from './initialize.ts';
import { executeKeepAlive, executeProtocolKeepAlive } from './keep_alive.ts';
import { executeLoginSuccess } from './login_success.ts';
import { executeOAuthExchange, executeOAuthSave } from './manual_add_account.ts';
import {
  executeMumuComplete,
  executeMumuFillIdentifier,
  executeMumuFillPassword,
  executeMumuHandleTwoFactor,
  executeMumuInitialize,
  executeMumuLoginSuccess,
  executeMumuOpenLoginPage,
} from './mumu_login.ts';
import {
  executeOAuthCallback,
  executeOAuthChooseAccount,
  executeOAuthConsent,
  executeOAuthOpenAuthorization,
  executeOAuthWarning,
} from './oauth_maintenance.ts';
import { executeOpenLoginPage } from './open_login_page.ts';
import {
  executeProtocolAntigravityAuthorize,
  executeProtocolChangePassword,
  executeProtocolChangeTwoFactor,
  executeProtocolCheckGCP,
  executeProtocolCheckRegion,
  executeProtocolColabAuthorize,
  executeProtocolEnsureTwoFactorEnabled,
  executeProtocolOAuthCallback,
  executeProtocolOAuthChooseAccount,
  executeProtocolOAuthConsent,
  executeProtocolOAuthOpenAuthorization,
  executeProtocolOAuthWarning,
  executeProtocolRevokeAntigravity,
  executeProtocolSignoutMobileDevices,
} from './protocol_account_maintenance.ts';
import {
  executeCheckAntigravity,
  executeProtocolAntigravityAppeal,
  executeProtocolCheckAntigravity,
} from './protocol_antigravity_appeal.ts';
import {
  executeProtocolFamilyManagerRemove,
  executeProtocolFamilyManagerSetup,
} from './protocol_family_manager.ts';
import {
  executeProtocolFamilyMemberAccept,
  executeProtocolFamilyMembersJoin,
} from './protocol_family_member.ts';
import {
  executeProtocolComplete,
  executeProtocolFillIdentifier,
  executeProtocolFillPassword,
  executeProtocolHandleTwoFactor,
  executeProtocolInitialize,
  executeProtocolLoginSuccess,
  executeProtocolOpenLoginPage,
} from './protocol_login.ts';
import { executeRevokeAntigravity } from './revoke_antigravity.ts';
import { executeSignoutMobileDevices } from './signout_mobile_devices.ts';
import {
  executeWorkAccountChooseDomain,
  executeWorkAccountComplete,
  executeWorkAccountCreateAdmin,
  executeWorkAccountInitialize,
  executeWorkAccountSignupInfo,
} from './work_account.ts';

function wrapExternalAware(fn: (req: NodeRequest) => NodeOutcome): NodeHandler {
  return (req: NodeRequest): NodeOutcome => {
    if (isExternalGoogleAuthRequest(req)) {
      return executeExternalGoogleAuthNode(req);
    }
    return fn(req);
  };
}

export function googleNodeHandlers(): Record<string, NodeHandler> {
  return {
    [HANDLER_INITIALIZE]: wrapExternalAware(executeInitialize),
    [HANDLER_OPEN_LOGIN_PAGE]: wrapExternalAware(executeOpenLoginPage),
    [HANDLER_FILL_IDENTIFIER]: wrapExternalAware(executeFillIdentifier),
    [HANDLER_FILL_PASSWORD]: wrapExternalAware(executeFillPassword),
    [HANDLER_HANDLE_TWO_FACTOR]: wrapExternalAware(executeHandleTwoFactor),
    [HANDLER_LOGIN_SUCCESS]: wrapExternalAware(executeLoginSuccess),
    [HANDLER_CHECK_REGION]: executeCheckRegion,
    [HANDLER_CHANGE_LANGUAGE]: executeChangeLanguage,
    [HANDLER_CHANGE_COUNTRY]: executeChangeCountry,
    [HANDLER_CHECK_FAMILY]: executeCheckFamily,
    [HANDLER_CHECK_ANTIGRAVITY]: executeCheckAntigravity,
    [HANDLER_CHECK_GCP]: executeCheckGCP,
    [HANDLER_CLEAR_SECURITY_ALERTS]: executeClearSecurityAlerts,
    [HANDLER_REVOKE_ANTIGRAVITY]: executeRevokeAntigravity,
    [HANDLER_SIGNOUT_MOBILE_DEVICES]: executeSignoutMobileDevices,
    [HANDLER_CHANGE_PASSWORD]: executeChangePassword,
    [HANDLER_CHANGE_TWO_FACTOR]: executeChangeTwoFactor,
    [HANDLER_ENSURE_TWO_FACTOR_ENABLED]: executeEnsureTwoFactorEnabled,
    [HANDLER_OAUTH_OPEN_AUTHORIZATION]: executeOAuthOpenAuthorization,
    [HANDLER_OAUTH_CHOOSE_ACCOUNT]: executeOAuthChooseAccount,
    [HANDLER_OAUTH_WARNING]: executeOAuthWarning,
    [HANDLER_OAUTH_CONSENT]: executeOAuthConsent,
    [HANDLER_OAUTH_CALLBACK]: executeOAuthCallback,
    [HANDLER_OAUTH_EXCHANGE]: executeOAuthExchange,
    [HANDLER_OAUTH_SAVE]: executeOAuthSave,
    [HANDLER_ANTIGRAVITY_AUTHORIZE]: executeAntigravityAuthorize,
    [HANDLER_COLAB_AUTHORIZE]: executeColabAuthorize,
    [HANDLER_AUTO_PROVISION]: executeAutoProvision,
    [HANDLER_KEEP_ALIVE]: executeKeepAlive,
    [HANDLER_COMPLETE]: executeComplete,
    [HANDLER_FAMILY_MANAGER_SETUP]: executeFamilyManagerSetup,
    [HANDLER_FAMILY_MEMBERS_JOIN]: executeFamilyMembersJoin,
    [HANDLER_FAMILY_MEMBER_ACCEPT]: executeFamilyMemberAccept,
    [HANDLER_FAMILY_MANAGER_REMOVE]: executeFamilyManagerRemove,
    [HANDLER_FAMILY_MANAGER_DELETE]: executeFamilyManagerDelete,
    [HANDLER_GEMINI_INITIALIZE]: executeGeminiInitialize,
    [HANDLER_GEMINI_SETUP_DEVICE]: () => executeGeminiSetupDevice(),
    [HANDLER_GEMINI_SIGN_IN]: executeGeminiSignIn,
    [HANDLER_GEMINI_INSTALL_APP]: executeGeminiInstallApp,
    [HANDLER_GEMINI_ACTIVATE]: executeGeminiActivate,
    [HANDLER_GEMINI_COMPLETE]: executeGeminiComplete,
    [HANDLER_WORK_ACCOUNT_INITIALIZE]: executeWorkAccountInitialize,
    [HANDLER_WORK_ACCOUNT_SIGNUP_INFO]: executeWorkAccountSignupInfo,
    [HANDLER_WORK_ACCOUNT_CHOOSE_DOMAIN]: executeWorkAccountChooseDomain,
    [HANDLER_WORK_ACCOUNT_CREATE_ADMIN]: executeWorkAccountCreateAdmin,
    [HANDLER_WORK_ACCOUNT_COMPLETE]: executeWorkAccountComplete,
    [HANDLER_PROTOCOL_INITIALIZE]: executeProtocolInitialize,
    [HANDLER_PROTOCOL_OPEN_LOGIN_PAGE]: executeProtocolOpenLoginPage,
    [HANDLER_PROTOCOL_FILL_IDENTIFIER]: executeProtocolFillIdentifier,
    [HANDLER_PROTOCOL_FILL_PASSWORD]: executeProtocolFillPassword,
    [HANDLER_PROTOCOL_HANDLE_TWO_FACTOR]: executeProtocolHandleTwoFactor,
    [HANDLER_PROTOCOL_LOGIN_SUCCESS]: executeProtocolLoginSuccess,
    [HANDLER_PROTOCOL_CHECK_REGION]: executeProtocolCheckRegion,
    [HANDLER_PROTOCOL_CHANGE_LANGUAGE]: executeProtocolChangeLanguage,
    [HANDLER_PROTOCOL_CHANGE_COUNTRY]: executeProtocolChangeCountry,
    [HANDLER_PROTOCOL_CHECK_FAMILY]: executeProtocolCheckFamily,
    [HANDLER_PROTOCOL_CHECK_ANTIGRAVITY]: executeProtocolCheckAntigravity,
    [HANDLER_PROTOCOL_CHECK_GCP]: executeProtocolCheckGCP,
    [HANDLER_PROTOCOL_CLEAR_SECURITY_ALERTS]: executeProtocolClearSecurityAlerts,
    [HANDLER_PROTOCOL_REVOKE_ANTIGRAVITY]: executeProtocolRevokeAntigravity,
    [HANDLER_PROTOCOL_SIGNOUT_MOBILE_DEVICES]: executeProtocolSignoutMobileDevices,
    [HANDLER_PROTOCOL_CHANGE_PASSWORD]: executeProtocolChangePassword,
    [HANDLER_PROTOCOL_CHANGE_TWO_FACTOR]: executeProtocolChangeTwoFactor,
    [HANDLER_PROTOCOL_ENSURE_TWO_FACTOR_ENABLED]: executeProtocolEnsureTwoFactorEnabled,
    [HANDLER_PROTOCOL_OAUTH_OPEN_AUTHORIZATION]: executeProtocolOAuthOpenAuthorization,
    [HANDLER_PROTOCOL_OAUTH_CHOOSE_ACCOUNT]: executeProtocolOAuthChooseAccount,
    [HANDLER_PROTOCOL_OAUTH_WARNING]: executeProtocolOAuthWarning,
    [HANDLER_PROTOCOL_OAUTH_CONSENT]: executeProtocolOAuthConsent,
    [HANDLER_PROTOCOL_OAUTH_CALLBACK]: executeProtocolOAuthCallback,
    [HANDLER_PROTOCOL_ANTIGRAVITY_AUTHORIZE]: executeProtocolAntigravityAuthorize,
    [HANDLER_PROTOCOL_COLAB_AUTHORIZE]: executeProtocolColabAuthorize,
    [HANDLER_PROTOCOL_ANTIGRAVITY_APPEAL]: executeProtocolAntigravityAppeal,
    [HANDLER_PROTOCOL_KEEP_ALIVE]: executeProtocolKeepAlive,
    [HANDLER_PROTOCOL_COMPLETE]: executeProtocolComplete,
    [HANDLER_PROTOCOL_FAMILY_MANAGER_SETUP]: executeProtocolFamilyManagerSetup,
    [HANDLER_PROTOCOL_FAMILY_MEMBERS_JOIN]: executeProtocolFamilyMembersJoin,
    [HANDLER_PROTOCOL_FAMILY_MEMBER_ACCEPT]: executeProtocolFamilyMemberAccept,
    [HANDLER_PROTOCOL_FAMILY_MANAGER_REMOVE]: executeProtocolFamilyManagerRemove,
    [HANDLER_PROTOCOL_FAMILY_MANAGER_DELETE]: executeProtocolFamilyManagerDelete,
    [HANDLER_MUMU_INITIALIZE]: executeMumuInitialize,
    [HANDLER_MUMU_OPEN_LOGIN_PAGE]: executeMumuOpenLoginPage,
    [HANDLER_MUMU_FILL_IDENTIFIER]: () => executeMumuFillIdentifier(),
    [HANDLER_MUMU_FILL_PASSWORD]: () => executeMumuFillPassword(),
    [HANDLER_MUMU_HANDLE_TWO_FACTOR]: executeMumuHandleTwoFactor,
    [HANDLER_MUMU_LOGIN_SUCCESS]: executeMumuLoginSuccess,
    [HANDLER_MUMU_COMPLETE]: executeMumuComplete,
  };
}
