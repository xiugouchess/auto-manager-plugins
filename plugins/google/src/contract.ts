// Contract constants and pure state/status resolution helpers for the google plugin.

export const TASK_TYPE_GOOGLE = 'google';
export const MODULE_GOOGLE = 'google';
export const PLUGIN_ID = MODULE_GOOGLE;
export const POOL = TASK_TYPE_GOOGLE;
export const SIGNAL_FAILED = 'failed';

export const WORKFLOW_BROWSER_LOGIN = 'browser_login';
export const WORKFLOW_PROTOCOL_LOGIN = 'protocol_login';
export const WORKFLOW_MUMU_LOGIN = 'mumu_login';
export const WORKFLOW_FAMILY_SETUP = 'family_setup';
export const WORKFLOW_FAMILY_PROTOCOL = 'family_protocol';
export const WORKFLOW_ANTIGRAVITY_APPEAL = 'antigravity_appeal';
export const WORKFLOW_GEMINI = 'gemini';
export const WORKFLOW_WORK_ACCOUNT = 'work_account';

export const NODE_INITIALIZE = 'initialize';
export const NODE_OPEN_LOGIN_PAGE = 'open-login-page';
export const NODE_FILL_IDENTIFIER = 'fill-identifier';
export const NODE_FILL_PASSWORD = 'fill-password';
export const NODE_HANDLE_TWO_FACTOR = 'handle-two-factor';
export const NODE_LOGIN_SUCCESS = 'login-success';
export const NODE_CHECK_REGION = 'check-region';
export const NODE_CHANGE_LANGUAGE = 'change-language';
export const NODE_CHANGE_COUNTRY = 'change-country';
export const NODE_CHECK_FAMILY = 'check-family';
export const NODE_CHECK_ANTIGRAVITY = 'check-antigravity';
export const NODE_CHECK_GCP = 'check-gcp';
export const NODE_CLEAR_SECURITY_ALERTS = 'clear-security-alerts';
export const NODE_REVOKE_ANTIGRAVITY = 'revoke-antigravity';
export const NODE_SIGNOUT_MOBILE_DEVICES = 'signout-mobile-devices';
export const NODE_CHANGE_PASSWORD = 'change-password';
export const NODE_CHANGE_TWO_FACTOR = 'change-two-factor';
export const NODE_ENSURE_TWO_FACTOR_ENABLED = 'ensure-two-factor-enabled';
export const NODE_OAUTH_OPEN_AUTHORIZATION = 'oauth-open-authorization';
export const NODE_OAUTH_CHOOSE_ACCOUNT = 'oauth-choose-account';
export const NODE_OAUTH_WARNING = 'oauth-warning';
export const NODE_OAUTH_CONSENT = 'oauth-consent';
export const NODE_OAUTH_CALLBACK = 'oauth-callback';
export const NODE_OAUTH_EXCHANGE = 'oauth-exchange';
export const NODE_OAUTH_SAVE = 'oauth-save';
export const NODE_ANTIGRAVITY_AUTHORIZE = 'antigravity-authorize';
export const NODE_COLAB_AUTHORIZE = 'colab-authorize';
export const NODE_WORKBUDDY_AUTHORIZE = 'workbuddy-authorize';
export const WORKBUDDY_AUTHORIZE_NODE_REF = 'workbuddy:authorize';
export const NODE_ANTIGRAVITY_APPEAL = 'antigravity-appeal';
export const NODE_AUTO_PROVISION = 'auto-provision';
export const NODE_KEEP_ALIVE = 'keep-alive';
export const NODE_COMPLETE = 'complete';

export const NODE_FAMILY_MANAGER_SETUP = 'family-manager-setup';
export const NODE_FAMILY_MEMBERS_JOIN = 'family-members-join';
export const NODE_FAMILY_MEMBER_ACCEPT = 'family-member-accept';
export const NODE_FAMILY_MANAGER_REMOVE = 'family-manager-remove';
export const NODE_FAMILY_MANAGER_DELETE = 'family-manager-delete';

export const NODE_GEMINI_INITIALIZE = 'gemini-initialize';
export const NODE_GEMINI_SETUP_DEVICE = 'gemini-setup-device';
export const NODE_GEMINI_SIGN_IN = 'gemini-sign-in';
export const NODE_GEMINI_INSTALL_APP = 'gemini-install-app';
export const NODE_GEMINI_ACTIVATE = 'gemini-activate';
export const NODE_GEMINI_COMPLETE = 'gemini-complete';

export const NODE_WORK_ACCOUNT_INITIALIZE = 'work-account-initialize';
export const NODE_WORK_ACCOUNT_SIGNUP_INFO = 'work-account-signup-info';
export const NODE_WORK_ACCOUNT_CHOOSE_DOMAIN = 'work-account-choose-domain';
export const NODE_WORK_ACCOUNT_CREATE_ADMIN = 'work-account-create-admin';
export const NODE_WORK_ACCOUNT_COMPLETE = 'work-account-complete';

