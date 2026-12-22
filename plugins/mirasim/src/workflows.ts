import type { FlowTransition, WorkflowDefinition } from '@am/sdk';
import {
  PROGRESS_LOG_PROJECTION,
  PROGRESS_LOG_SCOPE,
  STATS_AGGREGATION_STRATEGY,
  workflowTransitions,
} from '@am/compat';
import {
  EXECUTION_RANGE_AUTHORIZATION,
  EXECUTION_RANGE_FULL,
  EXECUTION_RANGE_OWN_INVITE_CODE,
  EXECUTION_RANGE_TOKEN,
  HANDLER_COMPLETE,
  HANDLER_FINISH_PLATFORM_LOGIN,
  HANDLER_INITIALIZE,
  HANDLER_PERSIST_ACCOUNT,
  HANDLER_REGISTRATION_NEW_AUTHORIZE,
  HANDLER_REGISTRATION_NEW_COMPLETE,
  HANDLER_REGISTRATION_NEW_INITIALIZE,
  HANDLER_REGISTRATION_NEW_PERSIST,
  HANDLER_REGISTRATION_NEW_REWARD,
  HANDLER_REGISTRATION_NEW_SEND_EMAIL_CODE,
  HANDLER_REGISTRATION_NEW_VERIFY_EMAIL_CODE,
  HANDLER_SKIP_AUTHORIZATION_PAGES,
  HANDLER_SUBMIT_EMAIL,
  HANDLER_VERIFY_EMAIL_CODE,
  MODULE_MIRASIM,
  NODE_COMPLETE,
  NODE_FINISH_PLATFORM_LOGIN,
  NODE_INITIALIZE,
  NODE_PERSIST_ACCOUNT,
  NODE_REGISTRATION_NEW_AUTHORIZE,
  NODE_REGISTRATION_NEW_COMPLETE,
  NODE_REGISTRATION_NEW_INITIALIZE,
  NODE_REGISTRATION_NEW_PERSIST,
  NODE_REGISTRATION_NEW_REWARD,
  NODE_REGISTRATION_NEW_SEND_EMAIL_CODE,
  NODE_REGISTRATION_NEW_VERIFY_EMAIL_CODE,
  NODE_SKIP_AUTHORIZATION_PAGES,
  NODE_SUBMIT_EMAIL,
  NODE_VERIFY_EMAIL_CODE,
  WORKFLOW_REGISTRATION_AUTHORIZATION,
  WORKFLOW_REGISTRATION_NEW,
} from './contract.ts';

function buildLinearTransitions(nodes: Array<{ id: string; handler: string }>): FlowTransition[] {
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

function registrationAuthorization(): WorkflowDefinition {
  const statistics = [
    { code: 'success', label: '成功', resultCodes: ['success'] },
    { code: 'failure', label: '失败', resultCodes: ['failure'] },
  ];
  const nodes = [
    { id: NODE_INITIALIZE, handler: HANDLER_INITIALIZE },
    { id: NODE_SUBMIT_EMAIL, handler: HANDLER_SUBMIT_EMAIL },
    { id: NODE_VERIFY_EMAIL_CODE, handler: HANDLER_VERIFY_EMAIL_CODE },
    { id: NODE_SKIP_AUTHORIZATION_PAGES, handler: HANDLER_SKIP_AUTHORIZATION_PAGES },
    { id: NODE_FINISH_PLATFORM_LOGIN, handler: HANDLER_FINISH_PLATFORM_LOGIN },
    { id: NODE_PERSIST_ACCOUNT, handler: HANDLER_PERSIST_ACCOUNT },
    { id: NODE_COMPLETE, handler: HANDLER_COMPLETE },
  ];
  const executionNodes = [
    NODE_SUBMIT_EMAIL,
    NODE_VERIFY_EMAIL_CODE,
    NODE_SKIP_AUTHORIZATION_PAGES,
    NODE_FINISH_PLATFORM_LOGIN,
    NODE_PERSIST_ACCOUNT,
  ];
  return {
    id: WORKFLOW_REGISTRATION_AUTHORIZATION,
    moduleId: MODULE_MIRASIM,
    module: MODULE_MIRASIM,
    workflow: WORKFLOW_REGISTRATION_AUTHORIZATION,
    executionKind: 'browser',
    webSessionPersistenceModes: ['account'],
    defaultWebSessionPersistenceMode: 'account',
    nodes,
    executionRanges: [
      { id: EXECUTION_RANGE_FULL, label: '仅注册', nodeIds: executionNodes },
      { id: EXECUTION_RANGE_TOKEN, label: '获取令牌', nodeIds: executionNodes },
      { id: EXECUTION_RANGE_OWN_INVITE_CODE, label: '获取自身邀请码', nodeIds: executionNodes },
      { id: EXECUTION_RANGE_AUTHORIZATION, label: '注册授权', nodeIds: executionNodes },
    ],
    lifecycle: {
      initializeNodeId: NODE_INITIALIZE,
      finalizeNodeId: NODE_COMPLETE,
    },
    transitions: buildLinearTransitions(nodes),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
    },
  } as WorkflowDefinition;
}

