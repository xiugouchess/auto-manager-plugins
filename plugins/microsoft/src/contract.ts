export const TASK_TYPE_MICROSOFT = 'microsoft';
export const MODULE_MICROSOFT = 'microsoft';

export const WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN = 'outlook_auto_refresh_token';
export const WORKFLOW_OUTLOOK_CREATE_ALIAS = 'outlook_create_alias';
export const WORKFLOW_OUTLOOK_REAUTHORIZE = 'outlook_reauthorize';
export const WORKFLOW_OUTLOOK_TOKEN_CHECK = 'outlook_token_check';

export const NODE_OUTLOOK_REFRESH_TOKEN = 'outlook-refresh-token';
export const NODE_OUTLOOK_REFRESH_TOKEN_COMPLETE = 'outlook-refresh-token-complete';
export const NODE_OUTLOOK_ALIAS_INITIALIZE = 'outlook-alias-initialize';
export const NODE_OUTLOOK_ALIAS_OPEN_ADD_PAGE = 'outlook-alias-open-add-page';
export const NODE_OUTLOOK_ALIAS_SIGN_IN = 'outlook-alias-sign-in';
export const NODE_OUTLOOK_ALIAS_SET_RECOVERY_EMAIL = 'outlook-alias-set-recovery-email';
export const NODE_OUTLOOK_ALIAS_CREATE = 'outlook-alias-create';
export const NODE_OUTLOOK_ALIAS_COMPLETE = 'outlook-alias-complete';

export const NODE_OUTLOOK_REAUTHORIZE_INITIALIZE = 'outlook-reauthorize-initialize';
export const NODE_OUTLOOK_REAUTHORIZE_OPEN_AUTHORIZE = 'outlook-reauthorize-open-authorize';
export const NODE_OUTLOOK_REAUTHORIZE_FILL_EMAIL = 'outlook-reauthorize-fill-email';
export const NODE_OUTLOOK_REAUTHORIZE_FILL_PASSWORD = 'outlook-reauthorize-fill-password';
export const NODE_OUTLOOK_REAUTHORIZE_VERIFY_IDENTITY = 'outlook-reauthorize-verify-identity';
export const NODE_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN = 'outlook-reauthorize-keep-signed-in';
export const NODE_OUTLOOK_REAUTHORIZE_CONSENT = 'outlook-reauthorize-consent';
export const NODE_OUTLOOK_REAUTHORIZE_CALLBACK = 'outlook-reauthorize-callback';
export const NODE_OUTLOOK_REAUTHORIZE_EXCHANGE = 'outlook-reauthorize-exchange';
export const NODE_OUTLOOK_REAUTHORIZE_COMPLETE = 'outlook-reauthorize-complete';

export const NODE_OUTLOOK_TOKEN_CHECK = 'outlook-token-check';
export const NODE_OUTLOOK_TOKEN_CHECK_COMPLETE = 'outlook-token-check-complete';

export const HANDLER_OUTLOOK_REFRESH_TOKEN = 'microsoft.outlook.refresh_token';
export const HANDLER_OUTLOOK_REFRESH_TOKEN_COMPLETE = 'microsoft.outlook.refresh_token.complete';
export const HANDLER_OUTLOOK_ALIAS_INITIALIZE = 'microsoft.outlook.alias.initialize';
export const HANDLER_OUTLOOK_ALIAS_OPEN_ADD_PAGE = 'microsoft.outlook.alias.open_add_page';
export const HANDLER_OUTLOOK_ALIAS_SIGN_IN = 'microsoft.outlook.alias.sign_in';
export const HANDLER_OUTLOOK_ALIAS_SET_RECOVERY_EMAIL = 'microsoft.outlook.alias.set_recovery_email';
export const HANDLER_OUTLOOK_ALIAS_CREATE = 'microsoft.outlook.alias.create';
export const HANDLER_OUTLOOK_ALIAS_COMPLETE = 'microsoft.outlook.alias.complete';

