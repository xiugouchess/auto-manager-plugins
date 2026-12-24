export const TASK_TYPE_OPENAI = 'openai';
export const MODULE_OPENAI = 'openai';

export const WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION = 'registration_authorization';
export const WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_V2 = 'registration_authorization_v2';
export const WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_BROWSER = 'registration_authorization_browser';
export const WORKFLOW_OPENAI_AT_OPERATIONS = 'at_operations';
export const WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER = 'at_operations_browser';
export const WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK = 'deactivated_account_check';
export const WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS = 'clean_platform_abnormal_accounts';

export const OPENAI_LOGIN_MODE_EMAIL = 'email';
export const OPENAI_LOGIN_MODE_SSO = 'sso';
export const OPENAI_SSO_LOGIN_PASSWORD = 'password';
export const OPENAI_SSO_LOGIN_AUTH_CODE = 'auth_code';
export const OPENAI_ACCOUNT_SOURCE_AUTHORIZATION_PLATFORM = 'oauth_platform';
export const OPENAI_ACCOUNT_SOURCE_K12_UNLINKED_PLATFORM = 'k12_unlinked_platform';
export const OPENAI_PLATFORM_ACCOUNT_FILTER_ABNORMAL = 'abnormal';
export const OPENAI_PLATFORM_ACCOUNT_FILTER_AT_ONLY = 'at_only';
export const OPENAI_FILTER_MODE_INCLUDE = 'include';
export const OPENAI_FILTER_MODE_EXCLUDE = 'exclude';
export const OPENAI_EXECUTION_RANGE_REGISTRATION_ONLY = 'registration_only';
export const OPENAI_EXECUTION_RANGE_REGISTRATION_PRO_PRICE = 'registration_pro_price';
export const OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY = 'oauth_only';
export const OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION = 'identity_authorization';
export const OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS = 'update_free_refresh_days';
export const OPENAI_EXECUTION_RANGE_SHORT_LINK = 'short_link';
export const OPENAI_EXECUTION_RANGE_PAYPAL_STRIPE_LINK = 'stripe_link';
export const OPENAI_EXECUTION_RANGE_PAYPAL_FULL = 'paypal_full';
export const OPENAI_EXECUTION_RANGE_TEAM_AUTHORIZATION = 'team_authorization';

export const NODE_OPENAI_PROTOCOL_INITIALIZE = 'protocol-initialize';
export const NODE_OPENAI_PROTOCOL_COMPLETE = 'protocol-complete';
export const NODE_OPENAI_BROWSER_INITIALIZE = 'browser-initialize';
export const NODE_OPENAI_BROWSER_COMPLETE = 'browser-complete';
export const NODE_OPENAI_PLATFORM_ACCOUNT_PROCESSING = 'platform-account-processing';

export const NODE_OPENAI_PROTOCOL_AT_OPERATIONS_INITIALIZE = 'protocol-at-initialize';
export const NODE_OPENAI_PROTOCOL_AT_OPERATIONS_REGISTRATION_SUCCESS = 'protocol-at-registration-success';
export const NODE_OPENAI_PROTOCOL_OPEN_REGISTRATION = 'protocol-open-registration';
export const NODE_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL = 'protocol-submit-registration-email';
export const NODE_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION = 'protocol-fill-login-information';
export const NODE_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION = 'protocol-fill-registration-information';
export const NODE_OPENAI_PROTOCOL_PHONE_VERIFICATION = 'protocol-phone-verification';
export const NODE_OPENAI_PROTOCOL_REGISTRATION_SUCCESS = 'protocol-registration-success';
export const NODE_OPENAI_PROTOCOL_V2_OPEN_REGISTRATION = 'protocol-v2-open-registration';
export const NODE_OPENAI_PROTOCOL_V2_SUBMIT_REGISTRATION_EMAIL = 'protocol-v2-submit-registration-email';
export const NODE_OPENAI_PROTOCOL_V2_FILL_LOGIN_INFORMATION = 'protocol-v2-fill-login-information';
export const NODE_OPENAI_PROTOCOL_V2_FILL_REGISTRATION_INFORMATION = 'protocol-v2-fill-registration-information';
export const NODE_OPENAI_PROTOCOL_V2_REGISTRATION_SUCCESS = 'protocol-v2-registration-success';
export const NODE_OPENAI_PROTOCOL_PRO_PRICE_CHECK = 'protocol-pro-price-check';
export const NODE_OPENAI_PROTOCOL_REFRESH_OAUTH_URL = 'protocol-refresh-oauth-url';
export const NODE_OPENAI_PROTOCOL_SELECT_AUTHORIZATION_ACCOUNT = 'protocol-select-authorization-account';
export const NODE_OPENAI_PROTOCOL_SUBMIT_AUTHORIZATION_EMAIL = 'protocol-submit-authorization-email';
export const NODE_OPENAI_PROTOCOL_FILL_AUTHORIZATION_LOGIN = 'protocol-fill-authorization-login-information';
export const NODE_OPENAI_PROTOCOL_FILL_AUTHORIZATION_REGISTRATION =
  'protocol-fill-authorization-registration-information';
