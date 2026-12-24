import type { TaskNodeRegistration } from '@am/sdk';
import {
  CAPABILITY,
  NODE_RESULT,
  OBSERVATION_SOURCE,
  nodeDefinition,
  observation,
  type TaskNodeDataContract,
  type TaskObservationDefinition,
} from '@am/compat';
import {
  HANDLER_AGENTROUTER_CHECKIN,
  HANDLER_ANY_KEEPALIVE,
  HANDLER_ANY_KEEPALIVE_DONE,
  HANDLER_BORING_CLOUD_CHECK,
  HANDLER_BORING_CLOUD_COMPLETE,
  HANDLER_CASA_CHECKIN,
  HANDLER_CASA_COMPLETE,
  HANDLER_CHATFLOWS_CHECKIN,
  HANDLER_CHATFLOWS_COMPLETE,
  HANDLER_CHATFLOWS_INITIALIZE,
  HANDLER_CHECKIN,
  HANDLER_CIALLO_CHECKIN,
  HANDLER_COMPLETE,
  HANDLER_HOTARU_CHECKIN,
  HANDLER_INITIALIZE,
  HANDLER_KEYRUO_COMPLETE,
  HANDLER_KEYRUO_CREATE_API_KEYS,
  HANDLER_KEYRUO_INITIALIZE,
  HANDLER_KEYRUO_PERSIST,
  HANDLER_KEYRUO_PUSH_SUB2API,
  HANDLER_KEYRUO_REGISTER,
  HANDLER_NHH_CHECKIN,
  HANDLER_RUNANYTIME_CHECKIN,
  HANDLER_TELEAGENT_COMPLETE,
  HANDLER_TELEAGENT_INITIALIZE,
  HANDLER_TELEAGENT_KEEPALIVE,
  NODE_AGENTROUTER_CHECKIN,
  NODE_ANY_KEEPALIVE,
  NODE_ANY_KEEPALIVE_DONE,
  NODE_BORING_CLOUD_CHECK,
  NODE_BORING_CLOUD_COMPLETE,
  NODE_CASA_CHECKIN,
  NODE_CASA_COMPLETE,
  NODE_CHATFLOWS_CHECKIN,
  NODE_CHATFLOWS_COMPLETE,
  NODE_CHATFLOWS_INITIALIZE,
  NODE_CHECKIN,
  NODE_CIALLO_CHECKIN,
  NODE_COMPLETE,
  NODE_HOTARU_CHECKIN,
  NODE_INITIALIZE,
  NODE_KEYRUO_COMPLETE,
  NODE_KEYRUO_CREATE_API_KEYS,
  NODE_KEYRUO_INITIALIZE,
  NODE_KEYRUO_PERSIST,
  NODE_KEYRUO_PUSH_SUB2API,
  NODE_KEYRUO_REGISTER,
  NODE_NHH_CHECKIN,
  NODE_RUNANYTIME_CHECKIN,
  NODE_TELEAGENT_COMPLETE,
  NODE_TELEAGENT_INITIALIZE,
  NODE_TELEAGENT_KEEPALIVE,
  TASK_TYPE_PUBLIC_WELFARE_AUTOMATION,
} from './contract.ts';

function failureDataContract(): TaskNodeDataContract {
  return {
    resultCodes: [{ code: NODE_RESULT.FAILURE, label: '失败' }],
  };
}

function checkInDataContract(): TaskNodeDataContract {
  return {
    resultCodes: [
      { code: NODE_RESULT.FAILURE, label: '失败' },
      { code: NODE_RESULT.EXCEPTION, label: '异常' },
    ],
  };
}

function resultDataContract(includeException: boolean): TaskNodeDataContract {
  const resultCodes: Array<{ code: string; label: string }> = [
    { code: NODE_RESULT.SUCCESS, label: '成功' },
    { code: NODE_RESULT.FAILURE, label: '失败' },
  ];
  if (includeException) {
    resultCodes.push({ code: NODE_RESULT.EXCEPTION, label: '异常' });
  }
  return { resultCodes };
}