export const HANDLER_INITIALIZE = 'google.browser_login.initialize';
export const HANDLER_OPEN_LOGIN_PAGE = 'google.browser_login.open_login_page';
export const HANDLER_FILL_IDENTIFIER = 'google.browser_login.fill_identifier';
export const HANDLER_FILL_PASSWORD = 'google.browser_login.fill_password';
export const HANDLER_HANDLE_TWO_FACTOR = 'google.browser_login.handle_two_factor';
export const HANDLER_LOGIN_SUCCESS = 'google.browser_login.login_success';
export const HANDLER_CHECK_REGION = 'google.browser_login.check_region';
export const HANDLER_CHANGE_LANGUAGE = 'google.browser_login.change_language';
export const HANDLER_CHANGE_COUNTRY = 'google.browser_login.change_country';
export const HANDLER_CHECK_FAMILY = 'google.browser_login.check_family';
export const HANDLER_CHECK_ANTIGRAVITY = 'google.browser_login.check_antigravity';
export const HANDLER_CHECK_GCP = 'google.browser_login.check_gcp';
export const HANDLER_CLEAR_SECURITY_ALERTS = 'google.browser_login.clear_security_alerts';
export const HANDLER_REVOKE_ANTIGRAVITY = 'google.browser_login.revoke_antigravity';
export const HANDLER_SIGNOUT_MOBILE_DEVICES = 'google.browser_login.signout_mobile_devices';
export const HANDLER_CHANGE_PASSWORD = 'google.browser_login.change_password';
export const HANDLER_CHANGE_TWO_FACTOR = 'google.browser_login.change_two_factor';
export const HANDLER_ENSURE_TWO_FACTOR_ENABLED = 'google.browser_login.ensure_two_factor_enabled';
export const HANDLER_OAUTH_OPEN_AUTHORIZATION = 'google.browser_login.oauth_open_authorization';
export const HANDLER_OAUTH_CHOOSE_ACCOUNT = 'google.browser_login.oauth_choose_account';
export const HANDLER_OAUTH_WARNING = 'google.browser_login.oauth_warning';
export const HANDLER_OAUTH_CONSENT = 'google.browser_login.oauth_consent';
export const HANDLER_OAUTH_CALLBACK = 'google.browser_login.oauth_callback';
export const HANDLER_OAUTH_EXCHANGE = 'google.browser_login.oauth_exchange';
export const HANDLER_OAUTH_SAVE = 'google.browser_login.oauth_save';
export const HANDLER_ANTIGRAVITY_AUTHORIZE = 'google.browser_login.antigravity_authorize';
export const HANDLER_COLAB_AUTHORIZE = 'google.browser_login.colab_authorize';
export const HANDLER_WORKBUDDY_AUTHORIZE = 'google.browser_login.workbuddy_authorize';
export const HANDLER_AUTO_PROVISION = 'google.browser_login.auto_provision';
export const HANDLER_KEEP_ALIVE = 'google.browser_login.keep_alive';
export const HANDLER_COMPLETE = 'google.browser_login.complete';

export const HANDLER_FAMILY_MANAGER_SETUP = 'google.family_setup.manager_setup';
export const HANDLER_FAMILY_MEMBERS_JOIN = 'google.family_setup.members_join';
export const HANDLER_FAMILY_MEMBER_ACCEPT = 'google.family_setup.member_accept';
export const HANDLER_FAMILY_MANAGER_REMOVE = 'google.family_setup.manager_remove';
export const HANDLER_FAMILY_MANAGER_DELETE = 'google.family_setup.manager_delete';

export const HANDLER_GEMINI_INITIALIZE = 'google.gemini.initialize';
export const HANDLER_GEMINI_SETUP_DEVICE = 'google.gemini.setup_device';
export const HANDLER_GEMINI_SIGN_IN = 'google.gemini.sign_in';
export const HANDLER_GEMINI_INSTALL_APP = 'google.gemini.install_app';
export const HANDLER_GEMINI_ACTIVATE = 'google.gemini.activate';
export const HANDLER_GEMINI_COMPLETE = 'google.gemini.complete';

export const HANDLER_WORK_ACCOUNT_INITIALIZE = 'google.work_account.initialize';
export const HANDLER_WORK_ACCOUNT_SIGNUP_INFO = 'google.work_account.signup_info';
export const HANDLER_WORK_ACCOUNT_CHOOSE_DOMAIN = 'google.work_account.choose_domain';
export const HANDLER_WORK_ACCOUNT_CREATE_ADMIN = 'google.work_account.create_admin';
export const HANDLER_WORK_ACCOUNT_COMPLETE = 'google.work_account.complete';

export const HANDLER_MUMU_INITIALIZE = 'google.mumu_login.initialize';
export const HANDLER_MUMU_OPEN_LOGIN_PAGE = 'google.mumu_login.open_login_page';
export const HANDLER_MUMU_FILL_IDENTIFIER = 'google.mumu_login.fill_identifier';
export const HANDLER_MUMU_FILL_PASSWORD = 'google.mumu_login.fill_password';
export const HANDLER_MUMU_HANDLE_TWO_FACTOR = 'google.mumu_login.handle_two_factor';
export const HANDLER_MUMU_LOGIN_SUCCESS = 'google.mumu_login.login_success';
export const HANDLER_MUMU_COMPLETE = 'google.mumu_login.complete';

