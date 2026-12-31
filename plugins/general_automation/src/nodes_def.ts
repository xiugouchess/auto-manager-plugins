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
  HANDLER_RESIN_IPINFO_COMPLETE,
  HANDLER_RESIN_IPINFO_INIT,
  HANDLER_RESIN_IPINFO_RUN,
  NODE_RESIN_IPINFO_COMPLETE,
  NODE_RESIN_IPINFO_INIT,
  NODE_RESIN_IPINFO_RUN,
  TASK_TYPE_GENERAL_AUTOMATION,
} from './contract.ts';

function failureContract(): TaskNodeDataContract {
  return { resultCodes: [{ code: NODE_RESULT.FAILURE, label: '失败' }] };
}

function resultContract(): TaskNodeDataContract {
  return {
    resultCodes: [
      { code: NODE_RESULT.SUCCESS, label: '成功' },
      { code: NODE_RESULT.FAILURE, label: '失败' },
    ],
  };
}

function gaNode(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  observations: TaskObservationDefinition[],
  dataContract: TaskNodeDataContract,
): TaskNodeRegistration {
  return nodeDefinition({
    taskType: TASK_TYPE_GENERAL_AUTOMATION,
    id,
    name,
    group: '通用自动化',
    handler,
    capabilities,
    observations,
    dataContract,
  });
}

export function generalAutomationNodeDefinitions(): TaskNodeRegistration[] {
  return [
    gaNode(
      NODE_RESIN_IPINFO_INIT,
      '初始化',
      HANDLER_RESIN_IPINFO_INIT,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [
        observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      failureContract(),
    ),
    gaNode(
      NODE_RESIN_IPINFO_RUN,
      'IP信息采集',
      HANDLER_RESIN_IPINFO_RUN,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.REMOTE_API, ['resin_ipinfo_collection']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      resultContract(),
    ),
    gaNode(
      NODE_RESIN_IPINFO_COMPLETE,
      '任务完成',
      HANDLER_RESIN_IPINFO_COMPLETE,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultContract(),
    ),
  ];
}
