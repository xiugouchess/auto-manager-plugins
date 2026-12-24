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
  HANDLER_ADD_TO_CART,
  HANDLER_AWAIT_SUBMISSION,
  HANDLER_COMPLETE,
  HANDLER_COMPLETE_PROFILE,
  HANDLER_CONFIRM_REVIEW,
  HANDLER_FETCH_IDENTITY,
  HANDLER_INITIALIZE,
  HANDLER_OPEN_FORWARDING_SETTINGS,
  HANDLER_PERSIST_APPLY,
  HANDLER_PERSIST_ENROLLED,
  HANDLER_PERSIST_FORWARDED,
  HANDLER_PROCESS_WELCOME_MAIL,
  HANDLER_REGISTER_CLASSES,
  HANDLER_RESOLVE_ENTRY,
  HANDLER_RESOLVE_OUTLOOK_ENTRY,
  HANDLER_RESOLVE_PORTAL_ENTRY,
  HANDLER_SEARCH_CLASSES,
  HANDLER_SELECT_COURSE_COMPLETE,
  HANDLER_SELECT_COURSE_INITIALIZE,
  HANDLER_SET_FORWARDING_COMPLETE,
  HANDLER_SET_FORWARDING_INITIALIZE,
  HANDLER_SETUP_AUTHENTICATOR,
  HANDLER_SIGN_IN,
  HANDLER_SUBMIT_APPLICATION,
  HANDLER_SUBMIT_EMPLOYER,
  HANDLER_SUBMIT_FORWARDING,
  HANDLER_SUBMIT_INTEREST,
  HANDLER_SUBMIT_LOCATION,
  HANDLER_SUBMIT_PERMANENT_ADDRESS,
  HANDLER_SUBMIT_PERSONAL_PROFILE,
  HANDLER_SUBMIT_STUDY_PLAN,
  HANDLER_SUBMIT_TUITION,
  HANDLER_UPDATE_STATUS_COMPLETE,
  HANDLER_UPDATE_STATUS_INITIALIZE,
  HANDLER_VERIFY_EMAIL_CODE,
  MODULE_UMGC,
  NODE_ADD_TO_CART,
  NODE_AWAIT_SUBMISSION,
  NODE_COMPLETE,
  NODE_COMPLETE_PROFILE,
  NODE_CONFIRM_REVIEW,
  NODE_FETCH_IDENTITY,
  NODE_INITIALIZE,
  NODE_OPEN_FORWARDING_SETTINGS,
  NODE_PERSIST_APPLY,
  NODE_PERSIST_ENROLLED,
  NODE_PERSIST_FORWARDED,
  NODE_PROCESS_WELCOME_MAIL,
  NODE_REGISTER_CLASSES,
  NODE_RESOLVE_ENTRY,
  NODE_RESOLVE_OUTLOOK_ENTRY,
  NODE_RESOLVE_PORTAL_ENTRY,
  NODE_SEARCH_CLASSES,
  NODE_SELECT_COURSE_COMPLETE,
  NODE_SELECT_COURSE_INITIALIZE,
  NODE_SET_FORWARDING_COMPLETE,
  NODE_SET_FORWARDING_INITIALIZE,
  NODE_SETUP_AUTHENTICATOR,
  NODE_SIGN_IN,
  NODE_SUBMIT_APPLICATION,
  NODE_SUBMIT_EMPLOYER,
  NODE_SUBMIT_FORWARDING,
  NODE_SUBMIT_INTEREST,
  NODE_SUBMIT_LOCATION,
  NODE_SUBMIT_PERMANENT_ADDRESS,
  NODE_SUBMIT_PERSONAL_PROFILE,
  NODE_SUBMIT_STUDY_PLAN,
  NODE_SUBMIT_TUITION,
  NODE_UPDATE_STATUS_COMPLETE,
  NODE_UPDATE_STATUS_INITIALIZE,
  NODE_VERIFY_EMAIL_CODE,
  SIGNAL_ENTRY_ACKNOWLEDGMENT,
  SIGNAL_ENTRY_ALREADY_APPLIED,
  SIGNAL_ENTRY_AWAIT_SUBMISSION,
  SIGNAL_ENTRY_EMAIL_VERIFY,
  SIGNAL_ENTRY_EMPLOYER,
  SIGNAL_ENTRY_INTEREST_FORM,
  SIGNAL_ENTRY_LOCATION,
  SIGNAL_ENTRY_PERMANENT_ADDRESS,
  SIGNAL_ENTRY_PERSONAL_PROFILE,
  SIGNAL_ENTRY_REVIEW,
  SIGNAL_ENTRY_STUDY_PLAN,
  SIGNAL_ENTRY_TUITION,
  SIGNAL_PORTAL_CART_READY,
  SIGNAL_PORTAL_NEEDS_AUTHENTICATOR,
  SIGNAL_PORTAL_NEEDS_PROFILE,
  SIGNAL_PORTAL_NEEDS_SIGN_IN,
  SIGNAL_PORTAL_READY,
  SIGNAL_UPDATE_STATUS_NO_ACCOUNTS,
  WORKFLOW_UMGC_APPLY,
  WORKFLOW_UMGC_SELECT_COURSE,
  WORKFLOW_UMGC_SET_FORWARDING,
  WORKFLOW_UMGC_UPDATE_STATUS,
} from './contract.ts';