export const HANDLER_PROTOCOL_INITIALIZE = 'google.protocol_login.initialize';
export const HANDLER_PROTOCOL_OPEN_LOGIN_PAGE = 'google.protocol_login.open_login_page';
export const HANDLER_PROTOCOL_FILL_IDENTIFIER = 'google.protocol_login.fill_identifier';
export const HANDLER_PROTOCOL_FILL_PASSWORD = 'google.protocol_login.fill_password';
export const HANDLER_PROTOCOL_HANDLE_TWO_FACTOR = 'google.protocol_login.handle_two_factor';
export const HANDLER_PROTOCOL_LOGIN_SUCCESS = 'google.protocol_login.login_success';
export const HANDLER_PROTOCOL_CHECK_REGION = 'google.protocol_login.check_region';
export const HANDLER_PROTOCOL_CHANGE_LANGUAGE = 'google.protocol_login.change_language';
export const HANDLER_PROTOCOL_CHANGE_COUNTRY = 'google.protocol_login.change_country';
export const HANDLER_PROTOCOL_CHECK_FAMILY = 'google.protocol_login.check_family';
export const HANDLER_PROTOCOL_CHECK_ANTIGRAVITY = 'google.protocol_login.check_antigravity';
export const HANDLER_PROTOCOL_CHECK_GCP = 'google.protocol_login.check_gcp';
export const HANDLER_PROTOCOL_CLEAR_SECURITY_ALERTS = 'google.protocol_login.clear_security_alerts';
export const HANDLER_PROTOCOL_REVOKE_ANTIGRAVITY = 'google.protocol_login.revoke_antigravity';
export const HANDLER_PROTOCOL_SIGNOUT_MOBILE_DEVICES = 'google.protocol_login.signout_mobile_devices';
export const HANDLER_PROTOCOL_CHANGE_PASSWORD = 'google.protocol_login.change_password';
export const HANDLER_PROTOCOL_CHANGE_TWO_FACTOR = 'google.protocol_login.change_two_factor';
export const HANDLER_PROTOCOL_ENSURE_TWO_FACTOR_ENABLED = 'google.protocol_login.ensure_two_factor_enabled';
export const HANDLER_PROTOCOL_OAUTH_OPEN_AUTHORIZATION = 'google.protocol_login.oauth_open_authorization';
export const HANDLER_PROTOCOL_OAUTH_CHOOSE_ACCOUNT = 'google.protocol_login.oauth_choose_account';
export const HANDLER_PROTOCOL_OAUTH_WARNING = 'google.protocol_login.oauth_warning';
export const HANDLER_PROTOCOL_OAUTH_CONSENT = 'google.protocol_login.oauth_consent';
export const HANDLER_PROTOCOL_OAUTH_CALLBACK = 'google.protocol_login.oauth_callback';
export const HANDLER_PROTOCOL_ANTIGRAVITY_AUTHORIZE = 'google.protocol_login.antigravity_authorize';
export const HANDLER_PROTOCOL_COLAB_AUTHORIZE = 'google.protocol_login.colab_authorize';
export const HANDLER_PROTOCOL_WORKBUDDY_AUTHORIZE = 'google.protocol_login.workbuddy_authorize';
export const HANDLER_PROTOCOL_ANTIGRAVITY_APPEAL = 'google.antigravity_appeal.submit';
export const HANDLER_PROTOCOL_KEEP_ALIVE = 'google.protocol_login.keep_alive';
export const HANDLER_PROTOCOL_COMPLETE = 'google.protocol_login.complete';

export const HANDLER_PROTOCOL_FAMILY_MANAGER_SETUP = 'google.family_protocol.manager_setup';
export const HANDLER_PROTOCOL_FAMILY_MEMBERS_JOIN = 'google.family_protocol.members_join';
export const HANDLER_PROTOCOL_FAMILY_MEMBER_ACCEPT = 'google.family_protocol.member_accept';
export const HANDLER_PROTOCOL_FAMILY_MANAGER_REMOVE = 'google.family_protocol.manager_remove';
export const HANDLER_PROTOCOL_FAMILY_MANAGER_DELETE = 'google.family_protocol.manager_delete';

export const RUNTIME_ACTION_CONTINUE = 'continue_login';
export const RUNTIME_SIGNAL_CONTINUE = 'continue_login';

