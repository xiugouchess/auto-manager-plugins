import type { FlowTransition, WorkflowDefinition } from '@am/sdk';
import {
  EXECUTION_KIND,
  EXECUTION_RANGE_FULL,
  NODE_RESULT,
  NODE_SIGNAL,
  PROGRESS_LOG_PROJECTION,
  PROGRESS_LOG_SCOPE,
  STATS_AGGREGATION_STRATEGY,
  workflowTransitions,
} from '@am/compat';
import {
  EXECUTION_RANGE_CLAIM_ONLY,
  EXECUTION_RANGE_EXTRACT_ONLY,
  EXECUTION_RANGE_REGISTER_AND_CLAIM,
  EXECUTION_RANGE_REGISTER_ONLY,
  HANDLER_COMPLETE,
  HANDLER_CREATE_RESIN_LOCAL_SUBSCRIPTION,
  HANDLER_FETCH_PROXYSCRAPE_NODES,
  HANDLER_INITIALIZE,
  HANDLER_NEX_COMPLETE,
  HANDLER_NEX_CONFIRM_REGISTER,
  HANDLER_NEX_EXTRACT_PROXIES,
  HANDLER_NEX_INITIALIZE,
  HANDLER_NEX_MARK_RISK,
  HANDLER_NEX_PREPARE_SESSION,
  HANDLER_NEX_PUBLISH_RESULT,
  HANDLER_NEX_READ_CAPTCHA,
  HANDLER_NEX_RELEASE_CAPTCHA,
  HANDLER_NEX_SAVE_REGISTER,
  HANDLER_NEX_SOLVE_CAPTCHA,
  HANDLER_NEX_SUBMIT_REGISTER,
  HANDLER_NEX_SYNC_ENTITLEMENT,
  HANDLER_PERSIST_REGISTRATION,
  HANDLER_REGISTER_PROXYSCRAPE,
  HANDLER_VERIFY_PROXYSCRAPE_EMAIL,
  NODE_COMPLETE,
  NODE_CREATE_RESIN_LOCAL_SUBSCRIPTION,
  NODE_FETCH_PROXYSCRAPE_NODES,
  NODE_INITIALIZE,
  NODE_NEX_COMPLETE,
  NODE_NEX_CONFIRM_REGISTER,
  NODE_NEX_EXTRACT_PROXIES,
  NODE_NEX_INITIALIZE,
  NODE_NEX_MARK_RISK,
  NODE_NEX_PREPARE_SESSION,
  NODE_NEX_PUBLISH_RESULT,
  NODE_NEX_READ_CAPTCHA,
  NODE_NEX_RELEASE_CAPTCHA,
  NODE_NEX_SAVE_REGISTER,
  NODE_NEX_SOLVE_CAPTCHA,
  NODE_NEX_SUBMIT_REGISTER,
  NODE_NEX_SYNC_ENTITLEMENT,
  NODE_PERSIST_REGISTRATION,
  NODE_REGISTER_PROXYSCRAPE,
  NODE_VERIFY_PROXYSCRAPE_EMAIL,
  SIGNAL_ACCOUNT_READY,
  SIGNAL_ACCOUNT_REGISTERED,
  SIGNAL_ACCOUNT_RISK,
  SIGNAL_CAPTCHA_REQUIRED,
  SIGNAL_CLAIM_COMPLETE,
  SIGNAL_REGISTRATION_COMPLETE,
  SIGNAL_REGISTRATION_NOT_REQUIRED,
  WORKFLOW_PROXYSCRAPE_REGISTRATION,
  WORKFLOW_SHORT_IP,
  MODULE_NODE_FETCH,
} from './contract.ts';
import { proxyScrapeRegistrationSettingsSchema, shortIPSettingsSchema } from './config.ts';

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
  return { runStatistics, runInfo };
}

function between(nodes: string[], from: string, to: string): string[] {
  const fromIdx = nodes.indexOf(from);
  const toIdx = nodes.indexOf(to);
  if (fromIdx < 0 || toIdx <= fromIdx + 1) {
    return [];
  }
  return nodes.slice(fromIdx + 1, toIdx);
}

