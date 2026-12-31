import type { FlowTransition, WorkflowDefinition } from '@am/sdk';
import {
  PROGRESS_LOG_PROJECTION,
  PROGRESS_LOG_SCOPE,
  STATS_AGGREGATION_STRATEGY,
  workflowTransitions,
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
  MODULE_WOOL_ZONE,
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
  SIGNAL_ALREADY_REGISTERED,
  SIGNAL_PENDING_ACTIVATION,
  SIGNAL_QUOTA_BLOCKED,
  WORKFLOW_INTERN_REGISTRATION,
} from './contract.ts';

const WORKFLOW_NODES = [
  { id: NODE_INITIALIZE, handler: HANDLER_INITIALIZE },
  { id: NODE_OPEN_REGISTER, handler: HANDLER_OPEN_REGISTER },
  { id: NODE_REGISTER, handler: HANDLER_REGISTER },
  { id: NODE_READ_ACTIVATION, handler: HANDLER_READ_ACTIVATION },
  { id: NODE_ACTIVATE, handler: HANDLER_ACTIVATE },
  { id: NODE_OPEN_LOGIN, handler: HANDLER_OPEN_LOGIN },
  { id: NODE_FILL_LOGIN, handler: HANDLER_FILL_LOGIN },
  { id: NODE_SUBMIT_LOGIN, handler: HANDLER_SUBMIT_LOGIN },
  { id: NODE_EXTRACT_JWT, handler: HANDLER_EXTRACT_JWT },
  { id: NODE_CLAIM_GRANT, handler: HANDLER_CLAIM_GRANT },
  { id: NODE_CREATE_KEY, handler: HANDLER_CREATE_KEY },
  { id: NODE_PERSIST_ACCOUNT, handler: HANDLER_PERSIST_ACCOUNT },
  { id: NODE_COMPLETE, handler: HANDLER_COMPLETE },
];

function laterBusinessNodes(index: number): string[] {
  return WORKFLOW_NODES.slice(index + 1, WORKFLOW_NODES.length - 1).map((n) => n.id);
}

function nodeIndex(id: string): number {
  const idx = WORKFLOW_NODES.findIndex((n) => n.id === id);
  if (idx < 0) {
    throw new Error(`Intern 工作流缺少节点: ${id}`);
  }
  return idx;
}

function buildRegistrationTransitions(): FlowTransition[] {
  const edges: FlowTransition[] = [];
  for (let index = 0; index < WORKFLOW_NODES.length; index++) {
    const node = WORKFLOW_NODES[index];
    if (node.id === NODE_COMPLETE) {
      edges.push(
        { from: node.id, signal: 'default', endFlow: true },
        { from: node.id, signal: 'failed', endFlow: true, failFlow: true },
      );
      continue;
    }
    edges.push(
      { from: node.id, signal: 'default', to: WORKFLOW_NODES[index + 1].id },
      {
        from: node.id,
        signal: 'failed',
        intent: 'failed',
        to: NODE_COMPLETE,
        skipNodeIds: laterBusinessNodes(index),
        failFlow: true,
      },
    );
  }
  edges.push({
    from: NODE_INITIALIZE,
    signal: SIGNAL_PENDING_ACTIVATION,
    intent: 'jump',
    to: NODE_READ_ACTIVATION,
    skipNodeIds: [NODE_OPEN_REGISTER, NODE_REGISTER],
  });
  edges.push({
    from: NODE_INITIALIZE,
    signal: SIGNAL_ALREADY_REGISTERED,
    intent: 'jump',
    to: NODE_OPEN_LOGIN,
    skipNodeIds: [NODE_OPEN_REGISTER, NODE_REGISTER, NODE_READ_ACTIVATION, NODE_ACTIVATE],
  });
  edges.push({
    from: NODE_REGISTER,
    signal: SIGNAL_QUOTA_BLOCKED,
    intent: 'exit',
    to: NODE_COMPLETE,
    skipNodeIds: laterBusinessNodes(nodeIndex(NODE_REGISTER)),
  });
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

export function workflows(): WorkflowDefinition[] {
  const statistics = [
    { code: 'success', label: '成功', resultCodes: ['success'] },
    { code: 'failure', label: '失败', resultCodes: ['failure'] },
    {
      code: NODE_RESULT_QUOTA_BLOCKED,
      label: '注册配额触顶',
      resultCodes: [NODE_RESULT_QUOTA_BLOCKED],
    },
  ];
  return [
    {
      id: WORKFLOW_INTERN_REGISTRATION,
      moduleId: MODULE_WOOL_ZONE,
      module: MODULE_WOOL_ZONE,
      workflow: WORKFLOW_INTERN_REGISTRATION,
      name: 'intern注册',
      label: 'intern注册',
      executionKind: 'browser',
      webSessionPersistenceModes: ['account'],
      defaultWebSessionPersistenceMode: 'account',
      nodes: WORKFLOW_NODES.map((n) => ({ ...n })),
      lifecycle: {
        initializeNodeId: NODE_INITIALIZE,
        finalizeNodeId: NODE_COMPLETE,
      },
      transitions: buildRegistrationTransitions(),
      runStatistics: statistics,
      runInfo: runInfoMetricsForStatistics(statistics),
      runPolicy: {
        statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
        progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
        progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
      },
    } as WorkflowDefinition,
  ];
}