export const MODULE_SETTING_MANUAL_ADD_OAUTH_MODE = 'manualAddOAuthMode';
export const MODULE_SETTING_MANUAL_ADD_OAUTH_CLIENT = 'manualAddOAuthClient';
export const MODULE_SETTING_MANUAL_ADD_CLIENT_ID = 'manualAddClientId';
export const MODULE_SETTING_MANUAL_ADD_CLIENT_SECRET = 'manualAddClientSecret';
export const MODULE_SETTING_RETRY_LOGIN_ON_ORIGINAL_EMAIL = 'retryLoginOnOriginalEmail';
export const MODULE_SETTING_LOGIN_ALLOW_SMS = 'loginAllowSMS';
export const MODULE_SETTING_APPEAL_CONTACT_DOMAIN = 'appealContactDomain';
export const MODULE_SETTING_QR_SWITCH_HK_PROXY = 'qrSwitchHKProxy';
export const PROXY_SCOPE_QR = 'qrProxy';
export const MODULE_SETTING_CHECK_REGION_ENABLED = 'checkRegionEnabled';
export const MODULE_SETTING_CHECK_PLAY_REGION_ENABLED = 'checkPlayRegionEnabled';
export const MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA = 'checkRegionFailOnChina';
export const MODULE_SETTING_CHANGE_LANGUAGE_ENABLED = 'changeLanguageEnabled';
export const MODULE_SETTING_CHANGE_COUNTRY_ENABLED = 'changeCountryEnabled';
export const MODULE_SETTING_CHANGE_COUNTRY_CODE = 'changeCountryCode';
export const MODULE_SETTING_CHANGE_COUNTRY_STATE = 'changeCountryState';
export const MODULE_SETTING_CHECK_PERSONAL_PLAN_ENABLED = 'checkPersonalPlanEnabled';
export const MODULE_SETTING_CHECK_FAMILY_COOLDOWN_ENABLED = 'checkFamilyCooldownEnabled';
export const MODULE_SETTING_CHECK_FAMILY_ENABLED = 'checkFamilyEnabled';
export const MODULE_SETTING_CHECK_ANTIGRAVITY_ENABLED = 'checkAntigravityEnabled';
export const MODULE_SETTING_ANTIGRAVITY_BAN_APPEAL_ENABLED = 'antigravityBanAppealEnabled';
export const MODULE_SETTING_CHECK_GCP_ENABLED = 'checkGcpEnabled';
export const MODULE_SETTING_CHECK_GCP_ENABLE_PLUGIN = 'checkGcpEnablePlugin';
export const MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED = 'clearSecurityAlertsEnabled';
export const MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED = 'revokeAntigravityEnabled';
export const MODULE_SETTING_SIGNOUT_MOBILE_DEVICES_ENABLED = 'signoutMobileDevicesEnabled';
export const MODULE_SETTING_SIGNOUT_BROWSER_SESSIONS_ENABLED = 'signoutBrowserSessionsEnabled';
export const MODULE_SETTING_PASSWORD_CHANGE_MODE = 'passwordChangeMode';
export const MODULE_SETTING_NEW_PASSWORD = 'newPassword';
export const MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED = 'twoFactorChangeEnabled';
export const MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED = 'twoFactorEnsureEnabled';
export const MODULE_SETTING_TWO_FACTOR_ALLOW_BIND_PHONE = 'twoFactorAllowBindPhone';
export const MODULE_SETTING_OAUTH_ENABLED = 'oauthEnabled';
export const MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED = 'antigravityAuthEnabled';
export const MODULE_SETTING_ANTIGRAVITY_SKIP_ACCOUNT_VERIFICATION = 'antigravitySkipAccountVerification';
export const MODULE_SETTING_COLAB_AUTH_ENABLED = 'colabAuthEnabled';
export const MODULE_SETTING_WORKBUDDY_AUTH_ENABLED = 'workBuddyAuthEnabled';
export const MODULE_SETTING_WORKBUDDY_GATEWAY_URL = 'workBuddyGatewayUrl';
export const MODULE_SETTING_WORKBUDDY_API_TOKEN = 'workBuddyApiToken';
export const MODULE_SETTING_WORKBUDDY_REGION = 'workBuddyRegion';
export const MODULE_SETTING_AUTO_PROVISION_ENABLED = 'autoProvisionEnabled';
export const MODULE_SETTING_AUTO_PROVISION_GATEWAY_URL = 'autoProvisionGatewayUrl';
export const MODULE_SETTING_AUTO_PROVISION_CARD_LINE = 'autoProvisionCardLine';
export const MODULE_SETTING_AUTO_PROVISION_VERIFY_ANTIGRAVITY = 'autoProvisionVerifyAntigravity';
export const MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED = 'keepAliveYouTubeEnabled';
export const MODULE_SETTING_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES = 'keepAliveYouTubeDurationMinutes';
export const MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ALLOW_SMS = 'keepAliveYouTubeAllowSMS';
export const MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH = 'keepAliveYouTubeNetworkFaultSwitch';
export const MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY = 'keepAliveYouTubeStickyProxyPolicy';
export const MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS = 'familyMemberAccounts';
export const MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE = 'familyJoinFailureMode';
export const MODULE_SETTING_FAMILY_PAYMENT_CARD = 'familyPaymentCard';
export const MODULE_SETTING_FAMILY_TARGET_REGION = 'familyTargetRegion';
export const MODULE_SETTING_GEMINI_ROUTE = 'geminiRoute';
export const MODULE_SETTING_GEMINI_CARDS = 'geminiCards';
export const MODULE_SETTING_GEMINI_TRIAL_SKU = 'geminiTrialSku';
export const MODULE_SETTING_GEMINI_EXPECT_AMOUNT = 'geminiExpectAmount';
export const MODULE_SETTING_WORK_ACCOUNT_DOMAIN_MODE = 'workAccountDomainMode';
export const MODULE_SETTING_WORK_ACCOUNT_COUNTRY = 'workAccountCountry';
export const MODULE_SETTING_WORK_ACCOUNT_DOMAIN = 'workAccountDomain';
export const MODULE_SETTING_WORK_ACCOUNT_USERNAME = 'workAccountUsername';
export const MODULE_SETTING_WORK_ACCOUNT_PASSWORD = 'workAccountPassword';
export const MODULE_SETTING_WORK_ACCOUNT_WHOIS_STREET_ADDRESS = 'workAccountWhoisStreetAddress';
export const MODULE_SETTING_WORK_ACCOUNT_WHOIS_POSTAL_CODE = 'workAccountWhoisPostalCode';
export const MODULE_SETTING_WORK_ACCOUNT_WHOIS_DISTRICT = 'workAccountWhoisDistrict';
export const MODULE_SETTING_WORK_ACCOUNT_WHOIS_PROVINCE = 'workAccountWhoisProvince';
export const MODULE_SETTING_WORK_ACCOUNT_WHOIS_PHONE_NUMBER = 'workAccountWhoisPhoneNumber';

