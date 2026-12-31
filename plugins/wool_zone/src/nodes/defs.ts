import type { TaskNodeRegistration } from '@am/sdk';
import {
  CAPABILITY,
  NODE_RESULT,
  OBSERVATION_SOURCE,
  nodeDefinition,
  observation,
} from '@am/compat';
import {
  HANDLER_ACTIVATE,
  HANDLER_CLAIM_GRANT,
  HANDLER_COMPLETE,
  HANDLER_CREATE_KEY,
  HANDLER_EXTRACT_JWT,
  HANDLER_FILL_LOGIN,
  HANDLER_INITIALIZE,
  HANDLER_OPEN_LOGIN,
  HANDLER_OPEN_REGISTER,
  HANDLER_PERSIST_ACCOUNT,
  HANDLER_READ_ACTIVATION,
  HANDLER_REGISTER,
  HANDLER_SUBMIT_LOGIN,
  NODE_ACTIVATE,
  NODE_CLAIM_GRANT,
  NODE_COMPLETE,
  NODE_CREATE_KEY,
  NODE_EXTRACT_JWT,
  NODE_FILL_LOGIN,
  NODE_INITIALIZE,
  NODE_OPEN_LOGIN,
  NODE_OPEN_REGISTER,
  NODE_PERSIST_ACCOUNT,
  NODE_READ_ACTIVATION,
  NODE_REGISTER,
  NODE_RESULT_QUOTA_BLOCKED,
  NODE_SUBMIT_LOGIN,
  TASK_TYPE_WOOL_ZONE,
} from '../contract.ts';

function buildNodeDefinition(id: string, name: string, handler: string): TaskNodeRegistration {
  let capabilities: string[] = [];
  const observations = [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['intern_runtime'])];
  let resultCodes: Array<{ code: string; label: string }> = [
    { code: NODE_RESULT.FAILURE, label: '失败' },
  ];

  switch (id) {
    case NODE_INITIALIZE:
      capabilities = [
        CAPABILITY.ACCOUNT_POOL,
        CAPABILITY.BROWSER,
        CAPABILITY.PROXY,
        CAPABILITY.WEB_SESSION,
      ];
      observations.push(
        observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      );
      break;
    case NODE_COMPLETE:
      capabilities = [
        CAPABILITY.ACCOUNT_POOL,
        CAPABILITY.BROWSER,
        CAPABILITY.PROXY,
        CAPABILITY.WEB_SESSION,
      ];
      observations.push(observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']));
      resultCodes = [
        { code: NODE_RESULT.SUCCESS, label: '成功' },
        { code: NODE_RESULT.FAILURE, label: '失败' },
        { code: NODE_RESULT_QUOTA_BLOCKED, label: '注册配额触顶' },
      ];
      break;
    case NODE_REGISTER:
      capabilities = [CAPABILITY.BROWSER];
      observations.push(observation(OBSERVATION_SOURCE.REMOTE_API, ['openxlab_sso']));
      resultCodes.push({ code: NODE_RESULT_QUOTA_BLOCKED, label: '注册配额触顶' });
      break;
    case NODE_OPEN_REGISTER:
    case NODE_ACTIVATE:
      capabilities = [CAPABILITY.BROWSER, CAPABILITY.ACCOUNT_POOL];
      observations.push(
        observation(OBSERVATION_SOURCE.REMOTE_API, ['openxlab_sso']),
        observation(OBSERVATION_SOURCE.DATABASE_STATE, ['account_plugin_data']),
      );
      break;
    case NODE_READ_ACTIVATION:
      capabilities = [CAPABILITY.MAIL];
      observations.push(observation(OBSERVATION_SOURCE.REMOTE_API, ['mailbox']));
      break;
    case NODE_OPEN_LOGIN:
    case NODE_FILL_LOGIN:
    case NODE_SUBMIT_LOGIN:
      capabilities = [CAPABILITY.BROWSER];
      observations.push(
        observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['openxlab_login']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['aliyun_captcha']),
      );
      break;
    case NODE_EXTRACT_JWT:
    case NODE_CLAIM_GRANT:
    case NODE_CREATE_KEY:
      capabilities = [CAPABILITY.BROWSER];
      observations.push(observation(OBSERVATION_SOURCE.REMOTE_API, ['intern_discovery']));
      break;
    case NODE_PERSIST_ACCOUNT:
      capabilities = [CAPABILITY.ACCOUNT_POOL];
      observations.push(observation(OBSERVATION_SOURCE.DATABASE_STATE, ['account_plugin_data']));
      break;
  }

  return nodeDefinition({
    taskType: TASK_TYPE_WOOL_ZONE,
    id,
    name,
    group: 'Intern 注册',
    handler,
    capabilities,
    observations,
    dataContract: { resultCodes },
  });
}

export function nodeDefinitions(): TaskNodeRegistration[] {
  return [
    buildNodeDefinition(NODE_INITIALIZE, '初始化：取号、代理与浏览器', HANDLER_INITIALIZE),
    buildNodeDefinition(NODE_OPEN_REGISTER, '打开 OpenXLab 注册页', HANDLER_OPEN_REGISTER),
    buildNodeDefinition(NODE_REGISTER, '提交邮箱注册', HANDLER_REGISTER),
    buildNodeDefinition(NODE_READ_ACTIVATION, '读取激活邮件', HANDLER_READ_ACTIVATION),
    buildNodeDefinition(NODE_ACTIVATE, '激活账号并保存凭据', HANDLER_ACTIVATE),
    buildNodeDefinition(NODE_OPEN_LOGIN, '打开登录页并切到密码登录', HANDLER_OPEN_LOGIN),
    buildNodeDefinition(NODE_FILL_LOGIN, '填写账号密码并勾选协议', HANDLER_FILL_LOGIN),
    buildNodeDefinition(NODE_SUBMIT_LOGIN, '提交登录并处理阿里云验证码', HANDLER_SUBMIT_LOGIN),
    buildNodeDefinition(NODE_EXTRACT_JWT, '提取并校验登录 JWT', HANDLER_EXTRACT_JWT),
    buildNodeDefinition(NODE_CLAIM_GRANT, '领取免费额度', HANDLER_CLAIM_GRANT),
    buildNodeDefinition(NODE_CREATE_KEY, '创建 API Key', HANDLER_CREATE_KEY),
    buildNodeDefinition(NODE_PERSIST_ACCOUNT, '保存账号侧载数据', HANDLER_PERSIST_ACCOUNT),
    buildNodeDefinition(NODE_COMPLETE, '结束并释放资源', HANDLER_COMPLETE),
  ];
}
