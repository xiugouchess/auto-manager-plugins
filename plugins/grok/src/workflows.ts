import type { FlowTransition, WorkflowDefinition } from '@am/sdk';
import { STATS_AGGREGATION_STRATEGY, workflowTransitions } from '@am/compat';
import {
  HANDLER_AUTHORIZE_PLATFORM,
  HANDLER_BROWSER_COMPLETE,
  HANDLER_BROWSER_COMPLETE_REGISTRATION,
  HANDLER_BROWSER_INITIALIZE,
  HANDLER_BROWSER_OPEN_SIGNUP,
  HANDLER_BROWSER_PERSIST_REGISTRATION,
  HANDLER_BROWSER_SUBMIT_EMAIL,
  HANDLER_BROWSER_SUBMIT_PROFILE,
  HANDLER_BROWSER_VERIFY_EMAIL_CODE,
  HANDLER_PROTOCOL_COMPLETE,
  HANDLER_PROTOCOL_INITIALIZE,
  HANDLER_PROTOCOL_PERSIST_REGISTRATION,
  HANDLER_TURNSTILE_DIAGNOSTIC_COMPLETE,
  HANDLER_TURNSTILE_DIAGNOSTIC_INITIALIZE,
  HANDLER_TURNSTILE_DIAGNOSTIC_RUN,
  MODULE_GROK,
  NODE_AUTHORIZE_PLATFORM,
  NODE_BROWSER_COMPLETE,
  NODE_BROWSER_COMPLETE_REGISTRATION,
  NODE_BROWSER_INITIALIZE,
  NODE_BROWSER_OPEN_SIGNUP,
  NODE_BROWSER_PERSIST_REGISTRATION,
  NODE_BROWSER_SUBMIT_EMAIL,
  NODE_BROWSER_SUBMIT_PROFILE,
  NODE_BROWSER_VERIFY_EMAIL_CODE,
  NODE_PROTOCOL_COMPLETE,
  NODE_PROTOCOL_INITIALIZE,
  NODE_PROTOCOL_PERSIST_REGISTRATION,
  NODE_TURNSTILE_DIAGNOSTIC_COMPLETE,
  NODE_TURNSTILE_DIAGNOSTIC_INITIALIZE,
  NODE_TURNSTILE_DIAGNOSTIC_RUN,
  SIGNAL_PENDING_AUTHORIZATION,
  WORKFLOW_GROK_REGISTRATION,
  WORKFLOW_GROK_REGISTRATION_BROWSER,
  WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC,
} from './contract.ts';

function buildTransitions(nodes: Array<{ id: string; handler: string }>): FlowTransition[] {
  const edges: FlowTransition[] = [];
  const lastId = nodes[nodes.length - 1].id;
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (index === nodes.length - 1) {
      edges.push(
        { from: node.id, signal: 'default', endFlow: true },
        { from: node.id, signal: 'failed', endFlow: true, failFlow: true },
      );
      continue;
    }
    const skip = nodes.slice(index + 1, nodes.length - 1).map((n) => n.id);
    edges.push(
      { from: node.id, signal: 'default', to: nodes[index + 1].id },
      { from: node.id, signal: 'failed', to: lastId, skipNodeIds: skip, failFlow: true },
    );
  }
  const authIdx = nodes.findIndex((n) => n.id === NODE_AUTHORIZE_PLATFORM);
  if (authIdx > 1) {
    edges.push({
      from: nodes[0].id,
      signal: SIGNAL_PENDING_AUTHORIZATION,
      intent: 'jump',
      to: NODE_AUTHORIZE_PLATFORM,
      skipNodeIds: nodes.slice(1, authIdx).map((n) => n.id),
    });
  }
  return workflowTransitions(edges);
}

function runInfoMetricsForStatistics(statistics: Array<{ code: string; label: string }>) {
  const iconFor = (code: string) =>
    code === 'success' || code === 'failure' || code === 'exception' || code === 'second_factor'
      ? code
      : 'stat';
  return [
    ...statistics.map((s) => ({
      code: `stat_${s.code}`,
      label: s.label,
      icon: iconFor(s.code),
      value: 'stat',
      statCode: s.code,
    })),
    { code: 'completed', label: '完成数', icon: 'complete', value: 'completed' },
    {
      code: 'threads',
      label: '当前运行线程',
      icon: 'threads',
      value: 'threads',
      visibility: 'concurrent',
    },
    { code: 'average', label: '平均耗时', icon: 'average', value: 'average' },
  ];
}

