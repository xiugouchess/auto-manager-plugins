export const TASK_TYPE_GROK = 'grok';
export const MODULE_GROK = 'grok';

export const WORKFLOW_GROK_REGISTRATION = 'protocol_registration';
export const WORKFLOW_GROK_REGISTRATION_BROWSER = 'browser_registration';
export const WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC = 'turnstile_protocol_token_diagnostic';

export const NODE_TURNSTILE_DIAGNOSTIC_INITIALIZE = 'turnstile-protocol-diagnostic-initialize';
export const NODE_TURNSTILE_DIAGNOSTIC_RUN = 'turnstile-protocol-diagnostic-run';
export const NODE_TURNSTILE_DIAGNOSTIC_COMPLETE = 'turnstile-protocol-diagnostic-complete';
export const HANDLER_TURNSTILE_DIAGNOSTIC_INITIALIZE = 'grok.turnstile_diagnostic.initialize';
export const HANDLER_TURNSTILE_DIAGNOSTIC_RUN = 'grok.turnstile_diagnostic.run';
export const HANDLER_TURNSTILE_DIAGNOSTIC_COMPLETE = 'grok.turnstile_diagnostic.complete';

export const NODE_PROTOCOL_INITIALIZE = 'protocol-initialize';
export const NODE_BROWSER_COMPLETE_REGISTRATION = 'protocol-complete-registration';
export const NODE_AUTHORIZE_PLATFORM = 'authorize-platform';
export const NODE_PROTOCOL_PERSIST_REGISTRATION = 'protocol-persist-registration';
export const NODE_PROTOCOL_COMPLETE = 'protocol-complete';
export const HANDLER_PROTOCOL_INITIALIZE = 'grok.protocol_registration.initialize';
export const HANDLER_BROWSER_COMPLETE_REGISTRATION = 'grok.protocol_registration.complete_registration';
export const HANDLER_AUTHORIZE_PLATFORM = 'grok.authorization_platform.authorize_sso';
export const HANDLER_PROTOCOL_PERSIST_REGISTRATION = 'grok.protocol_registration.persist_registration';
export const HANDLER_PROTOCOL_COMPLETE = 'grok.protocol_registration.complete';

export const NODE_BROWSER_INITIALIZE = 'browser-initialize';
export const NODE_BROWSER_OPEN_SIGNUP = 'browser-open-signup';
export const NODE_BROWSER_SUBMIT_EMAIL = 'browser-submit-email';
export const NODE_BROWSER_VERIFY_EMAIL_CODE = 'browser-verify-email-code';
export const NODE_BROWSER_SUBMIT_PROFILE = 'browser-submit-profile';
export const NODE_BROWSER_PERSIST_REGISTRATION = 'browser-persist-registration';
export const NODE_BROWSER_COMPLETE = 'browser-complete';

export const HANDLER_BROWSER_INITIALIZE = 'grok.browser_registration.initialize';
export const HANDLER_BROWSER_OPEN_SIGNUP = 'grok.browser_registration.open_signup';
export const HANDLER_BROWSER_SUBMIT_EMAIL = 'grok.browser_registration.submit_email';
export const HANDLER_BROWSER_VERIFY_EMAIL_CODE = 'grok.browser_registration.verify_email_code';
export const HANDLER_BROWSER_SUBMIT_PROFILE = 'grok.browser_registration.submit_profile';
export const HANDLER_BROWSER_PERSIST_REGISTRATION = 'grok.browser_registration.persist_registration';
export const HANDLER_BROWSER_COMPLETE = 'grok.browser_registration.complete';

export const MODULE_SETTING_VERIFICATION_TIMEOUT_SECONDS = 'verificationTimeoutSeconds';
export const MODULE_SETTING_STATUS_FILTER_MODE = 'statusFilterMode';
export const MODULE_SETTING_REGISTRATION_STATUS_FILTERS = 'registrationStatusFilters';
export const MODULE_SETTING_TURNSTILE_CLICK_METHOD = 'turnstileClickMethod';
export const MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS = 'turnstileTimeoutSeconds';

export const ACCOUNT_FIELD_REGISTRATION_STATUS = 'registrationStatus';
export const ACCOUNT_FIELD_REGISTRATION_IP = 'registrationIp';
export const ACCOUNT_FIELD_REGISTRATION_COUNTRY = 'registrationCountry';
export const ACCOUNT_FIELD_REGISTRATION_IP_SOURCE = 'registrationIpSource';
export const ACCOUNT_FIELD_REGISTRATION_TIME = 'registrationTime';
export const ACCOUNT_FIELD_SSO = 'sso';
export const ACCOUNT_FIELD_PASSWORD = 'grokPassword';

export const ACCOUNT_FIELD_PROXY_SOURCE = 'lastProxySource';
export const ACCOUNT_FIELD_PROXY_IDENTITY = 'lastProxyIdentity';

export const ACCOUNT_REGISTRATION_PENDING = 'pending';
export const ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION = 'pending_authorization';
export const ACCOUNT_REGISTRATION_REGISTERED = 'registered';
export const ACCOUNT_REGISTRATION_FAILED = 'failed';
export const ACCOUNT_REGISTRATION_NO_MAIL = 'no_mail';

export const SIGNAL_PENDING_AUTHORIZATION = 'pending_authorization';

export const RUNTIME_STATE_REGISTRATION = 'grok.registration';
export const RUNTIME_STATE_ACCOUNT = 'grok.runtime.account';
export const RUNTIME_STATE_PROXY = 'grok.runtime.proxy';
export const RUNTIME_STATE_BROWSER_NODE = 'grok.runtime.browserNode';
export const RUNTIME_STATE_BROWSER_SESSION = 'grok.runtime.browserSession';
export const RUNTIME_STATE_WEB_SESSION = 'grok.runtime.webSession';
export const RUNTIME_STATE_HAS_PROTOCOL = 'grok.runtime.hasProtocol';
export const RUNTIME_STATE_LAST_SNAPSHOT = 'grok.runtime.lastSnapshot';

export const PLATFORM_CODEX2API = 'codex2api';
export const PLATFORM_SUB2API = 'sub2api';
export const MODULE_SETTING_AUTH_PLATFORM = 'authPlatform';
export const MODULE_SETTING_AUTH_PLATFORM_URL = 'authPlatformUrl';
export const MODULE_SETTING_AUTH_PLATFORM_ADMIN_KEY = 'authPlatformAdminKey';