export const WORK_ACCOUNT_DOMAIN_MODE_EXISTING = 'existing';
export const WORK_ACCOUNT_DOMAIN_MODE_NEW = 'new';

export const DEFAULT_WORK_ACCOUNT_COUNTRY = 'TR';
export const DEFAULT_WORK_ACCOUNT_WHOIS_STREET_ADDRESS = 'Istiklal Caddesi No 10';
export const DEFAULT_WORK_ACCOUNT_WHOIS_POSTAL_CODE = '34433';
export const DEFAULT_WORK_ACCOUNT_WHOIS_DISTRICT = 'Beyoglu';
export const DEFAULT_WORK_ACCOUNT_WHOIS_PROVINCE = 'İstanbul';
export const DEFAULT_WORK_ACCOUNT_WHOIS_PHONE_NUMBER = '5321234567';

export const GEMINI_ROUTE_US289 = 'us289';
export const GEMINI_ROUTE_DIRECT18 = 'direct18';
export const GEMINI_ROUTE_DIRECT18B = 'direct18b';
export const GEMINI_ROUTE_DIRECT18C = 'direct18c';
export const GEMINI_ROUTE_STACK = 'stack';
export const GEMINI_ROUTE_STACK13 = 'stack13';
export const GEMINI_ROUTE_STACK13CHECK = 'stack13check';

export const GEMINI_EXECUTION_RANGE_INSTALL = 'install';
export const GEMINI_EXECUTION_RANGE_ACTIVATE = 'activate';

export const DEFAULT_GEMINI_EXPECT_AMOUNT = '2.89';
export const DEFAULT_GEMINI_TRIAL_SKU = 'g1.30gb';
export const DEFAULT_GEMINI_BASE_SKU = 'g1.30gb';
export const DEFAULT_GEMINI_ADDON_SKU = 'g1.workspace_addon';
export const DEFAULT_GEMINI_ULTRA_SKU = 'g1.ai.pro';
export const DEFAULT_GEMINI_CARD_ZIP = '10001';

export const FAMILY_EXECUTION_RANGE_MANAGER = 'manager';
export const FAMILY_EXECUTION_RANGE_MEMBER = 'member';
export const FAMILY_EXECUTION_RANGE_REMOVE = 'remove';
export const FAMILY_EXECUTION_RANGE_DELETE = 'delete';

export const FAMILY_JOIN_FAILURE_MODE_OFF = 'off';
export const FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS = 'delete_payments';
export const FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY = 'switch_play_country';

export const MAX_FAMILY_MEMBER_COUNT = 5;

export const PASSWORD_CHANGE_MODE_OFF = 'off';
export const PASSWORD_CHANGE_MODE_AUTO = 'auto';
export const PASSWORD_CHANGE_MODE_MANUAL = 'manual';

export const MANUAL_ADD_OAUTH_MODE_AUTO = 'auto';
export const MANUAL_ADD_OAUTH_MODE_SELECT = 'select';
export const MANUAL_ADD_OAUTH_MODE_MANUAL = 'manual';

export const OAUTH_CLIENT_OPTIONS_SOURCE = 'googleOAuthClient';

export const DEFAULT_KEEP_ALIVE_YOUTUBE_DURATION_MINUTES = 600;
export const KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST = 'use_latest';
export const KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL = 'keep_initial';