function registrationWorkflow(
  workflow: string,
  nodes: Array<{ id: string; handler: string }>,
  withWebSession = true,
): WorkflowDefinition {
  const statistics = [
    { code: 'success', label: '成功', resultCodes: ['success'] },
    { code: 'failure', label: '失败', resultCodes: ['failure'] },
  ];
  return {
    id: workflow,
    moduleId: MODULE_GROK,
    module: MODULE_GROK,
    workflow,
    executionKind: 'browser',
    ...(withWebSession
      ? {
          webSessionPersistenceModes: ['account', 'task'],
          defaultWebSessionPersistenceMode: 'account',
        }
      : {
          webSessionPersistenceModes: [],
          defaultWebSessionPersistenceMode: '',
        }),
    nodes,
    lifecycle: {
      initializeNodeId: nodes[0].id,
      finalizeNodeId: nodes[nodes.length - 1].id,
    },
    transitions: buildTransitions(nodes),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
  } as WorkflowDefinition;
}

export function workflows(): WorkflowDefinition[] {
  const registrationNodes = [
    { id: NODE_PROTOCOL_INITIALIZE, handler: HANDLER_PROTOCOL_INITIALIZE },
    { id: NODE_BROWSER_COMPLETE_REGISTRATION, handler: HANDLER_BROWSER_COMPLETE_REGISTRATION },
    { id: NODE_AUTHORIZE_PLATFORM, handler: HANDLER_AUTHORIZE_PLATFORM },
    { id: NODE_PROTOCOL_PERSIST_REGISTRATION, handler: HANDLER_PROTOCOL_PERSIST_REGISTRATION },
    { id: NODE_PROTOCOL_COMPLETE, handler: HANDLER_PROTOCOL_COMPLETE },
  ];
  const browserRegistrationNodes = [
    { id: NODE_BROWSER_INITIALIZE, handler: HANDLER_BROWSER_INITIALIZE },
    { id: NODE_BROWSER_OPEN_SIGNUP, handler: HANDLER_BROWSER_OPEN_SIGNUP },
    { id: NODE_BROWSER_SUBMIT_EMAIL, handler: HANDLER_BROWSER_SUBMIT_EMAIL },
    { id: NODE_BROWSER_VERIFY_EMAIL_CODE, handler: HANDLER_BROWSER_VERIFY_EMAIL_CODE },
    { id: NODE_BROWSER_SUBMIT_PROFILE, handler: HANDLER_BROWSER_SUBMIT_PROFILE },
    { id: NODE_AUTHORIZE_PLATFORM, handler: HANDLER_AUTHORIZE_PLATFORM },
    { id: NODE_BROWSER_PERSIST_REGISTRATION, handler: HANDLER_BROWSER_PERSIST_REGISTRATION },
    { id: NODE_BROWSER_COMPLETE, handler: HANDLER_BROWSER_COMPLETE },
  ];
  const diagnosticNodes = [
    { id: NODE_TURNSTILE_DIAGNOSTIC_INITIALIZE, handler: HANDLER_TURNSTILE_DIAGNOSTIC_INITIALIZE },
    { id: NODE_TURNSTILE_DIAGNOSTIC_RUN, handler: HANDLER_TURNSTILE_DIAGNOSTIC_RUN },
    { id: NODE_TURNSTILE_DIAGNOSTIC_COMPLETE, handler: HANDLER_TURNSTILE_DIAGNOSTIC_COMPLETE },
  ];

  return [
    registrationWorkflow(WORKFLOW_GROK_REGISTRATION, registrationNodes, true),
    registrationWorkflow(WORKFLOW_GROK_REGISTRATION_BROWSER, browserRegistrationNodes, true),
    registrationWorkflow(WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC, diagnosticNodes, false),
  ];
}