export const NODE_OPENAI_PROTOCOL_CONFIRM_OAUTH_WORKSPACE = 'protocol-confirm-oauth-workspace';
export const NODE_OPENAI_PROTOCOL_PLATFORM_CALLBACK_VERIFICATION = 'protocol-platform-callback-verification';
export const NODE_OPENAI_PROTOCOL_K12_JOIN = 'protocol-k12-join';
export const NODE_OPENAI_PROTOCOL_PREPARE_AT = 'protocol-prepare-at';
export const NODE_OPENAI_PROTOCOL_K12_SESSION = 'protocol-k12-session';
export const NODE_OPENAI_PROTOCOL_K12_AUTHORIZATION = 'protocol-k12-authorization';
export const NODE_OPENAI_PROTOCOL_TEAM_JOIN = 'protocol-team-join';
export const NODE_OPENAI_PROTOCOL_TEAM_SESSION = 'protocol-team-session';
export const NODE_OPENAI_PROTOCOL_TEAM_CREATE_CODEX_TOKEN = 'protocol-team-create-codex-token';
export const NODE_OPENAI_PROTOCOL_TEAM_AUTHORIZATION = 'protocol-team-authorization';
export const NODE_OPENAI_PROTOCOL_IDENTITY_AUTHORIZATION = 'protocol-identity-authorization';
export const NODE_OPENAI_FREE_REFRESH_DAYS = 'free-refresh-days';

export const NODE_OPENAI_BROWSER_AT_OPERATIONS_INITIALIZE = 'browser-at-initialize';
export const NODE_OPENAI_BROWSER_AT_OPERATIONS_REGISTRATION_SUCCESS = 'browser-at-registration-success';
export const NODE_OPENAI_BROWSER_OPEN_REGISTRATION = 'browser-open-registration';
export const NODE_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL = 'browser-submit-registration-email';
export const NODE_OPENAI_BROWSER_FILL_LOGIN_INFORMATION = 'browser-fill-login-information';
export const NODE_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION = 'browser-fill-registration-information';
export const NODE_OPENAI_BROWSER_PHONE_VERIFICATION = 'browser-phone-verification';
export const NODE_OPENAI_BROWSER_REGISTRATION_SUCCESS = 'browser-registration-success';
export const NODE_OPENAI_BROWSER_REFRESH_OAUTH_URL = 'browser-refresh-oauth-url';
export const NODE_OPENAI_BROWSER_SELECT_AUTHORIZATION_ACCOUNT = 'browser-select-authorization-account';
export const NODE_OPENAI_BROWSER_SUBMIT_AUTHORIZATION_EMAIL = 'browser-submit-authorization-email';
export const NODE_OPENAI_BROWSER_FILL_AUTHORIZATION_LOGIN = 'browser-fill-authorization-login-information';
export const NODE_OPENAI_BROWSER_FILL_AUTHORIZATION_REGISTRATION =
  'browser-fill-authorization-registration-information';
