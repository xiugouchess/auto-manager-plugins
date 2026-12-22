import { POOL } from '@am/compat';

export const TASK_TYPE_WORKBUDDY = 'workbuddy';
export const MODULE_WORKBUDDY = 'workbuddy';

export const WORKFLOW_AUTHORIZE = 'authorize';

export const NODE_INITIALIZE = 'initialize';
export const NODE_AUTHORIZE_STEP = 'workbuddy-authorize';
export const NODE_AUTHORIZE_EXPORTED = 'authorize';
export const NODE_COMPLETE = 'complete';

export const PUBLIC_NODE_AUTHORIZE = 'workbuddy:authorize';

export const HANDLER_INITIALIZE = 'workbuddy.authorize.initialize';
export const HANDLER_AUTHORIZE = 'workbuddy.authorize';
export const HANDLER_COMPLETE = 'workbuddy.authorize.complete';

export const SIGNAL_OK = 'ok';
export const SIGNAL_AUTHORIZED = 'authorized';
export const SIGNAL_ALREADY_AUTHORIZED = 'already_authorized';
export const SIGNAL_FAILED = 'failed';

export const MODULE_SETTING_GATEWAY_URL = 'workBuddyGatewayUrl';
export const MODULE_SETTING_API_TOKEN = 'workBuddyApiToken';
export const MODULE_SETTING_REGION = 'workBuddyRegion';
export const MODULE_SETTING_LOGIN_METHOD = 'workBuddyLoginMethod';

export const ACCOUNT_PLUGIN_ID = 'workbuddy';
export const ACCOUNT_PLUGIN_GROUP = 'WorkBuddy';
export const ACCOUNT_FIELD_AUTHORIZATION_STATUS = 'authorizationStatus';
export const ACCOUNT_FIELD_UID = 'uid';
export const ACCOUNT_FIELD_REGION = 'region';
export const ACCOUNT_FIELD_AUTHORIZED_AT = 'authorizedAt';

export const AUTHORIZATION_STATUS_PENDING = 'pending';
export const AUTHORIZATION_STATUS_AUTHORIZED = 'authorized';
export const AUTHORIZATION_STATUS_FAILED = 'failed';

export const REALM_GLOBAL = 'global';
export const REALM_CN = 'cn';
export const DEFAULT_REALM = REALM_GLOBAL;
export const DEFAULT_REGION = 'SG';

export const LOGIN_METHOD_GOOGLE = 'google';
export const LOGIN_METHOD_EMAIL = 'email';

export const INPUT_GATEWAY_URL = 'gatewayUrl';
export const INPUT_API_TOKEN = 'apiToken';
export const INPUT_REGION = 'region';
export const INPUT_LOGIN_METHOD = 'loginMethod';
export const INPUT_POOL = 'pool';
export const INPUT_ACCOUNT_ID = 'accountId';
export const INPUT_EMAIL = 'email';
export const INPUT_ACCOUNT_EMAIL = 'accountEmail';
export const INPUT_PLUGIN_DATA = 'pluginData';
export const INPUT_BORROW_BROWSER = 'borrowBrowser';
export const INPUT_EXECUTION_KIND = 'executionKind';

export const SUPPORTED_ACCOUNT_POOLS: readonly string[] = [
  POOL.GOOGLE,
  POOL.OUTLOOK,
  POOL.OUTLOOK_ALIAS,
  POOL.QQ,
  POOL.QQ_ALIAS,
  POOL.CLOUDFLARE,
  POOL.ICLOUD,
  POOL.UMGC,
];

export const AUTHORIZE_INPUT_FIELDS: string[] = [
  INPUT_GATEWAY_URL,
  INPUT_API_TOKEN,
  INPUT_REGION,
  INPUT_LOGIN_METHOD,
  INPUT_POOL,
  INPUT_ACCOUNT_ID,
  INPUT_EMAIL,
  INPUT_ACCOUNT_EMAIL,
  INPUT_PLUGIN_DATA,
  INPUT_BORROW_BROWSER,
  INPUT_EXECUTION_KIND,
];
