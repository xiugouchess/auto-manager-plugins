export const TASK_TYPE_INTERN = 'intern';
export const MODULE_INTERN = 'intern';
export const WORKFLOW_REGISTRATION = 'registration';

export const NODE_INITIALIZE = 'initialize';
export const NODE_OPEN_REGISTER = 'open-register';
export const NODE_REGISTER = 'register';
export const NODE_READ_ACTIVATION = 'read-activation';
export const NODE_ACTIVATE = 'activate';
export const NODE_OPEN_LOGIN = 'open-login';
export const NODE_FILL_LOGIN = 'fill-login';
export const NODE_SUBMIT_LOGIN = 'submit-login';
export const NODE_EXTRACT_JWT = 'extract-jwt';
export const NODE_CLAIM_GRANT = 'claim-grant';
export const NODE_CREATE_KEY = 'create-key';
export const NODE_PERSIST_ACCOUNT = 'persist-account';
export const NODE_COMPLETE = 'complete';

export const HANDLER_INITIALIZE = 'intern.registration.initialize';
export const HANDLER_OPEN_REGISTER = 'intern.registration.open_register';
export const HANDLER_REGISTER = 'intern.registration.register';
export const HANDLER_READ_ACTIVATION = 'intern.registration.read_activation';
export const HANDLER_ACTIVATE = 'intern.registration.activate';
export const HANDLER_OPEN_LOGIN = 'intern.registration.open_login';
export const HANDLER_FILL_LOGIN = 'intern.registration.fill_login';
export const HANDLER_SUBMIT_LOGIN = 'intern.registration.submit_login';
export const HANDLER_EXTRACT_JWT = 'intern.registration.extract_jwt';
export const HANDLER_CLAIM_GRANT = 'intern.registration.claim_grant';
export const HANDLER_CREATE_KEY = 'intern.registration.create_key';
export const HANDLER_PERSIST_ACCOUNT = 'intern.registration.persist_account';
export const HANDLER_COMPLETE = 'intern.registration.complete';

export const SIGNAL_ALREADY_REGISTERED = 'already_registered';
export const SIGNAL_PENDING_ACTIVATION = 'pending_activation';
export const SIGNAL_QUOTA_BLOCKED = 'quota_blocked';

export const NODE_RESULT_QUOTA_BLOCKED = 'quota_blocked';

export const RUNTIME_STATE_REGISTRATION = 'intern.registration.runtime';
export const RUNTIME_STATE_ACCOUNT = 'intern.runtime.account';
export const RUNTIME_STATE_PROXY = 'intern.runtime.proxy';
export const RUNTIME_STATE_BROWSER_NODE = 'intern.runtime.browserNode';
export const RUNTIME_STATE_BROWSER_SESSION = 'intern.runtime.browserSession';
export const RUNTIME_STATE_WEB_SESSION = 'intern.runtime.webSession';

export const MODULE_SETTING_STATUS_FILTER_MODE = 'statusFilterMode';
export const MODULE_SETTING_REGISTRATION_STATUS_FILTERS = 'internRegistrationStatusFilters';

export const ACCOUNT_FIELD_REGISTRATION_STATUS = 'internRegistrationStatus';
export const ACCOUNT_FIELD_USERNAME = 'internUsername';
export const ACCOUNT_FIELD_PASSWORD = 'internPassword';
export const ACCOUNT_FIELD_SSO_UID = 'internSsoUid';
export const ACCOUNT_FIELD_JWT = 'internJwt';
export const ACCOUNT_FIELD_API_KEY = 'internApiKey';
export const ACCOUNT_FIELD_KEY_ID = 'internKeyId';
export const ACCOUNT_FIELD_KEY_IDEMPOTENCY_KEY = 'internKeyIdempotencyKey';
export const ACCOUNT_FIELD_REGISTRATION_REQUESTED_AT_UNIX_MILLI = 'internRegistrationRequestedAtUnixMilli';
export const ACCOUNT_FIELD_REGISTERED_AT_UNIX_MILLI = 'internRegisteredAtUnixMilli';

export const INTERN_REGISTRATION_PENDING = 'pending';
export const INTERN_REGISTRATION_PENDING_ACTIVATION = 'pending_activation';
export const INTERN_REGISTRATION_PENDING_LOGIN = 'pending_login';
export const INTERN_REGISTRATION_REGISTERED = 'registered';
export const INTERN_REGISTRATION_FAILED = 'failed';
