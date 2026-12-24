import type { TaskNodeRegistration } from '@am/sdk';
import {
  HANDLER_OPENAI_BROWSER_AT_OPERATIONS_INITIALIZE,
  HANDLER_OPENAI_BROWSER_AT_OPERATIONS_REGISTRATION_SUCCESS,
  HANDLER_OPENAI_BROWSER_COMPLETE,
  HANDLER_OPENAI_BROWSER_CONFIRM_OAUTH_WORKSPACE,
  HANDLER_OPENAI_BROWSER_FILL_AUTHORIZATION_LOGIN,
  HANDLER_OPENAI_BROWSER_FILL_AUTHORIZATION_REGISTRATION,
  HANDLER_OPENAI_BROWSER_FILL_LOGIN_INFORMATION,
  HANDLER_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION,
  HANDLER_OPENAI_BROWSER_IDENTITY_AUTHORIZATION,
  HANDLER_OPENAI_BROWSER_INITIALIZE,
  HANDLER_OPENAI_BROWSER_K12_AUTHORIZATION,
  HANDLER_OPENAI_BROWSER_K12_JOIN,
  HANDLER_OPENAI_BROWSER_K12_SESSION,
  HANDLER_OPENAI_BROWSER_OPEN_REGISTRATION,
  HANDLER_OPENAI_BROWSER_PHONE_VERIFICATION,
  HANDLER_OPENAI_BROWSER_PLATFORM_CALLBACK_VERIFICATION,
  HANDLER_OPENAI_BROWSER_PREPARE_AT,
  HANDLER_OPENAI_BROWSER_REFRESH_OAUTH_URL,
  HANDLER_OPENAI_BROWSER_REGISTRATION_SUCCESS,
  HANDLER_OPENAI_BROWSER_SELECT_AUTHORIZATION_ACCOUNT,
  HANDLER_OPENAI_BROWSER_SUBMIT_AUTHORIZATION_EMAIL,
  HANDLER_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL,
  HANDLER_OPENAI_BROWSER_TEAM_AUTHORIZATION,
  HANDLER_OPENAI_BROWSER_TEAM_CREATE_CODEX_TOKEN,
  HANDLER_OPENAI_BROWSER_TEAM_JOIN,
  HANDLER_OPENAI_BROWSER_TEAM_SESSION,
  HANDLER_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL,
  HANDLER_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
  HANDLER_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE,
  HANDLER_OPENAI_DEACTIVATED_CHECK_COMPLETE,
  HANDLER_OPENAI_EXTRACT_SHORT_LINK,
  HANDLER_OPENAI_FREE_REFRESH_DAYS,
  HANDLER_OPENAI_PAYPAL_AUTHORIZE,
  HANDLER_OPENAI_PAYPAL_BOOTSTRAP,
  HANDLER_OPENAI_PAYPAL_EXTRACT_LINK,
  HANDLER_OPENAI_PAYPAL_GENERATE_STRIPE_LINK,
  HANDLER_OPENAI_PAYPAL_PHONE_VERIFICATION,
  HANDLER_OPENAI_PAYPAL_PREPARE_LINK_PROXY,
  HANDLER_OPENAI_PAYPAL_RETURN,
  HANDLER_OPENAI_PAYPAL_SIGNUP,
  HANDLER_OPENAI_PAYPAL_VERIFY,
  HANDLER_OPENAI_PLATFORM_ACCOUNT_PROCESSING,
  HANDLER_OPENAI_PREPARE_LINK_PROXY,
  HANDLER_OPENAI_PROTOCOL_AT_OPERATIONS_INITIALIZE,
  HANDLER_OPENAI_PROTOCOL_AT_OPERATIONS_REGISTRATION_SUCCESS,
  HANDLER_OPENAI_PROTOCOL_COMPLETE,
  HANDLER_OPENAI_PROTOCOL_CONFIRM_OAUTH_WORKSPACE,
  HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_LOGIN,
  HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_REGISTRATION,
  HANDLER_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION,
  HANDLER_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION,
  HANDLER_OPENAI_PROTOCOL_IDENTITY_AUTHORIZATION,
  HANDLER_OPENAI_PROTOCOL_INITIALIZE,
  HANDLER_OPENAI_PROTOCOL_K12_AUTHORIZATION,
  HANDLER_OPENAI_PROTOCOL_K12_JOIN,
  HANDLER_OPENAI_PROTOCOL_K12_SESSION,
  HANDLER_OPENAI_PROTOCOL_OPEN_REGISTRATION,
  HANDLER_OPENAI_PROTOCOL_PHONE_VERIFICATION,
  HANDLER_OPENAI_PROTOCOL_PLATFORM_CALLBACK_VERIFICATION,
  HANDLER_OPENAI_PROTOCOL_PREPARE_AT,
  HANDLER_OPENAI_PROTOCOL_PRO_PRICE_CHECK,
  HANDLER_OPENAI_PROTOCOL_REFRESH_OAUTH_URL,
  HANDLER_OPENAI_PROTOCOL_REGISTRATION_SUCCESS,
  HANDLER_OPENAI_PROTOCOL_SELECT_AUTHORIZATION_ACCOUNT,
  HANDLER_OPENAI_PROTOCOL_SUBMIT_AUTHORIZATION_EMAIL,
  HANDLER_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL,
  HANDLER_OPENAI_PROTOCOL_TEAM_AUTHORIZATION,
  HANDLER_OPENAI_PROTOCOL_TEAM_CREATE_CODEX_TOKEN,
  HANDLER_OPENAI_PROTOCOL_TEAM_JOIN,
  HANDLER_OPENAI_PROTOCOL_TEAM_SESSION,
  HANDLER_OPENAI_PROTOCOL_V2_FILL_LOGIN_INFORMATION,
  HANDLER_OPENAI_PROTOCOL_V2_FILL_REGISTRATION_INFORMATION,
  HANDLER_OPENAI_PROTOCOL_V2_OPEN_REGISTRATION,
  HANDLER_OPENAI_PROTOCOL_V2_REGISTRATION_SUCCESS,
  HANDLER_OPENAI_PROTOCOL_V2_SUBMIT_REGISTRATION_EMAIL,
  HANDLER_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT,
  HANDLER_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE,
  NODE_OPENAI_BROWSER_AT_OPERATIONS_INITIALIZE,
  NODE_OPENAI_BROWSER_AT_OPERATIONS_REGISTRATION_SUCCESS,
  NODE_OPENAI_BROWSER_COMPLETE,
  NODE_OPENAI_BROWSER_CONFIRM_OAUTH_WORKSPACE,
  NODE_OPENAI_BROWSER_FILL_AUTHORIZATION_LOGIN,
  NODE_OPENAI_BROWSER_FILL_AUTHORIZATION_REGISTRATION,
  NODE_OPENAI_BROWSER_FILL_LOGIN_INFORMATION,
  NODE_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION,
  NODE_OPENAI_BROWSER_IDENTITY_AUTHORIZATION,
  NODE_OPENAI_BROWSER_INITIALIZE,
  NODE_OPENAI_BROWSER_K12_AUTHORIZATION,
  NODE_OPENAI_BROWSER_K12_JOIN,
  NODE_OPENAI_BROWSER_K12_SESSION,
  NODE_OPENAI_BROWSER_OPEN_REGISTRATION,
  NODE_OPENAI_BROWSER_PHONE_VERIFICATION,
  NODE_OPENAI_BROWSER_PLATFORM_CALLBACK_VERIFICATION,
  NODE_OPENAI_BROWSER_PREPARE_AT,
  NODE_OPENAI_BROWSER_REFRESH_OAUTH_URL,
  NODE_OPENAI_BROWSER_REGISTRATION_SUCCESS,
  NODE_OPENAI_BROWSER_SELECT_AUTHORIZATION_ACCOUNT,
  NODE_OPENAI_BROWSER_SUBMIT_AUTHORIZATION_EMAIL,
  NODE_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL,
  NODE_OPENAI_BROWSER_TEAM_AUTHORIZATION,
  NODE_OPENAI_BROWSER_TEAM_CREATE_CODEX_TOKEN,
  NODE_OPENAI_BROWSER_TEAM_JOIN,
  NODE_OPENAI_BROWSER_TEAM_SESSION,
  NODE_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL,
  NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
  NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE,
  NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE,
  NODE_OPENAI_EXTRACT_SHORT_LINK,
  NODE_OPENAI_FREE_REFRESH_DAYS,
  NODE_OPENAI_PAYPAL_AUTHORIZE,
  NODE_OPENAI_PAYPAL_BOOTSTRAP,
  NODE_OPENAI_PAYPAL_EXTRACT_LINK,
  NODE_OPENAI_PAYPAL_GENERATE_STRIPE_LINK,
  NODE_OPENAI_PAYPAL_PHONE_VERIFICATION,
  NODE_OPENAI_PAYPAL_PREPARE_LINK_PROXY,
  NODE_OPENAI_PAYPAL_RETURN,
  NODE_OPENAI_PAYPAL_SIGNUP,
  NODE_OPENAI_PAYPAL_VERIFY,
  NODE_OPENAI_PLATFORM_ACCOUNT_PROCESSING,
  NODE_OPENAI_PREPARE_LINK_PROXY,
  NODE_OPENAI_PROTOCOL_AT_OPERATIONS_INITIALIZE,
  NODE_OPENAI_PROTOCOL_AT_OPERATIONS_REGISTRATION_SUCCESS,
  NODE_OPENAI_PROTOCOL_COMPLETE,
  NODE_OPENAI_PROTOCOL_CONFIRM_OAUTH_WORKSPACE,
  NODE_OPENAI_PROTOCOL_FILL_AUTHORIZATION_LOGIN,
  NODE_OPENAI_PROTOCOL_FILL_AUTHORIZATION_REGISTRATION,
  NODE_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION,
  NODE_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION,
  NODE_OPENAI_PROTOCOL_IDENTITY_AUTHORIZATION,
  NODE_OPENAI_PROTOCOL_INITIALIZE,
  NODE_OPENAI_PROTOCOL_K12_AUTHORIZATION,
  NODE_OPENAI_PROTOCOL_K12_JOIN,
  NODE_OPENAI_PROTOCOL_K12_SESSION,
  NODE_OPENAI_PROTOCOL_OPEN_REGISTRATION,
  NODE_OPENAI_PROTOCOL_PHONE_VERIFICATION,
  NODE_OPENAI_PROTOCOL_PLATFORM_CALLBACK_VERIFICATION,
  NODE_OPENAI_PROTOCOL_PREPARE_AT,
  NODE_OPENAI_PROTOCOL_PRO_PRICE_CHECK,
  NODE_OPENAI_PROTOCOL_REFRESH_OAUTH_URL,
  NODE_OPENAI_PROTOCOL_REGISTRATION_SUCCESS,
  NODE_OPENAI_PROTOCOL_SELECT_AUTHORIZATION_ACCOUNT,
  NODE_OPENAI_PROTOCOL_SUBMIT_AUTHORIZATION_EMAIL,
  NODE_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL,
  NODE_OPENAI_PROTOCOL_TEAM_AUTHORIZATION,
  NODE_OPENAI_PROTOCOL_TEAM_CREATE_CODEX_TOKEN,
  NODE_OPENAI_PROTOCOL_TEAM_JOIN,
  NODE_OPENAI_PROTOCOL_TEAM_SESSION,
  NODE_OPENAI_PROTOCOL_V2_FILL_LOGIN_INFORMATION,
  NODE_OPENAI_PROTOCOL_V2_FILL_REGISTRATION_INFORMATION,
  NODE_OPENAI_PROTOCOL_V2_OPEN_REGISTRATION,
  NODE_OPENAI_PROTOCOL_V2_REGISTRATION_SUCCESS,
  NODE_OPENAI_PROTOCOL_V2_SUBMIT_REGISTRATION_EMAIL,
  NODE_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT,
  NODE_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE,
  TASK_TYPE_OPENAI,
} from '../contract.ts';