export function nodeFetchWorkflowRegistrations(): WorkflowDefinition[] {
  const { runStatistics, runInfo } = statisticsAndInfo();

  // 1. proxyscrape_registration
  const psNodes = [
    { id: NODE_INITIALIZE, handler: HANDLER_INITIALIZE },
    { id: NODE_REGISTER_PROXYSCRAPE, handler: HANDLER_REGISTER_PROXYSCRAPE },
    { id: NODE_VERIFY_PROXYSCRAPE_EMAIL, handler: HANDLER_VERIFY_PROXYSCRAPE_EMAIL },
    { id: NODE_FETCH_PROXYSCRAPE_NODES, handler: HANDLER_FETCH_PROXYSCRAPE_NODES },
    { id: NODE_CREATE_RESIN_LOCAL_SUBSCRIPTION, handler: HANDLER_CREATE_RESIN_LOCAL_SUBSCRIPTION },
    { id: NODE_PERSIST_REGISTRATION, handler: HANDLER_PERSIST_REGISTRATION },
    { id: NODE_COMPLETE, handler: HANDLER_COMPLETE },
  ];
  const psTransitions: FlowTransition[] = [];
  for (let i = 0; i < psNodes.length; i += 1) {
    const cur = psNodes[i].id;
    if (i === psNodes.length - 1) {
      psTransitions.push({ from: cur, signal: NODE_SIGNAL.DEFAULT, endFlow: true });
      psTransitions.push({ from: cur, signal: NODE_SIGNAL.FAILED, endFlow: true, failFlow: true });
    } else {
      const skip = psNodes.slice(i + 1, psNodes.length - 1).map((n) => n.id);
      psTransitions.push({ from: cur, signal: NODE_SIGNAL.DEFAULT, to: psNodes[i + 1].id });
      psTransitions.push({
        from: cur,
        signal: NODE_SIGNAL.FAILED,
        to: psNodes[psNodes.length - 1].id,
        skipNodeIds: skip,
        failFlow: true,
      });
    }
  }

  const proxyscrapeWorkflow: WorkflowDefinition = {
    id: WORKFLOW_PROXYSCRAPE_REGISTRATION,
    moduleId: MODULE_NODE_FETCH,
    label: 'ProxyScrape 注册',
    executionKind: EXECUTION_KIND.BROWSER,
    webSessionPersistenceModes: ['account'],
    defaultWebSessionPersistenceMode: 'account',
    runtimeRequirements: {
      accountPool: true,
      browser: true,
      mail: true,
      proxy: true,
    },
    settingsSchema: proxyScrapeRegistrationSettingsSchema(),
    nodes: psNodes,
    lifecycle: {
      initializeNodeId: NODE_INITIALIZE,
      finalizeNodeId: NODE_COMPLETE,
    },
    transitions: workflowTransitions(psTransitions),
    runStatistics,
    runInfo,
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
  };

  // 2. short_ip (NexBrowser)
  const nexNodes = [
    { id: NODE_NEX_INITIALIZE, handler: HANDLER_NEX_INITIALIZE },
    { id: NODE_NEX_SUBMIT_REGISTER, handler: HANDLER_NEX_SUBMIT_REGISTER },
    { id: NODE_NEX_READ_CAPTCHA, handler: HANDLER_NEX_READ_CAPTCHA },
    { id: NODE_NEX_SOLVE_CAPTCHA, handler: HANDLER_NEX_SOLVE_CAPTCHA },
    { id: NODE_NEX_CONFIRM_REGISTER, handler: HANDLER_NEX_CONFIRM_REGISTER },
    { id: NODE_NEX_SAVE_REGISTER, handler: HANDLER_NEX_SAVE_REGISTER },
    { id: NODE_NEX_RELEASE_CAPTCHA, handler: HANDLER_NEX_RELEASE_CAPTCHA },
    { id: NODE_NEX_PREPARE_SESSION, handler: HANDLER_NEX_PREPARE_SESSION },
    { id: NODE_NEX_SYNC_ENTITLEMENT, handler: HANDLER_NEX_SYNC_ENTITLEMENT },
    { id: NODE_NEX_EXTRACT_PROXIES, handler: HANDLER_NEX_EXTRACT_PROXIES },
    { id: NODE_NEX_PUBLISH_RESULT, handler: HANDLER_NEX_PUBLISH_RESULT },
    { id: NODE_NEX_MARK_RISK, handler: HANDLER_NEX_MARK_RISK },
    { id: NODE_NEX_COMPLETE, handler: HANDLER_NEX_COMPLETE },
  ];
  const nexIds = nexNodes.map((n) => n.id);
  const jump = (from: string, signal: string, to: string): FlowTransition => ({
    from,
    signal,
    intent: 'jump',
    to,
    skipNodeIds: between(nexIds, from, to),
  });
  const fail = (from: string): FlowTransition => ({
    from,
    signal: NODE_SIGNAL.FAILED,
    to: NODE_NEX_COMPLETE,
    skipNodeIds: between(nexIds, from, NODE_NEX_COMPLETE),
    failFlow: true,
  });

  const regNodes = [
    NODE_NEX_SUBMIT_REGISTER,
    NODE_NEX_READ_CAPTCHA,
    NODE_NEX_SOLVE_CAPTCHA,
    NODE_NEX_CONFIRM_REGISTER,
    NODE_NEX_SAVE_REGISTER,
    NODE_NEX_RELEASE_CAPTCHA,
  ];

  const shortIPWorkflow: WorkflowDefinition = {
    id: WORKFLOW_SHORT_IP,
    moduleId: MODULE_NODE_FETCH,
    label: 'NexBrowser注册',
    executionKind: EXECUTION_KIND.API,
    runtimeRequirements: {
      accountPool: true,
      proxy: true,
    },
    settingsSchema: shortIPSettingsSchema(),
    nodes: nexNodes,
    lifecycle: {
      initializeNodeId: NODE_NEX_INITIALIZE,
      finalizeNodeId: NODE_NEX_COMPLETE,
    },
    transitions: workflowTransitions([
      jump(NODE_NEX_INITIALIZE, NODE_SIGNAL.DEFAULT, NODE_NEX_SUBMIT_REGISTER),
      jump(NODE_NEX_INITIALIZE, SIGNAL_ACCOUNT_READY, NODE_NEX_PREPARE_SESSION),
      jump(NODE_NEX_INITIALIZE, SIGNAL_REGISTRATION_NOT_REQUIRED, NODE_NEX_COMPLETE),
      fail(NODE_NEX_INITIALIZE),

      jump(NODE_NEX_SUBMIT_REGISTER, SIGNAL_CAPTCHA_REQUIRED, NODE_NEX_READ_CAPTCHA),
      jump(NODE_NEX_SUBMIT_REGISTER, SIGNAL_ACCOUNT_REGISTERED, NODE_NEX_SAVE_REGISTER),
      jump(NODE_NEX_SUBMIT_REGISTER, SIGNAL_ACCOUNT_RISK, NODE_NEX_MARK_RISK),
      fail(NODE_NEX_SUBMIT_REGISTER),

      jump(NODE_NEX_READ_CAPTCHA, NODE_SIGNAL.DEFAULT, NODE_NEX_SOLVE_CAPTCHA),
      fail(NODE_NEX_READ_CAPTCHA),

      jump(NODE_NEX_SOLVE_CAPTCHA, NODE_SIGNAL.DEFAULT, NODE_NEX_CONFIRM_REGISTER),
      fail(NODE_NEX_SOLVE_CAPTCHA),

      jump(NODE_NEX_CONFIRM_REGISTER, NODE_SIGNAL.DEFAULT, NODE_NEX_SAVE_REGISTER),
      jump(NODE_NEX_CONFIRM_REGISTER, SIGNAL_ACCOUNT_RISK, NODE_NEX_MARK_RISK),
      fail(NODE_NEX_CONFIRM_REGISTER),

      jump(NODE_NEX_SAVE_REGISTER, NODE_SIGNAL.DEFAULT, NODE_NEX_RELEASE_CAPTCHA),
      fail(NODE_NEX_SAVE_REGISTER),

      jump(NODE_NEX_RELEASE_CAPTCHA, NODE_SIGNAL.DEFAULT, NODE_NEX_PREPARE_SESSION),
      fail(NODE_NEX_RELEASE_CAPTCHA),

      jump(NODE_NEX_PREPARE_SESSION, NODE_SIGNAL.DEFAULT, NODE_NEX_SYNC_ENTITLEMENT),
      jump(NODE_NEX_PREPARE_SESSION, SIGNAL_REGISTRATION_COMPLETE, NODE_NEX_COMPLETE),
      fail(NODE_NEX_PREPARE_SESSION),

      jump(NODE_NEX_SYNC_ENTITLEMENT, NODE_SIGNAL.DEFAULT, NODE_NEX_EXTRACT_PROXIES),
      jump(NODE_NEX_SYNC_ENTITLEMENT, SIGNAL_CLAIM_COMPLETE, NODE_NEX_COMPLETE),
      fail(NODE_NEX_SYNC_ENTITLEMENT),

      jump(NODE_NEX_EXTRACT_PROXIES, NODE_SIGNAL.DEFAULT, NODE_NEX_PUBLISH_RESULT),
      fail(NODE_NEX_EXTRACT_PROXIES),

      jump(NODE_NEX_PUBLISH_RESULT, NODE_SIGNAL.DEFAULT, NODE_NEX_COMPLETE),
      fail(NODE_NEX_PUBLISH_RESULT),

      fail(NODE_NEX_MARK_RISK),

      { from: NODE_NEX_COMPLETE, signal: NODE_SIGNAL.DEFAULT, endFlow: true },
      { from: NODE_NEX_COMPLETE, signal: NODE_SIGNAL.FAILED, endFlow: true, failFlow: true },
    ]),
    executionRanges: [
      {
        id: EXECUTION_RANGE_FULL,
        label: '注册 + 领取 + 提取',
        nodeIds: [
          ...regNodes,
          NODE_NEX_PREPARE_SESSION,
          NODE_NEX_SYNC_ENTITLEMENT,
          NODE_NEX_EXTRACT_PROXIES,
          NODE_NEX_PUBLISH_RESULT,
          NODE_NEX_MARK_RISK,
        ],
      },
      {
        id: EXECUTION_RANGE_REGISTER_ONLY,
        label: '仅注册',
        nodeIds: [...regNodes, NODE_NEX_PREPARE_SESSION, NODE_NEX_MARK_RISK],
      },
      {
        id: EXECUTION_RANGE_CLAIM_ONLY,
        label: '仅领取',
        nodeIds: [NODE_NEX_PREPARE_SESSION, NODE_NEX_SYNC_ENTITLEMENT],
      },
      {
        id: EXECUTION_RANGE_EXTRACT_ONLY,
        label: '仅提取',
        nodeIds: [
          NODE_NEX_PREPARE_SESSION,
          NODE_NEX_SYNC_ENTITLEMENT,
          NODE_NEX_EXTRACT_PROXIES,
          NODE_NEX_PUBLISH_RESULT,
        ],
      },
      {
        id: EXECUTION_RANGE_REGISTER_AND_CLAIM,
        label: '注册 + 领取',
        nodeIds: [
          ...regNodes,
          NODE_NEX_PREPARE_SESSION,
          NODE_NEX_SYNC_ENTITLEMENT,
          NODE_NEX_MARK_RISK,
        ],
      },
    ],
    runStatistics,
    runInfo,
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
    },
  };

  return [proxyscrapeWorkflow, shortIPWorkflow];
}
