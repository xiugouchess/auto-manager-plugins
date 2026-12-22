import type { TaskFlowNodeRef, WorkflowDefinition } from '@am/sdk';
import { EXECUTION_KIND, NODE_SIGNAL } from '@am/compat';
import {
  HANDLER_WORK_ACCOUNT_CHOOSE_DOMAIN,
  HANDLER_WORK_ACCOUNT_COMPLETE,
  HANDLER_WORK_ACCOUNT_CREATE_ADMIN,
  HANDLER_WORK_ACCOUNT_INITIALIZE,
  HANDLER_WORK_ACCOUNT_SIGNUP_INFO,
  NODE_WORK_ACCOUNT_CHOOSE_DOMAIN,
  NODE_WORK_ACCOUNT_COMPLETE,
  NODE_WORK_ACCOUNT_CREATE_ADMIN,
  NODE_WORK_ACCOUNT_INITIALIZE,
  NODE_WORK_ACCOUNT_SIGNUP_INFO,
  WORKFLOW_WORK_ACCOUNT,
} from '../contract.ts';
import { googleWorkflowDefinition, loginStatistics } from './browser_login.ts';
import { failureTransition, type TransitionMap } from './googleauth.ts';

function workAccountTransitions(nodeIDs: string[]): TransitionMap {
  return {
    [NODE_WORK_ACCOUNT_INITIALIZE]: {
      [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_WORK_ACCOUNT_SIGNUP_INFO },
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_WORK_ACCOUNT_INITIALIZE, NODE_WORK_ACCOUNT_COMPLETE),
    },
    [NODE_WORK_ACCOUNT_SIGNUP_INFO]: {
      [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_WORK_ACCOUNT_CHOOSE_DOMAIN },
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_WORK_ACCOUNT_SIGNUP_INFO, NODE_WORK_ACCOUNT_COMPLETE),
    },
    [NODE_WORK_ACCOUNT_CHOOSE_DOMAIN]: {
      [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_WORK_ACCOUNT_CREATE_ADMIN },
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_WORK_ACCOUNT_CHOOSE_DOMAIN, NODE_WORK_ACCOUNT_COMPLETE),
    },
    [NODE_WORK_ACCOUNT_CREATE_ADMIN]: {
      [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_WORK_ACCOUNT_COMPLETE },
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_WORK_ACCOUNT_CREATE_ADMIN, NODE_WORK_ACCOUNT_COMPLETE),
    },
    [NODE_WORK_ACCOUNT_COMPLETE]: {
      [NODE_SIGNAL.DEFAULT]: { endFlow: true },
      [NODE_SIGNAL.FAILED]: { endFlow: true, failFlow: true },
    },
  };
}

export function workAccountWorkflow(settingsSchema: unknown[]): WorkflowDefinition {
  const nodes: TaskFlowNodeRef[] = [
    { id: NODE_WORK_ACCOUNT_INITIALIZE, handler: HANDLER_WORK_ACCOUNT_INITIALIZE },
    { id: NODE_WORK_ACCOUNT_SIGNUP_INFO, handler: HANDLER_WORK_ACCOUNT_SIGNUP_INFO },
    { id: NODE_WORK_ACCOUNT_CHOOSE_DOMAIN, handler: HANDLER_WORK_ACCOUNT_CHOOSE_DOMAIN },
    { id: NODE_WORK_ACCOUNT_CREATE_ADMIN, handler: HANDLER_WORK_ACCOUNT_CREATE_ADMIN },
    { id: NODE_WORK_ACCOUNT_COMPLETE, handler: HANDLER_WORK_ACCOUNT_COMPLETE },
  ];
  const wf = googleWorkflowDefinition({
    workflow: WORKFLOW_WORK_ACCOUNT,
    executionKind: EXECUTION_KIND.BROWSER,
    nodes,
    transitions: workAccountTransitions(nodes.map((n) => n.id)),
    statistics: loginStatistics,
    settingsSchema,
  });
  wf.lifecycle = {
    initializeNodeId: NODE_WORK_ACCOUNT_INITIALIZE,
    finalizeNodeId: NODE_WORK_ACCOUNT_COMPLETE,
  };
  return wf;
}
