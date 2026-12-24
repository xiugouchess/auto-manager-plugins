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

const PERSISTENCE_MODES = {
  TASK: 'task',
  ACCOUNT: 'account',
  BOUND_ACCOUNT: 'bound_account',
  NONE: 'none',
} as const;
type WorkflowRegistration = WorkflowDefinition;
const RUN_STAT = {
  SUCCESS: 'success',
  EXCEPTION: 'exception',
  FAILURE: 'failure',
} as const;
import {
  CHECKIN_SIGNAL_SITE_EXCEPTION,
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
  MODULE_PUBLIC_WELFARE_AUTOMATION,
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
  RUNTIME_ACTION_SUBMIT_INFORMATION,
  RUNTIME_SIGNAL_CONTINUE,
  WORKFLOW_ANY_KEEPALIVE,
  WORKFLOW_BORING_CLOUD_CHECK,
  WORKFLOW_CASA_CHECKIN,
  WORKFLOW_CHATFLOWS_CHECKIN,
  WORKFLOW_KEYRUO_REGISTRATION,
  WORKFLOW_PUBLIC_WELFARE_CHECKIN,
  WORKFLOW_TELEAGENT_KEEPALIVE,
} from './contract.ts';

interface FlowNodeRef {
  id: string;
  handler: string;
}

function runInfoMetricsForStatistics(
  statistics: Array<{ code: string; label: string }>,
): Array<{ code: string; label: string; statisticCode: string }> {
  return statistics.map((stat) => ({
    code: stat.code,
    label: stat.label,
    statisticCode: stat.code,
  }));
}

function finalEdges(nodeId: string): FlowTransition[] {
  return [
    { from: nodeId, signal: NODE_SIGNAL.DEFAULT, endFlow: true },
    { from: nodeId, signal: NODE_SIGNAL.FAILED, endFlow: true, failFlow: true },
  ];
}

function linearFailureTransitions(nodes: FlowNodeRef[]): FlowTransition[] {
  const finalNode = nodes[nodes.length - 1].id;
  const edges: FlowTransition[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (i === nodes.length - 1) {
      edges.push(...finalEdges(node.id));
      continue;
    }
    const nextNode = nodes[i + 1].id;
    const skipNodeIds = nodes.slice(i + 1, nodes.length - 1).map((later) => later.id);
    edges.push(
      { from: node.id, signal: NODE_SIGNAL.DEFAULT, to: nextNode },
      {
        from: node.id,
        signal: CHECKIN_SIGNAL_SITE_EXCEPTION,
        to: nextNode,
        intent: 'normal',
      },
      {
        from: node.id,
        signal: NODE_SIGNAL.FAILED,
        to: finalNode,
        skipNodeIds,
        failFlow: true,
      },
    );
  }
  return workflowTransitions(edges);
}

function checkInEdges(from: string, nextNode: string, skipNodeIds: string[]): FlowTransition[] {
  return [
    { from, signal: NODE_SIGNAL.DEFAULT, to: nextNode },
    {
      from,
      signal: CHECKIN_SIGNAL_SITE_EXCEPTION,
      to: nextNode,
      intent: 'normal',
    },
    { from, signal: NODE_SIGNAL.FAILED, to: NODE_COMPLETE, skipNodeIds, failFlow: true },
  ];
}