export const NODE_OPENAI_BROWSER_CONFIRM_OAUTH_WORKSPACE = 'browser-confirm-oauth-workspace';
export const NODE_OPENAI_BROWSER_PLATFORM_CALLBACK_VERIFICATION = 'browser-platform-callback-verification';
export const NODE_OPENAI_BROWSER_K12_JOIN = 'browser-k12-join';
export const NODE_OPENAI_BROWSER_PREPARE_AT = 'browser-prepare-at';
export const NODE_OPENAI_BROWSER_K12_SESSION = 'browser-k12-session';
export const NODE_OPENAI_BROWSER_K12_AUTHORIZATION = 'browser-k12-authorization';
export const NODE_OPENAI_BROWSER_TEAM_JOIN = 'browser-team-join';
export const NODE_OPENAI_BROWSER_TEAM_SESSION = 'browser-team-session';
export const NODE_OPENAI_BROWSER_TEAM_CREATE_CODEX_TOKEN = 'browser-team-create-codex-token';
export const NODE_OPENAI_BROWSER_TEAM_AUTHORIZATION = 'browser-team-authorization';
export const NODE_OPENAI_BROWSER_IDENTITY_AUTHORIZATION = 'browser-identity-authorization';

export const NODE_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE = 'target-workspace-platform-account-resolve';
export const NODE_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT = 'select-deactivated-check-account';
export const NODE_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL = 'check-access-deactivated-mail';
export const NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE = 'deactivated-check-complete';
export const NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS = 'clean-platform-abnormal-accounts';
export const NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE = 'clean-platform-abnormal-complete';
export const NODE_OPENAI_PREPARE_LINK_PROXY = 'prepare-link-proxy';
export const NODE_OPENAI_EXTRACT_SHORT_LINK = 'extract-short-link';
export const NODE_OPENAI_PAYPAL_PREPARE_LINK_PROXY = 'paypal-prepare-link-proxy';
export const NODE_OPENAI_PAYPAL_GENERATE_STRIPE_LINK = 'paypal-generate-stripe-link';
export const NODE_OPENAI_PAYPAL_EXTRACT_LINK = 'paypal-extract-link';
export const NODE_OPENAI_PAYPAL_BOOTSTRAP = 'paypal-bootstrap';
export const NODE_OPENAI_PAYPAL_PHONE_VERIFICATION = 'paypal-phone-verification';
export const NODE_OPENAI_PAYPAL_SIGNUP = 'paypal-signup';
export const NODE_OPENAI_PAYPAL_AUTHORIZE = 'paypal-authorize';
export const NODE_OPENAI_PAYPAL_RETURN = 'paypal-return';
export const NODE_OPENAI_PAYPAL_VERIFY = 'paypal-verify';

export const HANDLER_OPENAI_PROTOCOL_INITIALIZE = 'openai.registration_authorization.protocol.initialize';
export const HANDLER_OPENAI_PROTOCOL_AT_OPERATIONS_INITIALIZE = 'openai.at_operations.protocol.initialize';
export const HANDLER_OPENAI_PROTOCOL_OPEN_REGISTRATION = 'openai.registration_authorization.protocol.open_registration';
export const HANDLER_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL =
  'openai.registration_authorization.protocol.submit_email';
export const HANDLER_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION =
  'openai.registration_authorization.protocol.fill_login_information';
export const HANDLER_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION =
  'openai.registration_authorization.protocol.fill_registration_information';
export const HANDLER_OPENAI_PROTOCOL_PHONE_VERIFICATION =
  'openai.registration_authorization.protocol.phone_verification';
export const HANDLER_OPENAI_PROTOCOL_REGISTRATION_SUCCESS =
  'openai.registration_authorization.protocol.registration_success';
export const HANDLER_OPENAI_PROTOCOL_V2_OPEN_REGISTRATION =
  'openai.registration_authorization.protocol_v2.open_registration';
export const HANDLER_OPENAI_PROTOCOL_V2_SUBMIT_REGISTRATION_EMAIL =
  'openai.registration_authorization.protocol_v2.submit_email';
export const HANDLER_OPENAI_PROTOCOL_V2_FILL_LOGIN_INFORMATION =
  'openai.registration_authorization.protocol_v2.fill_login_information';
export const HANDLER_OPENAI_PROTOCOL_V2_FILL_REGISTRATION_INFORMATION =
  'openai.registration_authorization.protocol_v2.fill_registration_information';
