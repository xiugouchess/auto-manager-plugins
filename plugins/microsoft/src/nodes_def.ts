import type { TaskNodeRegistration } from '@am/sdk';
import {
  CAPABILITY,
  NODE_RESULT,
  OBSERVATION_SOURCE,
  nodeDefinition,
  observation,
  type TaskNodeDataContract,
} from '@am/compat';
import {
  HANDLER_OUTLOOK_ALIAS_COMPLETE,
  HANDLER_OUTLOOK_ALIAS_CREATE,
  HANDLER_OUTLOOK_ALIAS_INITIALIZE,
  HANDLER_OUTLOOK_ALIAS_OPEN_ADD_PAGE,
  HANDLER_OUTLOOK_ALIAS_SET_RECOVERY_EMAIL,
  HANDLER_OUTLOOK_ALIAS_SIGN_IN,
  HANDLER_OUTLOOK_REAUTHORIZE_CALLBACK,
  HANDLER_OUTLOOK_REAUTHORIZE_COMPLETE,
  HANDLER_OUTLOOK_REAUTHORIZE_CONSENT,
  HANDLER_OUTLOOK_REAUTHORIZE_EXCHANGE,
  HANDLER_OUTLOOK_REAUTHORIZE_FILL_EMAIL,
  HANDLER_OUTLOOK_REAUTHORIZE_FILL_PASSWORD,
  HANDLER_OUTLOOK_REAUTHORIZE_INITIALIZE,
  HANDLER_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN,
  HANDLER_OUTLOOK_REAUTHORIZE_OPEN_AUTHORIZE,
  HANDLER_OUTLOOK_REAUTHORIZE_VERIFY_IDENTITY,
  HANDLER_OUTLOOK_REFRESH_TOKEN,
  HANDLER_OUTLOOK_REFRESH_TOKEN_COMPLETE,
  HANDLER_OUTLOOK_TOKEN_CHECK,
  HANDLER_OUTLOOK_TOKEN_CHECK_COMPLETE,
  NODE_OUTLOOK_ALIAS_COMPLETE,
  NODE_OUTLOOK_ALIAS_CREATE,
  NODE_OUTLOOK_ALIAS_INITIALIZE,
  NODE_OUTLOOK_ALIAS_OPEN_ADD_PAGE,
  NODE_OUTLOOK_ALIAS_SET_RECOVERY_EMAIL,
  NODE_OUTLOOK_ALIAS_SIGN_IN,
  NODE_OUTLOOK_REAUTHORIZE_CALLBACK,
  NODE_OUTLOOK_REAUTHORIZE_COMPLETE,
  NODE_OUTLOOK_REAUTHORIZE_CONSENT,
  NODE_OUTLOOK_REAUTHORIZE_EXCHANGE,
  NODE_OUTLOOK_REAUTHORIZE_FILL_EMAIL,
  NODE_OUTLOOK_REAUTHORIZE_FILL_PASSWORD,
  NODE_OUTLOOK_REAUTHORIZE_INITIALIZE,
  NODE_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN,
  NODE_OUTLOOK_REAUTHORIZE_OPEN_AUTHORIZE,
  NODE_OUTLOOK_REAUTHORIZE_VERIFY_IDENTITY,
  NODE_OUTLOOK_REFRESH_TOKEN,
  NODE_OUTLOOK_REFRESH_TOKEN_COMPLETE,
  NODE_OUTLOOK_TOKEN_CHECK,
  NODE_OUTLOOK_TOKEN_CHECK_COMPLETE,
  TASK_TYPE_MICROSOFT,
} from './contract.ts';

function failureDataContract(): TaskNodeDataContract {
  return {
    resultCodes: [{ code: NODE_RESULT.FAILURE, label: '失败' }],
  };
}

function msNode(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  dataContract: TaskNodeDataContract,
): TaskNodeRegistration {
  return nodeDefinition({
    taskType: TASK_TYPE_MICROSOFT,
    id,
    name,
    group: 'Microsoft',
    handler,
    capabilities,
    observations: [
      observation(OBSERVATION_SOURCE.DATABASE_STATE, ['outlook_account_token']),
      observation(OBSERVATION_SOURCE.REMOTE_API, ['microsoft_oauth', 'outlook_mailbox']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
        'token_refresh_threshold',
        'outlook_token_refresh_summary',
      ]),
    ],
    dataContract,
  });
}

