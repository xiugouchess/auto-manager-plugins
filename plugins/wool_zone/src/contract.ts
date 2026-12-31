export const TASK_TYPE_WOOL_ZONE = 'wool_zone';
export const MODULE_WOOL_ZONE = 'wool_zone';
export const WORKFLOW_INTERN_REGISTRATION = 'intern_registration';

export const NODE_INITIALIZE = 'intern-initialize';
export const NODE_OPEN_REGISTER = 'intern-open-register';
export const NODE_REGISTER = 'intern-register';
export const NODE_READ_ACTIVATION = 'intern-read-activation';
export const NODE_ACTIVATE = 'intern-activate';
export const NODE_OPEN_LOGIN = 'intern-open-login';
export const NODE_FILL_LOGIN = 'intern-fill-login';
export const NODE_SUBMIT_LOGIN = 'intern-submit-login';
export const NODE_EXTRACT_JWT = 'intern-extract-jwt';
export const NODE_CLAIM_GRANT = 'intern-claim-grant';
export const NODE_CREATE_KEY = 'intern-create-key';
export const NODE_PERSIST_ACCOUNT = 'intern-persist-account';
export const NODE_COMPLETE = 'intern-complete';

export const HANDLER_INITIALIZE = 'wool_zone.intern_registration.initialize';
export const HANDLER_OPEN_REGISTER = 'wool_zone.intern_registration.open_register';
export const HANDLER_REGISTER = 'wool_zone.intern_registration.register';
export const HANDLER_READ_ACTIVATION = 'wool_zone.intern_registration.read_activation';
export const HANDLER_ACTIVATE = 'wool_zone.intern_registration.activate';
export const HANDLER_OPEN_LOGIN = 'wool_zone.intern_registration.open_login';
export const HANDLER_FILL_LOGIN = 'wool_zone.intern_registration.fill_login';
export const HANDLER_SUBMIT_LOGIN = 'wool_zone.intern_registration.submit_login';
export const HANDLER_EXTRACT_JWT = 'wool_zone.intern_registration.extract_jwt';
export const HANDLER_CLAIM_GRANT = 'wool_zone.intern_registration.claim_grant';
export const HANDLER_CREATE_KEY = 'wool_zone.intern_registration.create_key';
export const HANDLER_PERSIST_ACCOUNT = 'wool_zone.intern_registration.persist_account';
export const HANDLER_COMPLETE = 'wool_zone.intern_registration.complete';

export const SIGNAL_ALREADY_REGISTERED = 'already_registered';
export const SIGNAL_PENDING_ACTIVATION = 'pending_activation';
export const SIGNAL_QUOTA_BLOCKED = 'quota_blocked';

export const NODE_RESULT_QUOTA_BLOCKED = 'quota_blocked';

export const RUNTIME_STATE_REGISTRATION = 'wool_zone.intern_registration.runtime';
export const RUNTIME_STATE_ACCOUNT = 'wool_zone.runtime.account';
export const RUNTIME_STATE_PROXY = 'wool_zone.runtime.proxy';
export const RUNTIME_STATE_BROWSER_NODE = 'wool_zone.runtime.browserNode';
export const RUNTIME_STATE_BROWSER_SESSION = 'wool_zone.runtime.browserSession';
export const RUNTIME_STATE_WEB_SESSION = 'wool_zone.runtime.webSession';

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