export const SIGNAL_CONTINUE = 'continue';
export const SIGNAL_IDENTIFIER_REQUIRED = 'identifier_required';
export const SIGNAL_PASSWORD_REQUIRED = 'password_required';
export const SIGNAL_TWO_FACTOR_REQUIRED = 'two_factor_required';
export const SIGNAL_RETRY_LOGIN_REQUIRED = 'retry_login_required';
export const SIGNAL_LOGGED_IN = 'logged_in';
export const SIGNAL_CHECK_REGION_REQUIRED = 'check_region_required';
export const SIGNAL_CHANGE_LANGUAGE_REQUIRED = 'change_language_required';
export const SIGNAL_CHANGE_COUNTRY_REQUIRED = 'change_country_required';
export const SIGNAL_CHECK_FAMILY_REQUIRED = 'check_family_required';
export const SIGNAL_CHECK_ANTIGRAVITY_REQUIRED = 'check_antigravity_required';
export const SIGNAL_CHECK_GCP_REQUIRED = 'check_gcp_required';
export const SIGNAL_CLEAR_SECURITY_ALERTS_REQUIRED = 'clear_security_alerts_required';
export const SIGNAL_REVOKE_ANTIGRAVITY_REQUIRED = 'revoke_antigravity_required';
export const SIGNAL_SIGNOUT_MOBILE_DEVICES_REQUIRED = 'signout_mobile_devices_required';
export const SIGNAL_CHANGE_PASSWORD_REQUIRED = 'change_password_required';
export const SIGNAL_CHANGE_TWO_FACTOR_REQUIRED = 'change_two_factor_required';
export const SIGNAL_ENSURE_TWO_FACTOR_ENABLED_REQUIRED = 'ensure_two_factor_enabled_required';
export const SIGNAL_OAUTH_REQUIRED = 'oauth_required';
export const SIGNAL_ANTIGRAVITY_AUTH_REQUIRED = 'antigravity_auth_required';
export const SIGNAL_COLAB_AUTH_REQUIRED = 'colab_auth_required';
export const SIGNAL_WORKBUDDY_AUTH_REQUIRED = 'workbuddy_auth_required';
export const SIGNAL_ANTIGRAVITY_APPEAL_REQUIRED = 'antigravity_appeal_required';
export const SIGNAL_AUTO_PROVISION_REQUIRED = 'auto_provision_required';
export const SIGNAL_KEEP_ALIVE_REQUIRED = 'keep_alive_required';
export const SIGNAL_FAMILY_SETUP_REQUIRED = 'family_setup_required';
export const SIGNAL_FAMILY_MEMBERS_JOIN_REQUIRED = 'family_members_join_required';
export const SIGNAL_FAMILY_MEMBER_ACCEPT_REQUIRED = 'family_member_accept_required';
export const SIGNAL_FAMILY_REMOVE_REQUIRED = 'family_remove_required';
export const SIGNAL_FAMILY_DELETE_REQUIRED = 'family_delete_required';
export const SIGNAL_GEMINI_SETUP_DEVICE_REQUIRED = 'gemini_setup_device_required';
export const SIGNAL_GEMINI_SIGN_IN_REQUIRED = 'gemini_sign_in_required';
export const SIGNAL_GEMINI_INSTALL_APP_REQUIRED = 'gemini_install_app_required';
export const SIGNAL_GEMINI_ACTIVATE_REQUIRED = 'gemini_activate_required';
export const SIGNAL_COMPLETE_REQUIRED = 'complete_required';
export const SIGNAL_ACCOUNT_SELECTION_REQUIRED = 'account_selection_required';
export const SIGNAL_OAUTH_WARNING_REQUIRED = 'oauth_warning_required';
export const SIGNAL_OAUTH_CONSENT_REQUIRED = 'oauth_consent_required';
export const SIGNAL_OAUTH_CALLBACK_READY = 'oauth_callback_ready';

export const ACCOUNT_FIELD_RISK_STATUS = 'status';
export const ACCOUNT_FIELD_SECURITY_STATUS = 'security_status';
export const ACCOUNT_FIELD_SECURITY_RISK_STATUS = 'security_risk_status';
export const ACCOUNT_FIELD_ANTIGRAVITY_STATUS = 'antigravity_status';
export const ACCOUNT_FIELD_ANTIGRAVITY_VERIFICATION_STATUS = 'antigravity_verification_status';
export const ACCOUNT_FIELD_GCP_VERIFICATION_STATUS = 'gcp_verification_status';
export const ACCOUNT_FIELD_GMAIL_STATUS = 'gmail_status';
export const ACCOUNT_FIELD_ANTIGRAVITY_RT = 'antigravity_rt';
export const ACCOUNT_FIELD_COLAB_RT = 'colab_rt';
export const ACCOUNT_FIELD_FAMILY_ROLE = 'family_role';
export const ACCOUNT_FIELD_FAMILY_GROUP = 'family_group';
export const ACCOUNT_FIELD_FAMILY_PLAN = 'family_plan';
export const ACCOUNT_FIELD_ACCOUNT_PLAN = 'account_plan';
export const ACCOUNT_FIELD_FAMILY_JOINED_AT = 'family_joined_at';
export const ACCOUNT_FIELD_FAMILY_HISTORY = 'family_history';
export const ACCOUNT_FIELD_PLAY_REGION = 'play_region';
export const ACCOUNT_FIELD_ACCOUNT_REGION = 'account_region';
export const ACCOUNT_FIELD_CONTACT_EMAIL = 'contact_email';
export const ACCOUNT_FIELD_APPEAL_SUBMITTED_AT = 'appeal_submitted_at';
export const ACCOUNT_FIELD_ANTIGRAVITY_BAN_COUNT = 'antigravity_ban_count';
export const ACCOUNT_FIELD_ANTIGRAVITY_BANNED_AT = 'antigravity_banned_at';
export const ACCOUNT_FIELD_ANTIGRAVITY_APPEAL_SUBMITTED_AT = 'antigravity_appeal_submitted_at';
export const ACCOUNT_FIELD_PROXY_SOURCE = 'proxySource';
export const ACCOUNT_FIELD_PROXY_IDENTITY = 'proxyIdentity';

export const OAUTH_CLIENT_STATUS_NORMAL = 'normal';

export const ACCOUNT_FAMILY_ROLE_UNJOINED = 'unjoined';
export const ACCOUNT_FAMILY_ROLE_MANAGER = 'manager';
export const ACCOUNT_FAMILY_ROLE_MEMBER = 'member';

export const ACCOUNT_FAMILY_PLAN_UNKNOWN = 'unknown';
export const ACCOUNT_FAMILY_PLAN_NONE = 'none';
export const ACCOUNT_FAMILY_PLAN_PRO = 'pro';
export const ACCOUNT_FAMILY_PLAN_ULTRA = 'ultra';
export const ACCOUNT_FAMILY_PLAN_STORAGE = 'storage';