function def(
  id: string,
  name: string,
  handler: string,
  capabilities: string[] | undefined,
  observations: TaskObservationDefinition[],
  dataContract: TaskNodeDataContract,
): TaskNodeRegistration {
  return nodeDefinition({
    taskType: TASK_TYPE_PUBLIC_WELFARE_AUTOMATION,
    id,
    name,
    group: '公益自动化',
    handler,
    capabilities,
    observations,
    dataContract,
  });
}

export function nodeDefinitions(): TaskNodeRegistration[] {
  return [
    def(
      NODE_INITIALIZE,
      '初始化',
      HANDLER_INITIALIZE,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [
        observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      failureDataContract(),
    ),
    def(
      NODE_CHECKIN,
      'AnyRouter公益签到',
      HANDLER_CHECKIN,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
          'automatic_login',
          'any_public_checkin',
        ]),
      ],
      checkInDataContract(),
    ),
    def(
      NODE_HOTARU_CHECKIN,
      'Hotaru公益签到',
      HANDLER_HOTARU_CHECKIN,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
          'automatic_login',
          'hotaru_public_checkin',
        ]),
      ],
      checkInDataContract(),
    ),
    def(
      NODE_NHH_CHECKIN,
      'NHH公益签到',
      HANDLER_NHH_CHECKIN,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
          'automatic_login',
          'nhh_public_checkin',
        ]),
      ],
      checkInDataContract(),
    ),
    def(
      NODE_CIALLO_CHECKIN,
      'Ciallo公益签到',
      HANDLER_CIALLO_CHECKIN,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
          'automatic_login',
          'ciallo_public_checkin',
        ]),
      ],
      checkInDataContract(),
    ),
    def(
      NODE_RUNANYTIME_CHECKIN,
      '随时跑路公益签到',
      HANDLER_RUNANYTIME_CHECKIN,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
          'automatic_login',
          'runanytime_public_checkin',
        ]),
      ],
      checkInDataContract(),
    ),
    def(
      NODE_AGENTROUTER_CHECKIN,
      'AgentRouter公益签到',
      HANDLER_AGENTROUTER_CHECKIN,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
          'automatic_login',
          'agentrouter_public_checkin',
        ]),
      ],
      checkInDataContract(),
    ),
    def(
      NODE_COMPLETE,
      '任务完成',
      HANDLER_COMPLETE,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultDataContract(true),
    ),
    def(
      NODE_CHATFLOWS_INITIALIZE,
      '初始化ChatFlows签到',
      HANDLER_CHATFLOWS_INITIALIZE,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node'])],
      failureDataContract(),
    ),
    def(
      NODE_CHATFLOWS_CHECKIN,
      'ChatFlows签到',
      HANDLER_CHATFLOWS_CHECKIN,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['chatflows_checkin']),
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
          'automatic_login',
          'chatflows_public_checkin',
        ]),
      ],
      failureDataContract(),
    ),
    def(
      NODE_CHATFLOWS_COMPLETE,
      'ChatFlows签到完成',
      HANDLER_CHATFLOWS_COMPLETE,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultDataContract(false),
    ),
    def(
      NODE_ANY_KEEPALIVE,
      'any保活',
      HANDLER_ANY_KEEPALIVE,
      undefined,
      [observation(OBSERVATION_SOURCE.REMOTE_API, ['api_platform_request'])],
      failureDataContract(),
    ),
    def(
      NODE_ANY_KEEPALIVE_DONE,
      '保活完成',
      HANDLER_ANY_KEEPALIVE_DONE,
      undefined,
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultDataContract(false),
    ),
    def(
      NODE_TELEAGENT_INITIALIZE,
      '初始化星辰体电脑保活',
      HANDLER_TELEAGENT_INITIALIZE,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [
        observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      failureDataContract(),
    ),
    def(
      NODE_TELEAGENT_KEEPALIVE,
      '星辰体电脑保活',
      HANDLER_TELEAGENT_KEEPALIVE,
      [CAPABILITY.BROWSER, CAPABILITY.PROTOCOL, CAPABILITY.PROXY],
      [
        observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['teleagent_keepalive']),
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
          'automatic_login',
          'teleagent_keepalive',
        ]),
      ],
      failureDataContract(),
    ),
    def(
      NODE_TELEAGENT_COMPLETE,
      '星辰体电脑保活完成',
      HANDLER_TELEAGENT_COMPLETE,
      [CAPABILITY.BROWSER, CAPABILITY.PROTOCOL, CAPABILITY.PROXY],
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultDataContract(false),
    ),
    def(
      NODE_KEYRUO_INITIALIZE,
      '初始化Keyruo注册',
      HANDLER_KEYRUO_INITIALIZE,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.PROTOCOL, CAPABILITY.PROXY, CAPABILITY.WEB_SESSION],
      [
        observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding']),
        observation(OBSERVATION_SOURCE.DATABASE_STATE, ['account_status']),
      ],
      failureDataContract(),
    ),
    def(
      NODE_KEYRUO_REGISTER,
      '注册Keyruo账号',
      HANDLER_KEYRUO_REGISTER,
      [CAPABILITY.PROTOCOL],
      [
        observation(OBSERVATION_SOURCE.REMOTE_API, ['keyruo_api']),
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['keyruo_registration']),
      ],
      failureDataContract(),
    ),
    def(
      NODE_KEYRUO_CREATE_API_KEYS,
      '创建Keyruo API Key',
      HANDLER_KEYRUO_CREATE_API_KEYS,
      [CAPABILITY.PROTOCOL],
      [
        observation(OBSERVATION_SOURCE.REMOTE_API, ['keyruo_api']),
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['keyruo_registration']),
      ],
      failureDataContract(),
    ),
    def(
      NODE_KEYRUO_PERSIST,
      '保存Keyruo账号数据',
      HANDLER_KEYRUO_PERSIST,
      [CAPABILITY.ACCOUNT_POOL],
      [observation(OBSERVATION_SOURCE.DATABASE_STATE, ['account_status'])],
      failureDataContract(),
    ),
    def(
      NODE_KEYRUO_PUSH_SUB2API,
      '推送到Sub2API',
      HANDLER_KEYRUO_PUSH_SUB2API,
      [CAPABILITY.PLATFORM_API],
      [observation(OBSERVATION_SOURCE.REMOTE_API, ['sub2api_admin'])],
      failureDataContract(),
    ),
    def(
      NODE_KEYRUO_COMPLETE,
      'Keyruo注册完成',
      HANDLER_KEYRUO_COMPLETE,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.PROTOCOL, CAPABILITY.PROXY, CAPABILITY.WEB_SESSION],
      [
        observation(OBSERVATION_SOURCE.DATABASE_STATE, ['account_status']),
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime']),
      ],
      resultDataContract(false),
    ),
    def(
      NODE_BORING_CLOUD_CHECK,
      '无聊云检测',
      HANDLER_BORING_CLOUD_CHECK,
      undefined,
      [observation(OBSERVATION_SOURCE.REMOTE_API, ['boring_cloud_check'])],
      failureDataContract(),
    ),
    def(
      NODE_BORING_CLOUD_COMPLETE,
      '无聊云检测完成',
      HANDLER_BORING_CLOUD_COMPLETE,
      undefined,
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultDataContract(false),
    ),
    def(
      NODE_CASA_CHECKIN,
      'Casa签到',
      HANDLER_CASA_CHECKIN,
      undefined,
      [observation(OBSERVATION_SOURCE.REMOTE_API, ['casa_checkin'])],
      failureDataContract(),
    ),
    def(
      NODE_CASA_COMPLETE,
      'Casa签到完成',
      HANDLER_CASA_COMPLETE,
      undefined,
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultDataContract(false),
    ),
  ];
}
