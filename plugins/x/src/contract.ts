export const TASK_TYPE_X = 'x';
export const MODULE_X = 'x';

export const WORKFLOW_REGISTRATION = 'registration';

export const NODE_INITIALIZE = 'initialize';
export const NODE_OPEN_SIGNUP = 'open-signup';
export const NODE_SUBMIT_EMAIL = 'submit-email';
export const NODE_CONFIRM_EMAIL = 'confirm-email';
export const NODE_VERIFY_EMAIL_CODE = 'verify-email-code';
export const NODE_BIRTHDAY = 'birthday';
export const NODE_FILL_PROFILE = 'fill-profile';
export const NODE_PRIVACY_PREFERENCES = 'privacy-preferences';
export const NODE_FINISH_ONBOARDING = 'finish-onboarding';
export const NODE_CHECK_REGISTRATION = 'check-registration';
export const NODE_PERSIST_ACCOUNT = 'persist-account';
export const NODE_COMPLETE = 'complete';

export const HANDLER_INITIALIZE = 'x.registration.initialize';
export const HANDLER_OPEN_SIGNUP = 'x.registration.open_signup';
export const HANDLER_SUBMIT_EMAIL = 'x.registration.submit_email';
export const HANDLER_CONFIRM_EMAIL = 'x.registration.confirm_email';
export const HANDLER_VERIFY_EMAIL_CODE = 'x.registration.verify_email_code';
export const HANDLER_BIRTHDAY = 'x.registration.birthday';
export const HANDLER_FILL_PROFILE = 'x.registration.fill_profile';
export const HANDLER_PRIVACY_PREFERENCES = 'x.registration.privacy_preferences';
export const HANDLER_FINISH_ONBOARDING = 'x.registration.finish_onboarding';
export const HANDLER_CHECK_REGISTRATION = 'x.registration.check_registration';
export const HANDLER_PERSIST_ACCOUNT = 'x.registration.persist_account';
export const HANDLER_COMPLETE = 'x.registration.complete';

export const SIGNAL_EMAIL_CONFIRMATION = 'email_confirmation_required';
export const SIGNAL_EMAIL_CODE_REQUIRED = 'email_code_required';
export const SIGNAL_PROFILE_REQUIRED = 'profile_required';
export const SIGNAL_ALREADY_REGISTERED = 'already_registered';
export const SIGNAL_PROBE_RETRY = 'probe_retry';

export const MODULE_SETTING_STATUS_FILTER_MODE = 'statusFilterMode';
export const MODULE_SETTING_REGISTRATION_STATUS_FILTERS = 'registrationStatusFilters';
export const MODULE_SETTING_RUN_MODE = 'runMode';
export const MODULE_SETTING_PRIME_CLICK = 'primeClick';
export const MODULE_SETTING_PROBE_MODE = 'probeMode';
export const MODULE_SETTING_WORKBUDDY_HANDOFF = 'workBuddyHandoff';

export const RUN_MODE_SINGLE = 'single';
export const RUN_MODE_ROTATE = 'rotate';
export const RUN_MODE_DUAL = 'dual';

export const PROXY_SCOPE_PRIMARY = 'proxy';
export const PROXY_SCOPE_PRIME = 'primeProxy';

export const ACCOUNT_FIELD_REGISTRATION_STATUS = 'registrationStatus';
export const ACCOUNT_FIELD_USERNAME = 'username';
export const ACCOUNT_FIELD_PASSWORD = 'password';

export const ACCOUNT_REGISTRATION_PENDING = 'pending';
export const ACCOUNT_REGISTRATION_REGISTERED = 'registered';
export const ACCOUNT_REGISTRATION_FAILED = 'failed';
export const ACCOUNT_REGISTRATION_RISK_CONTROL = 'risk_control';

export const RUNTIME_STATE_REGISTRATION = 'x.registration';
export const RUNTIME_STATE_ACCOUNT = 'x.runtime.account';
export const RUNTIME_STATE_PROXY = 'x.runtime.proxy';
export const RUNTIME_STATE_BROWSER_NODE = 'x.runtime.browserNode';

export const DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS = 120;
export const ACCOUNT_SOURCE_MANUAL = 'manual';
export const ACCOUNT_SELECTION_AUTO = 'auto';
export const ACCOUNT_SELECTION_GENERATE = 'generate';
export const ACCOUNT_FILTER_MODE_INCLUDE = 'include';
export const ACCOUNT_FILTER_MODE_EXCLUDE = 'exclude';