export const ACCOUNT_RISK_STATUS_NORMAL = 'normal';
export const ACCOUNT_RISK_STATUS_PHONE_VERIFICATION = 'phone_verification_required';
export const ACCOUNT_RISK_STATUS_ORIGINAL_PHONE_REQUIRED = 'original_phone_required';
export const ACCOUNT_RISK_STATUS_FACE_VERIFICATION = 'face_verification_required';
export const ACCOUNT_RISK_STATUS_POST_LOGIN_FACE = 'post_login_face_verification_required';
export const ACCOUNT_RISK_STATUS_LOGIN_RISK_CONTROLLED = 'login_risk_controlled';
export const ACCOUNT_RISK_STATUS_RISK_CONTROLLED = 'risk_controlled';
export const ACCOUNT_RISK_STATUS_BANNED = 'banned';

export const ACCOUNT_SECURITY_STATUS_NEED_CHANGE_2FA = 'need_change_2fa';
export const ACCOUNT_SECURITY_STATUS_NEED_CHANGE_PASSWORD = 'need_change_password';
export const ACCOUNT_SECURITY_STATUS_NEED_SIGNOUT_DEVICES = 'need_signout_devices';

export const ACCOUNT_SECURITY_RISK_PWD_IDENTITY_RISK = 'pwd_identity_risk';
export const ACCOUNT_SECURITY_RISK_PWD_ORIGINAL_PHONE = 'pwd_original_phone';
export const ACCOUNT_SECURITY_RISK_PWD_MANUAL_CONFIRM = 'pwd_manual_confirm';
export const ACCOUNT_SECURITY_RISK_TWO_FA_IDENTITY_RISK = 'twofa_identity_risk';
export const ACCOUNT_SECURITY_RISK_TWO_FA_ORIGINAL_PHONE = 'twofa_original_phone';
export const ACCOUNT_SECURITY_RISK_TWO_FA_BIND_PHONE = 'twofa_bind_phone';
export const ACCOUNT_SECURITY_RISK_TWO_FA_MANUAL_CONFIRM = 'twofa_manual_confirm';
export const ACCOUNT_SECURITY_RISK_DEVICE_SIGNOUT_RISK = 'device_signout_risk';
export const ACCOUNT_SECURITY_RISK_UNUSUAL_ACTIVITY = 'unusual_activity';

export const ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN = 'unknown';
export const ACCOUNT_ANTIGRAVITY_STATUS_NOT_BANNED = 'not_banned';
export const ACCOUNT_ANTIGRAVITY_STATUS_NORMAL = 'normal';
export const ACCOUNT_ANTIGRAVITY_STATUS_RISK_CONTROLLED = 'risk_controlled';
export const ACCOUNT_ANTIGRAVITY_STATUS_UNVERIFIED = 'unverified';
export const ACCOUNT_ANTIGRAVITY_STATUS_FIRST_REQUIRED = 'first_verification_required';
export const ACCOUNT_ANTIGRAVITY_STATUS_SECOND_REQUIRED = 'second_verification_required';
export const ACCOUNT_ANTIGRAVITY_STATUS_CANNOT_DOWNGRADE = 'cannot_downgrade_verification';
export const ACCOUNT_ANTIGRAVITY_STATUS_ORIGINAL_PHONE_LOGIN = 'original_phone_login_required';
export const ACCOUNT_ANTIGRAVITY_STATUS_FAMILY_MANAGER_BANNED = 'family_manager_banned';
export const ACCOUNT_ANTIGRAVITY_STATUS_BANNED = 'banned';

export const ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_UNKNOWN = 'unknown';
export const ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_NORMAL = 'normal';
export const ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_VERIFIED_SECOND_PENDING = 'first_verified_second_pending';
export const ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_SECOND_VERIFIED_FIRST_PENDING = 'second_verified_first_pending';
export const ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_REQUIRED = 'first_verification_required';
export const ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_SECOND_REQUIRED = 'second_verification_required';
export const ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_CANNOT_DOWNGRADE = 'cannot_downgrade_verification';
export const ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_UNVERIFIED = 'unverified';

export const ACCOUNT_GCP_VERIFICATION_STATUS_UNKNOWN = 'unknown';
export const ACCOUNT_GCP_VERIFICATION_STATUS_VERIFIED = 'verified';
export const ACCOUNT_GCP_VERIFICATION_STATUS_UNVERIFIED = 'unverified';

export const ACCOUNT_GMAIL_STATUS_NORMAL = 'normal';
export const ACCOUNT_GMAIL_STATUS_BANNED = 'banned';

export const ACCOUNT_REGION_UNKNOWN = 'unknown';
export const ACCOUNT_PLAY_REGION_UNKNOWN = 'unknown';
export const ACCOUNT_PLAY_REGION_NONE = 'none';

export const WORKBUDDY_DEFAULT_REGION = 'SG';

export function antigravityStatusLabel(status: string): string {
  switch (String(status ?? '').trim()) {
    case ACCOUNT_ANTIGRAVITY_STATUS_NOT_BANNED:
      return '未封禁';
    case ACCOUNT_ANTIGRAVITY_STATUS_NORMAL:
      return '正常';
    case ACCOUNT_ANTIGRAVITY_STATUS_RISK_CONTROLLED:
      return '风控';
    case ACCOUNT_ANTIGRAVITY_STATUS_UNVERIFIED:
      return '未过验证';
    case ACCOUNT_ANTIGRAVITY_STATUS_FIRST_REQUIRED:
      return '需一验';
    case ACCOUNT_ANTIGRAVITY_STATUS_SECOND_REQUIRED:
      return '需二验';
    case ACCOUNT_ANTIGRAVITY_STATUS_CANNOT_DOWNGRADE:
      return '无法降级验证';
    case ACCOUNT_ANTIGRAVITY_STATUS_ORIGINAL_PHONE_LOGIN:
      return '需原手机登录';
    case ACCOUNT_ANTIGRAVITY_STATUS_FAMILY_MANAGER_BANNED:
      return '家庭管理员封禁';
    case ACCOUNT_ANTIGRAVITY_STATUS_BANNED:
      return '封禁';
    default:
      return '未知';
  }
}

