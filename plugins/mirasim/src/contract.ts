export const TASK_TYPE_MIRASIM = 'mirasim';
export const MODULE_MIRASIM = 'mirasim';
export const MODULE_SETTING_AUTH_PLATFORM_URL = 'authPlatformUrl';
export const MODULE_SETTING_AUTH_PLATFORM_ADMIN_KEY = 'authPlatformAdminKey';

export const WORKFLOW_REGISTRATION_AUTHORIZATION = 'registration_authorization';
export const WORKFLOW_REGISTRATION_NEW = 'registration_new';

export const NODE_INITIALIZE = 'initialize';
export const NODE_SUBMIT_EMAIL = 'submit-email';
export const NODE_VERIFY_EMAIL_CODE = 'verify-email-code';
export const NODE_SKIP_AUTHORIZATION_PAGES = 'skip-authorization-pages';
export const NODE_FINISH_PLATFORM_LOGIN = 'finish-platform-login';
export const NODE_PERSIST_ACCOUNT = 'persist-account';
export const NODE_COMPLETE = 'complete';

export const NODE_REGISTRATION_NEW_INITIALIZE = 'registration-new-initialize';
export const NODE_REGISTRATION_NEW_SEND_EMAIL_CODE = 'registration-new-send-email-code';
export const NODE_REGISTRATION_NEW_VERIFY_EMAIL_CODE = 'registration-new-verify-email-code';
export const NODE_REGISTRATION_NEW_REWARD = 'registration-new-reward';
export const NODE_REGISTRATION_NEW_PERSIST = 'registration-new-persist';
export const NODE_REGISTRATION_NEW_AUTHORIZE = 'registration-new-authorize';
export const NODE_REGISTRATION_NEW_COMPLETE = 'registration-new-complete';

export const HANDLER_INITIALIZE = 'mirasim.registration_authorization.initialize';
export const HANDLER_SUBMIT_EMAIL = 'mirasim.registration_authorization.submit_email';
export const HANDLER_VERIFY_EMAIL_CODE = 'mirasim.registration_authorization.verify_email_code';
export const HANDLER_SKIP_AUTHORIZATION_PAGES = 'mirasim.registration_authorization.skip_authorization_pages';
export const HANDLER_FINISH_PLATFORM_LOGIN = 'mirasim.registration_authorization.finish_platform_login';
export const HANDLER_PERSIST_ACCOUNT = 'mirasim.registration_authorization.persist_account';
export const HANDLER_COMPLETE = 'mirasim.registration_authorization.complete';

export const HANDLER_REGISTRATION_NEW_INITIALIZE = 'mirasim.registration_new.initialize';
export const HANDLER_REGISTRATION_NEW_SEND_EMAIL_CODE = 'mirasim.registration_new.send_email_code';
export const HANDLER_REGISTRATION_NEW_VERIFY_EMAIL_CODE = 'mirasim.registration_new.verify_email_code';
export const HANDLER_REGISTRATION_NEW_REWARD = 'mirasim.registration_new.reward';
export const HANDLER_REGISTRATION_NEW_PERSIST = 'mirasim.registration_new.persist';
export const HANDLER_REGISTRATION_NEW_AUTHORIZE = 'mirasim.registration_new.authorize';
export const HANDLER_REGISTRATION_NEW_COMPLETE = 'mirasim.registration_new.complete';

export const RUNTIME_STATE_REGISTRATION_AUTHORIZATION = 'mirasim.registration_authorization.runtime';
export const RUNTIME_STATE_REGISTRATION_NEW = 'mirasim.registration_new.runtime';
export const RUNTIME_STATE_REGISTRATION_NEW_INVITER = 'mirasim.registration_new.inviter';
export const RUNTIME_STATE_ACCOUNT = 'mirasim.runtime.account';
export const RUNTIME_STATE_PROXY = 'mirasim.runtime.proxy';
export const RUNTIME_STATE_BROWSER_NODE = 'mirasim.runtime.browserNode';
export const RUNTIME_STATE_BROWSER_SESSION = 'mirasim.runtime.browserSession';
export const RUNTIME_STATE_WEB_SESSION = 'mirasim.runtime.webSession';
export const RUNTIME_STATE_PROTOCOL_SNAPSHOT = 'mirasim.runtime.protocolSnapshot';

export const MODULE_SETTING_INVITE_ENABLED = 'inviteEnabled';
export const MODULE_SETTING_INVITE_CODE = 'inviteCode';
export const MODULE_SETTING_INVITE_LIMIT = 'inviteLimit';
export const MODULE_SETTING_INVITE_CODE_FETCH_ENABLED = 'inviteCodeFetchEnabled';
export const MODULE_SETTING_PERMANENT_ACCESS_TOKEN_ENABLED = 'permanentAccessTokenEnabled';
export const MODULE_SETTING_REGISTRATION_STATUS_FILTERS = 'registrationStatusFilters';
export const MODULE_SETTING_AUTHORIZATION_STATUS_FILTERS = 'authorizationStatusFilters';

export const EXECUTION_RANGE_FULL = 'full';
export const EXECUTION_RANGE_TOKEN = 'token';
export const EXECUTION_RANGE_AUTHORIZATION = 'authorization';
export const EXECUTION_RANGE_OWN_INVITE_CODE = 'own_invite_code';

export const ACCOUNT_FIELD_REGISTRATION_STATUS = 'mirasimRegistrationStatus';
export const ACCOUNT_FIELD_INVITE_STATUS = 'mirasimInviteStatus';
export const ACCOUNT_FIELD_AUTHORIZATION_STATUS = 'mirasimAuthorizationStatus';
export const ACCOUNT_FIELD_INVITED_COUNT = 'mirasimInvitedCount';
export const ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI = 'mirasimRegisteredAtUnixMilli';
export const ACCOUNT_FIELD_ACCESS_TOKEN = 'mirasimAccessToken';
export const ACCOUNT_FIELD_REFRESH_TOKEN = 'mirasimRefreshToken';
export const ACCOUNT_FIELD_TOKEN_UPDATED_AT = 'mirasimTokenUpdatedAtUnixMilli';
export const ACCOUNT_FIELD_INVITE_CODE = 'mirasimInviteCode';
export const ACCOUNT_FIELD_PERMANENT_ACCESS_TOKEN = 'mirasimPermanentAccessToken';
export const ACCOUNT_FIELD_DEVICE_PROFILE = 'mirasimDeviceProfile';

export const MIRASIM_REGISTRATION_PENDING = 'pending';
export const MIRASIM_REGISTRATION_REGISTERED = 'registered';
export const MIRASIM_REGISTRATION_FAILED = 'failed';

export const MIRASIM_INVITE_UNFILLED = 'unfilled';
export const MIRASIM_INVITE_FILLED = 'filled';

export const MIRASIM_AUTHORIZATION_UNAUTHORIZED = 'unauthorized';
export const MIRASIM_AUTHORIZATION_AUTHORIZED = 'authorized';
export const PLATFORM_CODEX2API = 'codex2api';