export const HANDLER_OPENAI_PROTOCOL_V2_REGISTRATION_SUCCESS =
  'openai.registration_authorization.protocol_v2.registration_success';
export const HANDLER_OPENAI_PROTOCOL_PRO_PRICE_CHECK = 'openai.registration_authorization.protocol.pro_price_check';
export const HANDLER_OPENAI_PROTOCOL_K12_JOIN = 'openai.at_operations.protocol.k12_join';
export const HANDLER_OPENAI_PROTOCOL_PREPARE_AT = 'openai.at_operations.protocol.prepare_at';
export const HANDLER_OPENAI_PROTOCOL_K12_SESSION = 'openai.at_operations.protocol.k12_session';
export const HANDLER_OPENAI_PROTOCOL_K12_AUTHORIZATION = 'openai.at_operations.protocol.k12_authorization';
export const HANDLER_OPENAI_PROTOCOL_TEAM_JOIN = 'openai.at_operations.protocol.team_join';
export const HANDLER_OPENAI_PROTOCOL_TEAM_SESSION = 'openai.at_operations.protocol.team_session';
export const HANDLER_OPENAI_PROTOCOL_TEAM_CREATE_CODEX_TOKEN = 'openai.at_operations.protocol.team_create_codex_token';
export const HANDLER_OPENAI_PROTOCOL_TEAM_AUTHORIZATION = 'openai.at_operations.protocol.team_authorization';
export const HANDLER_OPENAI_PROTOCOL_IDENTITY_AUTHORIZATION = 'openai.at_operations.protocol.identity_authorization';
export const HANDLER_OPENAI_PROTOCOL_REFRESH_OAUTH_URL = 'openai.registration_authorization.protocol.refresh_oauth_url';
export const HANDLER_OPENAI_PROTOCOL_SELECT_AUTHORIZATION_ACCOUNT =
  'openai.registration_authorization.protocol.select_authorization_account';
export const HANDLER_OPENAI_PROTOCOL_SUBMIT_AUTHORIZATION_EMAIL =
  'openai.registration_authorization.protocol.submit_authorization_email';
export const HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_LOGIN =
  'openai.registration_authorization.protocol.fill_authorization_login_information';
export const HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_REGISTRATION =
  'openai.registration_authorization.protocol.fill_authorization_registration_information';
export const HANDLER_OPENAI_PROTOCOL_CONFIRM_OAUTH_WORKSPACE =
  'openai.registration_authorization.protocol.confirm_oauth_workspace';
export const HANDLER_OPENAI_PROTOCOL_PLATFORM_CALLBACK_VERIFICATION =
  'openai.registration_authorization.protocol.platform_callback_verification';
export const HANDLER_OPENAI_PROTOCOL_COMPLETE = 'openai.registration_authorization.protocol.complete';
export const HANDLER_OPENAI_BROWSER_INITIALIZE = 'openai.registration_authorization.browser.initialize';
export const HANDLER_OPENAI_BROWSER_AT_OPERATIONS_INITIALIZE = 'openai.at_operations.browser.initialize';
export const HANDLER_OPENAI_BROWSER_OPEN_REGISTRATION = 'openai.registration_authorization.browser.open_registration';
export const HANDLER_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL =
  'openai.registration_authorization.browser.submit_email';
export const HANDLER_OPENAI_BROWSER_FILL_LOGIN_INFORMATION =
  'openai.registration_authorization.browser.fill_login_information';
export const HANDLER_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION =
  'openai.registration_authorization.browser.fill_registration_information';
export const HANDLER_OPENAI_BROWSER_PHONE_VERIFICATION = 'openai.registration_authorization.browser.phone_verification';
export const HANDLER_OPENAI_BROWSER_REGISTRATION_SUCCESS =
  'openai.registration_authorization.browser.registration_success';