interface FlowNodeRef {
  id: string;
  handler: string;
}

const RUN_STAT = {
  SUCCESS: 'success',
  FAILURE: 'failure',
} as const;

function runInfoMetricsForStatistics(
  statistics: Array<{ code: string; label: string }>,
): Array<{ code: string; label: string; statisticCode: string }> {
  return statistics.map((stat) => ({
    code: stat.code,
    label: stat.label,
    statisticCode: stat.code,
  }));
}

function linearTransitions(nodes: FlowNodeRef[]): FlowTransition[] {
  const edges: FlowTransition[] = [];
  const finalNode = nodes[nodes.length - 1].id;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (i === nodes.length - 1) {
      edges.push(
        { from: node.id, signal: NODE_SIGNAL.DEFAULT, endFlow: true },
        { from: node.id, signal: NODE_SIGNAL.FAILED, endFlow: true, failFlow: true },
      );
      continue;
    }
    const nextNode = nodes[i + 1].id;
    const skipNodeIds = nodes.slice(i + 1, nodes.length - 1).map((later) => later.id);
    edges.push(
      { from: node.id, signal: NODE_SIGNAL.DEFAULT, to: nextNode },
      {
        from: node.id,
        signal: NODE_SIGNAL.FAILED,
        to: finalNode,
        skipNodeIds,
        failFlow: true,
      },
    );
  }
  return edges;
}

function nodesBetween(order: string[], from: string, to: string): string[] | undefined {
  const fromIdx = order.indexOf(from);
  const toIdx = order.indexOf(to);
  if (fromIdx < 0 || toIdx <= fromIdx + 1) {
    return undefined;
  }
  return order.slice(fromIdx + 1, toIdx);
}

