import type { TaskFlowNodeRef, WorkflowDefinition } from '@am/sdk';
import {
  EXECUTION_KIND,
  NODE_SIGNAL,
  STATS_AGGREGATION_STRATEGY,
} from '@am/compat';
import {
  HANDLER_MUMU_COMPLETE,
  HANDLER_MUMU_FILL_IDENTIFIER,
  HANDLER_MUMU_FILL_PASSWORD,
  HANDLER_MUMU_HANDLE_TWO_FACTOR,
  HANDLER_MUMU_INITIALIZE,
  HANDLER_MUMU_LOGIN_SUCCESS,
  HANDLER_MUMU_OPEN_LOGIN_PAGE,
  MODULE_GOOGLE,
  NODE_COMPLETE,
  NODE_INITIALIZE,
  NODE_LOGIN_SUCCESS,
  RUNTIME_ACTION_CONTINUE,
  RUNTIME_SIGNAL_CONTINUE,
  SIGNAL_COMPLETE_REQUIRED,
  WORKFLOW_MUMU_LOGIN,
} from '../contract.ts';
import { googleLoginCoreTransitions, loginStatistics } from './browser_login.ts';
import {
  failureTransition,
  flattenTransitions,
  googleLoginNodeRefs,
  prefixGoogleWorkflowNodeId,
  remapWorkflowNodeIds,
  type LoginHandlerIDs,
} from './googleauth.ts';

export const googleMuMuLoginHandlerIDs: LoginHandlerIDs = {
  initialize: HANDLER_MUMU_INITIALIZE,
  openLoginPage: HANDLER_MUMU_OPEN_LOGIN_PAGE,
  fillIdentifier: HANDLER_MUMU_FILL_IDENTIFIER,
  fillPassword: HANDLER_MUMU_FILL_PASSWORD,
  handleTwoFactor: HANDLER_MUMU_HANDLE_TWO_FACTOR,
  loginSuccess: HANDLER_MUMU_LOGIN_SUCCESS,
};

export function mumuLoginWorkflow(settingsSchema: unknown[]): WorkflowDefinition {
  const nodes: TaskFlowNodeRef[] = [
    ...googleLoginNodeRefs(googleMuMuLoginHandlerIDs),
    { id: NODE_COMPLETE, handler: HANDLER_MUMU_COMPLETE },
  ];
  const nodeIDs = nodes.map((n) => n.id);
  const transitions = googleLoginCoreTransitions(nodeIDs);
  transitions[NODE_LOGIN_SUCCESS] = {
    [SIGNAL_COMPLETE_REQUIRED]: { intent: 'normal', nextNode: NODE_COMPLETE },
    [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_COMPLETE },
    [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_LOGIN_SUCCESS, NODE_COMPLETE),
  };
  return remapWorkflowNodeIds(
    {
      id: WORKFLOW_MUMU_LOGIN,
      moduleId: MODULE_GOOGLE,
      executionKind: EXECUTION_KIND.EMULATOR,
      nodes,
      lifecycle: {
        initializeNodeId: NODE_INITIALIZE,
        finalizeNodeId: NODE_COMPLETE,
      },
      transitions: flattenTransitions(transitions),
      runtimeActions: [
        {
          id: RUNTIME_ACTION_CONTINUE,
          signal: RUNTIME_SIGNAL_CONTINUE,
        },
      ],
      runStatistics: loginStatistics.map((s) => ({ ...s, resultCodes: [...s.resultCodes] })),
      runInfo: loginStatistics.map((s) => ({ ...s, resultCodes: [...s.resultCodes] })),
      runPolicy: {
        statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      },
      settingsSchema,
    },
    prefixGoogleWorkflowNodeId,
  );
}