export function microsoftNodeDefinitions(): TaskNodeRegistration[] {
  return [
    msNode(
      NODE_OUTLOOK_REFRESH_TOKEN,
      '刷新 Outlook 令牌',
      HANDLER_OUTLOOK_REFRESH_TOKEN,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.MAIL],
      {
        resultCodes: [{ code: NODE_RESULT.FAILURE, label: '失败' }],
        dataFields: [
          { key: 'scanned', label: '扫描账号', type: 'number' },
          { key: 'due', label: '待刷新账号', type: 'number' },
          { key: 'refreshed', label: '已刷新账号', type: 'number' },
          { key: 'unchanged', label: '未轮换账号', type: 'number' },
          { key: 'failed', label: '失败账号', type: 'number' },
        ],
      },
    ),
    msNode(
      NODE_OUTLOOK_REFRESH_TOKEN_COMPLETE,
      '刷新完成',
      HANDLER_OUTLOOK_REFRESH_TOKEN_COMPLETE,
      [],
      {
        resultCodes: [
          { code: NODE_RESULT.SUCCESS, label: '成功' },
          { code: NODE_RESULT.FAILURE, label: '失败' },
        ],
      },
    ),
    msNode(
      NODE_OUTLOOK_ALIAS_INITIALIZE,
      '添加别名初始化',
      HANDLER_OUTLOOK_ALIAS_INITIALIZE,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.WEB_SESSION, CAPABILITY.PROXY],
      failureDataContract(),
    ),
    msNode(
      NODE_OUTLOOK_ALIAS_OPEN_ADD_PAGE,
      '打开别名页',
      HANDLER_OUTLOOK_ALIAS_OPEN_ADD_PAGE,
      [CAPABILITY.BROWSER],
      failureDataContract(),
    ),
    msNode(
      NODE_OUTLOOK_ALIAS_SIGN_IN,
      '填写登录信息',
      HANDLER_OUTLOOK_ALIAS_SIGN_IN,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER],
      failureDataContract(),
    ),
    msNode(
      NODE_OUTLOOK_ALIAS_SET_RECOVERY_EMAIL,
      '设置恢复邮箱',
      HANDLER_OUTLOOK_ALIAS_SET_RECOVERY_EMAIL,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.MAIL],
      {
        resultCodes: [{ code: NODE_RESULT.FAILURE, label: '失败' }],
        dataFields: [{ key: 'recoveryEmail', label: '恢复邮箱', type: 'text' }],
      },
    ),
    msNode(
      NODE_OUTLOOK_ALIAS_CREATE,
      '添加别名',
      HANDLER_OUTLOOK_ALIAS_CREATE,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER],
      {
        resultCodes: [{ code: NODE_RESULT.FAILURE, label: '失败' }],
        dataFields: [
          { key: 'email', label: '别名账号', type: 'text' },
          { key: 'parentEmail', label: '母账号', type: 'text' },
          { key: 'aliasCount', label: '别名数量', type: 'number' },
        ],
      },
    ),
    msNode(
      NODE_OUTLOOK_ALIAS_COMPLETE,
      '完成',
      HANDLER_OUTLOOK_ALIAS_COMPLETE,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.WEB_SESSION, CAPABILITY.PROXY],
      {
        resultCodes: [
          { code: NODE_RESULT.SUCCESS, label: '成功' },
          { code: NODE_RESULT.FAILURE, label: '失败' },
        ],
      },
    ),
    msNode(
      NODE_OUTLOOK_REAUTHORIZE_INITIALIZE,
      '重新授权初始化',
      HANDLER_OUTLOOK_REAUTHORIZE_INITIALIZE,
      [
        CAPABILITY.ACCOUNT_POOL,
        CAPABILITY.MAIL,
        CAPABILITY.BROWSER,
        CAPABILITY.WEB_SESSION,
        CAPABILITY.PROXY,
      ],
      failureDataContract(),
    ),
    msNode(
      NODE_OUTLOOK_REAUTHORIZE_OPEN_AUTHORIZE,
      '打开授权页',
      HANDLER_OUTLOOK_REAUTHORIZE_OPEN_AUTHORIZE,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.MAIL, CAPABILITY.BROWSER],
      failureDataContract(),
    ),
    msNode(
      NODE_OUTLOOK_REAUTHORIZE_FILL_EMAIL,
      '填写登录邮箱',
      HANDLER_OUTLOOK_REAUTHORIZE_FILL_EMAIL,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER],
      failureDataContract(),
    ),
    msNode(
      NODE_OUTLOOK_REAUTHORIZE_FILL_PASSWORD,
      '填写登录密码',
      HANDLER_OUTLOOK_REAUTHORIZE_FILL_PASSWORD,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER],
      failureDataContract(),
    ),
    msNode(
      NODE_OUTLOOK_REAUTHORIZE_VERIFY_IDENTITY,
      '身份验证',
      HANDLER_OUTLOOK_REAUTHORIZE_VERIFY_IDENTITY,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.MAIL, CAPABILITY.BROWSER],
      {
        resultCodes: [{ code: NODE_RESULT.FAILURE, label: '失败' }],
        dataFields: [
          { key: 'email', label: '母账号', type: 'text' },
          { key: 'recoveryDomain', label: '外部恢复邮箱域名', type: 'text' },
          { key: 'deletedAliases', label: '已删除子账号', type: 'number' },
        ],
      },
    ),
    msNode(
      NODE_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN,
      '保持登录',
      HANDLER_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN,
      [CAPABILITY.BROWSER],
      failureDataContract(),
    ),
    msNode(
      NODE_OUTLOOK_REAUTHORIZE_CONSENT,
      '同意授权',
      HANDLER_OUTLOOK_REAUTHORIZE_CONSENT,
      [CAPABILITY.BROWSER],
      failureDataContract(),
    ),
    msNode(
      NODE_OUTLOOK_REAUTHORIZE_CALLBACK,
      '取得授权码',
      HANDLER_OUTLOOK_REAUTHORIZE_CALLBACK,
      [CAPABILITY.BROWSER],
      failureDataContract(),
    ),
    msNode(
      NODE_OUTLOOK_REAUTHORIZE_EXCHANGE,
      '换取刷新令牌',
      HANDLER_OUTLOOK_REAUTHORIZE_EXCHANGE,
      [CAPABILITY.ACCOUNT_POOL],
      {
        resultCodes: [{ code: NODE_RESULT.FAILURE, label: '失败' }],
        dataFields: [{ key: 'email', label: '母账号', type: 'text' }],
      },
    ),
    msNode(
      NODE_OUTLOOK_REAUTHORIZE_COMPLETE,
      '完成',
      HANDLER_OUTLOOK_REAUTHORIZE_COMPLETE,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.WEB_SESSION, CAPABILITY.PROXY],
      {
        resultCodes: [
          { code: NODE_RESULT.SUCCESS, label: '成功' },
          { code: NODE_RESULT.FAILURE, label: '失败' },
        ],
      },
    ),
    msNode(
      NODE_OUTLOOK_TOKEN_CHECK,
      '检测令牌有效性',
      HANDLER_OUTLOOK_TOKEN_CHECK,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.MAIL],
      {
        resultCodes: [{ code: NODE_RESULT.FAILURE, label: '失败' }],
        dataFields: [
          { key: 'scanned', label: '检测账号', type: 'number' },
          { key: 'valid', label: '有效账号', type: 'number' },
          { key: 'invalid', label: '失效账号', type: 'number' },
          { key: 'failed', label: '未完成账号', type: 'number' },
        ],
      },
    ),
    msNode(
      NODE_OUTLOOK_TOKEN_CHECK_COMPLETE,
      '检测完成',
      HANDLER_OUTLOOK_TOKEN_CHECK_COMPLETE,
      [],
      {
        resultCodes: [
          { code: NODE_RESULT.SUCCESS, label: '成功' },
          { code: NODE_RESULT.FAILURE, label: '失败' },
        ],
      },
    ),
  ];
}
