import type { FlowExecutionRange, TaskFlowNodeRef, WorkflowDefinition } from '@am/sdk';
import { EXECUTION_KIND, EXECUTION_RANGE_FULL, NODE_SIGNAL } from '@am/compat';
import {
  FAMILY_EXECUTION_RANGE_DELETE,
  FAMILY_EXECUTION_RANGE_MANAGER,
  FAMILY_EXECUTION_RANGE_MEMBER,
  FAMILY_EXECUTION_RANGE_REMOVE,
  HANDLER_COMPLETE,
  HANDLER_FAMILY_MANAGER_DELETE,
  HANDLER_FAMILY_MANAGER_REMOVE,
  HANDLER_FAMILY_MANAGER_SETUP,
  HANDLER_FAMILY_MEMBERS_JOIN,
  HANDLER_FAMILY_MEMBER_ACCEPT,
  HANDLER_PROTOCOL_COMPLETE,
  HANDLER_PROTOCOL_FAMILY_MANAGER_DELETE,
  HANDLER_PROTOCOL_FAMILY_MANAGER_REMOVE,
  HANDLER_PROTOCOL_FAMILY_MANAGER_SETUP,
  HANDLER_PROTOCOL_FAMILY_MEMBERS_JOIN,
  HANDLER_PROTOCOL_FAMILY_MEMBER_ACCEPT,
  NODE_COMPLETE,
  NODE_FAMILY_MANAGER_DELETE,
  NODE_FAMILY_MANAGER_REMOVE,
  NODE_FAMILY_MANAGER_SETUP,
  NODE_FAMILY_MEMBERS_JOIN,
  NODE_FAMILY_MEMBER_ACCEPT,
  NODE_INITIALIZE,
  NODE_LOGIN_SUCCESS,
  SIGNAL_COMPLETE_REQUIRED,
  SIGNAL_FAMILY_DELETE_REQUIRED,
  SIGNAL_FAMILY_MEMBERS_JOIN_REQUIRED,
  SIGNAL_FAMILY_MEMBER_ACCEPT_REQUIRED,
  SIGNAL_FAMILY_REMOVE_REQUIRED,
  SIGNAL_FAMILY_SETUP_REQUIRED,
  WORKFLOW_FAMILY_PROTOCOL,
  WORKFLOW_FAMILY_SETUP,
} from '../contract.ts';
import {
  googleBrowserLoginHandlerIDs,
  googleLoginCoreTransitions,
  googleProtocolLoginHandlerIDs,
  googleWorkflowDefinition,
  loginStatistics,
} from './browser_login.ts';
import {
  coreLoginStepNodeIDs,
  failureTransition,
  googleLoginNodeRefs,
  jumpTransition,
  prefixGoogleWorkflowNodeId,
  remapWorkflowNodeIds,
  type TransitionMap,
} from './googleauth.ts';

function familyExecutionRanges(): FlowExecutionRange[] {
  const loginSteps = coreLoginStepNodeIDs();
  return [
    {
      id: EXECUTION_RANGE_FULL,
      label: '完整流程（母号+子号）',
      nodeIds: [...loginSteps, NODE_FAMILY_MANAGER_SETUP, NODE_FAMILY_MEMBERS_JOIN],
    },
    {
      id: FAMILY_EXECUTION_RANGE_MANAGER,
      label: '母号模式（仅建组与邀请）',
      nodeIds: [...loginSteps, NODE_FAMILY_MANAGER_SETUP],
    },
    {
      id: FAMILY_EXECUTION_RANGE_MEMBER,
      label: '子号模式（仅接受邀请）',
      nodeIds: [NODE_FAMILY_MEMBER_ACCEPT],
    },
    {
      id: FAMILY_EXECUTION_RANGE_REMOVE,
      label: '移除成员',
      nodeIds: [...loginSteps, NODE_FAMILY_MANAGER_REMOVE],
    },
    {
      id: FAMILY_EXECUTION_RANGE_DELETE,
      label: '解散家庭组',
      nodeIds: [...loginSteps, NODE_FAMILY_MANAGER_DELETE],
    },
  ];
}