function publicWelfareCheckInRegistration(): WorkflowRegistration {
  const statistics = [
    { code: RUN_STAT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: RUN_STAT.EXCEPTION, label: '异常', resultCodes: [NODE_RESULT.EXCEPTION] },
    { code: RUN_STAT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodes: FlowNodeRef[] = [
    { id: NODE_INITIALIZE, handler: HANDLER_INITIALIZE },
    { id: NODE_CHECKIN, handler: HANDLER_CHECKIN },
    { id: NODE_HOTARU_CHECKIN, handler: HANDLER_HOTARU_CHECKIN },
    { id: NODE_NHH_CHECKIN, handler: HANDLER_NHH_CHECKIN },
    { id: NODE_CIALLO_CHECKIN, handler: HANDLER_CIALLO_CHECKIN },
    { id: NODE_RUNANYTIME_CHECKIN, handler: HANDLER_RUNANYTIME_CHECKIN },
    { id: NODE_AGENTROUTER_CHECKIN, handler: HANDLER_AGENTROUTER_CHECKIN },
    { id: NODE_COMPLETE, handler: HANDLER_COMPLETE },
  ];
  const transitions = workflowTransitions([
    { from: NODE_INITIALIZE, signal: NODE_SIGNAL.DEFAULT, to: NODE_CHECKIN },
    {
      from: NODE_INITIALIZE,
      signal: NODE_SIGNAL.FAILED,
      to: NODE_COMPLETE,
      skipNodeIds: [
        NODE_CHECKIN,
        NODE_HOTARU_CHECKIN,
        NODE_NHH_CHECKIN,
        NODE_CIALLO_CHECKIN,
        NODE_RUNANYTIME_CHECKIN,
        NODE_AGENTROUTER_CHECKIN,
      ],
      failFlow: true,
    },
    ...checkInEdges(NODE_CHECKIN, NODE_HOTARU_CHECKIN, [
      NODE_HOTARU_CHECKIN,
      NODE_NHH_CHECKIN,
      NODE_CIALLO_CHECKIN,
      NODE_RUNANYTIME_CHECKIN,
      NODE_AGENTROUTER_CHECKIN,
    ]),
    ...checkInEdges(NODE_HOTARU_CHECKIN, NODE_NHH_CHECKIN, [
      NODE_NHH_CHECKIN,
      NODE_CIALLO_CHECKIN,
      NODE_RUNANYTIME_CHECKIN,
      NODE_AGENTROUTER_CHECKIN,
    ]),
    ...checkInEdges(NODE_NHH_CHECKIN, NODE_CIALLO_CHECKIN, [
      NODE_CIALLO_CHECKIN,
      NODE_RUNANYTIME_CHECKIN,
      NODE_AGENTROUTER_CHECKIN,
    ]),
    ...checkInEdges(NODE_CIALLO_CHECKIN, NODE_RUNANYTIME_CHECKIN, [
      NODE_RUNANYTIME_CHECKIN,
      NODE_AGENTROUTER_CHECKIN,
    ]),
    ...checkInEdges(NODE_RUNANYTIME_CHECKIN, NODE_AGENTROUTER_CHECKIN, [NODE_AGENTROUTER_CHECKIN]),
    { from: NODE_AGENTROUTER_CHECKIN, signal: NODE_SIGNAL.DEFAULT, to: NODE_COMPLETE },
    {
      from: NODE_AGENTROUTER_CHECKIN,
      signal: CHECKIN_SIGNAL_SITE_EXCEPTION,
      to: NODE_COMPLETE,
      intent: 'normal',
    },
    { from: NODE_AGENTROUTER_CHECKIN, signal: NODE_SIGNAL.FAILED, to: NODE_COMPLETE, failFlow: true },
    ...finalEdges(NODE_COMPLETE),
  ]);
  return {
    id: WORKFLOW_PUBLIC_WELFARE_CHECKIN,
    moduleId: MODULE_PUBLIC_WELFARE_AUTOMATION,
    executionKind: EXECUTION_KIND.BROWSER,
    webSessionPersistenceModes: [PERSISTENCE_MODES.TASK, PERSISTENCE_MODES.BOUND_ACCOUNT],
    defaultWebSessionPersistenceMode: PERSISTENCE_MODES.TASK,
    nodes,
    lifecycle: {
      initializeNodeId: NODE_INITIALIZE,
      finalizeNodeId: NODE_COMPLETE,
    },
    transitions,
    runtimeActions: [{ id: RUNTIME_ACTION_SUBMIT_INFORMATION, signal: RUNTIME_SIGNAL_CONTINUE }],
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
  };
}

function chatflowsCheckInRegistration(): WorkflowRegistration {
  const statistics = [
    { code: RUN_STAT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: RUN_STAT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodes: FlowNodeRef[] = [
    { id: NODE_CHATFLOWS_INITIALIZE, handler: HANDLER_CHATFLOWS_INITIALIZE },
    { id: NODE_CHATFLOWS_CHECKIN, handler: HANDLER_CHATFLOWS_CHECKIN },
    { id: NODE_CHATFLOWS_COMPLETE, handler: HANDLER_CHATFLOWS_COMPLETE },
  ];
  return {
    id: WORKFLOW_CHATFLOWS_CHECKIN,
    moduleId: MODULE_PUBLIC_WELFARE_AUTOMATION,
    executionKind: EXECUTION_KIND.BROWSER,
    webSessionPersistenceModes: [PERSISTENCE_MODES.TASK, PERSISTENCE_MODES.BOUND_ACCOUNT],
    defaultWebSessionPersistenceMode: PERSISTENCE_MODES.TASK,
    nodes,
    lifecycle: {
      initializeNodeId: NODE_CHATFLOWS_INITIALIZE,
      finalizeNodeId: NODE_CHATFLOWS_COMPLETE,
    },
    transitions: workflowTransitions([
      { from: NODE_CHATFLOWS_INITIALIZE, signal: NODE_SIGNAL.DEFAULT, to: NODE_CHATFLOWS_CHECKIN },
      {
        from: NODE_CHATFLOWS_INITIALIZE,
        signal: NODE_SIGNAL.FAILED,
        to: NODE_CHATFLOWS_COMPLETE,
        skipNodeIds: [NODE_CHATFLOWS_CHECKIN],
        failFlow: true,
      },
      { from: NODE_CHATFLOWS_CHECKIN, signal: NODE_SIGNAL.DEFAULT, to: NODE_CHATFLOWS_COMPLETE },
      {
        from: NODE_CHATFLOWS_CHECKIN,
        signal: NODE_SIGNAL.FAILED,
        to: NODE_CHATFLOWS_COMPLETE,
        failFlow: true,
      },
      ...finalEdges(NODE_CHATFLOWS_COMPLETE),
    ]),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
  };
}

function anyKeepAliveRegistration(): WorkflowRegistration {
  const statistics = [
    { code: RUN_STAT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: RUN_STAT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodes: FlowNodeRef[] = [
    { id: NODE_ANY_KEEPALIVE, handler: HANDLER_ANY_KEEPALIVE },
    { id: NODE_ANY_KEEPALIVE_DONE, handler: HANDLER_ANY_KEEPALIVE_DONE },
  ];
  return {
    id: WORKFLOW_ANY_KEEPALIVE,
    moduleId: MODULE_PUBLIC_WELFARE_AUTOMATION,
    executionKind: EXECUTION_KIND.API,
    nodes,
    lifecycle: {
      initializeNodeId: NODE_ANY_KEEPALIVE,
      finalizeNodeId: NODE_ANY_KEEPALIVE_DONE,
    },
    transitions: workflowTransitions([
      { from: NODE_ANY_KEEPALIVE, signal: NODE_SIGNAL.DEFAULT, to: NODE_ANY_KEEPALIVE_DONE },
      {
        from: NODE_ANY_KEEPALIVE,
        signal: NODE_SIGNAL.FAILED,
        to: NODE_ANY_KEEPALIVE_DONE,
        failFlow: true,
      },
      ...finalEdges(NODE_ANY_KEEPALIVE_DONE),
    ]),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
    },
  };
}

function teleAgentKeepAliveRegistration(): WorkflowRegistration {
  const statistics = [
    { code: RUN_STAT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: RUN_STAT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodes: FlowNodeRef[] = [
    { id: NODE_TELEAGENT_INITIALIZE, handler: HANDLER_TELEAGENT_INITIALIZE },
    { id: NODE_TELEAGENT_KEEPALIVE, handler: HANDLER_TELEAGENT_KEEPALIVE },
    { id: NODE_TELEAGENT_COMPLETE, handler: HANDLER_TELEAGENT_COMPLETE },
  ];
  return {
    id: WORKFLOW_TELEAGENT_KEEPALIVE,
    moduleId: MODULE_PUBLIC_WELFARE_AUTOMATION,
    executionKind: EXECUTION_KIND.BROWSER,
    webSessionPersistenceModes: [PERSISTENCE_MODES.TASK, PERSISTENCE_MODES.BOUND_ACCOUNT],
    defaultWebSessionPersistenceMode: PERSISTENCE_MODES.TASK,
    nodes,
    lifecycle: {
      initializeNodeId: NODE_TELEAGENT_INITIALIZE,
      finalizeNodeId: NODE_TELEAGENT_COMPLETE,
    },
    transitions: linearFailureTransitions(nodes),
    runtimeActions: [{ id: RUNTIME_ACTION_SUBMIT_INFORMATION, signal: RUNTIME_SIGNAL_CONTINUE }],
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
  };
}

function keyruoRegistration(): WorkflowRegistration {
  const statistics = [
    { code: RUN_STAT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: RUN_STAT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodes: FlowNodeRef[] = [
    { id: NODE_KEYRUO_INITIALIZE, handler: HANDLER_KEYRUO_INITIALIZE },
    { id: NODE_KEYRUO_REGISTER, handler: HANDLER_KEYRUO_REGISTER },
    { id: NODE_KEYRUO_CREATE_API_KEYS, handler: HANDLER_KEYRUO_CREATE_API_KEYS },
    { id: NODE_KEYRUO_PERSIST, handler: HANDLER_KEYRUO_PERSIST },
    { id: NODE_KEYRUO_PUSH_SUB2API, handler: HANDLER_KEYRUO_PUSH_SUB2API },
    { id: NODE_KEYRUO_COMPLETE, handler: HANDLER_KEYRUO_COMPLETE },
  ];
  return {
    id: WORKFLOW_KEYRUO_REGISTRATION,
    moduleId: MODULE_PUBLIC_WELFARE_AUTOMATION,
    executionKind: EXECUTION_KIND.PROTOCOL,
    webSessionPersistenceModes: [PERSISTENCE_MODES.ACCOUNT],
    defaultWebSessionPersistenceMode: PERSISTENCE_MODES.ACCOUNT,
    nodes,
    lifecycle: {
      initializeNodeId: NODE_KEYRUO_INITIALIZE,
      finalizeNodeId: NODE_KEYRUO_COMPLETE,
    },
    transitions: linearFailureTransitions(nodes),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
  };
}

function boringCloudCheckRegistration(): WorkflowRegistration {
  const statistics = [
    { code: RUN_STAT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: RUN_STAT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodes: FlowNodeRef[] = [
    { id: NODE_BORING_CLOUD_CHECK, handler: HANDLER_BORING_CLOUD_CHECK },
    { id: NODE_BORING_CLOUD_COMPLETE, handler: HANDLER_BORING_CLOUD_COMPLETE },
  ];
  return {
    id: WORKFLOW_BORING_CLOUD_CHECK,
    moduleId: MODULE_PUBLIC_WELFARE_AUTOMATION,
    executionKind: EXECUTION_KIND.API,
    nodes,
    lifecycle: {
      initializeNodeId: NODE_BORING_CLOUD_CHECK,
      finalizeNodeId: NODE_BORING_CLOUD_COMPLETE,
    },
    transitions: workflowTransitions([
      { from: NODE_BORING_CLOUD_CHECK, signal: NODE_SIGNAL.DEFAULT, to: NODE_BORING_CLOUD_COMPLETE },
      {
        from: NODE_BORING_CLOUD_CHECK,
        signal: NODE_SIGNAL.FAILED,
        to: NODE_BORING_CLOUD_COMPLETE,
        failFlow: true,
      },
      ...finalEdges(NODE_BORING_CLOUD_COMPLETE),
    ]),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
    },
  };
}

function casaCheckInRegistration(): WorkflowRegistration {
  const statistics = [
    { code: RUN_STAT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: RUN_STAT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodes: FlowNodeRef[] = [
    { id: NODE_CASA_CHECKIN, handler: HANDLER_CASA_CHECKIN },
    { id: NODE_CASA_COMPLETE, handler: HANDLER_CASA_COMPLETE },
  ];
  return {
    id: WORKFLOW_CASA_CHECKIN,
    moduleId: MODULE_PUBLIC_WELFARE_AUTOMATION,
    executionKind: EXECUTION_KIND.API,
    nodes,
    lifecycle: {
      initializeNodeId: NODE_CASA_CHECKIN,
      finalizeNodeId: NODE_CASA_COMPLETE,
    },
    transitions: workflowTransitions([
      { from: NODE_CASA_CHECKIN, signal: NODE_SIGNAL.DEFAULT, to: NODE_CASA_COMPLETE },
      {
        from: NODE_CASA_CHECKIN,
        signal: NODE_SIGNAL.FAILED,
        to: NODE_CASA_COMPLETE,
        failFlow: true,
      },
      ...finalEdges(NODE_CASA_COMPLETE),
    ]),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
  };
}

export function workflows(): WorkflowRegistration[] {
  return [
    publicWelfareCheckInRegistration(),
    chatflowsCheckInRegistration(),
    anyKeepAliveRegistration(),
    teleAgentKeepAliveRegistration(),
    keyruoRegistration(),
    boringCloudCheckRegistration(),
    casaCheckInRegistration(),
  ];
}
