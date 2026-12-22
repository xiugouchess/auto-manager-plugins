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
  HANDLER_BROWSER_PROBE_COMPLETE,
  HANDLER_BROWSER_PROBE_INIT,
  HANDLER_BROWSER_PROBE_OPEN,
  HANDLER_CAPABILITY_CHECK,
  HANDLER_CAPTCHA_DIAGNOSTIC,
  HANDLER_PROTOCOL_SESSION_CHECK,
  HANDLER_PROTOCOL_SESSION_INIT,
  HANDLER_RECAPTCHA_INSPECT,
  HANDLER_RECAPTCHA_QUEUE,
  HANDLER_RECAPTCHA_SOLVE,
  HANDLER_RESIN_IPINFO_COMPLETE,
  HANDLER_RESIN_IPINFO_INIT,
  HANDLER_RESIN_IPINFO_RUN,
  HANDLER_RESOURCE_PROBE,
  HANDLER_TURNSTILE_OPEN,
  HANDLER_TURNSTILE_RUN,
  NODE_BROWSER_PROBE_COMPLETE,
  NODE_BROWSER_PROBE_INIT,
  NODE_BROWSER_PROBE_OPEN,
  NODE_CAPABILITY_CHECK,
  NODE_CAPTCHA_DIAGNOSTIC,
  NODE_PROTOCOL_SESSION_CHECK,
  NODE_PROTOCOL_SESSION_INIT,
  NODE_RECAPTCHA_INSPECT,
  NODE_RECAPTCHA_QUEUE,
  NODE_RECAPTCHA_SOLVE,
  NODE_RESIN_IPINFO_COMPLETE,
  NODE_RESIN_IPINFO_INIT,
  NODE_RESIN_IPINFO_RUN,
  NODE_RESOURCE_PROBE,
  NODE_TURNSTILE_OPEN,
  NODE_TURNSTILE_RUN,
  TASK_TYPE_BROWSER_PROBE,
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
  taskType: string,
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  observations: TaskObservationDefinition[],
  dataContract: TaskNodeDataContract,
): TaskNodeRegistration {
  return nodeDefinition({
    taskType,
    id,
    name,
    group: taskType === TASK_TYPE_BROWSER_PROBE ? '运行诊断' : '通用自动化',
    handler,
    capabilities,
    observations,
    dataContract,
  });
}

export function generalAutomationNodeDefinitions(): TaskNodeRegistration[] {
  return [
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_CAPABILITY_CHECK,
      '浏览器能力验证',
      HANDLER_CAPABILITY_CHECK,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node'])],
      resultContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_PROTOCOL_SESSION_INIT,
      '初始化协议与浏览器',
      HANDLER_PROTOCOL_SESSION_INIT,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [
        observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      failureContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_PROTOCOL_SESSION_CHECK,
      '混合会话验证',
      HANDLER_PROTOCOL_SESSION_CHECK,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node'])],
      resultContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_CAPTCHA_DIAGNOSTIC,
      '验证码诊断',
      HANDLER_CAPTCHA_DIAGNOSTIC,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['captcha_diagnostic']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      resultContract(),
    ),
    gaNode(
      TASK_TYPE_GENERAL_AUTOMATION,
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
      TASK_TYPE_GENERAL_AUTOMATION,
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
      TASK_TYPE_GENERAL_AUTOMATION,
      NODE_RESIN_IPINFO_COMPLETE,
      '任务完成',
      HANDLER_RESIN_IPINFO_COMPLETE,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_BROWSER_PROBE_INIT,
      '初始化',
      HANDLER_BROWSER_PROBE_INIT,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [
        observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      failureContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_BROWSER_PROBE_OPEN,
      '打开网址',
      HANDLER_BROWSER_PROBE_OPEN,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['browser_probe'])],
      resultContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_RESOURCE_PROBE,
      '检查资源',
      HANDLER_RESOURCE_PROBE,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['resource_probe']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      resultContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_RECAPTCHA_INSPECT,
      '识别 reCAPTCHA',
      HANDLER_RECAPTCHA_INSPECT,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['recaptcha_inspection']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      resultContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_RECAPTCHA_SOLVE,
      '求解 reCAPTCHA',
      HANDLER_RECAPTCHA_SOLVE,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['recaptcha_solve']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      resultContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_TURNSTILE_OPEN,
      '打开 SeekAi 验证页',
      HANDLER_TURNSTILE_OPEN,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node'])],
      resultContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_TURNSTILE_RUN,
      'Cloudflare验证诊断',
      HANDLER_TURNSTILE_RUN,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['turnstile_diagnostic']),
      ],
      resultContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_RECAPTCHA_QUEUE,
      '测试 GPU 队列',
      HANDLER_RECAPTCHA_QUEUE,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['recaptcha_queue']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      resultContract(),
    ),
    gaNode(
      TASK_TYPE_BROWSER_PROBE,
      NODE_BROWSER_PROBE_COMPLETE,
      '任务完成',
      HANDLER_BROWSER_PROBE_COMPLETE,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultContract(),
    ),
  ];
}