export const HANDLER_OPENAI_BROWSER_K12_JOIN = 'openai.at_operations.browser.k12_join';
export const HANDLER_OPENAI_BROWSER_PREPARE_AT = 'openai.at_operations.browser.prepare_at';
export const HANDLER_OPENAI_BROWSER_K12_SESSION = 'openai.at_operations.browser.k12_session';
export const HANDLER_OPENAI_BROWSER_K12_AUTHORIZATION = 'openai.at_operations.browser.k12_authorization';
export const HANDLER_OPENAI_BROWSER_TEAM_JOIN = 'openai.at_operations.browser.team_join';
export const HANDLER_OPENAI_BROWSER_TEAM_SESSION = 'openai.at_operations.browser.team_session';
export const HANDLER_OPENAI_BROWSER_TEAM_CREATE_CODEX_TOKEN = 'openai.at_operations.browser.team_create_codex_token';
export const HANDLER_OPENAI_BROWSER_TEAM_AUTHORIZATION = 'openai.at_operations.browser.team_authorization';
export const HANDLER_OPENAI_BROWSER_IDENTITY_AUTHORIZATION = 'openai.at_operations.browser.identity_authorization';
export const HANDLER_OPENAI_BROWSER_REFRESH_OAUTH_URL = 'openai.registration_authorization.browser.refresh_oauth_url';
export const HANDLER_OPENAI_BROWSER_SELECT_AUTHORIZATION_ACCOUNT =
  'openai.registration_authorization.browser.select_authorization_account';
export const HANDLER_OPENAI_BROWSER_SUBMIT_AUTHORIZATION_EMAIL =
  'openai.registration_authorization.browser.submit_authorization_email';
export const HANDLER_OPENAI_BROWSER_FILL_AUTHORIZATION_LOGIN =
  'openai.registration_authorization.browser.fill_authorization_login_information';
export const HANDLER_OPENAI_BROWSER_FILL_AUTHORIZATION_REGISTRATION =
  'openai.registration_authorization.browser.fill_authorization_registration_information';
export const HANDLER_OPENAI_BROWSER_CONFIRM_OAUTH_WORKSPACE =
  'openai.registration_authorization.browser.confirm_oauth_workspace';
export const HANDLER_OPENAI_BROWSER_PLATFORM_CALLBACK_VERIFICATION =
  'openai.registration_authorization.browser.platform_callback_verification';
export const HANDLER_OPENAI_BROWSER_COMPLETE = 'openai.registration_authorization.browser.complete';
export const HANDLER_OPENAI_PLATFORM_ACCOUNT_PROCESSING =
  'openai.registration_authorization.platform_account_processing';
export const HANDLER_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE =
  'openai.at_operations.target_workspace_platform_account_resolve';
export const HANDLER_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT = 'openai.deactivated_account_check.select_account';
export const HANDLER_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL =
  'openai.deactivated_account_check.check_access_deactivated_mail';
export const HANDLER_OPENAI_DEACTIVATED_CHECK_COMPLETE = 'openai.deactivated_account_check.complete';
export const HANDLER_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS = 'openai.clean_platform_abnormal_accounts.clean';
export const HANDLER_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE = 'openai.clean_platform_abnormal_accounts.complete';
export const HANDLER_OPENAI_PREPARE_LINK_PROXY = 'openai.at_operations.prepare_link_proxy';
export const HANDLER_OPENAI_EXTRACT_SHORT_LINK = 'openai.at_operations.extract_short_link';
export const HANDLER_OPENAI_PAYPAL_PREPARE_LINK_PROXY = 'openai.at_operations.paypal.prepare_link_proxy';
export const HANDLER_OPENAI_PAYPAL_GENERATE_STRIPE_LINK = 'openai.at_operations.paypal.generate_stripe_link';
export const HANDLER_OPENAI_PAYPAL_EXTRACT_LINK = 'openai.at_operations.paypal.extract_link';
export const HANDLER_OPENAI_PAYPAL_BOOTSTRAP = 'openai.at_operations.paypal.bootstrap';
export const HANDLER_OPENAI_PAYPAL_PHONE_VERIFICATION = 'openai.at_operations.paypal.phone_verification';
export const HANDLER_OPENAI_PAYPAL_SIGNUP = 'openai.at_operations.paypal.signup';
export const HANDLER_OPENAI_PAYPAL_AUTHORIZE = 'openai.at_operations.paypal.authorize';
export const HANDLER_OPENAI_PAYPAL_RETURN = 'openai.at_operations.paypal.return';
export const HANDLER_OPENAI_PAYPAL_VERIFY = 'openai.at_operations.paypal.verify';

