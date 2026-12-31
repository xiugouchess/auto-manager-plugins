import type { FlowTransition, WorkflowDefinition } from '@am/sdk';
import {
  EXECUTION_KIND,
  NODE_RESULT,
  NODE_SIGNAL,
  PROGRESS_LOG_PROJECTION,
  PROGRESS_LOG_SCOPE,
  STATS_AGGREGATION_STRATEGY,
  workflowTransitions,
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
  MODULE_RUNTIME_DIAGNOSTICS,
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
  RUNTIME_ACTION_SUBMIT_INFORMATION,
  RUNTIME_SIGNAL_CONTINUE,
  WORKFLOW_BROWSER_PROBE,
  WORKFLOW_CAPABILITY_CHECK,
  WORKFLOW_CAPTCHA_DIAGNOSTIC,
  WORKFLOW_CONTROL_NODE_PROBE,
  WORKFLOW_GPU_CONTROL_NODE_PROBE,
  WORKFLOW_HCAPTCHA_3X3_TEST,
  WORKFLOW_HCAPTCHA_DATASET_COLLECTION,
  WORKFLOW_PROTOCOL_SESSION_CHECK,
  WORKFLOW_RECAPTCHA_INSPECTION,
  WORKFLOW_RECAPTCHA_QUEUE,
  WORKFLOW_RECAPTCHA_SOLVE,
  WORKFLOW_TURNSTILE_DIAGNOSTIC,
} from './contract.ts';
import {
  browserProbeSettingsSchema,
  captchaDiagnosticSettingsSchema,
  diagnosticProxySettingsSchema,
  hcaptcha3x3SettingsSchema,
  hcaptchaDatasetCollectionSettingsSchema,
  recaptchaSolveSettingsSchema,
  turnstileDiagnosticSettingsSchema,
} from './config.ts';