const ENTRY_JUMP_TARGETS: Record<string, string> = {
  [SIGNAL_ENTRY_INTEREST_FORM]: NODE_SUBMIT_INTEREST,
  [SIGNAL_ENTRY_EMAIL_VERIFY]: NODE_VERIFY_EMAIL_CODE,
  [SIGNAL_ENTRY_LOCATION]: NODE_SUBMIT_LOCATION,
  [SIGNAL_ENTRY_PERSONAL_PROFILE]: NODE_SUBMIT_PERSONAL_PROFILE,
  [SIGNAL_ENTRY_PERMANENT_ADDRESS]: NODE_SUBMIT_PERMANENT_ADDRESS,
  [SIGNAL_ENTRY_EMPLOYER]: NODE_SUBMIT_EMPLOYER,
  [SIGNAL_ENTRY_STUDY_PLAN]: NODE_SUBMIT_STUDY_PLAN,
  [SIGNAL_ENTRY_TUITION]: NODE_SUBMIT_TUITION,
  [SIGNAL_ENTRY_REVIEW]: NODE_CONFIRM_REVIEW,
  [SIGNAL_ENTRY_ACKNOWLEDGMENT]: NODE_SUBMIT_APPLICATION,
  [SIGNAL_ENTRY_AWAIT_SUBMISSION]: NODE_AWAIT_SUBMISSION,
  [SIGNAL_ENTRY_ALREADY_APPLIED]: NODE_COMPLETE,
};