export const HANDLER_OPENAI_PROTOCOL_AT_OPERATIONS_REGISTRATION_SUCCESS =
  'openai.at_operations.protocol.registration_success';
export const HANDLER_OPENAI_FREE_REFRESH_DAYS = 'openai.at_operations.free_refresh_days';
export const HANDLER_OPENAI_BROWSER_AT_OPERATIONS_REGISTRATION_SUCCESS =
  'openai.at_operations.browser.registration_success';

export const OPENAI_PAYPAL_SETTING_PAYMENT_ENABLED = 'paymentEnabled';
export const OPENAI_AT_LINK_SETTING_COUNTRY = 'country';
export const OPENAI_AT_LINK_SETTING_ATTEMPTS = 'attempts';
export const OPENAI_AT_LINK_SETTING_PROXY_MODE = 'proxyMode';
export const OPENAI_AT_LINK_PROXY_MODE_FIXED = 'fixed';
export const OPENAI_AT_LINK_PROXY_MODE_ROTATE = 'rotate';
export const OPENAI_PAYPAL_SETTING_CARD_NUMBER = 'cardNumber';
export const OPENAI_PAYPAL_SETTING_CARD_EXPIRATION = 'cardExpiration';
export const OPENAI_PAYPAL_SETTING_CARD_SECURITY_CODE = 'cardSecurityCode';
export const OPENAI_PAYPAL_SETTING_CARD_TYPE = 'cardType';
export const OPENAI_PAYPAL_SETTING_CAPTCHA_API_URL = 'captchaApiUrl';
export const OPENAI_PAYPAL_SETTING_CAPTCHA_API_KEY = 'captchaApiKey';
export const OPENAI_AT_LINK_PROXY_SCOPE = 'linkProxy';
export const OPENAI_AT_SHORT_LINK_PAYMENT_PROXY_SCOPE = 'shortLinkPaymentProxy';
export const OPENAI_AT_SHORT_LINK_SETTING_PAYMENT_ENABLED = 'shortLinkPaymentEnabled';

export const OPENAI_STATE_PERSONAL_ACCESS_TOKEN = 'openai.access_token';
export const OPENAI_PAYPAL_STATE_STRIPE_LINK = 'openai.paypal.stripe_link';
export const OPENAI_PAYPAL_STATE_PAYPAL_URL = 'openai.paypal.result_url';
export const OPENAI_PAYPAL_STATE_BOOTSTRAP = 'openai.paypal.bootstrap';
export const OPENAI_PAYPAL_STATE_PROFILE = 'openai.paypal.profile';
export const OPENAI_PAYPAL_STATE_SIGNUP = 'openai.paypal.signup';
export const OPENAI_PAYPAL_STATE_AUTHORIZE = 'openai.paypal.authorize';
export const OPENAI_AT_LINK_STATE_ATTEMPT = 'openai.link.attempt';
export const OPENAI_AT_LINK_STATE_PROXY_POOL = 'openai.link.proxy_pool';
export const OPENAI_AT_LINK_STATE_ACTIVE_PROXY = 'openai.link.active_proxy';

export const ACCOUNT_FIELD_REGISTRATION_STATUS = 'registrationStatus';
export const ACCOUNT_FIELD_REGISTRATION_IP = 'registrationIp';
export const ACCOUNT_FIELD_REGISTRATION_COUNTRY = 'registrationCountry';
export const ACCOUNT_FIELD_REGISTRATION_IP_SOURCE = 'registrationIpSource';
export const ACCOUNT_FIELD_REGISTRATION_TIME = 'registrationTime';
export const ACCOUNT_FIELD_AUTHORIZATION_STATUS = 'authorizationStatus';
export const ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS = 'deactivationCheckStatus';
export const ACCOUNT_FIELD_JOINED_WORKSPACES = 'joinedWorkspaces';
export const ACCOUNT_FIELD_AUTHORIZED_WORKSPACES = 'authorizedWorkspaces';
export const ACCOUNT_FIELD_AT = 'at';
export const ACCOUNT_FIELD_PERSONAL_WORKSPACE_ID = 'personalWorkspaceId';
export const ACCOUNT_FIELD_BOUND_PHONE = 'boundPhone';
export const ACCOUNT_FIELD_PHONE_BINDING_STATUS = 'phoneBindingStatus';
export const ACCOUNT_FIELD_FREE_REFRESH_DAYS = 'freeRefreshDays';
export const ACCOUNT_FIELD_ZERO_PRICE_PRO = 'zeroPricePro';
export const ACCOUNT_FIELD_PAYMENT_SHORT_LINK = 'paymentShortLink';

