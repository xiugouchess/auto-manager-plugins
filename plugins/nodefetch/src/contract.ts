export const TASK_TYPE_NODE_FETCH = 'node_fetch';
export const MODULE_NODE_FETCH = 'node_fetch';

export const WORKFLOW_PROXYSCRAPE_REGISTRATION = 'proxyscrape_registration';
export const WORKFLOW_SHORT_IP = 'short_ip';

// ProxyScrape node IDs
export const NODE_INITIALIZE = 'proxyscrape-initialize';
export const NODE_REGISTER_PROXYSCRAPE = 'register-proxyscrape';
export const NODE_VERIFY_PROXYSCRAPE_EMAIL = 'verify-proxyscrape-email';
export const NODE_FETCH_PROXYSCRAPE_NODES = 'fetch-proxyscrape-nodes';
export const NODE_CREATE_RESIN_LOCAL_SUBSCRIPTION = 'create-resin-local-subscription';
export const NODE_PERSIST_REGISTRATION = 'persist-registration';
export const NODE_COMPLETE = 'proxyscrape-complete';

export const HANDLER_INITIALIZE = 'node_fetch.proxyscrape_registration.initialize';
export const HANDLER_REGISTER_PROXYSCRAPE = 'node_fetch.proxyscrape_registration.register';
export const HANDLER_VERIFY_PROXYSCRAPE_EMAIL = 'node_fetch.proxyscrape_registration.verify_email';
export const HANDLER_FETCH_PROXYSCRAPE_NODES = 'node_fetch.proxyscrape_registration.fetch_nodes';
export const HANDLER_CREATE_RESIN_LOCAL_SUBSCRIPTION =
  'node_fetch.proxyscrape_registration.create_resin_local_subscription';
export const HANDLER_PERSIST_REGISTRATION =
  'node_fetch.proxyscrape_registration.persist_registration';
export const HANDLER_COMPLETE = 'node_fetch.proxyscrape_registration.complete';

// ProxyScrape settings & fields
export const MODULE_SETTING_STATUS_FILTER_MODE = 'statusFilterMode';
export const MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS =
  'proxyscrapeRegistrationStatusFilters';
export const MODULE_SETTING_RESIN_PLATFORM_URL = 'resinPlatformUrl';
export const MODULE_SETTING_RESIN_PLATFORM_TOKEN = 'resinPlatformToken';

export const ACCOUNT_FIELD_PROXYSCRAPE_REGISTRATION_STATUS = 'proxyscrapeRegistrationStatus';
export const ACCOUNT_FIELD_PROXYSCRAPE_PASSWORD = 'proxyscrapePassword';
export const ACCOUNT_FIELD_PROXYSCRAPE_NODE_FETCH_STATUS = 'proxyscrapeNodeFetchStatus';

export const PROXYSCRAPE_REGISTRATION_PENDING = 'pending';
export const PROXYSCRAPE_REGISTRATION_PENDING_VERIFICATION = 'pending_verification';
export const PROXYSCRAPE_REGISTRATION_REGISTERED = 'registered';
export const PROXYSCRAPE_NODE_FETCH_PENDING = 'pending';
export const PROXYSCRAPE_NODE_FETCH_FETCHED = 'fetched';

export const RUNTIME_STATE_PROXYSCRAPE_REGISTRATION = 'node_fetch.proxyscrape_registration.runtime';

// NexBrowser execution ranges & nodes
export const EXECUTION_RANGE_REGISTER_ONLY = 'register_only';
export const EXECUTION_RANGE_CLAIM_ONLY = 'claim_only';
export const EXECUTION_RANGE_EXTRACT_ONLY = 'extract_only';
export const EXECUTION_RANGE_REGISTER_AND_CLAIM = 'register_and_claim';

export const NODE_NEX_INITIALIZE = 'short-ip-initialize';
export const NODE_NEX_SUBMIT_REGISTER = 'submit-register';
export const NODE_NEX_READ_CAPTCHA = 'read-captcha-config';
export const NODE_NEX_SOLVE_CAPTCHA = 'solve-register-captcha';
export const NODE_NEX_CONFIRM_REGISTER = 'confirm-register';
export const NODE_NEX_SAVE_REGISTER = 'save-register';
export const NODE_NEX_RELEASE_CAPTCHA = 'release-captcha';
export const NODE_NEX_PREPARE_SESSION = 'prepare-session';
export const NODE_NEX_SYNC_ENTITLEMENT = 'sync-entitlement';
export const NODE_NEX_EXTRACT_PROXIES = 'extract-proxies';
export const NODE_NEX_PUBLISH_RESULT = 'publish-result';
export const NODE_NEX_MARK_RISK = 'mark-risk';
export const NODE_NEX_COMPLETE = 'short-ip-complete';

