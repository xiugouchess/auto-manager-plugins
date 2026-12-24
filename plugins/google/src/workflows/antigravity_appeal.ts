import type { TaskFlowNodeRef, WorkflowDefinition } from '@am/sdk';
import { EXECUTION_KIND, NODE_SIGNAL } from '@am/compat';
import {
  HANDLER_PROTOCOL_ANTIGRAVITY_APPEAL,
  HANDLER_PROTOCOL_COMPLETE,
  NODE_ANTIGRAVITY_APPEAL,
  NODE_COMPLETE,
  NODE_LOGIN_SUCCESS,
  SIGNAL_ANTIGRAVITY_APPEAL_REQUIRED,
  SIGNAL_COMPLETE_REQUIRED,
  WORKFLOW_ANTIGRAVITY_APPEAL,
} from '../contract.ts';
import {
  googleLoginCoreTransitions,
  googleProtocolLoginHandlerIDs,
  googleWorkflowDefinition,
  loginStatistics,
} from './browser_login.ts';
import {
  failureTransition,
  googleLoginNodeRefs,
  jumpTransition,
  prefixGoogleWorkflowNodeId,
  remapWorkflowNodeIds,
} from './googleauth.ts';

export function antigravityAppealWorkflow(settingsSchema: unknown[]): WorkflowDefinition {
  const nodes: TaskFlowNodeRef[] = [
    ...googleLoginNodeRefs(googleProtocolLoginHandlerIDs),
    { id: NODE_ANTIGRAVITY_APPEAL, handler: HANDLER_PROTOCOL_ANTIGRAVITY_APPEAL },
    { id: NODE_COMPLETE, handler: HANDLER_PROTOCOL_COMPLETE },
  ];
  const nodeIDs = nodes.map((n) => n.id);
  const transitions = googleLoginCoreTransitions(nodeIDs);
  transitions[NODE_LOGIN_SUCCESS] = {
    [SIGNAL_ANTIGRAVITY_APPEAL_REQUIRED]: { intent: 'normal', nextNode: NODE_ANTIGRAVITY_APPEAL },
    [SIGNAL_COMPLETE_REQUIRED]: jumpTransition(nodeIDs, NODE_LOGIN_SUCCESS, NODE_COMPLETE),
    [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_ANTIGRAVITY_APPEAL },
    [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_LOGIN_SUCCESS, NODE_COMPLETE),
  };
  transitions[NODE_ANTIGRAVITY_APPEAL] = {
    [SIGNAL_COMPLETE_REQUIRED]: { intent: 'normal', nextNode: NODE_COMPLETE },
    [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_COMPLETE },
    [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_ANTIGRAVITY_APPEAL, NODE_COMPLETE),
  };
  return remapWorkflowNodeIds(
    googleWorkflowDefinition({
      workflow: WORKFLOW_ANTIGRAVITY_APPEAL,
      executionKind: EXECUTION_KIND.PROTOCOL,
      nodes,
      transitions,
      statistics: loginStatistics,
      settingsSchema,
    }),
    prefixGoogleWorkflowNodeId,
  );
}