function familySetupTransitions(nodeIDs: string[]): TransitionMap {
  const transitions = googleLoginCoreTransitions(nodeIDs);
  transitions[NODE_INITIALIZE][SIGNAL_FAMILY_MEMBER_ACCEPT_REQUIRED] = jumpTransition(
    nodeIDs,
    NODE_INITIALIZE,
    NODE_FAMILY_MEMBER_ACCEPT,
  );
  transitions[NODE_INITIALIZE][SIGNAL_COMPLETE_REQUIRED] = jumpTransition(
    nodeIDs,
    NODE_INITIALIZE,
    NODE_COMPLETE,
  );
  transitions[NODE_LOGIN_SUCCESS] = {
    [SIGNAL_FAMILY_SETUP_REQUIRED]: { intent: 'normal', nextNode: NODE_FAMILY_MANAGER_SETUP },
    [SIGNAL_FAMILY_MEMBER_ACCEPT_REQUIRED]: jumpTransition(nodeIDs, NODE_LOGIN_SUCCESS, NODE_FAMILY_MEMBER_ACCEPT),
    [SIGNAL_FAMILY_REMOVE_REQUIRED]: jumpTransition(nodeIDs, NODE_LOGIN_SUCCESS, NODE_FAMILY_MANAGER_REMOVE),
    [SIGNAL_FAMILY_DELETE_REQUIRED]: jumpTransition(nodeIDs, NODE_LOGIN_SUCCESS, NODE_FAMILY_MANAGER_DELETE),
    [SIGNAL_COMPLETE_REQUIRED]: jumpTransition(nodeIDs, NODE_LOGIN_SUCCESS, NODE_COMPLETE),
    [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_LOGIN_SUCCESS, NODE_COMPLETE),
  };
  transitions[NODE_FAMILY_MANAGER_SETUP] = {
    [SIGNAL_FAMILY_MEMBERS_JOIN_REQUIRED]: { intent: 'normal', nextNode: NODE_FAMILY_MEMBERS_JOIN },
    [SIGNAL_COMPLETE_REQUIRED]: jumpTransition(nodeIDs, NODE_FAMILY_MANAGER_SETUP, NODE_COMPLETE),
    [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_FAMILY_MANAGER_SETUP, NODE_COMPLETE),
  };
  transitions[NODE_FAMILY_MEMBERS_JOIN] = {
    [SIGNAL_COMPLETE_REQUIRED]: jumpTransition(nodeIDs, NODE_FAMILY_MEMBERS_JOIN, NODE_COMPLETE),
    [NODE_SIGNAL.DEFAULT]: jumpTransition(nodeIDs, NODE_FAMILY_MEMBERS_JOIN, NODE_COMPLETE),
    [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_FAMILY_MEMBERS_JOIN, NODE_COMPLETE),
  };
  transitions[NODE_FAMILY_MEMBER_ACCEPT] = {
    [SIGNAL_COMPLETE_REQUIRED]: jumpTransition(nodeIDs, NODE_FAMILY_MEMBER_ACCEPT, NODE_COMPLETE),
    [NODE_SIGNAL.DEFAULT]: jumpTransition(nodeIDs, NODE_FAMILY_MEMBER_ACCEPT, NODE_COMPLETE),
    [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_FAMILY_MEMBER_ACCEPT, NODE_COMPLETE),
  };
  transitions[NODE_FAMILY_MANAGER_REMOVE] = {
    [SIGNAL_COMPLETE_REQUIRED]: jumpTransition(nodeIDs, NODE_FAMILY_MANAGER_REMOVE, NODE_COMPLETE),
    [NODE_SIGNAL.DEFAULT]: jumpTransition(nodeIDs, NODE_FAMILY_MANAGER_REMOVE, NODE_COMPLETE),
    [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_FAMILY_MANAGER_REMOVE, NODE_COMPLETE),
  };
  transitions[NODE_FAMILY_MANAGER_DELETE] = {
    [SIGNAL_COMPLETE_REQUIRED]: { intent: 'normal', nextNode: NODE_COMPLETE },
    [NODE_SIGNAL.DEFAULT]: { intent: 'normal', nextNode: NODE_COMPLETE },
    [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_FAMILY_MANAGER_DELETE, NODE_COMPLETE),
  };
  return transitions;
}

export function familySetupWorkflow(settingsSchema: unknown[]): WorkflowDefinition {
  const nodes: TaskFlowNodeRef[] = [
    ...googleLoginNodeRefs(googleBrowserLoginHandlerIDs),
    { id: NODE_FAMILY_MANAGER_SETUP, handler: HANDLER_FAMILY_MANAGER_SETUP },
    { id: NODE_FAMILY_MEMBERS_JOIN, handler: HANDLER_FAMILY_MEMBERS_JOIN },
    { id: NODE_FAMILY_MEMBER_ACCEPT, handler: HANDLER_FAMILY_MEMBER_ACCEPT },
    { id: NODE_FAMILY_MANAGER_REMOVE, handler: HANDLER_FAMILY_MANAGER_REMOVE },
    { id: NODE_FAMILY_MANAGER_DELETE, handler: HANDLER_FAMILY_MANAGER_DELETE },
    { id: NODE_COMPLETE, handler: HANDLER_COMPLETE },
  ];
  const wf = googleWorkflowDefinition({
    workflow: WORKFLOW_FAMILY_SETUP,
    executionKind: EXECUTION_KIND.BROWSER,
    nodes,
    transitions: familySetupTransitions(nodes.map((n) => n.id)),
    statistics: loginStatistics,
    settingsSchema,
  });
  wf.executionRanges = familyExecutionRanges();
  return remapWorkflowNodeIds(wf, prefixGoogleWorkflowNodeId);
}

export function familyProtocolWorkflow(settingsSchema: unknown[]): WorkflowDefinition {
  const nodes: TaskFlowNodeRef[] = [
    ...googleLoginNodeRefs(googleProtocolLoginHandlerIDs),
    { id: NODE_FAMILY_MANAGER_SETUP, handler: HANDLER_PROTOCOL_FAMILY_MANAGER_SETUP },
    { id: NODE_FAMILY_MEMBERS_JOIN, handler: HANDLER_PROTOCOL_FAMILY_MEMBERS_JOIN },
    { id: NODE_FAMILY_MEMBER_ACCEPT, handler: HANDLER_PROTOCOL_FAMILY_MEMBER_ACCEPT },
    { id: NODE_FAMILY_MANAGER_REMOVE, handler: HANDLER_PROTOCOL_FAMILY_MANAGER_REMOVE },
    { id: NODE_FAMILY_MANAGER_DELETE, handler: HANDLER_PROTOCOL_FAMILY_MANAGER_DELETE },
    { id: NODE_COMPLETE, handler: HANDLER_PROTOCOL_COMPLETE },
  ];
  const wf = googleWorkflowDefinition({
    workflow: WORKFLOW_FAMILY_PROTOCOL,
    executionKind: EXECUTION_KIND.PROTOCOL,
    nodes,
    transitions: familySetupTransitions(nodes.map((n) => n.id)),
    statistics: loginStatistics,
    settingsSchema,
  });
  wf.executionRanges = familyExecutionRanges();
  return remapWorkflowNodeIds(wf, prefixGoogleWorkflowNodeId);
}