export const HANDLER_NEX_INITIALIZE = 'nexbrowser.short_ip.initialize';
export const HANDLER_NEX_SUBMIT_REGISTER = 'nexbrowser.short_ip.submit_register';
export const HANDLER_NEX_READ_CAPTCHA = 'nexbrowser.short_ip.read_captcha_config';
export const HANDLER_NEX_SOLVE_CAPTCHA = 'nexbrowser.short_ip.solve_register_captcha';
export const HANDLER_NEX_CONFIRM_REGISTER = 'nexbrowser.short_ip.confirm_register';
export const HANDLER_NEX_SAVE_REGISTER = 'nexbrowser.short_ip.save_register';
export const HANDLER_NEX_RELEASE_CAPTCHA = 'nexbrowser.short_ip.release_captcha';
export const HANDLER_NEX_PREPARE_SESSION = 'nexbrowser.short_ip.prepare_session';
export const HANDLER_NEX_SYNC_ENTITLEMENT = 'nexbrowser.short_ip.sync_entitlement';
export const HANDLER_NEX_EXTRACT_PROXIES = 'nexbrowser.short_ip.extract_proxies';
export const HANDLER_NEX_PUBLISH_RESULT = 'nexbrowser.short_ip.publish_result';
export const HANDLER_NEX_MARK_RISK = 'nexbrowser.short_ip.mark_risk';
export const HANDLER_NEX_COMPLETE = 'nexbrowser.short_ip.complete';

export const SIGNAL_REGISTRATION_NOT_REQUIRED = 'registration_not_required';
export const SIGNAL_CAPTCHA_REQUIRED = 'captcha_required';
export const SIGNAL_ACCOUNT_REGISTERED = 'account_registered';
export const SIGNAL_ACCOUNT_READY = 'account_ready';
export const SIGNAL_REGISTRATION_COMPLETE = 'registration_complete';
export const SIGNAL_CLAIM_COMPLETE = 'claim_complete';
export const SIGNAL_ACCOUNT_RISK = 'account_risk';

export const RUNTIME_STATE_SHORT_IP = 'nexbrowser.short_ip.runtime';
export const PERSISTENT_DATA_KEY_NEXBROWSER = 'nexbrowser';
export const NEXBROWSER_ACCOUNT_PLUGIN_ID = 'node_fetch';

// NexBrowser settings
export const MODULE_SETTING_API_BASE_URL = 'apiBaseUrl';
export const MODULE_SETTING_APP_VERSION = 'appVersion';
export const MODULE_SETTING_COUNTRY_CODE = 'countryCode';
export const MODULE_SETTING_NUM_PER_ACCOUNT = 'numPerAccount';
export const MODULE_SETTING_ORDER_TIMEOUT_SECONDS = 'orderTimeoutSeconds';
export const MODULE_SETTING_ORDER_POLL_SECONDS = 'orderPollSeconds';
export const MODULE_SETTING_CAPTCHA_USE_REQUEST_PROXY = 'captchaUseRequestProxy';
export const MODULE_SETTING_NEXBROWSER_REGISTRATION_STATUS_FILTERS =
  'nexbrowserRegistrationStatusFilters';
export const MODULE_SETTING_NEXBROWSER_ACTIVITY_CLAIMED_FILTERS =
  'nexbrowserActivityClaimedFilters';

// NexBrowser account fields
export const ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS = 'nexbrowserRegistrationStatus';
export const ACCOUNT_FIELD_NEXBROWSER_PASSWORD = 'nexbrowserPassword';
export const ACCOUNT_FIELD_NEXBROWSER_UID = 'nexbrowserUid';
export const ACCOUNT_FIELD_NEXBROWSER_TEAM_ID = 'nexbrowserTeamId';
export const ACCOUNT_FIELD_NEXBROWSER_TOKEN = 'nexbrowserToken';
export const ACCOUNT_FIELD_NEXBROWSER_DEVICE_NAME = 'nexbrowserDeviceName';
export const ACCOUNT_FIELD_NEXBROWSER_DEVICE_ID = 'nexbrowserDeviceId';
export const ACCOUNT_FIELD_NEXBROWSER_ACTIVITY_CLAIMED = 'nexbrowserActivityClaimed';
export const ACCOUNT_FIELD_NEXBROWSER_LAST_ORDER_ID = 'nexbrowserLastOrderId';
export const ACCOUNT_FIELD_NEXBROWSER_QUOTA_TOTAL = 'nexbrowserQuotaTotal';
export const ACCOUNT_FIELD_NEXBROWSER_QUOTA_USED = 'nexbrowserQuotaUsed';
export const ACCOUNT_FIELD_NEXBROWSER_REGISTERED_AT = 'nexbrowserRegisteredAtUnixMilli';
export const ACCOUNT_FIELD_NEXBROWSER_LAST_EXTRACTED_AT = 'nexbrowserLastExtractedAtUnixMilli';

export const NEXBROWSER_REGISTRATION_PENDING = 'pending';
export const NEXBROWSER_REGISTRATION_REGISTERED = 'registered';
export const NEXBROWSER_REGISTRATION_RISK = 'risk';
export const NEXBROWSER_ACTIVITY_UNCLAIMED = 'false';
export const NEXBROWSER_ACTIVITY_CLAIMED = 'true';

export const CAPTCHA_SOLVE_TIMEOUT_SECONDS = 600;
export const CAPTCHA_CHALLENGE_URL = 'http://127.0.0.1:45535/';

export const DEFAULT_API_BASE_URL = 'https://api.nexbrowser.net';
export const DEFAULT_APP_VERSION = '2.0.7';
export const DEFAULT_COUNTRY_CODE = 'US';
export const DEFAULT_NUM_PER_ACCOUNT = 10;
export const DEFAULT_ORDER_TIMEOUT_SECONDS = 60;
export const DEFAULT_ORDER_POLL_SECONDS = 3;
export const DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS = 120;