export const ACCOUNT_REGISTRATION_PENDING = 'pending';
export const ACCOUNT_REGISTRATION_REGISTERED = 'registered';
export const ACCOUNT_REGISTRATION_EMPTY_ACCOUNT = 'empty_account';
export const ACCOUNT_REGISTRATION_BANNED = 'banned';
export const ACCOUNT_REGISTRATION_INVALID = 'invalid';
export const ACCOUNT_REGISTRATION_RATE_LIMITED = 'rate_limited';
export const ACCOUNT_REGISTRATION_MISSING_AC = 'missing_ac';
export const ACCOUNT_REGISTRATION_NO_MAIL = 'no_mail';

export const RUN_SUMMARY_COUNTER_BANNED = 'banned';
export const RUN_SUMMARY_COUNTER_RATE_LIMITED = 'rateLimited';

export const ACCOUNT_AUTHORIZATION_PENDING = 'pending';
export const ACCOUNT_AUTHORIZATION_AUTHORIZED = 'authorized';
export const ACCOUNT_AUTHORIZATION_FAILED = 'failed';
export const ACCOUNT_DEACTIVATION_CHECK_UNCHECKED = 'unchecked';
export const ACCOUNT_DEACTIVATION_CHECK_NORMAL = 'normal';
export const ACCOUNT_DEACTIVATION_CHECK_BANNED = 'banned';
export const ACCOUNT_DEACTIVATION_CHECK_FAILED = 'failed';
export const ACCOUNT_PHONE_BINDING_UNBOUND = 'unbound';
export const ACCOUNT_PHONE_BINDING_TEMPORARY = 'temporary';
export const ACCOUNT_PHONE_BINDING_UNKNOWN = 'unknown';
export const ACCOUNT_FREE_REFRESH_DAYS_UNKNOWN = 'unknown';
export const ACCOUNT_FREE_REFRESH_DAYS_7D = '7d';
export const ACCOUNT_FREE_REFRESH_DAYS_30D = '30d';
export const ACCOUNT_ZERO_PRICE_PRO_UNKNOWN = 'unknown';
export const ACCOUNT_ZERO_PRICE_PRO_FREE = 'free';
export const ACCOUNT_ZERO_PRICE_PRO_PAID = 'paid';

export const OPENAI_SIGNAL_ACCOUNT_REGISTERED = 'account_registered';
export const OPENAI_SIGNAL_REGISTRATION_NOT_REQUIRED = 'registration_not_required';
export const OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID = 'registration_session_invalid';
export const OPENAI_SIGNAL_OAUTH_SESSION_INVALID = 'oauth_session_invalid';
export const OPENAI_SIGNAL_AUTHORIZATION_EMAIL_REQUIRED = 'authorization_email_required';
export const OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED = 'oauth_workspace_required';
export const OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING = 'platform_callback_pending';
export const OPENAI_SIGNAL_AUTHORIZATION_LOGIN_REQUIRED = 'authorization_login_required';
export const OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED = 'authorization_registration_required';
export const OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED = 'phone_verification_required';
export const OPENAI_SIGNAL_OAUTH_WORKSPACE_CYCLE_DETECTED = 'oauth_workspace_cycle_detected';
export const OPENAI_SIGNAL_PLATFORM_ACCOUNT_STATE_READY = 'platform_account_state_ready';
export const OPENAI_SIGNAL_NO_DEACTIVATED_CHECK_ACCOUNT = 'no_deactivated_check_account';
export const OPENAI_SIGNAL_AT_READY = 'at_ready';
export const OPENAI_SIGNAL_AT_INVALID = 'at_invalid';
export const OPENAI_SIGNAL_PAYPAL_RELOGIN = 'paypal_relogin';
export const OPENAI_SIGNAL_LINK_RETRY = 'link_retry';
export const OPENAI_SIGNAL_PAYPAL_PAYMENT_SKIPPED = 'paypal_payment_skipped';