function obs(source: string, ...states: string[]): { source: string; states: string[] } {
  return { source, states };
}

function def(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  observations: Record<string, unknown>[],
  dataContract: Record<string, unknown> = {},
  group = 'OpenAI',
): TaskNodeRegistration {
  return {
    taskType: TASK_TYPE_OPENAI,
    id,
    name,
    group,
    handler,
    capabilities,
    observations,
    dataContract,
  };
}

function failureContract(dataFields?: Array<{ key: string; label: string; type: string }>): Record<string, unknown> {
  return {
    resultCodes: [{ code: 'failure', label: '失败' }],
    ...(dataFields ? { dataFields } : {}),
  };
}

function paypalDef(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  dataContract: Record<string, unknown> = failureContract(),
): TaskNodeRegistration {
  return def(
    id,
    name,
    handler,
    capabilities,
    [
      obs('http_response', 'chatgpt_checkout', 'stripe_checkout', 'paypal_redirect'),
      obs('remote_api', 'proxy_binding'),
      obs('internal_calculation', 'session_access_token', 'paypal_url'),
    ],
    dataContract,
    'PayPal',
  );
}

export function nodeDefinitions(): TaskNodeRegistration[] {
  return [
    // Common
    def(NODE_OPENAI_FREE_REFRESH_DAYS, '获取刷新时间', HANDLER_OPENAI_FREE_REFRESH_DAYS, ['account_pool', 'proxy'], [
      obs('http_response', 'usage'),
      obs('database_state', 'free_refresh_days'),
    ]),
    def(NODE_OPENAI_PLATFORM_ACCOUNT_PROCESSING, '平台账号处理', HANDLER_OPENAI_PLATFORM_ACCOUNT_PROCESSING, ['platform_api'], [
      obs('remote_api', 'platform_account'),
    ]),
    def(
      NODE_OPENAI_PREPARE_LINK_PROXY,
      '准备提链代理',
      HANDLER_OPENAI_PREPARE_LINK_PROXY,
      ['proxy', 'protocol'],
      [obs('remote_api', 'proxy_binding'), obs('internal_calculation', 'runtime_client')],
      failureContract(),
    ),
    def(NODE_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT, '选择检查账号', HANDLER_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT, ['account_pool'], [
      obs('database_state', 'account_binding', 'account_status'),
    ]),
    def(NODE_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL, '检查禁用邮件', HANDLER_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL, ['account_pool', 'mail'], [
      obs('remote_api', 'mailbox'),
      obs('database_state', 'account_status'),
    ]),
    def(
      NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE,
      '完成',
      HANDLER_OPENAI_DEACTIVATED_CHECK_COMPLETE,
      ['account_pool'],
      [obs('internal_calculation', 'finalize_runtime')],
      { resultCodes: [{ code: 'success', label: '成功' }, { code: 'failure', label: '失败' }] },
    ),
    def(
      NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
      '清理平台异常账号',
      HANDLER_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
      ['account_pool', 'platform_api'],
      [obs('remote_api', 'platform_account'), obs('database_state', 'account_status')],
      { resultCodes: [{ code: 'success', label: '成功' }, { code: 'failure', label: '失败' }] },
    ),
    def(
      NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE,
      '完成',
      HANDLER_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE,
      [],
      [obs('internal_calculation', 'finalize_runtime')],
      { resultCodes: [{ code: 'success', label: '成功' }, { code: 'failure', label: '失败' }] },
    ),
    def(
      NODE_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE,
      '确认工作区平台账号',
      HANDLER_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE,
      ['platform_api'],
      [obs('remote_api', 'platform_account')],
    ),

    // Protocol Registration & Authorization
    def(NODE_OPENAI_PROTOCOL_INITIALIZE, '初始化', HANDLER_OPENAI_PROTOCOL_INITIALIZE, ['account_pool', 'protocol', 'proxy'], [
      obs('database_state', 'task_config', 'account_binding'),
      obs('internal_calculation', 'runtime_client'),
      obs('remote_api', 'proxy_binding'),
    ]),
    def(NODE_OPENAI_PROTOCOL_OPEN_REGISTRATION, '打开注册页', HANDLER_OPENAI_PROTOCOL_OPEN_REGISTRATION, ['protocol'], [
      obs('http_response', 'status', 'body'),
    ]),
    def(NODE_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL, '提交注册邮箱', HANDLER_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL, ['protocol'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'registration_session'),
    ]),
    def(NODE_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION, '填写登录信息', HANDLER_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION, ['protocol', 'mail'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'email_code'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION, '填写注册信息', HANDLER_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION, ['protocol'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'profile'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_PROTOCOL_PHONE_VERIFICATION, '手机号验证', HANDLER_OPENAI_PROTOCOL_PHONE_VERIFICATION, ['protocol', 'sms'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'phone_code'),
      obs('internal_calculation', 'phone_session'),
    ]),
    def(NODE_OPENAI_PROTOCOL_REGISTRATION_SUCCESS, '注册成功', HANDLER_OPENAI_PROTOCOL_REGISTRATION_SUCCESS, ['account_pool', 'protocol'], [
      obs('database_state', 'account_status'),
    ]),
    def(NODE_OPENAI_PROTOCOL_V2_OPEN_REGISTRATION, '打开注册页', HANDLER_OPENAI_PROTOCOL_V2_OPEN_REGISTRATION, ['protocol'], [
      obs('http_response', 'status', 'body'),
    ]),
    def(NODE_OPENAI_PROTOCOL_V2_SUBMIT_REGISTRATION_EMAIL, '提交注册邮箱', HANDLER_OPENAI_PROTOCOL_V2_SUBMIT_REGISTRATION_EMAIL, ['protocol'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'registration_session'),
    ]),
    def(NODE_OPENAI_PROTOCOL_V2_FILL_LOGIN_INFORMATION, '填写登录信息', HANDLER_OPENAI_PROTOCOL_V2_FILL_LOGIN_INFORMATION, ['protocol', 'mail'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'email_code'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_PROTOCOL_V2_FILL_REGISTRATION_INFORMATION, '填写注册信息', HANDLER_OPENAI_PROTOCOL_V2_FILL_REGISTRATION_INFORMATION, ['protocol'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'profile'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_PROTOCOL_V2_REGISTRATION_SUCCESS, '注册成功', HANDLER_OPENAI_PROTOCOL_V2_REGISTRATION_SUCCESS, ['account_pool', 'protocol'], [
      obs('database_state', 'account_status'),
    ]),
    def(
      NODE_OPENAI_PROTOCOL_PRO_PRICE_CHECK,
      '查询Pro价格',
      HANDLER_OPENAI_PROTOCOL_PRO_PRICE_CHECK,
      ['account_pool', 'protocol'],
      [obs('http_response', 'checkout_pricing', 'checkout_session'), obs('database_state', 'zero_price_pro')],
      { resultCodes: [{ code: 'success', label: '成功' }, { code: 'failure', label: '失败' }] },
    ),
    def(NODE_OPENAI_PROTOCOL_REFRESH_OAUTH_URL, '打开Oauth地址', HANDLER_OPENAI_PROTOCOL_REFRESH_OAUTH_URL, ['platform_api', 'protocol'], [
      obs('remote_api', 'oauth_url'),
      obs('http_response', 'status', 'body'),
      obs('internal_calculation', 'oauth_state'),
    ]),
    def(NODE_OPENAI_PROTOCOL_SELECT_AUTHORIZATION_ACCOUNT, '选择账号登录', HANDLER_OPENAI_PROTOCOL_SELECT_AUTHORIZATION_ACCOUNT, ['protocol'], [
      obs('http_response', 'status', 'body'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_PROTOCOL_SUBMIT_AUTHORIZATION_EMAIL, '填写授权邮箱', HANDLER_OPENAI_PROTOCOL_SUBMIT_AUTHORIZATION_EMAIL, ['protocol'], [
      obs('http_response', 'status', 'body'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_PROTOCOL_FILL_AUTHORIZATION_LOGIN, '填写授权登录信息', HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_LOGIN, ['protocol', 'mail'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'email_code'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_PROTOCOL_FILL_AUTHORIZATION_REGISTRATION, '填写授权注册信息', HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_REGISTRATION, ['protocol'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'profile'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_PROTOCOL_CONFIRM_OAUTH_WORKSPACE, '确认Oauth工作区', HANDLER_OPENAI_PROTOCOL_CONFIRM_OAUTH_WORKSPACE, ['protocol'], [
      obs('http_response', 'status', 'body'),
      obs('internal_calculation', 'workspace'),
    ]),
    def(NODE_OPENAI_PROTOCOL_PLATFORM_CALLBACK_VERIFICATION, '平台回调验证', HANDLER_OPENAI_PROTOCOL_PLATFORM_CALLBACK_VERIFICATION, ['platform_api', 'protocol', 'account_pool'], [
      obs('remote_api', 'oauth_callback'),
      obs('database_state', 'account_status'),
    ]),
    def(
      NODE_OPENAI_PROTOCOL_COMPLETE,
      '完成',
      HANDLER_OPENAI_PROTOCOL_COMPLETE,
      ['account_pool', 'protocol', 'proxy'],
      [obs('internal_calculation', 'finalize_runtime')],
      { resultCodes: [{ code: 'success', label: '成功' }, { code: 'failure', label: '失败' }] },
    ),

    // Protocol AT Operations
    def(NODE_OPENAI_PROTOCOL_AT_OPERATIONS_INITIALIZE, 'AT操作初始化', HANDLER_OPENAI_PROTOCOL_AT_OPERATIONS_INITIALIZE, ['account_pool', 'protocol', 'proxy'], [
      obs('database_state', 'task_config', 'account_binding'),
      obs('internal_calculation', 'runtime_client'),
      obs('remote_api', 'proxy_binding'),
    ]),
    def(NODE_OPENAI_PROTOCOL_AT_OPERATIONS_REGISTRATION_SUCCESS, '注册成功', HANDLER_OPENAI_PROTOCOL_AT_OPERATIONS_REGISTRATION_SUCCESS, ['account_pool', 'protocol'], [
      obs('database_state', 'account_status'),
    ]),
    def(NODE_OPENAI_PROTOCOL_PREPARE_AT, '准备AT', HANDLER_OPENAI_PROTOCOL_PREPARE_AT, ['account_pool', 'protocol'], [
      obs('http_response', 'session'),
      obs('database_state', 'access_token'),
    ]),
    def(NODE_OPENAI_PROTOCOL_K12_JOIN, 'K12加入', HANDLER_OPENAI_PROTOCOL_K12_JOIN, ['account_pool', 'protocol'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'k12_invite'),
    ]),
    def(NODE_OPENAI_PROTOCOL_K12_SESSION, '获取K12 Session', HANDLER_OPENAI_PROTOCOL_K12_SESSION, ['account_pool', 'protocol'], [
      obs('http_response', 'session'),
    ]),
    def(NODE_OPENAI_PROTOCOL_K12_AUTHORIZATION, 'K12授权', HANDLER_OPENAI_PROTOCOL_K12_AUTHORIZATION, ['account_pool', 'platform_api'], [
      obs('database_state', 'authorization_status'),
      obs('remote_api', 'account_import'),
    ]),
    def(NODE_OPENAI_PROTOCOL_TEAM_JOIN, 'Team加入', HANDLER_OPENAI_PROTOCOL_TEAM_JOIN, ['account_pool', 'protocol'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'team_invite'),
    ]),
    def(NODE_OPENAI_PROTOCOL_TEAM_SESSION, '获取Team Session', HANDLER_OPENAI_PROTOCOL_TEAM_SESSION, ['account_pool', 'protocol'], [
      obs('http_response', 'session'),
    ]),
    def(NODE_OPENAI_PROTOCOL_TEAM_CREATE_CODEX_TOKEN, '创建Team Codex PAT', HANDLER_OPENAI_PROTOCOL_TEAM_CREATE_CODEX_TOKEN, ['account_pool', 'protocol'], [
      obs('http_response', 'codex_pat'),
    ]),
    def(NODE_OPENAI_PROTOCOL_TEAM_AUTHORIZATION, 'Team授权', HANDLER_OPENAI_PROTOCOL_TEAM_AUTHORIZATION, ['account_pool', 'platform_api'], [
      obs('database_state', 'authorization_status'),
      obs('remote_api', 'account_import'),
    ]),
    def(NODE_OPENAI_PROTOCOL_IDENTITY_AUTHORIZATION, 'Identity授权', HANDLER_OPENAI_PROTOCOL_IDENTITY_AUTHORIZATION, ['account_pool', 'protocol', 'platform_api'], [
      obs('remote_api', 'agent_identity', 'account_import'),
    ]),
    def(
      NODE_OPENAI_EXTRACT_SHORT_LINK,
      '提取短链',
      HANDLER_OPENAI_EXTRACT_SHORT_LINK,
      ['account_pool', 'protocol'],
      [obs('http_response', 'chatgpt_checkout', 'short_link'), obs('database_state', 'payment_short_link')],
      failureContract([
        { key: 'url', label: '短链', type: 'url' },
        { key: 'checkoutSessionId', label: 'Checkout Session', type: 'string' },
      ]),
    ),

    // Browser Registration & Authorization
    def(NODE_OPENAI_BROWSER_INITIALIZE, '初始化', HANDLER_OPENAI_BROWSER_INITIALIZE, ['account_pool', 'browser', 'proxy'], [
      obs('database_state', 'task_config', 'account_binding'),
      obs('internal_calculation', 'runtime_client'),
      obs('remote_api', 'proxy_binding'),
    ]),
    def(NODE_OPENAI_BROWSER_OPEN_REGISTRATION, '打开注册页', HANDLER_OPENAI_BROWSER_OPEN_REGISTRATION, ['browser'], [
      obs('http_response', 'status', 'body'),
    ]),
    def(NODE_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL, '提交注册邮箱', HANDLER_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL, ['browser'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'registration_session'),
    ]),
    def(NODE_OPENAI_BROWSER_FILL_LOGIN_INFORMATION, '填写登录信息', HANDLER_OPENAI_BROWSER_FILL_LOGIN_INFORMATION, ['browser', 'mail'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'email_code'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION, '填写注册信息', HANDLER_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION, ['browser'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'profile'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_BROWSER_PHONE_VERIFICATION, '手机号验证', HANDLER_OPENAI_BROWSER_PHONE_VERIFICATION, ['browser', 'sms'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'phone_code'),
      obs('internal_calculation', 'phone_session'),
    ]),
    def(NODE_OPENAI_BROWSER_REGISTRATION_SUCCESS, '注册成功', HANDLER_OPENAI_BROWSER_REGISTRATION_SUCCESS, ['account_pool', 'browser'], [
      obs('database_state', 'account_status'),
    ]),
    def(NODE_OPENAI_BROWSER_REFRESH_OAUTH_URL, '打开Oauth地址', HANDLER_OPENAI_BROWSER_REFRESH_OAUTH_URL, ['platform_api', 'browser'], [
      obs('remote_api', 'oauth_url'),
      obs('http_response', 'status', 'body'),
      obs('internal_calculation', 'oauth_state'),
    ]),
    def(NODE_OPENAI_BROWSER_SELECT_AUTHORIZATION_ACCOUNT, '选择账号登录', HANDLER_OPENAI_BROWSER_SELECT_AUTHORIZATION_ACCOUNT, ['browser'], [
      obs('http_response', 'status', 'body'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_BROWSER_SUBMIT_AUTHORIZATION_EMAIL, '填写授权邮箱', HANDLER_OPENAI_BROWSER_SUBMIT_AUTHORIZATION_EMAIL, ['browser'], [
      obs('http_response', 'status', 'body'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_BROWSER_FILL_AUTHORIZATION_LOGIN, '填写授权登录信息', HANDLER_OPENAI_BROWSER_FILL_AUTHORIZATION_LOGIN, ['browser', 'mail'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'email_code'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_BROWSER_FILL_AUTHORIZATION_REGISTRATION, '填写授权注册信息', HANDLER_OPENAI_BROWSER_FILL_AUTHORIZATION_REGISTRATION, ['browser'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'profile'),
      obs('internal_calculation', 'auth_page'),
    ]),
    def(NODE_OPENAI_BROWSER_CONFIRM_OAUTH_WORKSPACE, '确认Oauth工作区', HANDLER_OPENAI_BROWSER_CONFIRM_OAUTH_WORKSPACE, ['browser'], [
      obs('http_response', 'status', 'body'),
      obs('internal_calculation', 'workspace'),
    ]),
    def(NODE_OPENAI_BROWSER_PLATFORM_CALLBACK_VERIFICATION, '平台回调验证', HANDLER_OPENAI_BROWSER_PLATFORM_CALLBACK_VERIFICATION, ['platform_api', 'browser', 'account_pool'], [
      obs('remote_api', 'oauth_callback'),
      obs('database_state', 'account_status'),
    ]),
    def(
      NODE_OPENAI_BROWSER_COMPLETE,
      '完成',
      HANDLER_OPENAI_BROWSER_COMPLETE,
      ['account_pool', 'browser', 'proxy'],
      [obs('internal_calculation', 'finalize_runtime')],
      { resultCodes: [{ code: 'success', label: '成功' }, { code: 'failure', label: '失败' }] },
    ),

    // Browser AT Operations
    def(NODE_OPENAI_BROWSER_AT_OPERATIONS_INITIALIZE, 'AT操作初始化', HANDLER_OPENAI_BROWSER_AT_OPERATIONS_INITIALIZE, ['account_pool', 'browser', 'proxy'], [
      obs('database_state', 'task_config', 'account_binding'),
      obs('internal_calculation', 'runtime_client'),
      obs('remote_api', 'proxy_binding'),
    ]),
    def(NODE_OPENAI_BROWSER_AT_OPERATIONS_REGISTRATION_SUCCESS, '注册成功', HANDLER_OPENAI_BROWSER_AT_OPERATIONS_REGISTRATION_SUCCESS, ['account_pool', 'browser'], [
      obs('database_state', 'account_status'),
    ]),
    def(NODE_OPENAI_BROWSER_PREPARE_AT, '准备AT', HANDLER_OPENAI_BROWSER_PREPARE_AT, ['account_pool', 'browser'], [
      obs('http_response', 'session'),
      obs('database_state', 'access_token'),
    ]),
    def(NODE_OPENAI_BROWSER_K12_JOIN, 'K12加入', HANDLER_OPENAI_BROWSER_K12_JOIN, ['account_pool', 'browser'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'k12_invite'),
    ]),
    def(NODE_OPENAI_BROWSER_K12_SESSION, '获取K12 Session', HANDLER_OPENAI_BROWSER_K12_SESSION, ['account_pool', 'browser'], [
      obs('http_response', 'session'),
    ]),
    def(NODE_OPENAI_BROWSER_K12_AUTHORIZATION, 'K12授权', HANDLER_OPENAI_BROWSER_K12_AUTHORIZATION, ['account_pool', 'platform_api'], [
      obs('database_state', 'authorization_status'),
      obs('remote_api', 'account_import'),
    ]),
    def(NODE_OPENAI_BROWSER_TEAM_JOIN, 'Team加入', HANDLER_OPENAI_BROWSER_TEAM_JOIN, ['account_pool', 'browser'], [
      obs('http_response', 'status', 'body'),
      obs('remote_api', 'team_invite'),
    ]),
    def(NODE_OPENAI_BROWSER_TEAM_SESSION, '获取Team Session', HANDLER_OPENAI_BROWSER_TEAM_SESSION, ['account_pool', 'browser'], [
      obs('http_response', 'session'),
    ]),
    def(NODE_OPENAI_BROWSER_TEAM_CREATE_CODEX_TOKEN, '创建Team Codex PAT', HANDLER_OPENAI_BROWSER_TEAM_CREATE_CODEX_TOKEN, ['account_pool', 'browser'], [
      obs('http_response', 'codex_pat'),
    ]),
    def(NODE_OPENAI_BROWSER_TEAM_AUTHORIZATION, 'Team授权', HANDLER_OPENAI_BROWSER_TEAM_AUTHORIZATION, ['account_pool', 'platform_api'], [
      obs('database_state', 'authorization_status'),
      obs('remote_api', 'account_import'),
    ]),
    def(NODE_OPENAI_BROWSER_IDENTITY_AUTHORIZATION, 'Identity授权', HANDLER_OPENAI_BROWSER_IDENTITY_AUTHORIZATION, ['account_pool', 'protocol', 'platform_api'], [
      obs('remote_api', 'agent_identity', 'account_import'),
    ]),

    // PayPal Link & Checkout
    paypalDef(NODE_OPENAI_PAYPAL_PREPARE_LINK_PROXY, '准备提链代理', HANDLER_OPENAI_PAYPAL_PREPARE_LINK_PROXY, ['proxy', 'protocol']),
    paypalDef(
      NODE_OPENAI_PAYPAL_GENERATE_STRIPE_LINK,
      '获取 Stripe 长链',
      HANDLER_OPENAI_PAYPAL_GENERATE_STRIPE_LINK,
      ['protocol'],
      failureContract([
        { key: 'url', label: 'Stripe 长链', type: 'url' },
        { key: 'checkoutSessionId', label: 'Checkout Session', type: 'string' },
      ]),
    ),
    paypalDef(
      NODE_OPENAI_PAYPAL_EXTRACT_LINK,
      '提取 PayPal 链接',
      HANDLER_OPENAI_PAYPAL_EXTRACT_LINK,
      ['protocol'],
      failureContract([
        { key: 'url', label: 'PP 链接', type: 'url' },
        { key: 'checkoutSessionId', label: 'Checkout Session', type: 'string' },
      ]),
    ),
    paypalDef(
      NODE_OPENAI_PAYPAL_BOOTSTRAP,
      '初始化 PayPal',
      HANDLER_OPENAI_PAYPAL_BOOTSTRAP,
      ['protocol'],
      failureContract([
        { key: 'signupUrl', label: 'PayPal 开户地址', type: 'url' },
        { key: 'ecToken', label: 'EC Token', type: 'string' },
      ]),
    ),
    paypalDef(NODE_OPENAI_PAYPAL_PHONE_VERIFICATION, 'PayPal 手机验证', HANDLER_OPENAI_PAYPAL_PHONE_VERIFICATION, ['protocol', 'sms']),
    paypalDef(NODE_OPENAI_PAYPAL_SIGNUP, '创建 PayPal 账户', HANDLER_OPENAI_PAYPAL_SIGNUP, ['protocol']),
    paypalDef(NODE_OPENAI_PAYPAL_AUTHORIZE, '批准 PayPal 协议', HANDLER_OPENAI_PAYPAL_AUTHORIZE, ['protocol']),
    paypalDef(NODE_OPENAI_PAYPAL_RETURN, '回跳 Stripe', HANDLER_OPENAI_PAYPAL_RETURN, ['protocol']),
    paypalDef(NODE_OPENAI_PAYPAL_VERIFY, '确认订阅结果', HANDLER_OPENAI_PAYPAL_VERIFY, ['protocol']),
  ];
}