function applyWorkflowRegistration(): WorkflowDefinition {
  const statistics = [
    { code: RUN_STAT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: RUN_STAT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodes: FlowNodeRef[] = [
    { id: NODE_INITIALIZE, handler: HANDLER_INITIALIZE },
    { id: NODE_FETCH_IDENTITY, handler: HANDLER_FETCH_IDENTITY },
    { id: NODE_RESOLVE_ENTRY, handler: HANDLER_RESOLVE_ENTRY },
    { id: NODE_SUBMIT_INTEREST, handler: HANDLER_SUBMIT_INTEREST },
    { id: NODE_VERIFY_EMAIL_CODE, handler: HANDLER_VERIFY_EMAIL_CODE },
    { id: NODE_SUBMIT_LOCATION, handler: HANDLER_SUBMIT_LOCATION },
    { id: NODE_SUBMIT_PERSONAL_PROFILE, handler: HANDLER_SUBMIT_PERSONAL_PROFILE },
    { id: NODE_SUBMIT_PERMANENT_ADDRESS, handler: HANDLER_SUBMIT_PERMANENT_ADDRESS },
    { id: NODE_SUBMIT_EMPLOYER, handler: HANDLER_SUBMIT_EMPLOYER },
    { id: NODE_SUBMIT_STUDY_PLAN, handler: HANDLER_SUBMIT_STUDY_PLAN },
    { id: NODE_SUBMIT_TUITION, handler: HANDLER_SUBMIT_TUITION },
    { id: NODE_CONFIRM_REVIEW, handler: HANDLER_CONFIRM_REVIEW },
    { id: NODE_SUBMIT_APPLICATION, handler: HANDLER_SUBMIT_APPLICATION },
    { id: NODE_AWAIT_SUBMISSION, handler: HANDLER_AWAIT_SUBMISSION },
    { id: NODE_PERSIST_APPLY, handler: HANDLER_PERSIST_APPLY },
    { id: NODE_COMPLETE, handler: HANDLER_COMPLETE },
  ];
  const order = nodes.map((n) => n.id);
  const edges = linearTransitions(nodes);
  for (const from of [NODE_RESOLVE_ENTRY, NODE_VERIFY_EMAIL_CODE]) {
    for (const [signal, target] of Object.entries(ENTRY_JUMP_TARGETS)) {
      if (from === target) continue;
      edges.push({
        from,
        signal,
        intent: 'jump',
        to: target,
        skipNodeIds: nodesBetween(order, from, target),
      });
    }
  }
  return {
    id: WORKFLOW_UMGC_APPLY,
    moduleId: MODULE_UMGC,
    executionKind: EXECUTION_KIND.BROWSER,
    webSessionPersistenceModes: ['account'],
    defaultWebSessionPersistenceMode: 'account',
    nodes,
    lifecycle: {
      initializeNodeId: NODE_INITIALIZE,
      finalizeNodeId: NODE_COMPLETE,
    },
    transitions: workflowTransitions(edges),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
    },
  };
}

function updateStatusRegistration(): WorkflowDefinition {
  const statistics = [
    { code: RUN_STAT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: RUN_STAT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodes: FlowNodeRef[] = [
    { id: NODE_UPDATE_STATUS_INITIALIZE, handler: HANDLER_UPDATE_STATUS_INITIALIZE },
    { id: NODE_PROCESS_WELCOME_MAIL, handler: HANDLER_PROCESS_WELCOME_MAIL },
    { id: NODE_UPDATE_STATUS_COMPLETE, handler: HANDLER_UPDATE_STATUS_COMPLETE },
  ];
  const edges = linearTransitions(nodes);
  edges.push({
    from: NODE_UPDATE_STATUS_INITIALIZE,
    signal: SIGNAL_UPDATE_STATUS_NO_ACCOUNTS,
    intent: 'jump',
    to: NODE_UPDATE_STATUS_COMPLETE,
    skipNodeIds: [NODE_PROCESS_WELCOME_MAIL],
  });
  return {
    id: WORKFLOW_UMGC_UPDATE_STATUS,
    moduleId: MODULE_UMGC,
    executionKind: EXECUTION_KIND.API,
    nodes,
    lifecycle: {
      initializeNodeId: NODE_UPDATE_STATUS_INITIALIZE,
      finalizeNodeId: NODE_UPDATE_STATUS_COMPLETE,
    },
    transitions: workflowTransitions(edges),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
    },
  };
}

const PORTAL_JUMP_TARGETS: Record<string, string> = {
  [SIGNAL_PORTAL_NEEDS_SIGN_IN]: NODE_SIGN_IN,
  [SIGNAL_PORTAL_NEEDS_AUTHENTICATOR]: NODE_SETUP_AUTHENTICATOR,
  [SIGNAL_PORTAL_NEEDS_PROFILE]: NODE_COMPLETE_PROFILE,
  [SIGNAL_PORTAL_READY]: NODE_SEARCH_CLASSES,
};

function selectCourseRegistration(): WorkflowDefinition {
  const statistics = [
    { code: RUN_STAT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: RUN_STAT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodes: FlowNodeRef[] = [
    { id: NODE_SELECT_COURSE_INITIALIZE, handler: HANDLER_SELECT_COURSE_INITIALIZE },
    { id: NODE_RESOLVE_PORTAL_ENTRY, handler: HANDLER_RESOLVE_PORTAL_ENTRY },
    { id: NODE_SIGN_IN, handler: HANDLER_SIGN_IN },
    { id: NODE_SETUP_AUTHENTICATOR, handler: HANDLER_SETUP_AUTHENTICATOR },
    { id: NODE_COMPLETE_PROFILE, handler: HANDLER_COMPLETE_PROFILE },
    { id: NODE_SEARCH_CLASSES, handler: HANDLER_SEARCH_CLASSES },
    { id: NODE_ADD_TO_CART, handler: HANDLER_ADD_TO_CART },
    { id: NODE_REGISTER_CLASSES, handler: HANDLER_REGISTER_CLASSES },
    { id: NODE_PERSIST_ENROLLED, handler: HANDLER_PERSIST_ENROLLED },
    { id: NODE_SELECT_COURSE_COMPLETE, handler: HANDLER_SELECT_COURSE_COMPLETE },
  ];
  const order = nodes.map((n) => n.id);
  const edges = linearTransitions(nodes);
  for (const from of [NODE_RESOLVE_PORTAL_ENTRY, NODE_SIGN_IN, NODE_SETUP_AUTHENTICATOR]) {
    for (const [signal, target] of Object.entries(PORTAL_JUMP_TARGETS)) {
      if (from === target) continue;
      edges.push({
        from,
        signal,
        intent: 'jump',
        to: target,
        skipNodeIds: nodesBetween(order, from, target),
      });
    }
  }
  edges.push(
    {
      from: NODE_SEARCH_CLASSES,
      signal: SIGNAL_PORTAL_CART_READY,
      intent: 'jump',
      to: NODE_REGISTER_CLASSES,
      skipNodeIds: nodesBetween(order, NODE_SEARCH_CLASSES, NODE_REGISTER_CLASSES),
    },
    {
      from: NODE_SEARCH_CLASSES,
      signal: SIGNAL_PORTAL_NEEDS_PROFILE,
      intent: 'jump',
      to: NODE_COMPLETE_PROFILE,
    },
  );
  return {
    id: WORKFLOW_UMGC_SELECT_COURSE,
    moduleId: MODULE_UMGC,
    executionKind: EXECUTION_KIND.BROWSER,
    webSessionPersistenceModes: ['account'],
    defaultWebSessionPersistenceMode: 'account',
    nodes,
    lifecycle: {
      initializeNodeId: NODE_SELECT_COURSE_INITIALIZE,
      finalizeNodeId: NODE_SELECT_COURSE_COMPLETE,
    },
    transitions: workflowTransitions(edges),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
    },
  };
}

const OUTLOOK_JUMP_TARGETS: Record<string, string> = {
  [SIGNAL_PORTAL_NEEDS_SIGN_IN]: NODE_SIGN_IN,
  [SIGNAL_PORTAL_NEEDS_AUTHENTICATOR]: NODE_SETUP_AUTHENTICATOR,
  [SIGNAL_PORTAL_READY]: NODE_OPEN_FORWARDING_SETTINGS,
};

function setForwardingRegistration(): WorkflowDefinition {
  const statistics = [
    { code: RUN_STAT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: RUN_STAT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodes: FlowNodeRef[] = [
    { id: NODE_SET_FORWARDING_INITIALIZE, handler: HANDLER_SET_FORWARDING_INITIALIZE },
    { id: NODE_RESOLVE_OUTLOOK_ENTRY, handler: HANDLER_RESOLVE_OUTLOOK_ENTRY },
    { id: NODE_SIGN_IN, handler: HANDLER_SIGN_IN },
    { id: NODE_SETUP_AUTHENTICATOR, handler: HANDLER_SETUP_AUTHENTICATOR },
    { id: NODE_OPEN_FORWARDING_SETTINGS, handler: HANDLER_OPEN_FORWARDING_SETTINGS },
    { id: NODE_SUBMIT_FORWARDING, handler: HANDLER_SUBMIT_FORWARDING },
    { id: NODE_PERSIST_FORWARDED, handler: HANDLER_PERSIST_FORWARDED },
    { id: NODE_SET_FORWARDING_COMPLETE, handler: HANDLER_SET_FORWARDING_COMPLETE },
  ];
  const order = nodes.map((n) => n.id);
  const edges = linearTransitions(nodes);
  for (const from of [NODE_RESOLVE_OUTLOOK_ENTRY, NODE_SIGN_IN, NODE_SETUP_AUTHENTICATOR]) {
    for (const [signal, target] of Object.entries(OUTLOOK_JUMP_TARGETS)) {
      if (from === target) continue;
      edges.push({
        from,
        signal,
        intent: 'jump',
        to: target,
        skipNodeIds: nodesBetween(order, from, target),
      });
    }
  }
  return {
    id: WORKFLOW_UMGC_SET_FORWARDING,
    moduleId: MODULE_UMGC,
    executionKind: EXECUTION_KIND.BROWSER,
    webSessionPersistenceModes: ['account'],
    defaultWebSessionPersistenceMode: 'account',
    nodes,
    lifecycle: {
      initializeNodeId: NODE_SET_FORWARDING_INITIALIZE,
      finalizeNodeId: NODE_SET_FORWARDING_COMPLETE,
    },
    transitions: workflowTransitions(edges),
    runStatistics: statistics,
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
    },
  };
}

export function workflows(): WorkflowDefinition[] {
  return [
    applyWorkflowRegistration(),
    updateStatusRegistration(),
    selectCourseRegistration(),
    setForwardingRegistration(),
  ];
}