function statisticsAndInfo() {
  const runStatistics = [
    { code: NODE_RESULT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: NODE_RESULT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const runInfo = runStatistics.map((s) => ({
    code: s.code,
    label: s.label,
    resultCodes: [...s.resultCodes],
  }));
  const runPolicy = {
    statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
  };
  return { runStatistics, runInfo, runPolicy };
}

function linearFailureTransitions(nodeIds: string[]): FlowTransition[] {
  const edges: FlowTransition[] = [];
  for (let i = 0; i < nodeIds.length; i += 1) {
    const id = nodeIds[i];
    if (i === nodeIds.length - 1) {
      edges.push({ from: id, signal: NODE_SIGNAL.DEFAULT, endFlow: true });
      edges.push({ from: id, signal: NODE_SIGNAL.FAILED, endFlow: true, failFlow: true });
    } else {
      const skip = nodeIds.slice(i + 1, nodeIds.length - 1);
      edges.push({ from: id, signal: NODE_SIGNAL.DEFAULT, to: nodeIds[i + 1] });
      edges.push({
        from: id,
        signal: NODE_SIGNAL.FAILED,
        to: nodeIds[nodeIds.length - 1],
        skipNodeIds: skip,
        failFlow: true,
      });
    }
  }
  return workflowTransitions(edges);
}

function probeWf(
  id: string,
  label: string,
  businessNode: string,
  businessHandler: string,
  runtimeRequirements: WorkflowDefinition['runtimeRequirements'],
  settingsSchema: WorkflowDefinition['settingsSchema'],
  allowTaskPersistence = false,
): WorkflowDefinition {
  const stats = statisticsAndInfo();
  const nodeIds = [NODE_BROWSER_PROBE_INIT, businessNode, NODE_BROWSER_PROBE_COMPLETE];
  return {
    id,
    moduleId: MODULE_RUNTIME_DIAGNOSTICS,
    label,
    executionKind: EXECUTION_KIND.BROWSER,
    runtimeRequirements,
    settingsSchema,
    ...(allowTaskPersistence ? { webSessionPersistenceModes: ['task'] } : {}),
    nodes: [
      { id: NODE_BROWSER_PROBE_INIT, handler: HANDLER_BROWSER_PROBE_INIT },
      { id: businessNode, handler: businessHandler },
      { id: NODE_BROWSER_PROBE_COMPLETE, handler: HANDLER_BROWSER_PROBE_COMPLETE },
    ],
    lifecycle: {
      initializeNodeId: NODE_BROWSER_PROBE_INIT,
      finalizeNodeId: NODE_BROWSER_PROBE_COMPLETE,
    },
    transitions: linearFailureTransitions(nodeIds),
    ...stats,
  };
}

export function hcaptcha3x3TestWorkflow(): WorkflowDefinition {
  const nodeSteps = [
    { id: NODE_HCAPTCHA_3X3_INIT, handler: HANDLER_HCAPTCHA_3X3_INIT },
    { id: NODE_HCAPTCHA_3X3_OPEN_SIGNUP, handler: HANDLER_HCAPTCHA_3X3_OPEN_SIGNUP },
    { id: NODE_HCAPTCHA_3X3_FILL_IDENTITY, handler: HANDLER_HCAPTCHA_3X3_FILL_IDENTITY },
    { id: NODE_HCAPTCHA_3X3_SOLVE_CAPTCHA, handler: HANDLER_HCAPTCHA_3X3_SOLVE_CAPTCHA },
    { id: NODE_HCAPTCHA_3X3_COMPLETE, handler: HANDLER_HCAPTCHA_3X3_COMPLETE },
  ];
  const transitionList: FlowTransition[] = [];
  for (let i = 0; i < nodeSteps.length; i += 1) {
    const node = nodeSteps[i];
    if (node.id === NODE_HCAPTCHA_3X3_COMPLETE) {
      transitionList.push({ from: node.id, signal: NODE_SIGNAL.DEFAULT, endFlow: true });
      transitionList.push({
        from: node.id,
        signal: NODE_SIGNAL.FAILED,
        endFlow: true,
        failFlow: true,
      });
      continue;
    }
    transitionList.push({
      from: node.id,
      to: nodeSteps[i + 1].id,
      signal: NODE_SIGNAL.DEFAULT,
    });
    transitionList.push({
      from: node.id,
      to: NODE_HCAPTCHA_3X3_COMPLETE,
      signal: NODE_SIGNAL.FAILED,
      intent: 'failed',
      skipNodeIds: nodeSteps.slice(i + 1, -1).map((n) => n.id),
      failFlow: true,
    });
  }
  const runStatistics = [
    { code: NODE_RESULT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: NODE_RESULT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  return {
    id: WORKFLOW_HCAPTCHA_3X3_TEST,
    moduleId: MODULE_RUNTIME_DIAGNOSTICS,
    name: 'hCaptcha测试3X3',
    label: 'hCaptcha测试3X3',
    executionKind: EXECUTION_KIND.BROWSER,
    runtimeRequirements: {
      accountPool: true,
      browser: true,
      hcaptchaSolver: true,
      proxy: true,
    },
    settingsSchema: hcaptcha3x3SettingsSchema(),
    nodes: nodeSteps,
    lifecycle: {
      initializeNodeId: NODE_HCAPTCHA_3X3_INIT,
      finalizeNodeId: NODE_HCAPTCHA_3X3_COMPLETE,
    },
    transitions: workflowTransitions(transitionList),
    runStatistics,
    runInfo: runStatistics.map((stat) => ({ code: stat.code, label: stat.label })),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.TASK_RUN,
    },
  };
}

export function allWorkflowRegistrations(): WorkflowDefinition[] {
  const stats = statisticsAndInfo();
  const proxySchema = diagnosticProxySettingsSchema();

  const turnstileWf: WorkflowDefinition = {
    id: WORKFLOW_TURNSTILE_DIAGNOSTIC,
    moduleId: MODULE_RUNTIME_DIAGNOSTICS,
    label: 'Cloudflare验证诊断',
    executionKind: EXECUTION_KIND.BROWSER,
    runtimeRequirements: { browser: true, proxy: true },
    settingsSchema: turnstileDiagnosticSettingsSchema(),
    nodes: [
      { id: NODE_BROWSER_PROBE_INIT, handler: HANDLER_BROWSER_PROBE_INIT },
      { id: NODE_TURNSTILE_OPEN, handler: HANDLER_TURNSTILE_OPEN },
      { id: NODE_TURNSTILE_RUN, handler: HANDLER_TURNSTILE_RUN },
      { id: NODE_BROWSER_PROBE_COMPLETE, handler: HANDLER_BROWSER_PROBE_COMPLETE },
    ],
    lifecycle: {
      initializeNodeId: NODE_BROWSER_PROBE_INIT,
      finalizeNodeId: NODE_BROWSER_PROBE_COMPLETE,
    },
    transitions: linearFailureTransitions([
      NODE_BROWSER_PROBE_INIT,
      NODE_TURNSTILE_OPEN,
      NODE_TURNSTILE_RUN,
      NODE_BROWSER_PROBE_COMPLETE,
    ]),
    ...stats,
  };

  const protocolSessionWf: WorkflowDefinition = {
    id: WORKFLOW_PROTOCOL_SESSION_CHECK,
    moduleId: MODULE_RUNTIME_DIAGNOSTICS,
    label: '混合会话验证',
    executionKind: EXECUTION_KIND.BROWSER,
    runtimeRequirements: { browser: true, proxy: true },
    settingsSchema: proxySchema,
    nodes: [
      { id: NODE_PROTOCOL_SESSION_INIT, handler: HANDLER_PROTOCOL_SESSION_INIT },
      { id: NODE_PROTOCOL_SESSION_CHECK, handler: HANDLER_PROTOCOL_SESSION_CHECK },
      { id: NODE_BROWSER_PROBE_COMPLETE, handler: HANDLER_BROWSER_PROBE_COMPLETE },
    ],
    lifecycle: {
      initializeNodeId: NODE_PROTOCOL_SESSION_INIT,
      finalizeNodeId: NODE_BROWSER_PROBE_COMPLETE,
    },
    transitions: linearFailureTransitions([
      NODE_PROTOCOL_SESSION_INIT,
      NODE_PROTOCOL_SESSION_CHECK,
      NODE_BROWSER_PROBE_COMPLETE,
    ]),
    ...stats,
  };

  const hcaptchaDatasetWf: WorkflowDefinition = {
    id: WORKFLOW_HCAPTCHA_DATASET_COLLECTION,
    moduleId: MODULE_RUNTIME_DIAGNOSTICS,
    adminOnly: true,
    label: 'hCaptcha 数据集采集',
    executionKind: EXECUTION_KIND.BROWSER,
    runtimeRequirements: { browser: true, proxy: true },
    settingsSchema: hcaptchaDatasetCollectionSettingsSchema(),
    nodes: [
      { id: NODE_HCAPTCHA_DATASET_INIT, handler: HANDLER_HCAPTCHA_DATASET_INIT },
      { id: NODE_HCAPTCHA_DATASET_LOGIN, handler: HANDLER_HCAPTCHA_DATASET_LOGIN },
      { id: NODE_HCAPTCHA_DATASET_RUN, handler: HANDLER_HCAPTCHA_DATASET_RUN },
      { id: NODE_HCAPTCHA_DATASET_COMPLETE, handler: HANDLER_HCAPTCHA_DATASET_COMPLETE },
    ],
    lifecycle: {
      initializeNodeId: NODE_HCAPTCHA_DATASET_INIT,
      finalizeNodeId: NODE_HCAPTCHA_DATASET_COMPLETE,
    },
    transitions: linearFailureTransitions([
      NODE_HCAPTCHA_DATASET_INIT,
      NODE_HCAPTCHA_DATASET_LOGIN,
      NODE_HCAPTCHA_DATASET_RUN,
      NODE_HCAPTCHA_DATASET_COMPLETE,
    ]),
    runtimeActions: [{ id: RUNTIME_ACTION_SUBMIT_INFORMATION, signal: RUNTIME_SIGNAL_CONTINUE }],
    ...stats,
  };

  return [
    probeWf(
      WORKFLOW_BROWSER_PROBE,
      '打开网址测试',
      NODE_BROWSER_PROBE_OPEN,
      HANDLER_BROWSER_PROBE_OPEN,
      { browser: true, proxy: true },
      browserProbeSettingsSchema(),
      true,
    ),
    probeWf(
      WORKFLOW_CONTROL_NODE_PROBE,
      '仅控制节点',
      NODE_RESOURCE_PROBE,
      HANDLER_RESOURCE_PROBE,
      { browser: true, proxy: true },
      proxySchema,
    ),
    probeWf(
      WORKFLOW_GPU_CONTROL_NODE_PROBE,
      'reCAPTCHA GPU+控制节点',
      NODE_RESOURCE_PROBE,
      HANDLER_RESOURCE_PROBE,
      { browser: true, proxy: true, recaptchaSolver: true, recaptchaGPUOnly: true },
      proxySchema,
    ),
    probeWf(
      WORKFLOW_RECAPTCHA_INSPECTION,
      '识别 reCAPTCHA',
      NODE_RECAPTCHA_INSPECT,
      HANDLER_RECAPTCHA_INSPECT,
      { browser: true, proxy: true },
      proxySchema,
    ),
    probeWf(
      WORKFLOW_RECAPTCHA_SOLVE,
      'reCAPTCHA 解题',
      NODE_RECAPTCHA_SOLVE,
      HANDLER_RECAPTCHA_SOLVE,
      { browser: true, proxy: true, recaptchaSolver: true },
      recaptchaSolveSettingsSchema(),
    ),
    turnstileWf,
    probeWf(
      WORKFLOW_RECAPTCHA_QUEUE,
      'reCAPTCHA GPU 队列',
      NODE_RECAPTCHA_QUEUE,
      HANDLER_RECAPTCHA_QUEUE,
      { browser: true, proxy: true, recaptchaSolver: true, recaptchaGPUOnly: true },
      proxySchema,
    ),
    probeWf(
      WORKFLOW_CAPTCHA_DIAGNOSTIC,
      '验证码诊断',
      NODE_CAPTCHA_DIAGNOSTIC,
      HANDLER_CAPTCHA_DIAGNOSTIC,
      { browser: true, proxy: true },
      captchaDiagnosticSettingsSchema(),
    ),
    probeWf(
      WORKFLOW_CAPABILITY_CHECK,
      '浏览器能力验证',
      NODE_CAPABILITY_CHECK,
      HANDLER_CAPABILITY_CHECK,
      { browser: true, proxy: true },
      proxySchema,
    ),
    protocolSessionWf,
    hcaptchaDatasetWf,
    hcaptcha3x3TestWorkflow(),
  ];
}