export const HANDLER_OUTLOOK_REAUTHORIZE_INITIALIZE = 'microsoft.outlook.reauthorize.initialize';
export const HANDLER_OUTLOOK_REAUTHORIZE_OPEN_AUTHORIZE = 'microsoft.outlook.reauthorize.open_authorize';
export const HANDLER_OUTLOOK_REAUTHORIZE_FILL_EMAIL = 'microsoft.outlook.reauthorize.fill_email';
export const HANDLER_OUTLOOK_REAUTHORIZE_FILL_PASSWORD = 'microsoft.outlook.reauthorize.fill_password';
export const HANDLER_OUTLOOK_REAUTHORIZE_VERIFY_IDENTITY = 'microsoft.outlook.reauthorize.verify_identity';
export const HANDLER_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN = 'microsoft.outlook.reauthorize.keep_signed_in';
export const HANDLER_OUTLOOK_REAUTHORIZE_CONSENT = 'microsoft.outlook.reauthorize.consent';
export const HANDLER_OUTLOOK_REAUTHORIZE_CALLBACK = 'microsoft.outlook.reauthorize.callback';
export const HANDLER_OUTLOOK_REAUTHORIZE_EXCHANGE = 'microsoft.outlook.reauthorize.exchange';
export const HANDLER_OUTLOOK_REAUTHORIZE_COMPLETE = 'microsoft.outlook.reauthorize.complete';

export const HANDLER_OUTLOOK_TOKEN_CHECK = 'microsoft.outlook.token_check';
export const HANDLER_OUTLOOK_TOKEN_CHECK_COMPLETE = 'microsoft.outlook.token_check.complete';

export const SIGNAL_OUTLOOK_ALIAS_SIGN_IN_REQUIRED = 'outlook_alias_sign_in_required';
export const SIGNAL_OUTLOOK_ALIAS_RECOVERY_EMAIL_NEEDED = 'outlook_alias_recovery_email_needed';
export const SIGNAL_OUTLOOK_ALIAS_ADD_PAGE_READY = 'outlook_alias_add_page_ready';
export const SIGNAL_OUTLOOK_ALIAS_ADD_AGAIN = 'outlook_alias_add_again';

export const SIGNAL_OUTLOOK_REAUTHORIZE_EMAIL_REQUIRED = 'outlook_reauthorize_email_required';
export const SIGNAL_OUTLOOK_REAUTHORIZE_PASSWORD_REQUIRED = 'outlook_reauthorize_password_required';
export const SIGNAL_OUTLOOK_REAUTHORIZE_VERIFY_REQUIRED = 'outlook_reauthorize_verify_required';
export const SIGNAL_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN = 'outlook_reauthorize_keep_signed_in';
export const SIGNAL_OUTLOOK_REAUTHORIZE_CONSENT_REQUIRED = 'outlook_reauthorize_consent_required';
export const SIGNAL_OUTLOOK_REAUTHORIZE_CALLBACK_READY = 'outlook_reauthorize_callback_ready';
export const SIGNAL_OUTLOOK_REAUTHORIZE_ACCOUNT_DELETED = 'outlook_reauthorize_account_deleted';

export const ACCOUNT_FIELD_FIRST_LOGIN_IP = 'firstLoginIp';
export const ACCOUNT_FIELD_LAST_LOGIN_IP = 'lastLoginIp';

export const MODULE_SETTING_TOKEN_EXPIRY_DAYS = 'outlookTokenExpiryDays';
export const MODULE_SETTING_TOKEN_REFRESH_ADVANCE_DAYS = 'outlookTokenRefreshAdvanceDays';
export const MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN = 'outlookAliasRecoveryDomain';

export const DEFAULT_TOKEN_EXPIRY_DAYS = 30;
export const DEFAULT_TOKEN_REFRESH_ADVANCE_DAYS = 7;
export const MAX_TOKEN_EXPIRY_DAYS = 3650;
export const MAX_TOKEN_REFRESH_ADVANCE_DAYS = MAX_TOKEN_EXPIRY_DAYS - 1;
export const DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS = 120;
