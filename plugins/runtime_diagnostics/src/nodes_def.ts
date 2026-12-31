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
  HANDLER_HCAPTCHA_3X3_COMPLETE,
  HANDLER_HCAPTCHA_3X3_FILL_IDENTITY,
  HANDLER_HCAPTCHA_3X3_INIT,
  HANDLER_HCAPTCHA_3X3_OPEN_SIGNUP,
  HANDLER_HCAPTCHA_3X3_SOLVE_CAPTCHA,
  HANDLER_HCAPTCHA_DATASET_COMPLETE,
  HANDLER_HCAPTCHA_DATASET_INIT,
  HANDLER_HCAPTCHA_DATASET_LOGIN,
  HANDLER_HCAPTCHA_DATASET_RUN,
  HANDLER_PROTOCOL_SESSION_CHECK,
  HANDLER_PROTOCOL_SESSION_INIT,
  HANDLER_RECAPTCHA_INSPECT,
  HANDLER_RECAPTCHA_QUEUE,
  HANDLER_RECAPTCHA_SOLVE,
  HANDLER_RESOURCE_PROBE,
  HANDLER_TURNSTILE_OPEN,
  HANDLER_TURNSTILE_RUN,
  NODE_BROWSER_PROBE_COMPLETE,
  NODE_BROWSER_PROBE_INIT,
  NODE_BROWSER_PROBE_OPEN,
  NODE_CAPABILITY_CHECK,
  NODE_CAPTCHA_DIAGNOSTIC,
  NODE_HCAPTCHA_3X3_COMPLETE,
  NODE_HCAPTCHA_3X3_FILL_IDENTITY,
  NODE_HCAPTCHA_3X3_INIT,
  NODE_HCAPTCHA_3X3_OPEN_SIGNUP,
  NODE_HCAPTCHA_3X3_SOLVE_CAPTCHA,
  NODE_HCAPTCHA_DATASET_COMPLETE,
  NODE_HCAPTCHA_DATASET_INIT,
  NODE_HCAPTCHA_DATASET_LOGIN,
  NODE_HCAPTCHA_DATASET_RUN,
  NODE_PROTOCOL_SESSION_CHECK,
  NODE_PROTOCOL_SESSION_INIT,
  NODE_RECAPTCHA_INSPECT,
  NODE_RECAPTCHA_QUEUE,
  NODE_RECAPTCHA_SOLVE,
  NODE_RESOURCE_PROBE,
  NODE_TURNSTILE_OPEN,
  NODE_TURNSTILE_RUN,
  TASK_TYPE_RUNTIME_DIAGNOSTICS,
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

function diagNode(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  observations: TaskObservationDefinition[],
  dataContract: TaskNodeDataContract,
): TaskNodeRegistration {
  return nodeDefinition({
    taskType: TASK_TYPE_RUNTIME_DIAGNOSTICS,
    id,
    name,
    group: '运行诊断',
    handler,
    capabilities,
    observations,
    dataContract,
  });
}

export function runtimeDiagnosticsNodeDefinitions(): TaskNodeRegistration[] {
  return [
    diagNode(
      NODE_CAPABILITY_CHECK,
      '浏览器能力验证',
      HANDLER_CAPABILITY_CHECK,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node'])],
      resultContract(),
    ),
    diagNode(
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
    diagNode(
      NODE_PROTOCOL_SESSION_CHECK,
      '混合会话验证',
      HANDLER_PROTOCOL_SESSION_CHECK,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node'])],
      resultContract(),
    ),
    diagNode(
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
    diagNode(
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
    diagNode(
      NODE_BROWSER_PROBE_OPEN,
      '打开网址',
      HANDLER_BROWSER_PROBE_OPEN,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['browser_probe'])],
      resultContract(),
    ),
    diagNode(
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
    diagNode(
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
    diagNode(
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
    diagNode(
      NODE_TURNSTILE_OPEN,
      '打开 SeekAi 验证页',
      HANDLER_TURNSTILE_OPEN,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node'])],
      resultContract(),
    ),
    diagNode(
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
    diagNode(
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
    diagNode(
      NODE_BROWSER_PROBE_COMPLETE,
      '任务完成',
      HANDLER_BROWSER_PROBE_COMPLETE,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultContract(),
    ),
    diagNode(
      NODE_HCAPTCHA_DATASET_INIT,
      '初始化 hCaptcha 数据集采集',
      HANDLER_HCAPTCHA_DATASET_INIT,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [
        observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding']),
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      ],
      failureContract(),
    ),
    diagNode(
      NODE_HCAPTCHA_DATASET_LOGIN,
      '唤醒 Linux.do 题目',
      HANDLER_HCAPTCHA_DATASET_LOGIN,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['hcaptcha_dataset_collection']),
      ],
      resultContract(),
    ),
    diagNode(
      NODE_HCAPTCHA_DATASET_RUN,
      '采集 hCaptcha 数据集',
      HANDLER_HCAPTCHA_DATASET_RUN,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['hcaptcha_dataset_collection']),
      ],
      resultContract(),
    ),
    diagNode(
      NODE_HCAPTCHA_DATASET_COMPLETE,
      '完成 hCaptcha 数据集采集',
      HANDLER_HCAPTCHA_DATASET_COMPLETE,
      [CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultContract(),
    ),
    diagNode(
      NODE_HCAPTCHA_3X3_INIT,
      '初始化 hCaptcha测试3X3',
      HANDLER_HCAPTCHA_3X3_INIT,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node'])],
      failureContract(),
    ),
    diagNode(
      NODE_HCAPTCHA_3X3_OPEN_SIGNUP,
      '打开 Oracle 注册页',
      HANDLER_HCAPTCHA_3X3_OPEN_SIGNUP,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['oracle_signup'])],
      failureContract(),
    ),
    diagNode(
      NODE_HCAPTCHA_3X3_FILL_IDENTITY,
      '填写注册身份',
      HANDLER_HCAPTCHA_3X3_FILL_IDENTITY,
      [CAPABILITY.BROWSER],
      [observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['oracle_signup'])],
      failureContract(),
    ),
    diagNode(
      NODE_HCAPTCHA_3X3_SOLVE_CAPTCHA,
      '通过 hCaptcha 并拿到 token',
      HANDLER_HCAPTCHA_3X3_SOLVE_CAPTCHA,
      [CAPABILITY.BROWSER],
      [
        observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['oracle_signup']),
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['hcaptcha_3x3_test']),
      ],
      {
        resultCodes: [
          { code: NODE_RESULT.SUCCESS, label: '拿到 token' },
          { code: NODE_RESULT.FAILURE, label: '失败' },
        ],
        dataFields: [
          { key: 'phase', label: '阶段' },
          { key: 'tokenLength', label: 'token 长度' },
        ],
      },
    ),
    diagNode(
      NODE_HCAPTCHA_3X3_COMPLETE,
      '结束 hCaptcha测试3X3',
      HANDLER_HCAPTCHA_3X3_COMPLETE,
      [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.PROXY],
      [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      resultContract(),
    ),
  ];
}