export function resolveAntigravityCheckStatus(
  current: string,
  banned: boolean,
  familyManagerRestricted: boolean,
): [string, boolean] {
  let cur = String(current ?? '').trim();
  if (!cur) cur = ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN;
  if (banned) {
    return [ACCOUNT_ANTIGRAVITY_STATUS_BANNED, cur !== ACCOUNT_ANTIGRAVITY_STATUS_BANNED];
  }
  if (familyManagerRestricted) {
    return [
      ACCOUNT_ANTIGRAVITY_STATUS_FAMILY_MANAGER_BANNED,
      cur !== ACCOUNT_ANTIGRAVITY_STATUS_FAMILY_MANAGER_BANNED,
    ];
  }
  switch (cur) {
    case ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN:
    case ACCOUNT_ANTIGRAVITY_STATUS_FAMILY_MANAGER_BANNED:
      return [ACCOUNT_ANTIGRAVITY_STATUS_NOT_BANNED, true];
    case ACCOUNT_ANTIGRAVITY_STATUS_BANNED:
      return [ACCOUNT_ANTIGRAVITY_STATUS_NORMAL, true];
    default:
      return [cur, false];
  }
}

export function resolveAntigravityBanHistoryUpdate(
  prevStatus: string,
  nextStatus: string,
  prevCount: string,
  prevBannedAt: string,
  now: string,
): { nextCount: string; nextBannedAt: string; changed: boolean } {
  const prevC = String(prevCount ?? '').trim();
  const prevB = String(prevBannedAt ?? '').trim();
  const nowStr = String(now ?? '').trim();
  if (String(nextStatus ?? '').trim() !== ACCOUNT_ANTIGRAVITY_STATUS_BANNED) {
    return { nextCount: prevC, nextBannedAt: prevB, changed: false };
  }
  let parsed = Number.parseInt(prevC, 10);
  if (!Number.isFinite(parsed) || parsed < 0 || !/^\d+$/.test(prevC)) {
    parsed = 0;
  }
  if (String(prevStatus ?? '').trim() !== ACCOUNT_ANTIGRAVITY_STATUS_BANNED) {
    const nextCount = String(parsed + 1);
    const nextBannedAt = nowStr;
    return {
      nextCount,
      nextBannedAt,
      changed: nextCount !== prevC || nextBannedAt !== prevB,
    };
  }
  const nextCount = parsed <= 0 ? '1' : prevC;
  const nextBannedAt = prevB || nowStr;
  return {
    nextCount,
    nextBannedAt,
    changed: nextCount !== prevC || nextBannedAt !== prevB,
  };
}

export function hasAppealedCurrentAntigravityBan(bannedAt: string, appealSubmittedAt: string): boolean {
  const b = String(bannedAt ?? '').trim();
  const a = String(appealSubmittedAt ?? '').trim();
  if (!b || !a) return false;
  return a >= b;
}

export function antigravityVerificationStatusLabel(status: string): string {
  switch (String(status ?? '').trim()) {
    case ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_NORMAL:
      return '正常';
    case ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_VERIFIED_SECOND_PENDING:
      return '已过一验未过二验';
    case ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_SECOND_VERIFIED_FIRST_PENDING:
      return '已过二验未过一验';
    case ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_REQUIRED:
      return '需一验';
    case ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_SECOND_REQUIRED:
      return '需二验';
    case ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_CANNOT_DOWNGRADE:
      return '无法降级验证';
    case ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_UNVERIFIED:
      return '未过验证';
    default:
      return '未知';
  }
}

export function resolveAntigravityVerificationStatusUpdate(
  current: string,
  next: string,
): [string, boolean] {
  let cur = String(current ?? '').trim();
  if (!cur) cur = ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_UNKNOWN;
  const target = String(next ?? '').trim();
  if (!target) return [cur, false];
  if (cur === ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_NORMAL) return [cur, false];
  if (cur === target) return [cur, false];
  return [target, true];
}

export function smsServiceCodes(): Record<string, string> {
  return {
    local: 'go',
    '5sim': 'google',
    'hero-sms': 'go',
    smsbower: 'go',
    nexsms: 'go',
    'nexsms-v2': 'go',
    'nexsms-premium': 'go',
  };
}

export function isGoogleAccountWorkflow(workflow: string): boolean {
  return workflow === WORKFLOW_BROWSER_LOGIN || workflow === WORKFLOW_PROTOCOL_LOGIN;
}

export function isGoogleFamilyWorkflow(workflow: string): boolean {
  return workflow === WORKFLOW_FAMILY_SETUP || workflow === WORKFLOW_FAMILY_PROTOCOL;
}

export function isGoogleProtocolWorkflow(workflow: string): boolean {
  return (
    workflow === WORKFLOW_PROTOCOL_LOGIN ||
    workflow === WORKFLOW_FAMILY_PROTOCOL ||
    workflow === WORKFLOW_ANTIGRAVITY_APPEAL
  );
}