function registrationNew(): WorkflowDefinition {
  const statistics = [
    { code: 'success', label: '成功', resultCodes: ['success'] },
    { code: 'failure', label: '失败', resultCodes: ['failure'] },
  ];
  const nodes = [
    { id: NODE_REGISTRATION_NEW_INITIALIZE, handler: HANDLER_REGISTRATION_NEW_INITIALIZE },
    { id: NODE_REGISTRATION_NEW_SEND_EMAIL_CODE, handler: HANDLER_REGISTRATION_NEW_SEND_EMAIL_CODE },
    { id: NODE_REGISTRATION_NEW_VERIFY_EMAIL_CODE, handler: HANDLER_REGISTRATION_NEW_VERIFY_EMAIL_CODE },
    { id: NODE_REGISTRATION_NEW_REWARD, handler: HANDLER_REGISTRATION_NEW_REWARD },
    { id: NODE_REGISTRATION_NEW_PERSIST, handler: HANDLER_REGISTRATION_NEW_PERSIST },
    { id: NODE_REGISTRATION_NEW_AUTHORIZE, handler: HANDLER_REGISTRATION_NEW_AUTHORIZE },
    { id: NODE_REGISTRATION_NEW_COMPLETE, handler: HANDLER_REGISTRATION_NEW_COMPLETE },
  ];
  const executionNodes = [
    NODE_REGISTRATION_NEW_SEND_EMAIL_CODE,
    NODE_REGISTRATION_NEW_VERIFY_EMAIL_CODE,
    NODE_REGISTRATION_NEW_REWARD,
    NODE_REGISTRATION_NEW_PERSIST,
  ];
  const authorizationNodes = [...executionNodes, NODE_REGISTRATION_NEW_AUTHORIZE];
  return {
    id: WORKFLOW_REGISTRATION_NEW,
    moduleId: MODULE_MIRASIM,
    module: MODULE_MIRASIM,
    workflow: WORKFLOW_REGISTRATION_NEW,
    executionKind: 'protocol',
    webSessionPersistenceModes: ['account'],
    defaultWebSessionPersistenceMode: 'account',
    nodes,
    executionRanges: [
      { id: EXECUTION_RANGE_FULL, label: '仅注册', nodeIds: executionNodes },
      { id: EXECUTION_RANGE_TOKEN, label: '获取令牌', nodeIds: executionNodes },
      { id: EXECUTION_RANGE_OWN_INVITE_CODE, label: '获取自身邀请码', nodeIds: executionNodes },
      { id: EXECUTION_RANGE_AUTHORIZATION, label: '注册授权', nodeIds: authorizationNodes },
    ],
    lifecycle: {
      initializeNodeId: NODE_REGISTRATION_NEW_INITIALIZE,
      finalizeNodeId: NODE_REGISTRATION_NEW_COMPLETE,
    },
    transitions: buildLinearTransitions(nodes),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
    },
  } as WorkflowDefinition;
}

export function workflows(): WorkflowDefinition[] {
  return [registrationAuthorization(), registrationNew()];
}