export const OPENAI_EXECUTION_RANGE_FULL = 'full';
export type OpenAIExecutionRangeAccountScope = 'registration' | 'oauth';

export interface OpenAIExecutionRangeSpec {
  id: string;
  label: string;
  accountScope: OpenAIExecutionRangeAccountScope;
  rejectSSO: boolean;
}

export function openAIExecutionRangeIsPayPal(rangeId: string): boolean {
  const normalized = rangeId.trim().toLowerCase();
  return (
    normalized === OPENAI_EXECUTION_RANGE_PAYPAL_STRIPE_LINK ||
    normalized === OPENAI_EXECUTION_RANGE_PAYPAL_FULL
  );
}

export function openAIExecutionRangeUsesCheckoutLink(rangeId: string): boolean {
  const normalized = rangeId.trim().toLowerCase();
  return (
    normalized === OPENAI_EXECUTION_RANGE_PAYPAL_STRIPE_LINK ||
    normalized === OPENAI_EXECUTION_RANGE_PAYPAL_FULL ||
    normalized === OPENAI_EXECUTION_RANGE_SHORT_LINK
  );
}

export function openAIExecutionRangeSpecFor(rangeId: string): OpenAIExecutionRangeSpec | undefined {
  const normalized = rangeId.trim().toLowerCase();
  switch (normalized) {
    case '':
    case OPENAI_EXECUTION_RANGE_FULL:
      return {
        id: OPENAI_EXECUTION_RANGE_FULL,
        label: '完整流程',
        accountScope: 'registration',
        rejectSSO: false,
      };
    case OPENAI_EXECUTION_RANGE_REGISTRATION_ONLY:
      return {
        id: OPENAI_EXECUTION_RANGE_REGISTRATION_ONLY,
        label: '仅注册',
        accountScope: 'registration',
        rejectSSO: true,
      };
    case OPENAI_EXECUTION_RANGE_REGISTRATION_PRO_PRICE:
      return {
        id: OPENAI_EXECUTION_RANGE_REGISTRATION_PRO_PRICE,
        label: '仅注册查价格',
        accountScope: 'registration',
        rejectSSO: true,
      };
    case OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY:
      return {
        id: OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY,
        label: '仅OAuth',
        accountScope: 'oauth',
        rejectSSO: false,
      };
    default:
      return undefined;
  }
}

export function openAIPayPalPaymentEnabled(values: Record<string, unknown> | undefined | null): boolean {
  if (!values) {
    return false;
  }
  const value = values[OPENAI_PAYPAL_SETTING_PAYMENT_ENABLED];
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    return value.trim().toLowerCase() === 'true';
  }
  return false;
}

export function openAIATShortLinkPaymentEnabled(values: Record<string, unknown> | undefined | null): boolean {
  if (!values) {
    return false;
  }
  const value = values[OPENAI_AT_SHORT_LINK_SETTING_PAYMENT_ENABLED];
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    return value.trim().toLowerCase() === 'true';
  }
  return false;
}

export function smsServiceCodes(): Record<string, string> {
  return {
    local: 'dr',
    'hero-sms': 'dr',
    smsbower: 'dr',
    '5sim': 'openai',
    nexsms: 'dr',
    'nexsms-v2': 'dr',
    'nexsms-premium': 'dr',
  };
}

export function parseOpenAIWorkspaceMap(value: string): Record<string, string> {
  const trimmed = value.trim();
  if (!trimmed) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('workspace map must be a JSON object');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('workspace map must be a JSON object');
  }
  const result: Record<string, string> = {};
  for (const [rawId, rawName] of Object.entries(parsed as Record<string, unknown>)) {
    const id = rawId.trim();
    if (!id) {
      throw new Error('workspace map contains empty workspace id');
    }
    if (typeof rawName !== 'string') {
      throw new Error('workspace map must be a JSON object');
    }
    result[id] = rawName.trim();
  }
  return result;
}
